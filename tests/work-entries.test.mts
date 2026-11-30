// Unified staff reporting: the real server code on a temporary in-memory Postgres.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./support/server";
import type * as Work from "../src/lib/db/work-entries";
import type * as Admin from "../src/lib/db/admin-actions";
import type { loadWorkLogDb } from "../src/lib/db/worklog-data";
import type { WorkTrackMembership } from "../src/lib/auth/authorize";
import { getZonedDateKey } from "../src/lib/worktrack/schedule-config";
import { buildWorkLogWorkbook } from "../src/lib/worklog/export-xlsx";
import { filterEntries } from "../src/lib/worklog/selectors";

type Modules = typeof Work & typeof Admin & { loadWorkLogDb: typeof loadWorkLogDb };
let server: Awaited<ReturnType<typeof startServer<Modules>>>;
let api: Modules;
let internal = "";
let untouchedHistory = "";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ME = id(1), OTHER = id(2), ADMIN = id(3), NO_DEPT = id(4);
const M_ME = id(11), M_OTHER = id(12), M_ADMIN = id(13), M_NO_DEPT = id(14), M_CHAIR = id(15);
const CLIENT_A = id(21), CLIENT_B = id(22), CLIENT_NO = id(23), DEPARTMENT = id(31);
const S_INTERNAL = id(41), S_A = id(42), S_A2 = id(43), S_B = id(44), S_NO = id(45), S_OFF = id(46), S_OLD = id(47);
const TASK = id(51), SUBTASK = id(52), CATEGORY = id(53), SUBCATEGORY = id(54), CYCLE = id(55);

const actor = (membershipId: string, employeeId: string | null, role: WorkTrackMembership["role"] = "staff", isConfigAdmin = false): WorkTrackMembership =>
  ({ membershipId, employeeId, isConfigAdmin, role, activeTeamId: null, employee: null, user: { id: "u" } });
const me = actor(M_ME, ME);
const other = actor(M_OTHER, OTHER);
const noDepartment = actor(M_NO_DEPT, NO_DEPT);
const admin = actor(M_ADMIN, ADMIN, "hr", true);

const rows = async <T = Record<string, unknown>,>(text: string) => (await server.database.query<T>(text)).rows;
const one = async <T = Record<string, unknown>,>(text: string) => (await rows<T>(text))[0];
const ok = (result: { ok: boolean; message?: string }) => assert.equal(result.ok, true, JSON.stringify(result));
const refused = (result: { ok: boolean; message?: string }, pattern: RegExp) => {
  assert.equal(result.ok, false, "expected a refusal");
  assert.match(result.message!, pattern);
};

/** A weekday in the past, so nothing depends on today's date. */
const DAY = "2026-01-07";
const at = (time: string, day = DAY) => `${day}T${time}:00+01:00`;
let n = 100;
const input = (organisationId: string, serviceId: string, start: string, end: string, extra: Record<string, unknown> = {}) => ({
  id: id(n++), organisationId, serviceId, description: `Work ${n}`, startAt: at(start), endAt: at(end), workLocation: "office" as const, workStatus: "done" as const, ...extra,
});
const add = (who: WorkTrackMembership, value: Record<string, unknown>) => api.addWorkEntryAction(who, value as never);
const row = (entryId: string) => one(`select * from time_entries where id = '${entryId}'`);
const count = async (where: string) => Number((await one<{ n: number }>(`select count(*)::int n from time_entries where ${where}`)).n);

