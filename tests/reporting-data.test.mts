// What management reporting reads, and who may read it: the real server code on a temporary
// in-memory Postgres with made-up records shaped like the genuine, older, departed and demo ones.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "./support/server";
import { createStorageServer } from "../scripts/dev/storage-server.mjs";
import { demoIds } from "../src/lib/reporting/demo-ids";
import { demoRecordIds } from "../scripts/transition/demo-ids";
import { summarise } from "../src/lib/reporting/analysis";
import type { ReportData } from "../src/lib/reporting/types";
import type * as Reports from "../src/app/api/reports/route";
import type * as Files from "../src/app/api/worklog/attachments/[id]/route";

type Modules = { reports: typeof Reports; files: typeof Files };
let api: Modules;
let server: Awaited<ReturnType<typeof startServer<Modules>>>;
let storage: ReturnType<typeof createStorageServer>;
const folder = mkdtempSync(join(tmpdir(), "worktrack-reports-"));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ME = id(1), OTHER = id(2), GONE = id(3), ANON = "abcdef12-0000-4000-8000-000000000004", EMPTY = id(5), HR = id(6);
const demo = demoIds();
const [DEMO_PERSON, DEMO_PERSON_2] = demo.employees;
const [DEMO_ENTRY, DEMO_UNMARKED] = demo.entries;
const CLIENT = id(21), SERVICE = id(31), INTERNAL_SERVICE = id(32), ENG = id(41), OPS = id(42);
const M_HR = id(11), TASK = id(51), ORPHAN = id(52), CATEGORY = id(53), SUBCATEGORY = id(54);
const APP = id(101), LEGACY = id(102), CLIENT_OLD = id(103), GONE_ENTRY = id(104), ANON_ENTRY = id(105), VOIDED = id(106), EDGE = id(107), BEFORE = id(108), FILE = id(201);
let internal = "";
let untouched = "";

const as = (who: string | null, role: "staff" | "hr" | "chairman" = "hr") => {
  (globalThis as Record<string, unknown>).__worktrackSession = who ? { user: { id: who, oid: who, tid: "t", role } } : null;
};
const get = async (query: string) => {
  const response = await api.reports.GET(new Request(`http://localhost/api/reports${query}`));
  return { status: response.status, ...((await response.json()) as { ok: boolean; message?: string; data?: ReportData }) };
};
const period = "?from=2026-01-01&to=2026-01-31";
const load = async (query = period) => {
  as("hr");
  const reply = await get(query);
  assert.equal(reply.status, 200, reply.message);
  return reply.data!;
};
const one = async <T,>(text: string) => (await server.database.query<T>(text)).rows[0];
const everything = async () => JSON.stringify([
  (await server.database.query("select * from time_entries order by id")).rows,
  (await server.database.query("select * from tasks order by id")).rows,
  (await server.database.query("select * from employees order by id")).rows,
  (await server.database.query("select * from task_progress_updates order by id")).rows,
]);

