// Rehearses the transition on a backup, entirely in memory: restore, apply the pending
// migrations, classify, then prove that nothing which existed before has changed.
// Reports counts and record ids only: no names, descriptions or other values.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { collectSnapshot, compareSnapshot, countOrphans, restoreSnapshot } from "../safety/backup-core.mjs";
import { adapter, appliedUpTo, createDatabase, passed } from "../safety/verify.mjs";
import { classify, reviewList } from "./classify-core.mjs";

const ident = (qualified) => qualified.split(".").map((part) => `"${part}"`).join(".");

/**
 * Tables whose rows differ from the baseline, looking only at the columns each table had then.
 * Call inside one transaction.
 */
export async function changedTables(db, baseline) {
  await db.query("set local time zone 'UTC'");
  const changes = [];
  for (const [name, rows] of Object.entries(baseline.tables)) {
    const [schema, table] = name.split(".");
    const columns = (await db.query("select column_name from information_schema.columns where table_schema = $1 and table_name = $2", [schema, table]))
      .map((r) => r.column_name);
    const had = rows.length ? Object.keys(JSON.parse(rows[0])) : columns;
    const added = columns.filter((c) => !had.includes(c));
    const now = (await db.query(
      `select (to_jsonb(t) - array(select jsonb_array_elements_text($1::text::jsonb)))::text as r from ${ident(name)} t order by 1`,
      [JSON.stringify(added)],
    )).map((r) => r.r);
    const unmatched = new Map();
    for (const row of rows) unmatched.set(row, (unmatched.get(row) ?? 0) + 1);
    let extra = 0;
    for (const row of now) {
      if (unmatched.get(row)) unmatched.set(row, unmatched.get(row) - 1);
      else extra++;
    }
    const missing = [...unmatched.values()].reduce((a, b) => a + b, 0);
    if (missing || extra) changes.push({ table: name, before: rows.length, after: now.length, missing, added: extra });
  }
  return changes;
}

const TOTALS = `select count(*)::int as records,
    coalesce(sum(duration_minutes), 0)::int as minutes,
    coalesce(sum(normal_minutes), 0)::int as normal,
    coalesce(sum(overtime_minutes), 0)::int as overtime,
    count(*) filter (where coalesce(btrim(description), '') <> '')::int as described,
    md5(string_agg(md5(coalesce(description, '<none>')), '' order by id)) as descriptions,
    (select md5(string_agg(d, '' order by d)) from (
       select employee_id::text || (start_at at time zone 'Africa/Lagos')::date::text || count(*) || ':' || sum(duration_minutes) as d
       from time_entries where entry_type = 'work' and voided_at is null group by employee_id, (start_at at time zone 'Africa/Lagos')::date) days) as per_person_day
  from time_entries where entry_type = 'work' and voided_at is null`;

const GENUINE = "e.entry_type = 'work' and e.voided_at is null and e.record_source <> 'demo'";

/** Facts worth a person's attention. Read only: nothing is corrected. */
const INCONSISTENCIES = {
  organisation_or_label_differs_from_source: `select e.id::text as id from time_entries e
    left join client_categories c on c.id = e.client_category_id
    left join client_subcategories s on s.id = e.client_subcategory_id
    left join tasks t on t.id = e.task_id
    where e.organisation_id is not null and e.record_source in ('legacy', 'legacy_rebuilt') and (
      (c.id is not null and (e.organisation_id is distinct from c.client_organisation_id or e.legacy_label is distinct from c.name || ' / ' || s.name))
      or (c.id is null and (e.legacy_label is distinct from t.title
        or e.organisation_id is distinct from (select id from organisations where is_internal))))`,
  client_work_without_current_access: `select e.id::text as id from time_entries e
    join organisations o on o.id = e.organisation_id and not o.is_internal
    where ${GENUINE} and not exists (select 1 from employee_organisations g
      where g.employee_id = e.employee_id and g.organisation_id = e.organisation_id and g.revoked_at is null)`,
  subcategory_of_another_category: `select e.id::text as id from time_entries e join client_subcategories s on s.id = e.client_subcategory_id
    where e.client_category_id is distinct from s.category_id`,
  task_belongs_to_another_person: `select e.id::text as id from time_entries e join tasks t on t.id = e.task_id where t.employee_id <> e.employee_id`,
  minutes_do_not_add_up: `select e.id::text as id from time_entries e where e.entry_type = 'work' and e.voided_at is null
    and e.duration_minutes is distinct from e.normal_minutes + e.overtime_minutes`,
  duration_differs_from_times: `select e.id::text as id from time_entries e where e.voided_at is null
    and e.duration_minutes is distinct from (extract(epoch from e.end_at - e.start_at) / 60)::int`,
  identical_work_repeated: `select id from (select e.id::text as id, row_number() over (
      partition by e.employee_id, e.start_at, e.end_at, e.task_id, e.client_subcategory_id, coalesce(e.description, '') order by e.created_at, e.id) as n
    from time_entries e where ${GENUINE}) d where n > 1`,
  genuine_work_by_inactive_people: `select e.id::text as id from time_entries e join employees p on p.id = e.employee_id where ${GENUINE} and not p.is_active`,
  client_site_person_without_client: `select id::text as id from employees where is_active and work_arrangement = 'client_site' and client_organisation_id is null`,
};

