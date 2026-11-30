// The revamped database: new rules, history protection and the classification of old records.
// Runs on a temporary in-memory Postgres with synthetic data.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { REPOSITORY_ROOT } from "../scripts/safety/backup-files.mjs";
import { adapter, createDatabase } from "../scripts/safety/verify.mjs";
import { classify, originalValuesChecksum, reviewList } from "../scripts/transition/classify-core.mjs";
import { demoRecordIds } from "../scripts/transition/demo-ids";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const demo = demoRecordIds();

type Database = Awaited<ReturnType<typeof createDatabase>>;
let db: Database;
let internal: string;

const one = async (text: string) => (await db.query<Record<string, string>>(text)).rows[0];

/** A work record as the CURRENT application writes it: none of the new columns. */
const oldEntry = (n: number | string, employee: number, target: { task?: number; client?: boolean }, extra = "", values = "") => `
  insert into time_entries (id, employee_id, entry_type, task_id, client_category_id, client_subcategory_id, description,
    start_at, end_at, duration_minutes, normal_minutes, overtime_minutes, work_location, work_type${extra})
  values ('${typeof n === "number" ? id(n) : n}', '${id(employee)}', 'work', ${target.task ? `'${id(target.task)}'` : "null"},
    ${target.client ? `'${id(31)}', '${id(32)}'` : "null, null"}, 'Synthetic', '2026-01-05 09:00+01', '2026-01-05 10:00+01', 60, 60, 0, 'office', 'normal'${values})`;

before(async () => {
  db = await createDatabase(join(REPOSITORY_ROOT, "drizzle"));
  internal = (await one("select id from organisations where kind = 'employer'")).id;
  await db.exec(`
    insert into organisations (id, name, kind) values ('${id(2)}', 'Synthetic Client', 'client'), ('${id(3)}', 'Other Employer', 'employer');
    insert into employees (id, full_name, job_title, employer_organisation_id, is_active) values
      ('${id(10)}', 'Active internal', 'Tester', '${internal}', true),
      ('${id(11)}', 'Former colleague', 'Tester', null, false),
      ('${id(12)}', 'Other employer', 'Tester', '${id(3)}', true);
    insert into employees (id, full_name, job_title, work_arrangement, client_organisation_id) values
      ('${id(13)}', 'Client officer', 'Tester', 'client_site', '${id(2)}');
    insert into worktrack_memberships (id, employee_id, role, microsoft_tenant_id, microsoft_object_id) values ('${id(20)}', '${id(10)}', 'staff', 't', 'o');
    insert into client_categories (id, client_organisation_id, name) values ('${id(31)}', '${id(2)}', 'Support');
    insert into client_subcategories (id, client_organisation_id, category_id, name) values ('${id(32)}', '${id(2)}', '${id(31)}', 'Hardware');
    insert into tasks (id, employee_id, title) values
      ('${id(40)}', '${id(10)}', 'Internal task'), ('${id(41)}', '${id(11)}', 'Old task'), ('${id(42)}', '${id(12)}', 'Outside task');
  `);
  const before23 = ", created_at, updated_at";
  const early = ", '2026-11-20 10:00+00', '2026-11-20 10:00+00'";
  await db.exec([
    oldEntry(100, 10, { task: 40 }, ", created_by_membership_id", `, '${id(20)}'`),
    oldEntry(101, 10, { task: 40 }, before23, early), // rebuilt: no creator, written early
    oldEntry(102, 11, { task: 41 }, before23, early), // former colleague
    oldEntry(103, 12, { task: 42 }), // employed elsewhere
    oldEntry(104, 13, { client: true }),
    oldEntry(105, 10, { task: 40 }, ", voided_at", ", now()"),
    oldEntry(demo.entries[0], 11, { task: 41 }, before23, early),
    `insert into time_entries (id, employee_id, entry_type, start_at, end_at, duration_minutes) values ('${demo.breaks[0]}', '${id(11)}', 'break', '2026-01-05 12:00+01', '2026-01-05 12:30+01', 30)`,
    `insert into time_entries (id, employee_id, entry_type, start_at, end_at, duration_minutes) values ('${id(106)}', '${id(10)}', 'break', '2026-01-05 12:00+01', '2026-01-05 12:30+01', 30)`,
  ].join(";"));
});

after(async () => {
  await db.close();
});

test("the demo generator still produces the ids recorded in production", () => {
  assert.equal(demo.entries.length, 302);
  assert.equal(demo.breaks.length, 49);
});

test("records written by the current application are still accepted and marked legacy", async () => {
  assert.equal((await one(`select record_source from time_entries where id = '${id(100)}'`)).record_source, "legacy");
});