before(async () => {
  storage = createStorageServer({ root: folder, key: "local-test-key" });
  await new Promise<void>((done) => storage.listen(0, "127.0.0.1", done));
  Object.assign(process.env, {
    WORKTRACK_ENV: "test", DATABASE_URL: "postgres://u:p@127.0.0.1:1/test",
    SUPABASE_URL: `http://127.0.0.1:${(storage.address() as AddressInfo).port}`, SUPABASE_SERVICE_ROLE_KEY: "local-test-key",
  });
  server = await startServer<Modules>("reports", `
    export * as reports from "./src/app/api/reports/route";
    export * as files from "./src/app/api/worklog/attachments/[id]/route";`);
  api = server.modules;
  internal = (await one<{ id: string }>("select id from organisations where kind = 'employer'")).id;
  const person = (pid: string, name: string, code: string, active: boolean) => `('${pid}', '${name}', '${code}', 'Engineer', ${active}, '')`;
  const work = (entry: string, employee: string, start: string, end: string, extra: Record<string, string> = {}) => {
    const columns: Record<string, string> = {
      id: `'${entry}'`, employee_id: `'${employee}'`, entry_type: "'work'", start_at: `'${start}+01'`, end_at: `'${end}+01'`,
      duration_minutes: "60", normal_minutes: "60", overtime_minutes: "0", work_location: "'office'", work_type: "'normal'",
      description: "'Made-up work'", record_source: "'app'", organisation_id: `'${CLIENT}'`, service_id: `'${SERVICE}'`, ...extra,
    };
    return `insert into time_entries (${Object.keys(columns).join(", ")}) values (${Object.values(columns).join(", ")});`;
  };
  const old = { organisation_id: "null", service_id: "null", record_source: "'legacy'", task_id: `'${TASK}'`, description: "''" };
  await server.database.exec(`
    update organisations set is_internal = true where id = '${internal}';
    insert into organisations (id, name, kind) values ('${CLIENT}', 'Made-up Client', 'client');
    insert into employees (id, full_name, employee_code, job_title, is_active, department) values
      ${person(ME, "Made-up Staff", "x-1", true)}, ${person(OTHER, "Made-up Colleague", "x-2", true)},
      ${person(GONE, "Made-up Leaver", "x-3", false)}, ${person(ANON, "Deleted employee", `deleted-${ANON}`, false)},
      ${person(EMPTY, "Made-up Empty", "x-5", false)}, ${person(HR, "Made-up HR", "x-6", true)},
      ${person(DEMO_PERSON, "Deleted employee", `deleted-${DEMO_PERSON}`, false)}, ${person(DEMO_PERSON_2, "Alex Demo", "demo-2", true)};
    insert into worktrack_memberships (role, microsoft_tenant_id, microsoft_object_id, employee_id, is_active) values
      ('staff', 't', 'me', '${ME}', true), ('staff', 't', 'other', '${OTHER}', true),
      ('staff', 't', 'demo-2', '${DEMO_PERSON_2}', true), ('chairman', 't', 'chair', null, true);
    insert into worktrack_memberships (id, role, microsoft_tenant_id, microsoft_object_id, employee_id) values ('${M_HR}', 'hr', 't', 'hr', '${HR}');
    insert into departments (id, name, created_by_membership_id) values ('${ENG}', 'Engineering', '${M_HR}'), ('${OPS}', 'Operations', '${M_HR}');
    insert into organisation_services (id, organisation_id, name, service_type, is_active, created_by_membership_id) values
      ('${SERVICE}', '${CLIENT}', 'IT Support', 'service', false, '${M_HR}'), ('${INTERNAL_SERVICE}', '${internal}', 'Development', 'project', true, '${M_HR}');
    update employees set department_id = '${ENG}' where id = '${ME}';
    insert into tasks (id, employee_id, title, current_status) values
      ('${TASK}', '${ME}', 'Old internal task', 'done'), ('${ORPHAN}', '${ME}', 'Task never timed', 'blocked'),
      ('${demo.tasks[0]}', '${DEMO_PERSON}', 'Demo task', 'done'), ('${demo.tasks[1]}', '${ME}', 'Demo task on a real person', 'done');
    insert into task_progress_updates (id, task_id, author_employee_id, body, created_at) values
      (gen_random_uuid(), '${TASK}', '${ME}', 'Note on a timed task', '2025-12-01 10:00+01'),
      (gen_random_uuid(), '${ORPHAN}', '${ME}', 'Note on an untimed task', '2026-01-08 10:00+01'),
      (gen_random_uuid(), '${ORPHAN}', '${ME}', 'Note outside the period', '2025-11-01 10:00+01'),
      ('${demo.progressUpdates[0]}', '${ORPHAN}', '${ME}', 'Demo note', '2026-01-08 11:00+01'),
      (gen_random_uuid(), '${demo.tasks[0]}', '${DEMO_PERSON}', 'Note on a demo task', '2026-01-08 12:00+01');
    insert into task_status_history (task_id, new_status, change_note, changed_at) values ('${ORPHAN}', 'blocked', 'Waiting on a made-up part', '2026-01-08 10:30+01');
    insert into client_categories (id, client_organisation_id, name) values ('${CATEGORY}', '${CLIENT}', 'Systems');
    insert into client_subcategories (id, client_organisation_id, category_id, name) values ('${SUBCATEGORY}', '${CLIENT}', '${CATEGORY}', 'Hardware');

    ${work(APP, ME, "2026-01-07 09:00", "2026-01-07 10:00", { department_id: `'${OPS}'` })}
    ${work(LEGACY, ME, "2026-01-07 10:00", "2026-01-07 11:00", { ...old, organisation_id: `'${internal}'`, legacy_label: "'Old internal task'" })}
    ${work(CLIENT_OLD, ME, "2026-01-07 11:00", "2026-01-07 12:00", { ...old, task_id: "null", record_source: "'legacy_rebuilt'", client_category_id: `'${CATEGORY}'`, client_subcategory_id: `'${SUBCATEGORY}'`, work_location: "'unknown'" })}
    ${work(GONE_ENTRY, GONE, "2026-01-07 09:00", "2026-01-07 10:00")}
    ${work(ANON_ENTRY, ANON, "2026-01-07 09:00", "2026-01-07 10:00")}
    ${work(VOIDED, ME, "2026-01-07 14:00", "2026-01-07 15:00", { voided_at: "now()" })}
    ${work(EDGE, ME, "2026-01-01 00:15", "2026-01-01 01:15", { normal_minutes: "0", overtime_minutes: "60" })}
    ${work(BEFORE, ME, "2025-12-31 23:15", "2025-12-31 23:45", { duration_minutes: "30", normal_minutes: "0", overtime_minutes: "30" })}
    ${work(DEMO_ENTRY, DEMO_PERSON, "2026-01-07 09:00", "2026-01-07 10:00", { ...old, record_source: "'demo'", task_id: `'${demo.tasks[0]}'` })}
    ${work(DEMO_UNMARKED, DEMO_PERSON_2, "2026-01-07 09:00", "2026-01-07 10:00", { description: "'Unmarked demo work'" })}
    insert into time_entries (id, employee_id, entry_type, start_at, end_at, duration_minutes, record_source) values
      (gen_random_uuid(), '${ME}', 'break', '2026-01-07 13:00+01', '2026-01-07 13:30+01', 30, 'app'),
      ('${demo.breaks[0]}', '${DEMO_PERSON}', 'break', '2026-01-07 13:00+01', '2026-01-07 13:30+01', 30, 'demo');
    insert into time_entry_attachments (id, entry_id, employee_id, file_name, mime_type, size_bytes, storage_path) values
      ('${FILE}', '${GONE_ENTRY}', '${GONE}', 'leaver.txt', 'text/plain', 4, 'evidence/leaver.txt'),
      (gen_random_uuid(), '${APP}', '${ME}', 'a.txt', 'text/plain', 1, 'evidence/a.txt'),
      (gen_random_uuid(), '${APP}', '${ME}', 'b.txt', 'text/plain', 1, 'evidence/b.txt'),
      (gen_random_uuid(), '${APP}', '${ME}', 'c.txt', 'text/plain', 1, 'evidence/c.txt');
  `);
  await fetch(`${process.env.SUPABASE_URL}/storage/v1/object/worktrack-evidence/evidence/leaver.txt`, {
    method: "POST", headers: { apikey: "local-test-key", "Content-Type": "text/plain" }, body: "file",
  });
  untouched = await everything();
});