/**
 * @param {import("../safety/backup-core.mjs").Snapshot} snapshot
 * @param {{ migrationsDir: string, demoIds: string[], internalOrganisationId?: string }} options
 */
export async function rehearse(snapshot, { migrationsDir, demoIds, internalOrganisationId }) {
  const upTo = appliedUpTo(snapshot);
  const database = await createDatabase(migrationsDir, { upTo });
  const inside = (work) => database.transaction((tx) => work(adapter(tx)));
  try {
    await inside((db) => restoreSnapshot(db, snapshot));
    const restore = await inside((db) => compareSnapshot(db, snapshot));
    const baseline = await inside(collectSnapshot);
    const totalsBefore = (await database.query(TOTALS)).rows[0];

    // Pending migrations together, as the migrator applies them.
    const journal = JSON.parse(readFileSync(join(migrationsDir, "meta", "_journal.json"), "utf8"));
    const pending = journal.entries.filter((e) => e.when > upTo);
    await database.transaction(async (tx) => {
      for (const entry of pending) await tx.exec(readFileSync(join(migrationsDir, `${entry.tag}.sql`), "utf8"));
    });
    const afterMigrations = await inside((db) => changedTables(db, baseline));

    const classification = await inside((db) => classify(db, { demoIds, internalOrganisationId }));
    const review = await inside(reviewList);
    const classified = await inside(collectSnapshot);
    const repeat = await inside((db) => classify(db, { demoIds, internalOrganisationId }));
    const repeated = await inside(collectSnapshot);

    const originalDataChanged = await inside((db) => changedTables(db, baseline));
    const totalsAfter = (await database.query(TOTALS)).rows[0];
    const relationships = await inside(countOrphans);

    let historyProtected = false;
    try {
      await database.exec("delete from time_entries");
    } catch (error) {
      historyProtected = /protect work history/.test(String(error?.message));
    }

    const inconsistencies = {};
    for (const [name, query] of Object.entries(INCONSISTENCIES)) inconsistencies[name] = (await database.query(query)).rows;

    const rules = (await database.query(`select
        case when e.record_source = 'demo' then 'A demo'
             when e.client_category_id is not null and e.organisation_id is not null then 'B client work'
             when e.organisation_id is not null and p.is_active then 'C internal work, active person'
             when e.organisation_id is not null then 'D internal work, inactive person'
             else 'unmapped' end as rule,
        e.record_source as source, count(*)::int as live
      from time_entries e join employees p on p.id = e.employee_id
      where e.entry_type = 'work' and e.voided_at is null group by 1, 2 order by 1, 2`)).rows;

    const found = (await database.query(
      "select count(*)::int as n from time_entries where id::text in (select jsonb_array_elements_text($1::text::jsonb))",
      [JSON.stringify(demoIds)],
    )).rows[0].n;

    const problems = [];
    if (!passed(restore)) problems.push("the restore did not match the backup");
    if (afterMigrations.length) problems.push("migrations changed original data");
    if (originalDataChanged.length) problems.push("classification changed original data");
    if (JSON.stringify(totalsBefore) !== JSON.stringify(totalsAfter)) problems.push("hours or descriptions differ");
    if (relationships.orphans) problems.push("orphaned relationships");
    if (!historyProtected) problems.push("work history could be deleted");
    const repeatChangedAnything = Object.values(repeat.changes).some(Boolean)
      || JSON.stringify(classified.tables) !== JSON.stringify(repeated.tables);
    if (repeatChangedAnything) problems.push("running classification twice changed something");
    if (inconsistencies.organisation_or_label_differs_from_source.length) problems.push("a classified record disagrees with its source");

    return {
      passed: problems.length === 0,
      problems,
      backupTakenAt: snapshot.createdAt,
      restore: { tables: restore.tables, rows: restore.rowsRestored, differences: restore.differences.length },
      migrationsApplied: pending.map((e) => e.tag),
      originalDataChanged,
      rowsCompared: Object.values(baseline.tables).reduce((n, rows) => n + rows.length, 0),
      totals: { before: totalsBefore, after: totalsAfter },
      relationships,
      classification,
      rules,
      demoIds: { expected: demoIds.length, present: found },
      repeatChangedAnything,
      historyProtected,
      review,
      inconsistencies,
    };
  } finally {
    await database.close();
  }
}
