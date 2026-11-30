// What the browser is sent: a person's own screen carries nothing about others, and only the
// browser store's own first load counts as a load.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./support/server";
import type { snapshotFor } from "../src/lib/db/worklog-actions";
import type { WorkTrackMembership } from "../src/lib/auth/authorize";

type Modules = { snapshotFor: typeof snapshotFor };
let server: Awaited<ReturnType<typeof startServer<Modules>>>;

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ME = id(1), OTHER = id(2);
const M_ME = id(11), M_OTHER = id(12), M_CHAIR = id(13);
const MINE = id(21), PAST = id(22), THEIRS = id(23);
const SERVICE = id(31), PAST_SERVICE = id(32), THEIR_SERVICE = id(33);

const actor = (membershipId: string, employeeId: string | null, role: WorkTrackMembership["role"], isConfigAdmin = false): WorkTrackMembership =>
  ({ membershipId, employeeId, isConfigAdmin, role, activeTeamId: null, employee: null, user: { id: "u" } });

before(async () => {
  server = await startServer<Modules>("snapshot", `export { snapshotFor } from "./src/lib/db/worklog-actions";`);
  const internal = (await server.database.query<{ id: string }>("select id from organisations where kind = 'employer'")).rows[0].id;
  await server.database.exec(`
    update organisations set is_internal = true, description = 'Internal note' where id = '${internal}';
    insert into organisations (id, name, kind, description) values
      ('${MINE}', 'My Client', 'client', 'Contract note A'), ('${PAST}', 'Past Client', 'client', 'Contract note B'), ('${THEIRS}', 'Hidden Client', 'client', 'Contract note C');
    insert into employees (id, full_name, job_title) values ('${ME}', 'Me', 'Engineer'), ('${OTHER}', 'Somebody Else', 'Engineer');
    insert into worktrack_memberships (id, employee_id, role, microsoft_tenant_id, microsoft_object_id, is_config_admin) values
      ('${M_ME}', '${ME}', 'staff', 't', 'me', true), ('${M_OTHER}', '${OTHER}', 'staff', 't', 'other', false), ('${M_CHAIR}', null, 'chairman', 't', 'chair', false);
    insert into employee_organisations (employee_id, organisation_id) values ('${ME}', '${MINE}'), ('${OTHER}', '${THEIRS}');
    insert into organisation_services (id, organisation_id, name, service_type, created_by_membership_id) values
      ('${SERVICE}', '${MINE}', 'Support', 'service', '${M_ME}'), ('${PAST_SERVICE}', '${PAST}', 'Support', 'service', '${M_ME}'),
      ('${THEIR_SERVICE}', '${THEIRS}', 'Secret Project', 'project', '${M_ME}');
    insert into time_entries (employee_id, entry_type, record_source, organisation_id, service_id, description, start_at, end_at, duration_minutes, normal_minutes, overtime_minutes, work_location, work_type) values
      ('${ME}', 'work', 'app', '${PAST}', '${PAST_SERVICE}', 'My earlier work', '2026-01-07T09:00+01:00', '2026-01-07T10:00+01:00', 60, 60, 0, 'office', 'normal'),
      ('${OTHER}', 'work', 'app', '${THEIRS}', '${THEIR_SERVICE}', 'Their work', '2026-01-07T09:00+01:00', '2026-01-07T10:00+01:00', 60, 60, 0, 'office', 'normal');
  `);
});

after(async () => {
  await server.database.close();
});

test("a person is sent every client's name and services, without notes or other people's records", async () => {
  const db = await server.modules.snapshotFor(actor(M_ME, ME, "staff"), "me");
  const names = db.organisations.map((o) => o.name);
  assert.ok(names.includes("My Client"), "a current client");
  assert.ok(names.includes("Past Client"), "a client their records refer to");
  assert.ok(names.includes("Hidden Client"), "every client is offered to every staff member");
  assert.ok(db.reporting!.some((o) => o.name === "Hidden Client" && o.services.some((s) => s.name === "Secret Project")));
  assert.ok(db.organisations.every((o) => o.description === undefined));
  assert.ok(!/Contract note|Internal note|Somebody Else|Their work/.test(JSON.stringify(db)));
});

test("administrator rights alone give nobody else's records, whatever scope is asked for", async () => {
  for (const scope of ["config", "team", "me", undefined]) {
    const db = await server.modules.snapshotFor(actor(M_ME, ME, "staff", true), scope);
    assert.deepEqual([...new Set(db.entries.map((e) => e.employeeId))], [ME], String(scope));
    assert.deepEqual(db.employees.map((e) => e.id), [ME], String(scope));
  }
});

test("management still receives every client and record", async () => {
  const db = await server.modules.snapshotFor(actor(M_CHAIR, null, "chairman"), "team");
  assert.equal(db.entries.length, 2);
  assert.ok(db.organisations.some((o) => o.name === "Hidden Client" && o.description === "Contract note C"));
});

test("a change made before the work log has loaded does not stand in for loading it", async () => {
  const realFetch = globalThis.fetch;
  const asked: string[] = [];
  const empty = { version: 2, employees: [], entries: [], breaks: [] };
  Object.assign(globalThis, { window: { location: { pathname: "/login" } } });
  globalThis.fetch = (async (url: string) => {
    asked.push(String(url));
    return Response.json(String(url).includes("/state") ? { db: empty, employeeId: ME, role: "staff" } : { ok: true, db: empty });
  }) as typeof fetch;
  try {
    const store = await import("../src/lib/worklog/repository");
    assert.equal((await store.saveProfile({ jobTitle: "Lead" })).ok, true);
    // Opening the work log now must still read the session's own details.
    const unsubscribe = store.subscribeToDatabase(() => {});
    await new Promise((resolve) => setTimeout(resolve, 50));
    unsubscribe();
    assert.ok(asked.some((url) => url.includes("/api/worklog/state?scope=me")), asked.join());
    assert.equal(store.getSessionEmployeeId(), ME);
  } finally {
    globalThis.fetch = realFetch;
    delete (globalThis as { window?: unknown }).window;
  }
});