after(async () => {
  await new Promise((done) => storage.close(done));
  rmSync(folder, { recursive: true, force: true });
});

const ids = (data: ReportData) => data.records.map((r) => r.id).sort();

test("genuine records are reported, including those of people who have left", async () => {
  const data = await load();
  assert.deepEqual(ids(data), [APP, LEGACY, CLIENT_OLD, GONE_ENTRY, ANON_ENTRY, EDGE].sort(), "no demo, removed or out-of-period record");
  assert.equal(data.breaks.length, 1);
  const total = await one<{ n: number }>(`select sum(duration_minutes)::int n from time_entries where id in ('${ids(data).join("','")}')`);
  assert.equal(summarise(data.records).activityMinutes, total.n, "three attachments do not multiply an entry");
  assert.equal(data.records.find((r) => r.id === APP)!.attachments.length, 3);
});

test("departed and anonymised people keep their records under a stable name; demo profiles are absent", async () => {
  const data = await load();
  const names = new Map(data.people.map((p) => [p.id, p]));
  assert.deepEqual([names.get(GONE)!.name, names.get(GONE)!.active, names.get(GONE)!.eligible], ["Made-up Leaver", false, false]);
  assert.deepEqual([names.get(ANON)!.name, names.get(ANON)!.anonymised, names.get(ANON)!.jobTitle], ["Former Employee — Reference ABCDEF", true, ""]);
  assert.equal((await load("?from=2026-01-07&to=2026-01-07")).people.find((p) => p.id === ANON)!.name, names.get(ANON)!.name);
  assert.ok(!names.has(DEMO_PERSON) && !names.has(DEMO_PERSON_2), "demo profiles, even an active one with only demo work");
  assert.ok(!names.has(EMPTY), "an inactive account with nothing recorded");
  assert.deepEqual([names.get(ME)!.eligible, names.get(HR)!.eligible, names.get(OTHER)!.eligible], [true, true, true]);
  assert.deepEqual(demoRecordIds().entries.length, 302);
});

