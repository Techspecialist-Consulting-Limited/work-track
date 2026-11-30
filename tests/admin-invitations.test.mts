// Invitations and first-time registration with departments and client access,
// run against the real server code and a temporary in-memory Postgres.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./support/server";
import type * as Actions from "../src/lib/db/worklog-actions";
import type { completeSignIn } from "../src/lib/auth/complete-sign-in";
import type { WorkTrackMembership } from "../src/lib/auth/authorize";

process.env.AUTH_SECRET ??= "synthetic-test-secret";
process.env.WORKTRACK_ENV = "test";

type Modules = typeof Actions & { completeSignIn: typeof completeSignIn };
let server: Awaited<ReturnType<typeof startServer<Modules>>>;
let api: Modules;
let internal = "";
let defaultTeam = "";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ADMIN = id(1), M_ADMIN = id(11), CLIENT_A = id(21), CLIENT_B = id(22), CLOSED = id(23), DEPARTMENT = id(31), OLD_DEPARTMENT = id(32);
const admin: WorkTrackMembership = { membershipId: M_ADMIN, employeeId: ADMIN, isConfigAdmin: true, role: "hr", activeTeamId: null, employee: null, user: { id: "u" } };

const rows = async <T = Record<string, unknown>,>(text: string) => (await server.database.query<T>(text)).rows;
const one = async <T = Record<string, unknown>,>(text: string) => (await rows<T>(text))[0];
const byEmail = (email: string) => one(`select * from worktrack_invitations where email = '${email}'`);
const personOf = (oid: string) => one(`select e.*, m.role::text as role, m.is_active as member_active, m.is_config_admin, m.active_team_id
  from worktrack_memberships m join employees e on e.id = m.employee_id where m.microsoft_object_id = '${oid}'`);
const grantsOf = async (employeeId: unknown) =>
  (await rows<{ organisation_id: string }>(`select organisation_id from employee_organisations where employee_id = '${employeeId}' and revoked_at is null order by 1`)).map((r) => r.organisation_id);

const invite = (n: number, email: string, extra: Record<string, unknown> = {}) =>
  api.createEmployeeInvitationAction(admin, { id: id(n), email, role: "staff", ...extra });

before(async () => {
  server = await startServer<Modules>("invitations", `export * from "./src/lib/db/worklog-actions"; export { completeSignIn } from "./src/lib/auth/complete-sign-in";`);
  api = server.modules;
  internal = (await one<{ id: string }>("select id from organisations where kind = 'employer'")).id;
  defaultTeam = (await one<{ id: string }>("select id from teams where is_default"))?.id ?? "";
  await server.database.exec(`
    update organisations set is_internal = true where id = '${internal}';
    insert into organisations (id, name, kind, is_active) values ('${CLIENT_A}', 'Client A', 'client', true), ('${CLIENT_B}', 'Client B', 'client', true), ('${CLOSED}', 'Closed', 'client', false);
    insert into employees (id, full_name, job_title) values ('${ADMIN}', 'Admin', 'Lead');
    insert into worktrack_memberships (id, employee_id, role, microsoft_tenant_id, microsoft_object_id, is_config_admin) values ('${M_ADMIN}', '${ADMIN}', 'hr', 't', 'admin', true);
    insert into departments (id, name, is_active) values ('${DEPARTMENT}', 'Engineering', true), ('${OLD_DEPARTMENT}', 'Old', false);
  `);
  if (!defaultTeam) {
    defaultTeam = id(41);
    await server.database.exec(`insert into teams (id, name, is_default, created_by_membership_id) values ('${defaultTeam}', 'General', true, '${M_ADMIN}')`);
  }
});

after(async () => {
  await server.database.close();
});

test("an invitation records a department and client access, not a work arrangement", async () => {
  const result = await invite(100, "New.Person@Example.test", { departmentId: DEPARTMENT, clientOrganisationIds: [CLIENT_A, CLIENT_B, CLIENT_A] });
  assert.equal(result.ok, true, JSON.stringify(result));
  const row = await byEmail("new.person@example.test");
  assert.equal(row.department_id, DEPARTMENT);
  assert.equal(row.employer_organisation_id, internal);
  assert.equal(row.work_arrangement, null);
  assert.equal(row.client_organisation_id, null);
  assert.equal(row.team_id, null);
  assert.equal((await rows(`select 1 from invitation_organisations where invitation_id = '${row.id}'`)).length, 2);
});

test("inviting the same person again updates that invitation", async () => {
  const again = await invite(101, "new.person@example.test", { clientOrganisationIds: [CLIENT_B] });
  assert.equal(again.ok, true);
  assert.equal((again as { inviteId: string }).inviteId, id(100), "the existing invitation is returned");
  assert.equal((await rows("select 1 from worktrack_invitations")).length, 1);
  assert.deepEqual((await rows<{ organisation_id: string }>(`select organisation_id from invitation_organisations`)).map((r) => r.organisation_id), [CLIENT_B]);
  assert.equal((await byEmail("new.person@example.test")).department_id, null);
});