before(async () => {
  server = await startServer<Modules>("work", `
    export * from "./src/lib/db/work-entries"; export * from "./src/lib/db/admin-actions"; export { loadWorkLogDb } from "./src/lib/db/worklog-data";`);
  api = server.modules;
  internal = (await one<{ id: string }>("select id from organisations where kind = 'employer'")).id;
  await server.database.exec(`
    update organisations set is_internal = true where id = '${internal}';
    insert into organisations (id, name, kind) values ('${CLIENT_A}', 'Client A', 'client'), ('${CLIENT_B}', 'Client B', 'client'), ('${CLIENT_NO}', 'Not Mine', 'client');
    insert into departments (id, name) values ('${DEPARTMENT}', 'Engineering');
    insert into employees (id, full_name, job_title, department_id) values
      ('${ME}', 'Me', 'Engineer', '${DEPARTMENT}'), ('${OTHER}', 'Other', 'Engineer', null), ('${ADMIN}', 'Admin', 'Lead', null), ('${NO_DEPT}', 'No Department', 'Engineer', null);
    insert into worktrack_memberships (id, employee_id, role, microsoft_tenant_id, microsoft_object_id, is_config_admin) values
      ('${M_ME}', '${ME}', 'staff', 't', 'me', false), ('${M_OTHER}', '${OTHER}', 'staff', 't', 'other', false),
      ('${M_ADMIN}', '${ADMIN}', 'hr', 't', 'admin', true), ('${M_NO_DEPT}', '${NO_DEPT}', 'staff', 't', 'nodept', false),
      ('${M_CHAIR}', null, 'chairman', 't', 'chair', false);
    insert into worktrack_owner (membership_id) values ('${M_ADMIN}');
    insert into employee_organisations (employee_id, organisation_id) values ('${ME}', '${CLIENT_A}'), ('${ME}', '${CLIENT_B}'), ('${OTHER}', '${CLIENT_A}');
    insert into organisation_services (id, organisation_id, name, service_type, created_by_membership_id, is_active, archived_at) values
      ('${S_INTERNAL}', '${internal}', 'Application Development', 'project', '${M_ADMIN}', true, null),
      ('${S_A}', '${CLIENT_A}', 'IT Support', 'service', '${M_ADMIN}', true, null),
      ('${S_A2}', '${CLIENT_A}', 'Rollout', 'project', '${M_ADMIN}', true, null),
      ('${S_B}', '${CLIENT_B}', 'IT Support', 'service', '${M_ADMIN}', true, null),
      ('${S_NO}', '${CLIENT_NO}', 'IT Support', 'service', '${M_ADMIN}', true, null),
      ('${S_OFF}', '${CLIENT_A}', 'Switched Off', 'service', '${M_ADMIN}', false, null),
      ('${S_OLD}', '${CLIENT_A}', 'Archived', 'service', '${M_ADMIN}', false, now());
    insert into tasks (id, employee_id, title, current_status) values ('${TASK}', '${ME}', 'Old internal task', 'done');
    insert into task_cycles (id, task_id, work_date) values ('${CYCLE}', '${TASK}', '2026-01-05');
    insert into task_subtasks (id, task_id, cycle_id, work_date, title) values ('${SUBTASK}', '${TASK}', '${CYCLE}', '2026-01-05', 'Old subtask');
    insert into client_categories (id, client_organisation_id, name) values ('${CATEGORY}', '${CLIENT_A}', 'Support');
    insert into client_subcategories (id, client_organisation_id, category_id, name) values ('${SUBCATEGORY}', '${CLIENT_A}', '${CATEGORY}', 'Hardware');
    -- History as the current application wrote it: blank description, unknown place, a duplicate pair.
    insert into time_entries (id, employee_id, entry_type, record_source, task_id, subtask_id, description, start_at, end_at, duration_minutes, normal_minutes, overtime_minutes, work_location, work_type) values
      ('${id(60)}', '${ME}', 'work', 'legacy_rebuilt', '${TASK}', '${SUBTASK}', '', '${at("09:00", "2026-01-05")}', '${at("10:00", "2026-01-05")}', 60, 45, 15, 'unknown', 'normal');
    insert into time_entries (id, employee_id, entry_type, record_source, task_id, description, start_at, end_at, duration_minutes, normal_minutes, overtime_minutes, work_location, work_type) values
      ('${id(61)}', '${ME}', 'work', 'legacy', '${TASK}', 'Same words', '${at("10:00", "2026-01-05")}', '${at("11:00", "2026-01-05")}', 60, 60, 0, 'office', 'normal'),
      ('${id(62)}', '${ME}', 'work', 'legacy', '${TASK}', 'Same words', '${at("10:00", "2026-01-05")}', '${at("11:00", "2026-01-05")}', 60, 60, 0, 'office', 'normal'),
      ('${id(63)}', '${ME}', 'work', 'demo', '${TASK}', 'Made by the demo script', '${at("14:00", "2026-01-05")}', '${at("15:00", "2026-01-05")}', 60, 60, 0, 'office', 'normal');
    insert into time_entries (id, employee_id, entry_type, record_source, client_category_id, client_subcategory_id, description, start_at, end_at, duration_minutes, normal_minutes, overtime_minutes, work_location, work_type) values
      ('${id(64)}', '${ME}', 'work', 'legacy', '${CATEGORY}', '${SUBCATEGORY}', 'Old client work', '${at("12:00", "2026-01-05")}', '${at("13:00", "2026-01-05")}', 60, 60, 0, 'office', 'normal');
  `);
  untouchedHistory = await historyNobodyEdits();
});

