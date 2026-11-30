// Fills the new columns for records that existed before the unified form.
// Writes ONLY: record_source, organisation_id and legacy_label on old work records,
// the internal-organisation flag, and first client access grants. Existing values,
// including updated_at, are verified unchanged. Safe to repeat.

/** Old rows with no creator, last written before this moment, were rebuilt after the 23 November 2026 overwrite. */
export const REBUILT_BEFORE = "2026-11-23T10:18:33Z";

/** Everything a work record held before this migration. None of it may change. */
const ORIGINAL_COLUMNS = [
  "id", "employee_id", "entry_type", "task_id", "subtask_id", "client_category_id", "client_subcategory_id", "description",
  "start_at", "end_at", "duration_minutes", "normal_minutes", "overtime_minutes", "work_location", "work_type", "evidence_link",
  "is_reported_overtime", "revision_count", "created_by_membership_id", "updated_by_membership_id", "voided_at", "void_reason",
  "created_at", "updated_at",
];

export async function originalValuesChecksum(db) {
  const [row] = await db.query(`select count(*)::int as rows,
    coalesce(md5(string_agg(md5(row(${ORIGINAL_COLUMNS.join(", ")})::text), '' order by id)), '') as digest from time_entries`);
  return `${row.rows}:${row.digest}`;
}

async function changed(db, statement, params = []) {
  const [row] = await db.query(`with done as (${statement} returning 1) select count(*)::int as n from done`, params);
  return row.n;
}

async function internalOrganisation(db, requested) {
  const marked = await db.query("select id from organisations where is_internal");
  if (marked.length) {
    if (requested && marked[0].id !== requested) throw new Error("A different organisation is already marked as internal.");
    return { id: marked[0].id, markedNow: 0 };
  }
  const candidates = await db.query("select id from organisations where kind = 'employer'");
  const chosen = requested ? candidates.filter((c) => c.id === requested) : candidates;
  if (chosen.length !== 1) throw new Error("Name the internal organisation: there is not exactly one matching employer organisation.");
  await db.query("update organisations set is_internal = true where id = $1", [chosen[0].id]);
  return { id: chosen[0].id, markedNow: 1 };
}

const OLD = "e.record_source in ('legacy', 'legacy_rebuilt') and e.organisation_id is null";

/**
 * Run inside one transaction.
 * @param {{ query: (text: string, params?: any[]) => Promise<any[]> }} db
 * @param {{ demoIds: string[], rebuiltBefore?: string, internalOrganisationId?: string }} options
 */
export async function classify(db, { demoIds, rebuiltBefore = REBUILT_BEFORE, internalOrganisationId }) {
  const before = await originalValuesChecksum(db);
  const internal = await internalOrganisation(db, internalOrganisationId);

  const changes = { internalOrganisationMarked: internal.markedNow };
  // A. Demo records, recognised by their fixed ids. Kept, and never reported as work.
  changes.demo = await changed(db,
    "update time_entries set record_source = 'demo' where record_source = 'legacy' and organisation_id is null and id::text in (select jsonb_array_elements_text($1::text::jsonb))",
    [JSON.stringify(demoIds)]);
  // Genuine records that were rebuilt.
  changes.rebuilt = await changed(db,
    "update time_entries set record_source = 'legacy_rebuilt' where record_source = 'legacy' and created_by_membership_id is null and updated_at < $1::text::timestamptz",
    [rebuiltBefore]);
  // B. Client work belongs to its category's client.
  changes.clientWork = await changed(db, `update time_entries e set organisation_id = c.client_organisation_id, legacy_label = c.name || ' / ' || s.name
    from client_categories c, client_subcategories s
    where e.client_category_id = c.id and s.id = e.client_subcategory_id and ${OLD}`);
  // C and D. Task work is the internal organisation's, including people who have since left.
  // Someone employed by a different organisation is left for review.
  changes.internalWork = await changed(db, `update time_entries e set organisation_id = $1::text::uuid, legacy_label = t.title
    from tasks t, employees person
    where e.task_id = t.id and person.id = e.employee_id and e.entry_type = 'work' and ${OLD}
      and (person.employer_organisation_id is null or person.employer_organisation_id = $1::text::uuid)`, [internal.id]);
  // Current client assignments become the first access grants. A revoked grant stays revoked.
  changes.accessGrants = await changed(db, `insert into employee_organisations (employee_id, organisation_id)
    select p.id, p.client_organisation_id from employees p
    where p.is_active and p.client_organisation_id is not null
      and not exists (select 1 from employee_organisations g where g.employee_id = p.id and g.organisation_id = p.client_organisation_id)`);

  if ((await originalValuesChecksum(db)) !== before) {
    throw new Error("Stopped: existing values changed. Nothing has been committed.");
  }

  const [totals] = await db.query(`select
      count(*)::int as work_records,
      count(*) filter (where voided_at is null)::int as live,
      count(*) filter (where record_source = 'demo')::int as demo,
      count(*) filter (where record_source <> 'demo' and organisation_id is not null)::int as classified,
      count(*) filter (where record_source <> 'demo' and organisation_id is null)::int as unclassified
    from time_entries where entry_type = 'work'`);
  if (totals.demo + totals.classified + totals.unclassified !== totals.work_records) {
    throw new Error("Stopped: work records are not all accounted for.");
  }
  const sources = await db.query(`select entry_type::text as type, record_source as source, voided_at is not null as voided, count(*)::int as records
    from time_entries group by 1, 2, 3 order by 1, 2, 3`);
  return { changes, totals, sources };
}

/** Things for an administrator to look at. Read only; nothing here is corrected. */
export async function reviewList(db) {
  const work = "time_entries e where e.entry_type = 'work' and e.voided_at is null and e.record_source <> 'demo'";
  const queries = {
    unclassified_work: `select 'time_entry' as entity, e.id::text from ${work} and e.record_source <> 'app' and e.organisation_id is null`,
    location_unknown: `select 'time_entry' as entity, e.id::text from ${work} and e.work_location = 'unknown'`,
    rebuilt_without_description: `select 'time_entry' as entity, e.id::text from ${work} and e.record_source = 'legacy_rebuilt' and coalesce(btrim(e.description), '') = ''`,
    deleted_in_audit_but_live: `select distinct 'time_entry' as entity, e.id::text from time_entries e join audit_events a on a.entity_id = e.id and a.action = 'entry.void' where e.voided_at is null`,
    overlapping_work: `select distinct 'time_entry' as entity, e.id::text from ${work}
      and exists (select 1 from time_entries o where o.entry_type = 'work' and o.voided_at is null and o.record_source <> 'demo'
        and o.employee_id = e.employee_id and o.id <> e.id and o.start_at < e.end_at and e.start_at < o.end_at)`,
    project_link_missing: `select distinct 'task' as entity, t.id::text from tasks t join audit_events a on a.entity_id = t.id and a.action = 'task.create'
      where t.project_id is null and coalesce(a.new_values ->> 'projectId', '') <> ''`,
    done_without_completion_time: `select 'task' as entity, id::text from tasks where current_status = 'done' and completed_at is null`,
    progress_note_missing: `select distinct 'progress_update' as entity, a.entity_id::text as id from audit_events a
      where a.action = 'progress.create' and not exists (select 1 from task_progress_updates p where p.id = a.entity_id)`,
    active_person_without_department: `select 'employee' as entity, id::text from employees where is_active and department_id is null`,
  };
  const items = [];
  for (const [issue, query] of Object.entries(queries)) {
    for (const row of await db.query(query)) items.push({ issue, entity: row.entity, id: row.id });
  }
  return items;
}