test("old records are classified without changing any existing value", async () => {
  // With two employer organisations the internal one must be named.
  await assert.rejects(db.transaction((tx) => classify(adapter(tx), { demoIds: [] })), /Name the internal organisation/);
  const checksum = await db.transaction((tx) => originalValuesChecksum(adapter(tx)));
  const result = await db.transaction((tx) => classify(adapter(tx), { demoIds: [...demo.entries, ...demo.breaks], internalOrganisationId: internal }));
  assert.deepEqual(result.changes, { internalOrganisationMarked: 1, demo: 2, rebuilt: 2, clientWork: 1, internalWork: 4, accessGrants: 1 });
  assert.deepEqual(result.totals, { work_records: 7, live: 6, demo: 1, classified: 5, unclassified: 1 });
  assert.equal(await db.transaction((tx) => originalValuesChecksum(adapter(tx))), checksum);

  const record = async (n: number | string) =>
    one(`select record_source, organisation_id, legacy_label, service_id from time_entries where id = '${typeof n === "number" ? id(n) : n}'`);
  assert.deepEqual(await record(100), { record_source: "legacy", organisation_id: internal, legacy_label: "Internal task", service_id: null });
  assert.equal((await record(101)).record_source, "legacy_rebuilt");
  assert.equal((await record(102)).organisation_id, internal);
  assert.equal((await record(103)).organisation_id, null);
  assert.deepEqual(await record(104), { record_source: "legacy", organisation_id: id(2), legacy_label: "Support / Hardware", service_id: null });
  assert.deepEqual(await record(demo.entries[0]), { record_source: "demo", organisation_id: null, legacy_label: null, service_id: null });
  assert.equal((await record(106)).organisation_id, null);

  const items = await db.transaction((tx) => reviewList(adapter(tx)));
  assert.deepEqual(items.filter((i) => i.issue === "unclassified_work").map((i) => i.id), [id(103)]);
});

test("classifying again changes nothing, and a revoked grant stays revoked", async () => {
  await db.exec("update employee_organisations set revoked_at = now()");
  const again = await db.transaction((tx) => classify(adapter(tx), { demoIds: [...demo.entries, ...demo.breaks], internalOrganisationId: internal }));
  assert.deepEqual(again.changes, { internalOrganisationMarked: 0, demo: 0, rebuilt: 0, clientWork: 0, internalWork: 0, accessGrants: 0 });
});

test("only an employer can be internal, and only one organisation", async () => {
  await assert.rejects(db.exec(`update organisations set is_internal = true where id = '${id(2)}'`), /internal/);
  await assert.rejects(db.exec(`update organisations set is_internal = true where id = '${id(3)}'`), /organisations_one_internal/);
});

test("service names are unique within an organisation, not across organisations", async () => {
  const add = (n: number, organisation: string, name: string) =>
    db.exec(`insert into organisation_services (id, organisation_id, name, service_type, created_by_membership_id) values ('${id(n)}', '${organisation}', '${name}', 'service', '${id(20)}')`);
  await add(50, internal, "IT Support");
  await add(51, id(2), "IT Support");
  await assert.rejects(add(52, internal, " it support "), /organisation_services_name_key/);
  await assert.rejects(add(53, internal, "   "), /name_not_blank/);
});

test("a unified entry needs an organisation, its own service and a description", async () => {
  const unified = (n: number, organisation: string, service: string, description: string, task = "null") => db.exec(`
    insert into time_entries (id, employee_id, entry_type, record_source, organisation_id, service_id, task_id, description,
      start_at, end_at, duration_minutes, normal_minutes, overtime_minutes, work_location, work_type)
    values ('${id(n)}', '${id(10)}', 'work', 'app', ${organisation}, ${service}, ${task}, ${description},
      '2026-01-06 09:00+01', '2026-01-06 10:00+01', 60, 60, 0, 'home', 'normal')`);
  const own = `'${internal}'`;
  await unified(200, own, `'${id(50)}'`, "'Did the work'");
  await assert.rejects(unified(201, own, "null", "'x'"), /time_entries_work_fields/);
  await assert.rejects(unified(202, "null", `'${id(50)}'`, "'x'"), /time_entries_work_fields/);
  await assert.rejects(unified(203, own, `'${id(50)}'`, "'   '"), /time_entries_work_fields/);
  await assert.rejects(unified(204, own, `'${id(50)}'`, "null"), /time_entries_work_fields/);
  await assert.rejects(unified(205, own, `'${id(51)}'`, "'x'"), /time_entries_service_organisation_fk/);
  await assert.rejects(unified(206, own, `'${id(50)}'`, "'x'", `'${id(40)}'`), /time_entries_work_fields/);
  await assert.rejects(db.exec(`update time_entries set organisation_id = ${own} where id = '${id(106)}'`), /time_entries_break_unclassified/);
});

test("work history cannot be deleted or emptied", async () => {
  for (const table of ["time_entries", "tasks", "audit_events", "complaints", "task_status_history"]) {
    await assert.rejects(db.exec(`truncate ${table} cascade`), /blocked to protect work history/, table);
  }
  await assert.rejects(db.exec(`delete from time_entries where id = '${id(100)}'`), /blocked to protect work history/);
  await assert.rejects(db.exec("delete from tasks"), /blocked to protect work history/);
  // Voiding and editing, which the application does, still work.
  await db.exec(`update time_entries set voided_at = now(), void_reason = 'test' where id = '${id(100)}'`);
  // Pending uploads and people without any history can still be removed.
  await db.exec(`insert into time_entry_attachments (employee_id, file_name, mime_type, size_bytes, storage_path) values ('${id(10)}', 'a', 'text/plain', 1, 'a');
    delete from time_entry_attachments;
    insert into employees (id, full_name, job_title) values ('${id(99)}', 'No history', 'Tester');
    delete from employees where id = '${id(99)}';`);
});