/** Every column of the old records that no test edits. */
const historyNobodyEdits = async () =>
  JSON.stringify(await rows(`select * from time_entries where id in ('${id(62)}', '${id(63)}', '${id(64)}') order by id`));

after(async () => {
  await server.database.close();
});

test("internal and client work, several clients and services on one day", async () => {
  ok(await add(me, input(internal, S_INTERNAL, "09:00", "10:00")));
  ok(await add(me, input(CLIENT_A, S_A, "10:00", "11:00")));
  ok(await add(me, input(CLIENT_A, S_A2, "11:00", "12:00")));
  ok(await add(me, input(CLIENT_B, S_B, "13:00", "14:00", { workLocation: "home" })));
  ok(await add(me, input(CLIENT_A, S_A, "14:00", "15:00", { description: "Second visit to the same service" })));
  assert.equal(await count(`employee_id = '${ME}' and record_source = 'app'`), 5);
});

test("the system fills in what staff should not have to", async () => {
  const value = input(CLIENT_A, S_A, "16:00", "18:00", { description: "  Configured the meeting room  " });
  ok(await add(me, value));
  const saved = await row(value.id);
  assert.equal(saved.organisation_id, CLIENT_A);
  assert.equal(saved.service_id, S_A);
  assert.equal(saved.department_id, DEPARTMENT);
  assert.equal(saved.description, "Configured the meeting room");
  assert.deepEqual([saved.duration_minutes, saved.normal_minutes, saved.overtime_minutes], [120, 60, 60]);
  assert.equal(saved.created_by_membership_id, M_ME);
  assert.equal(saved.task_id, null);
  const unassigned = input(internal, S_INTERNAL, "09:00", "10:00");
  ok(await add(noDepartment, unassigned));
  assert.equal((await row(unassigned.id)).department_id, null);
});

test("a description is required", async () => {
  for (const description of ["", "   ", "\n\t "]) refused(await add(me, input(internal, S_INTERNAL, "08:00", "09:00", { description })), /Describe/);
  refused(await add(me, input(internal, S_INTERNAL, "08:00", "09:00", { description: "x".repeat(1001) })), /under 1000/);
});

test("new work needs one of the four statuses", async () => {
  for (const workStatus of [undefined, "", "dropped", "Done"]) {
    refused(await add(me, input(internal, S_INTERNAL, "08:00", "09:00", { workStatus })), /Choose a work status/);
  }
  const value = input(internal, S_INTERNAL, "01:00", "02:00", { workStatus: "blocked" });
  ok(await add(me, value));
  assert.equal((await row(value.id)).work_status, "blocked");
  // A correction that says nothing about the status keeps it; one that does must be valid.
  ok(await api.editWorkEntryAction(me, value.id, { ...value, workStatus: undefined, description: "Still waiting" }));
  assert.equal((await row(value.id)).work_status, "blocked");
  ok(await api.editWorkEntryAction(me, value.id, { ...value, workStatus: "in_progress" }));
  assert.equal((await row(value.id)).work_status, "in_progress");
  refused(await api.editWorkEntryAction(me, value.id, { ...value, workStatus: "" as never }), /Choose a work status/);
  const loaded = await api.loadWorkLogDb({ employeeId: ME });
  assert.equal(loaded.entries.find((e) => e.id === value.id)!.workStatus, "in_progress");
  // The database refuses anything else, and a status on a break.
  await assert.rejects(server.database.exec(`update time_entries set work_status = 'finished' where id = '${value.id}'`), /work_status_check/);
  await assert.rejects(server.database.exec(`insert into time_entries (employee_id, entry_type, start_at, end_at, duration_minutes, work_status)
    values ('${ME}', 'break', '${at("02:00")}', '${at("02:10")}', 10, 'done')`), /work_status_check|break/);
  ok(await api.voidWorkEntryAction(me, value.id));
});