test("invitations refuse what cannot be granted", async () => {
  const refused = async (extra: Record<string, unknown>, pattern: RegExp, actor = admin) => {
    const result = await api.createEmployeeInvitationAction(actor, { id: id(110), email: "x@example.test", role: "staff", ...extra });
    assert.equal(result.ok, false, JSON.stringify(extra));
    assert.match((result as { message: string }).message, pattern);
  };
  await refused({ clientOrganisationIds: [CLOSED] }, /active client/);
  await refused({ clientOrganisationIds: [internal] }, /active client/);
  await refused({ clientOrganisationIds: ["nonsense"] }, /active client/);
  await refused({ departmentId: OLD_DEPARTMENT }, /active department/);
  await refused({ role: "chairman" }, /Staff or HR/);
  await refused({}, /administrator|admin/i, { ...admin, isConfigAdmin: false });
  assert.equal((await rows("select 1 from worktrack_invitations where email = 'x@example.test'")).length, 0);
});

test("accepting gives exactly the role, department and client access invited", async () => {
  const result = (await invite(120, "client.officer@example.test", { departmentId: DEPARTMENT, clientOrganisationIds: [CLIENT_A] })) as { inviteToken: string };
  const accepted = await api.acceptEmployeeInvitation({ oid: "officer-0001", tid: "t", email: "client.officer@example.test", name: "Client Officer" }, result.inviteToken);
  assert.deepEqual(accepted, { ok: true, role: "staff" });
  const person = await personOf("officer-0001");
  assert.equal(person.role, "staff");
  assert.equal(person.is_config_admin, false);
  assert.equal(person.department_id, DEPARTMENT);
  assert.equal(person.employer_organisation_id, internal);
  assert.deepEqual(await grantsOf(person.id), [CLIENT_A]);
  assert.equal(person.client_organisation_id, null, "access is held as a grant, not an assignment");
});

test("accepting never rewrites an existing person's employer, and only adds access", async () => {
  await server.database.exec(`
    insert into organisations (id, name, kind) values ('${id(24)}', 'Other employer', 'employer');
    insert into employees (id, employee_code, full_name, job_title, employer_organisation_id) values ('${id(2)}', 'emp-existing', 'Existing Person', 'Engineer', '${id(24)}');
    insert into worktrack_memberships (employee_id, role, microsoft_tenant_id, microsoft_object_id) values ('${id(2)}', 'staff', 't', 'existing');
    insert into employee_organisations (employee_id, organisation_id) values ('${id(2)}', '${CLIENT_A}');
    insert into tasks (employee_id, title) values ('${id(2)}', 'Internal task');
  `);
  const result = (await invite(130, "existing@example.test", { role: "hr", clientOrganisationIds: [CLIENT_B] })) as { inviteToken: string };
  const accepted = await api.acceptEmployeeInvitation({ oid: "existing", tid: "t", email: "existing@example.test" }, result.inviteToken);
  assert.deepEqual(accepted, { ok: true, role: "hr" });
  const person = await one(`select * from employees where id = '${id(2)}'`);
  assert.equal(person.employer_organisation_id, id(24));
  assert.equal(person.work_arrangement, "in_house", "an existing profile is not rewritten");
  assert.deepEqual(await grantsOf(id(2)), [CLIENT_A, CLIENT_B]);
});

test("an invitation created before this change is still honoured", async () => {
  const { createHash } = await import("node:crypto");
  const token = "legacy-token";
  await server.database.exec(`insert into worktrack_invitations (email, role, token_hash, expires_at, employer_organisation_id, work_arrangement, client_organisation_id, team_id)
    values ('legacy@example.test', 'staff', '${createHash("sha256").update(token).digest("hex")}', now() + interval '1 day', '${internal}', 'client_site', '${CLIENT_A}', '${defaultTeam}')`);
  assert.equal((await api.acceptEmployeeInvitation({ oid: "legacy-0001", tid: "t", email: "legacy@example.test" }, token)).ok, true);
  const person = await personOf("legacy-0001");
  assert.deepEqual(await grantsOf(person.id), [CLIENT_A]);
  assert.equal(person.client_organisation_id, null);
});

test("registering yourself gives Staff only: no client access, department or administrator", async () => {
  assert.deepEqual(await api.completeSignIn({ identity: { oid: "self-0001", tid: "t", email: "self@example.test" }, preferences: ["hr"] }), { kind: "onboarding" });
  // Older clients may still send an arrangement and client. They are ignored.
  const result = await api.completeStaffOnboarding({ oid: "self-0001", tid: "t", name: "Self Starter" },
    { jobTitle: "Associate", workArrangement: "client_site", clientOrganisationId: CLIENT_A } as never);
  assert.deepEqual(result, { ok: true });
  const person = await personOf("self-0001");
  assert.equal(person.role, "staff");
  assert.equal(person.job_title, "Associate");
  assert.equal(person.work_arrangement, "in_house");
  assert.equal(person.client_organisation_id, null);
  assert.equal(person.department_id, null);
  assert.equal(person.employer_organisation_id, internal);
  assert.equal(person.active_team_id, null);
  assert.deepEqual(await grantsOf(person.id), []);
  assert.deepEqual(await api.completeStaffOnboarding({ oid: "self-0001", tid: "t" }, {}), { ok: true });
  assert.equal((await rows("select 1 from worktrack_memberships where microsoft_object_id = 'self-0001'")).length, 1);
});

test("staff cannot set their own department", async () => {
  const person = await personOf("self-0001");
  const staff: WorkTrackMembership = { ...admin, membershipId: M_ADMIN, role: "staff", isConfigAdmin: false, employeeId: String(person.id) };
  const result = await api.updateProfileAction(staff, { jobTitle: "Engineer", department: "Chosen by me" } as never);
  assert.equal(result.ok, true);
  const after = await personOf("self-0001");
  assert.equal(after.job_title, "Engineer");
  assert.equal(after.department, "");
  assert.equal(after.department_id, null);
});
