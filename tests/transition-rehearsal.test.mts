// The transition rehearsal: restore, migrate, classify, then prove nothing original changed.
// Synthetic data in a temporary in-memory Postgres.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { REPOSITORY_ROOT } from "../scripts/safety/backup-files.mjs";
import { collectSnapshot } from "../scripts/safety/backup-core.mjs";
import { adapter, createDatabase } from "../scripts/safety/verify.mjs";
import { changedTables, rehearse } from "../scripts/transition/rehearse-core.mjs";

const MIGRATIONS = join(REPOSITORY_ROOT, "drizzle");
const BEFORE_REVAMP = 1795400000000;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

async function productionLikeSnapshot() {
  const source = await createDatabase(MIGRATIONS, { upTo: BEFORE_REVAMP });
  const employer = (await source.query<{ id: string }>("select id from organisations where kind = 'employer'")).rows[0].id;
  await source.exec(`
    insert into organisations (id, name, kind) values ('${id(2)}', 'Synthetic Client', 'client');
    insert into employees (id, full_name, job_title, employer_organisation_id) values ('${id(10)}', 'Internal', 'Tester', '${employer}');
    insert into worktrack_memberships (id, employee_id, role, microsoft_tenant_id, microsoft_object_id) values ('${id(20)}', '${id(10)}', 'staff', 't', 'o');
    insert into client_categories (id, client_organisation_id, name) values ('${id(31)}', '${id(2)}', 'Support');
    insert into client_subcategories (id, client_organisation_id, category_id, name) values ('${id(32)}', '${id(2)}', '${id(31)}', 'Hardware');
    insert into tasks (id, employee_id, title) values ('${id(40)}', '${id(10)}', 'Internal task');
    insert into time_entries (id, employee_id, entry_type, task_id, description, start_at, end_at, duration_minutes, normal_minutes, overtime_minutes, work_location, work_type)
      values ('${id(100)}', '${id(10)}', 'work', '${id(40)}', 'Original words', '2026-01-05 09:00+01', '2026-01-05 10:00+01', 60, 60, 0, 'office', 'normal');
    insert into time_entries (id, employee_id, entry_type, client_category_id, client_subcategory_id, description, start_at, end_at, duration_minutes, normal_minutes, overtime_minutes, work_location, work_type)
      values ('${id(101)}', '${id(10)}', 'work', '${id(31)}', '${id(32)}', 'Client words', '2026-01-05 11:00+01', '2026-01-05 12:00+01', 60, 60, 0, 'office', 'normal');
    insert into drizzle.__drizzle_migrations (hash, created_at) values ('synthetic', ${BEFORE_REVAMP});
  `);
  const snapshot = await source.transaction((tx) => collectSnapshot(adapter(tx)));
  await source.close();
  return snapshot;
}

test("a rehearsal restores, migrates and classifies without changing anything original", async () => {
  const report = await rehearse(await productionLikeSnapshot(), { migrationsDir: MIGRATIONS, demoIds: [] });
  assert.equal(report.passed, true, JSON.stringify(report.problems));
  assert.deepEqual(report.migrationsApplied, ["0019_departments_services_access", "0020_unified_work_entries", "0021_protect_work_history", "0022_administration", "0023_protected_owner", "0024_no_duplicate_work", "0025_work_status", "0026_support_related_service"]);
  assert.deepEqual(report.originalDataChanged, []);
  assert.equal(report.totals.before.minutes, 120);
  assert.deepEqual(report.totals.after, report.totals.before);
  assert.equal(report.classification.totals.unclassified, 0);
  assert.equal(report.repeatChangedAnything, false);
  assert.equal(report.historyProtected, true);
  assert.equal(report.relationships.orphans, 0);
  const found = report.inconsistencies as Record<string, { id: string }[]>;
  assert.equal(found.organisation_or_label_differs_from_source.length, 0);
  // Client work by someone who holds no access to that client is reported, not corrected.
  assert.deepEqual(found.client_work_without_current_access.map((r) => r.id), [id(101)]);
});

test("a changed, removed or added original record is detected", async () => {
  const snapshot = await productionLikeSnapshot();
  const database = await createDatabase(MIGRATIONS, { upTo: BEFORE_REVAMP });
  try {
    await database.exec("set session_replication_role = replica; truncate organisations cascade; set session_replication_role = origin;");
    const baseline = await database.transaction((tx) => collectSnapshot(adapter(tx)));
    await database.exec("insert into organisations (name, kind) values ('Added', 'client')");
    const changes = await database.transaction((tx) => changedTables(adapter(tx), baseline));
    assert.deepEqual(changes.map((c: { table: string; added: number; missing: number }) => [c.table, c.added, c.missing]), [["public.organisations", 1, 0]]);
    const against = await database.transaction((tx) => changedTables(adapter(tx), snapshot));
    assert.ok(against.some((c: { table: string; missing: number }) => c.table === "public.time_entries" && c.missing === 2));
  } finally {
    await database.close();
  }
});