test("any client's matching and available project or service is accepted, and nothing else", async () => {
  const attempt = (organisationId: string, serviceId: string) => add(me, input(organisationId, serviceId, "07:00", "08:00"));
  // No per-person access is needed: every staff member may report for every client.
  const open = input(CLIENT_NO, S_NO, "07:00", "08:00");
  ok(await add(me, open));
  ok(await api.voidWorkEntryAction(me, open.id));
  refused(await attempt(CLIENT_A, S_B), /does not belong/);
  refused(await attempt(internal, S_A), /does not belong/);
  refused(await attempt(CLIENT_A, S_OFF), /not available/);
  refused(await attempt(CLIENT_A, S_OLD), /not available/);
  refused(await attempt("nonsense", S_A), /Choose a project or service/);
  refused(await add(me, { ...input(internal, S_INTERNAL, "07:00", "08:00"), serviceId: undefined, taskId: TASK }), /Choose a project or service/);
  await server.database.exec(`update organisations set is_active = false where id = '${CLIENT_B}'`);
  refused(await attempt(CLIENT_B, S_B), /not available/);
  await server.database.exec(`update organisations set is_active = true where id = '${CLIENT_B}'`);
});

test("dates, times, location and links are checked on the server", async () => {
  const bad = async (extra: Record<string, unknown>, pattern: RegExp) => refused(await add(me, input(internal, S_INTERNAL, "07:00", "08:00", extra)), pattern);
  const tomorrow = getZonedDateKey(new Date(Date.now() + 86_400_000));
  await bad({ startAt: at("09:00", tomorrow), endAt: at("10:00", tomorrow) }, /future/);
  await bad({ endAt: at("07:00") }, /after the start/);
  await bad({ startAt: "soon" }, /valid start and end/);
  await bad({ endAt: at("01:00", "2026-01-08") }, /same day/);
  await bad({ workLocation: "moon" }, /Office or Home/);
  await bad({ workLocation: "unknown" }, /Office or Home/);
  await bad({ evidenceLink: "javascript:alert(1)" }, /http/);
  refused(await add(actor(M_CHAIR, null, "chairman"), input(internal, S_INTERNAL, "07:00", "08:00")), /staff record/);
});

test("overlaps are allowed", async () => {
  ok(await add(me, input(internal, S_INTERNAL, "09:30", "10:30")));
});

test("an identical entry is refused, however it is typed", async () => {
  const first = input(CLIENT_A, S_A, "19:00", "20:00", { description: "Fixed the  printer" });
  ok(await add(me, first));
  for (const description of ["Fixed the  printer", " fixed THE printer ", "Fixed\nthe printer"]) {
    refused(await add(me, { ...first, id: id(n++), description }), /already recorded/);
  }
  ok(await add(me, { ...first, id: id(n++), description: "Fixed the scanner" }));
  ok(await add(me, { ...first, id: id(n++), serviceId: S_A2 }));
  ok(await add(me, { ...first, id: id(n++), endAt: at("20:30") }));
  ok(await add(other, { ...first, id: id(n++) }), );
});

test("simultaneous identical submissions store one entry", async () => {
  const value = input(CLIENT_A, S_A, "21:00", "22:00", { description: "Clicked many times" });
  const results = await Promise.all([0, 1, 2, 3, 4].map(() => add(me, { ...value, id: id(n++) })));
  assert.equal(results.filter((r) => r.ok).length, 1, JSON.stringify(results));
  assert.equal(await count("description = 'Clicked many times'"), 1);
  // The database refuses it even without the application's check.
  await assert.rejects(server.database.exec(`insert into time_entries (employee_id, entry_type, record_source, organisation_id, service_id, description, start_at, end_at, duration_minutes, normal_minutes, overtime_minutes, work_location, work_type)
    values ('${ME}', 'work', 'app', '${CLIENT_A}', '${S_A}', 'CLICKED   many times', '${at("21:00")}', '${at("22:00")}', 60, 0, 60, 'home', 'overtime')`), /time_entries_no_duplicate/);
});