test("each record says what it recorded, and older gaps stay gaps", async () => {
  const data = await load();
  const find = (rid: string) => data.records.find((r) => r.id === rid)!;
  assert.deepEqual([find(APP).departmentId, data.people.find((p) => p.id === ME)!.id], [OPS, ME], "the department at the time, not today's");
  assert.equal(find(GONE_ENTRY).departmentId, null);
  assert.deepEqual([find(LEGACY).organisationId, find(LEGACY).serviceId, find(LEGACY).departmentId, find(LEGACY).description], [internal, null, null, ""]);
  assert.deepEqual([find(LEGACY).earlier!.label, find(LEGACY).earlier!.task, find(LEGACY).earlier!.taskStatus], ["Old internal task", "Old internal task", "Done"]);
  const rebuilt = find(CLIENT_OLD);
  assert.deepEqual([rebuilt.organisationId, rebuilt.origin, rebuilt.location, rebuilt.earlier!.label], [CLIENT, "legacy_rebuilt", "unknown", "Systems / Hardware"]);
  assert.equal(find(APP).earlier, null);
  assert.equal(data.services.find((s) => s.id === SERVICE)!.retired, true, "a retired service stays available");
});

test("dates follow Lagos midnight", async () => {
  assert.ok(ids(await load("?from=2026-01-01&to=2026-01-01")).includes(EDGE));
  assert.deepEqual(ids(await load("?from=2025-12-31&to=2025-12-31")), [BEFORE]);
});

test("old task notes are kept readable, and demo notes never appear", async () => {
  const data = await load();
  assert.deepEqual(data.notes.map((n) => [n.text, n.unlinked]), [
    ["Note on a timed task", false], ["Note on an untimed task", true], ["Blocked: Waiting on a made-up part", true],
  ]);
});

test("one person can be asked for", async () => {
  const data = await load(`${period}&employee=${GONE}`);
  assert.deepEqual(ids(data), [GONE_ENTRY]);
  assert.equal(data.breaks.length, 0);
  assert.equal(data.notes.length, 0);
});

test("only HR and the Chairman can read reports", async () => {
  for (const [who, role, status] of [[null, "hr", 401], ["me", "staff", 403], ["nobody", "hr", 401], ["hr", "hr", 200], ["chair", "chairman", 200]] as const) {
    as(who, role);
    const reply = await get(period);
    assert.equal(reply.status, status, `${who} ${role}`);
    if (status !== 200) assert.equal(reply.data, undefined);
  }
  as("me", "hr");
  assert.equal((await get(period)).status, 403, "asking for a role one does not hold changes nothing");
});

test("the period and employee are checked", async () => {
  as("hr");
  for (const query of ["", "?from=2026-01-02&to=2026-01-01", "?from=2026-13-01&to=2026-13-02", "?from=2024-01-01&to=2026-01-01", `${period}&employee=x`]) {
    assert.equal((await get(query)).status, 400, query);
  }
});

test("evidence of departed staff opens for management and not for colleagues", async () => {
  const open = () => api.files.GET(new Request(`http://localhost/api/worklog/attachments/${FILE}`), { params: Promise.resolve({ id: FILE }) });
  as("hr");
  const allowed = await open();
  assert.equal(allowed.status, 302);
  assert.equal(await (await fetch(allowed.headers.get("location")!)).text(), "file");
  as("other", "staff");
  assert.equal((await open()).status, 404);
  as(null);
  assert.equal((await open()).status, 401);
});

test("reading reports changes nothing", async () => {
  assert.equal(await everything(), untouched);
});

// Last, because it adds records.
test("only demo tasks are left out: a genuine note on a demo profile is kept", async () => {
  await server.database.exec(`
    insert into tasks (id, employee_id, title, current_status) values ('${id(60)}', '${DEMO_PERSON_2}', 'Genuine task on a demo profile', 'ongoing');
    insert into task_progress_updates (task_id, author_employee_id, body, created_at) values ('${id(60)}', '${DEMO_PERSON_2}', 'Genuine note', '2026-01-09 10:00+01');`);
  const data = await load();
  assert.ok(data.notes.some((n) => n.text === "Genuine note"));
  assert.ok(!data.notes.some((n) => n.text === "Note on a demo task"));
  assert.ok(data.people.some((p) => p.id === DEMO_PERSON_2) && !data.people.some((p) => p.id === DEMO_PERSON));
});

test("nobody's work is left out because other made-up people exist, even with development sign-in on", async () => {
  await server.database.exec(`update employees set employee_code = 'rpt-colleague' where id = '${OTHER}'`);
  const previous = process.env.WORKTRACK_MOCK_AUTH;
  process.env.WORKTRACK_MOCK_AUTH = "true";
  try {
    const data = await load();
    assert.ok(data.records.some((r) => r.employeeId === ME) && data.people.some((p) => p.id === ME));
  } finally {
    if (previous === undefined) delete process.env.WORKTRACK_MOCK_AUTH;
    else process.env.WORKTRACK_MOCK_AUTH = previous;
  }
});