test("a removed entry can be recorded again", async () => {
  const value = input(CLIENT_A, S_A, "22:00", "23:00", { description: "Removed then redone" });
  ok(await add(me, value));
  refused(await api.voidWorkEntryAction(other, value.id), /no longer exists/);
  ok(await api.voidWorkEntryAction(me, value.id));
  ok(await add(me, { ...value, id: id(n++) }));
});

test("editing changes the entry without converting or duplicating it", async () => {
  const value = input(CLIENT_A, S_A, "06:00", "07:00", { description: "Editable" });
  ok(await add(me, value));
  const twin = input(CLIENT_A, S_A, "05:00", "06:00", { description: "Editable" });
  ok(await add(me, twin));
  refused(await api.editWorkEntryAction(me, twin.id, { ...twin, startAt: value.startAt, endAt: value.endAt }), /already recorded/);
  refused(await api.editWorkEntryAction(other, value.id, value as never), /no longer exists/);
  refused(await api.editWorkEntryAction(me, value.id, { ...value, description: "  " }), /Describe/);
  ok(await api.editWorkEntryAction(me, value.id, { ...value, organisationId: internal, serviceId: S_INTERNAL, description: "Moved to internal" }));
  const saved = await row(value.id);
  assert.deepEqual([saved.organisation_id, saved.service_id, saved.record_source, saved.revision_count], [internal, S_INTERNAL, "app", 1]);
});

test("an entry whose service is no longer available can be corrected but not stretched", async () => {
  const value = input(CLIENT_B, S_B, "04:00", "05:00", { description: "Before the client was switched off" });
  ok(await add(me, value));
  await server.database.exec(`update organisations set is_active = false where id = '${CLIENT_B}'`);
  refused(await add(me, input(CLIENT_B, S_B, "03:00", "04:00")), /not available/);
  refused(await api.editWorkEntryAction(me, value.id, { ...value, endAt: at("06:00") }), /date and time/);
  ok(await api.editWorkEntryAction(me, value.id, { ...value, description: "Spelling corrected" }));
  assert.equal((await row(value.id)).description, "Spelling corrected");
  refused(await api.editWorkEntryAction(me, value.id, { ...value, serviceId: S_OLD, organisationId: CLIENT_A }), /not available/);
  await server.database.exec(`update organisations set is_active = true where id = '${CLIENT_B}'`);
});

test("editing old records keeps their classification, gaps and stored hours", async () => {
  const rebuilt = id(60);
  const same = { description: "", startAt: at("09:00", "2026-01-05"), endAt: at("10:00", "2026-01-05"), workLocation: "unknown" as const };
  ok(await api.editWorkEntryAction(me, rebuilt, { ...same, organisationId: internal, serviceId: S_INTERNAL, evidenceLink: "https://example.test/proof" }));
  const saved = await row(rebuilt);
  assert.deepEqual([saved.record_source, saved.task_id, saved.subtask_id, saved.organisation_id, saved.service_id], ["legacy_rebuilt", TASK, SUBTASK, null, null]);
  // Times were not changed, so the recorded split stays even though it disagrees with the schedule.
  assert.deepEqual([saved.normal_minutes, saved.overtime_minutes, saved.work_location, saved.description], [45, 15, "unknown", ""]);
  ok(await api.editWorkEntryAction(me, rebuilt, { ...same, workStatus: "done" }));
  assert.equal((await row(rebuilt)).work_status, null, "an older record is never given a status");

  refused(await api.editWorkEntryAction(me, rebuilt, { ...same, startAt: at("09:00", "2026-01-06"), endAt: at("10:00", "2026-01-06") }), /subtask/);
  const words = { description: "Same words", startAt: at("10:00", "2026-01-05"), endAt: at("11:00", "2026-01-05"), workLocation: "office" as const };
  refused(await api.editWorkEntryAction(me, id(61), { ...words, description: " " }), /Describe/);
  // One of an existing pair of duplicates can still be corrected.
  ok(await api.editWorkEntryAction(me, id(61), { ...words, workLocation: "home" }));
  await server.database.exec(`insert into time_entries (id, employee_id, entry_type, task_id, description, start_at, end_at, duration_minutes, normal_minutes, overtime_minutes, work_location, work_type)
    values ('${id(65)}', '${ME}', 'work', '${TASK}', 'Different words', '${words.startAt}', '${words.endAt}', 60, 60, 0, 'office', 'normal')`);
  refused(await api.editWorkEntryAction(me, id(65), words), /already recorded/);
});

test("a break records its minutes and never stands in the way of work", async () => {
  await server.database.exec(`insert into time_entries (employee_id, entry_type, start_at, end_at, duration_minutes) values ('${ME}', 'break', '${at("12:00")}', '${at("12:30")}', 30)`);
  const across = input(internal, S_INTERNAL, "12:15", "13:00");
  ok(await add(me, across));
  assert.equal((await row(across.id)).duration_minutes, 45, "the whole time is work");
  ok(await api.editWorkEntryAction(me, across.id, { ...across, startAt: at("12:10") }));
  assert.equal((await row(across.id)).duration_minutes, 50);

  // "Now" is faked as a working day so the break rules apply whenever the test runs.
  const now = new Date("2026-01-14T10:30:00+01:00");
  const running = input(internal, S_INTERNAL, "10:00", "11:00", { startAt: at("10:00", "2026-01-14"), endAt: at("11:00", "2026-01-14"), description: "In progress" });
  const later = input(internal, S_INTERNAL, "15:00", "16:00", { startAt: at("15:00", "2026-01-14"), endAt: at("16:00", "2026-01-14"), description: "Later the same day" });
  ok(await add(other, { ...running, organisationId: internal }));
  ok(await add(other, { ...later, organisationId: internal }));
  ok(await api.startBreakAction(other, { id: id(n++) }, now));
  assert.equal((await row(running.id)).duration_minutes, 60, "recorded work is left as it was");
  assert.equal((await row(running.id)).revision_count, 0);
  ok(await add(other, { ...input(internal, S_INTERNAL, "10:30", "11:30", { startAt: at("10:30", "2026-01-14"), endAt: at("11:30", "2026-01-14"), description: "During the break" }) }));
  refused(await api.startBreakAction(other, { id: id(n++) }, now), /already running/);
});

test("staff see what they may report against, following administration", async () => {
  const options = async () => (await api.loadWorkLogDb({ employeeId: ME })).reporting!;
  let list = await options();
  assert.deepEqual(list.map((o) => o.name).slice(1), ["Client A", "Client B", "Not Mine"]);
  assert.equal(list[0].isInternal, true);
  assert.deepEqual(list[1].services.map((s) => s.name), ["IT Support", "Rollout"], "no inactive or archived services");

  const created = (await api.createService(admin, { organisationId: CLIENT_A, name: "New Service", serviceType: "service" })) as { id: string };
  assert.ok((await options())[1].services.some((s) => s.id === created.id));
  ok(await api.setServiceStatus(admin, { serviceId: created.id, status: "archived" }));
  assert.ok(!(await options())[1].services.some((s) => s.id === created.id));
  const empty = (await api.createClientOrganisation(admin, { name: "Client Empty" })) as { id: string };
  ok(await api.setClientAccess(admin, { employeeId: ME, organisationId: empty.id, allowed: true }));
  assert.deepEqual((await options()).find((o) => o.id === empty.id)!.services, []);
  ok(await api.setOrganisationStatus(admin, { organisationId: empty.id, status: "inactive" }));
  assert.ok(!(await options()).some((o) => o.id === empty.id));
  list = await options();
  assert.ok(list.some((o) => o.name === "Not Mine"), "a client nobody was assigned is still offered");
});

test("old and new records load together, with their own labels and no demo records", async () => {
  ok(await api.setServiceStatus(admin, { serviceId: S_A2, status: "archived" }));
  const mine = await api.loadWorkLogDb({ employeeId: ME });
  const rollout = mine.entries.find((e) => e.serviceId === S_A2 && e.startAt === new Date(at("11:00")).toISOString())!;
  assert.deepEqual([rollout.organisationName, rollout.serviceName, rollout.serviceType], ["Client A", "Rollout", "project"]);
  const old = mine.entries.find((e) => e.id === id(60))!;
  assert.deepEqual([old.recordSource, old.taskId, old.subtaskId, old.organisationId, old.serviceName], ["legacy_rebuilt", TASK, SUBTASK, undefined, undefined]);
  assert.ok(mine.tasks.some((t) => t.id === TASK) && mine.subtasks.some((s) => s.id === SUBTASK));
  assert.ok(mine.entries.some((e) => e.id === id(64) && e.clientSubcategoryId === SUBCATEGORY));
  for (const scope of [{ employeeId: ME }, {}]) assert.ok(!(await api.loadWorkLogDb(scope)).entries.some((e) => e.id === id(63)), "demo records are never shown");
  assert.equal(await count(`id = '${id(63)}' and voided_at is null`), 1, "and are kept");
  refused(await api.voidWorkEntryAction(me, id(63)), /no longer exists/);
  assert.ok(!mine.entries.some((e) => e.employeeId !== ME));
});

test("exports and filters show old and new records together, with accurate totals", async () => {
  const db = await api.loadWorkLogDb({ employeeId: ME });
  const range = { fromKey: "2026-01-05", toKey: DAY, employeeId: ME };
  const workbook = await buildWorkLogWorkbook(db, range);
  const table = (name: string) => {
    const sheet = workbook.getWorksheet(name)!;
    const headers = (sheet.getRow(1).values as string[]).slice(1);
    const list: Record<string, unknown>[] = [];
    sheet.eachRow((line, n) => {
      if (n > 1) list.push(Object.fromEntries(headers.map((h, i) => [h, (line.values as unknown[])[i + 1]])));
    });
    return list;
  };
  const log = table("Work Log");
  const shown = db.entries.filter((e) => e.startAt >= "2026-01-04T23:00" && e.startAt < "2026-01-07T23:00");
  assert.equal(log.length, shown.length);
  assert.ok(log.some((r) => r["Client"] === "Client A" && r["Project"] === "IT Support"));
  assert.ok(log.some((r) => !r["Client"] && r["Project"] === "Application Development"), "internal work names no client");
  assert.ok(log.some((r) => r["Project"] === "Old internal task"));
  assert.ok(log.some((r) => r["Subcategory"] === "Hardware"));
  assert.ok(!log.some((r) => r["Work performed"] === "Made by the demo script"));

  const stored = await one<{ minutes: number }>(`select sum(duration_minutes)::int minutes from time_entries
    where employee_id = '${ME}' and entry_type = 'work' and voided_at is null and record_source <> 'demo' and start_at >= '2026-01-05 00:00+01' and start_at < '2026-01-08 00:00+01'`);
  const [summary] = table("Employee Summary");
  assert.equal(summary["Total logged (h)"], Math.round((stored.minutes / 60) * 100) / 100);
  assert.ok(Number(summary["Time covered (h)"]) < Number(summary["Total logged (h)"]), "the day has overlaps");
  assert.equal(Math.round((Number(summary["Time covered (h)"]) + Number(summary["Overlap (h)"])) * 100), Math.round(Number(summary["Total logged (h)"]) * 100));

  const everyone = await api.loadWorkLogDb();
  const forClient = filterEntries(everyone, { ...range, employeeId: "all", organisationId: CLIENT_B });
  assert.ok(forClient.length && forClient.every((e) => e.recordSource !== "app" || e.organisationId === CLIENT_B));

  // Client access is a grant, not the old assignment field: the summary still names who did the work.
  const unassigned = { ...everyone, employees: everyone.employees.map((e) => ({ ...e, clientOrganisationId: undefined })) };
  const clientBook = await buildWorkLogWorkbook(unassigned, { ...range, employeeId: "all", organisationId: CLIENT_B });
  const named = clientBook.getWorksheet("Employee Summary")!.getColumn(1).values.slice(2);
  const worked = new Set(forClient.map((e) => everyone.employees.find((p) => p.id === e.employeeId)!.name));
  assert.deepEqual(new Set(named), worked);
});

test("history nobody edited is exactly as it was", async () => {
  assert.equal(await historyNobodyEdits(), untouchedHistory);
});
