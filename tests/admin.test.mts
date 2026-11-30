// Administration rules, run against the real server code and a temporary in-memory Postgres.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./support/server";
import type * as Admin from "../src/lib/db/admin-actions";
import type { loadAdminDirectory } from "../src/lib/db/admin-directory";
import type { WorkTrackMembership } from "../src/lib/auth/authorize";
import { originalValuesChecksum } from "../scripts/transition/classify-core.mjs";
import { adapter } from "../scripts/safety/verify.mjs";

type Modules = typeof Admin & { loadAdminDirectory: typeof loadAdminDirectory };
let server: Awaited<ReturnType<typeof startServer<Modules>>>;
let api: Modules;
let internal = "";
let history = "";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
// People
const ADMIN = id(1), SECOND = id(2), STAFF = id(3), NEWCOMER = id(4), NO_SIGN_IN = id(5), UNUSED = id(6);
// Memberships
const M_ADMIN = id(11), M_SECOND = id(12), M_STAFF = id(13), M_NEWCOMER = id(14), M_CHAIR = id(15), M_UNUSED = id(16);

const actor = (membershipId: string, employeeId: string | null, isConfigAdmin = true): WorkTrackMembership => ({
  membershipId, employeeId, isConfigAdmin, role: "hr", activeTeamId: null, employee: null, user: { id: "u" },
});
const admin = actor(M_ADMIN, ADMIN);

const rows = async <T = Record<string, unknown>,>(text: string) => (await server.database.query<T>(text)).rows;
const one = async <T = Record<string, unknown>,>(text: string) => (await rows<T>(text))[0];
const ok = (result: Admin.AdminResult) => {
  assert.equal(result.ok, true, JSON.stringify(result));
  return result as Extract<Admin.AdminResult, { ok: true }>;
};
const refused = (result: Admin.AdminResult, pattern: RegExp) => {
  assert.equal(result.ok, false, "expected a refusal");
  assert.match((result as { message: string }).message, pattern);
};
const roles = async (employeeId: string) =>
  rows(`select m.role::text, m.is_active, m.is_config_admin from worktrack_memberships m
        join worktrack_memberships mine on mine.microsoft_object_id = m.microsoft_object_id and mine.employee_id = '${employeeId}'
        group by m.id order by m.role::text`);
const person = async (employeeId: string) =>
  one(`select is_active, work_arrangement, client_organisation_id, department_id from employees where id = '${employeeId}'`);

before(async () => {
  server = await startServer<Modules>("admin", `export * from "./src/lib/db/admin-actions"; export { loadAdminDirectory } from "./src/lib/db/admin-directory";`);
  api = server.modules;
  internal = (await one<{ id: string }>("select id from organisations where kind = 'employer'")).id;
  await server.database.exec(`
    update organisations set is_internal = true where id = '${internal}';
    insert into employees (id, full_name, job_title) values
      ('${ADMIN}', 'Admin Person', 'Lead'), ('${SECOND}', 'Second Admin', 'Lead'), ('${STAFF}', 'Staff Person', 'Engineer'),
      ('${NEWCOMER}', 'New Person', 'Associate'), ('${NO_SIGN_IN}', 'No Sign In', 'Associate'), ('${UNUSED}', 'Unused Person', 'Associate');
    insert into worktrack_memberships (id, employee_id, role, microsoft_tenant_id, microsoft_object_id, is_config_admin) values
      ('${M_ADMIN}', '${ADMIN}', 'hr', 't', 'admin', true), ('${M_SECOND}', '${SECOND}', 'hr', 't', 'second', true),
      ('${M_STAFF}', '${STAFF}', 'staff', 't', 'staff', false), ('${M_NEWCOMER}', '${NEWCOMER}', 'staff', 't', 'new', false),
      ('${M_CHAIR}', null, 'chairman', 't', 'chair', false), ('${M_UNUSED}', '${UNUSED}', 'staff', 't', 'unused', false);
    insert into tasks (id, employee_id, title) values ('${id(40)}', '${STAFF}', 'Old task');
    insert into worktrack_owner (membership_id) values ('${M_ADMIN}');
    insert into time_entries (id, employee_id, entry_type, task_id, description, start_at, end_at, duration_minutes, normal_minutes, overtime_minutes, work_location, work_type)
      values ('${id(50)}', '${STAFF}', 'work', '${id(40)}', 'History', '2026-01-05 09:00+01', '2026-01-05 10:00+01', 60, 60, 0, 'office', 'normal');
    insert into teams (id, name, is_default, created_by_membership_id) values ('${id(60)}', 'Default team', true, '${M_ADMIN}') on conflict do nothing;
  `);
  history = await server.database.transaction((tx) => originalValuesChecksum(adapter(tx)));
});

after(async () => {
  await server.database.close();
});

test("only a current administrator can change anything", async () => {
  const outsider = actor(M_STAFF, STAFF, true); // claims the flag; the database says otherwise
  const attempts: Array<[string, Promise<Admin.AdminResult>]> = [
    ["organisation", api.createClientOrganisation(outsider, { name: "Sneaky" })],
    ["organisation edit", api.updateOrganisation(outsider, { organisationId: internal, name: "Sneaky" })],
    ["organisation status", api.setOrganisationStatus(outsider, { organisationId: internal, status: "inactive" })],
    ["service", api.createService(outsider, { organisationId: internal, name: "Sneaky", serviceType: "service" })],
    ["department", api.createDepartment(outsider, { name: "Sneaky" })],
    ["assignment", api.setPersonDepartment(outsider, { employeeId: NEWCOMER, departmentId: null })],
    ["client access", api.setClientAccess(outsider, { employeeId: NEWCOMER, organisationId: internal, allowed: true })],
    ["roles", api.setAccountAccess(outsider, { membershipId: M_NEWCOMER, roles: ["hr"], administrator: true })],
    ["status", api.setPersonActive(outsider, { employeeId: NEWCOMER, isActive: false })],
    ["removal", api.removeUnusedPerson(outsider, { employeeId: UNUSED })],
  ];
  for (const [name, attempt] of attempts) assert.deepEqual(await attempt, { ok: false, message: "Administrator access required." }, name);
  assert.equal(attempts.length, 10);
  assert.equal((await one("select count(*)::int n from audit_events")).n, 0);
  assert.equal((await one("select count(*)::int n from departments")).n, 0);
  refused(await api.runAdminAction(outsider, "createDepartment", { name: "Sneaky" }), /Administrator access required/);
  refused(await api.runAdminAction(admin, "dropEverything", {}), /Unknown action/);
  refused(await api.runAdminAction(admin, "setPersonActive", { employeeId: "not-an-id", isActive: false }), /not found/i);
});

test("client organisations are created, renamed, deactivated, archived and restored", async () => {
  const client = ok(await api.createClientOrganisation(admin, { name: "  Client   One " })).id!;
  assert.equal((await one(`select name from organisations where id = '${client}'`)).name, "Client One");
  refused(await api.createClientOrganisation(admin, { name: "client one" }), /already exists/);
  refused(await api.createClientOrganisation(admin, { name: " " }), /Enter a name/);
  ok(await api.updateOrganisation(admin, { organisationId: client, name: "Client Uno", description: "A client" }));
  for (const status of ["inactive", "archived", "inactive", "active"] as const) {
    ok(await api.setOrganisationStatus(admin, { organisationId: client, status }));
    const row = await one(`select is_active, archived_at from organisations where id = '${client}'`);
    assert.equal(row.is_active, status === "active");
    assert.equal(row.archived_at !== null, status === "archived");
  }
  refused(await api.setOrganisationStatus(admin, { organisationId: internal, status: "inactive" }), /internal/);
  refused(await api.setOrganisationStatus(admin, { organisationId: internal, status: "archived" }), /internal/);
  ok(await api.updateOrganisation(admin, { organisationId: internal, description: "Our own work" }));
});

test("projects and services are unique by name within one organisation", async () => {
  const a = ok(await api.createClientOrganisation(admin, { name: "Service Client A" })).id!;
  const b = ok(await api.createClientOrganisation(admin, { name: "Service Client B" })).id!;
  const first = ok(await api.createService(admin, { organisationId: a, name: "IT Support", serviceType: "service" })).id!;
  ok(await api.createService(admin, { organisationId: b, name: "IT Support", serviceType: "service" }));
  ok(await api.createService(admin, { organisationId: internal, name: "Application Development", serviceType: "project" }));
  refused(await api.createService(admin, { organisationId: a, name: "  it   SUPPORT ", serviceType: "project" }), /already/);
  refused(await api.createService(admin, { organisationId: a, name: "Other", serviceType: "category" as never }), /project or service/i);
  const second = ok(await api.createService(admin, { organisationId: a, name: "Migration", serviceType: "project" })).id!;
  refused(await api.updateService(admin, { serviceId: second, name: "IT Support" }), /already/);
  ok(await api.updateService(admin, { serviceId: second, name: "Cloud Migration", serviceType: "service" }));

  ok(await api.setServiceStatus(admin, { serviceId: first, status: "inactive" }));
  refused(await api.createService(admin, { organisationId: a, name: "IT Support", serviceType: "service" }), /already/);
  ok(await api.setServiceStatus(admin, { serviceId: first, status: "archived" }));
  const replacement = ok(await api.createService(admin, { organisationId: a, name: "IT Support", serviceType: "service" })).id!;
  refused(await api.setServiceStatus(admin, { serviceId: first, status: "inactive" }), /already/);
  ok(await api.setServiceStatus(admin, { serviceId: replacement, status: "archived" }));
  ok(await api.setServiceStatus(admin, { serviceId: first, status: "active" }));

  ok(await api.setOrganisationStatus(admin, { organisationId: a, status: "archived" }));
  refused(await api.createService(admin, { organisationId: a, name: "Late", serviceType: "service" }), /archived/);
  // Archiving keeps the services themselves for history.
  assert.equal((await one(`select count(*)::int n from organisation_services where organisation_id = '${a}'`)).n, 3);
});

test("departments are managed and assigned without touching work records", async () => {
  const engineering = ok(await api.createDepartment(admin, { name: "Engineering" })).id!;
  refused(await api.createDepartment(admin, { name: " engineering " }), /already exists/);
  ok(await api.setPersonDepartment(admin, { employeeId: STAFF, departmentId: engineering }));
  assert.equal((await person(STAFF)).department_id, engineering);
  ok(await api.updateDepartment(admin, { departmentId: engineering, name: "Software Engineering" }));
  ok(await api.setDepartmentActive(admin, { departmentId: engineering, isActive: false }));
  refused(await api.setPersonDepartment(admin, { employeeId: NEWCOMER, departmentId: engineering }), /inactive/);
  assert.equal((await person(STAFF)).department_id, engineering, "existing members stay");
  ok(await api.setPersonDepartment(admin, { employeeId: STAFF, departmentId: null }));
  assert.equal((await one(`select department_id from time_entries where id = '${id(50)}'`)).department_id, null);
});

test("client access is granted and revoked, never deleted", async () => {
  const client = ok(await api.createClientOrganisation(admin, { name: "Access Client" })).id!;
  const open = () => one(`select count(*)::int n from employee_organisations where employee_id = '${NEWCOMER}' and revoked_at is null`);
  ok(await api.setClientAccess(admin, { employeeId: NEWCOMER, organisationId: client, allowed: true }));
  ok(await api.setClientAccess(admin, { employeeId: NEWCOMER, organisationId: client, allowed: true }));
  assert.equal((await open()).n, 1);
  ok(await api.setClientAccess(admin, { employeeId: NEWCOMER, organisationId: client, allowed: false }));
  assert.equal((await open()).n, 0);
  assert.equal((await one(`select count(*)::int n from employee_organisations where employee_id = '${NEWCOMER}'`)).n, 1);
  // Access is the grant alone: the old assignment fields are never rewritten.
  assert.deepEqual([(await person(NEWCOMER)).work_arrangement, (await person(NEWCOMER)).client_organisation_id], ["in_house", null]);
  ok(await api.setClientAccess(admin, { employeeId: STAFF, organisationId: client, allowed: true }));

  refused(await api.setClientAccess(admin, { employeeId: STAFF, organisationId: internal, allowed: true }), /client/);
  ok(await api.setOrganisationStatus(admin, { organisationId: client, status: "inactive" }));
  refused(await api.setClientAccess(admin, { employeeId: NEWCOMER, organisationId: client, allowed: true }), /not active/);
  ok(await api.setClientAccess(admin, { employeeId: STAFF, organisationId: client, allowed: false }));
});

test("roles change only as asked, and never your own", async () => {
  ok(await api.setAccountAccess(admin, { membershipId: M_STAFF, roles: ["staff", "hr"], administrator: false }));
  assert.deepEqual(await roles(STAFF), [
    { role: "hr", is_active: true, is_config_admin: false },
    { role: "staff", is_active: true, is_config_admin: false },
  ]);
  assert.equal((await one(`select employee_id from worktrack_memberships where microsoft_object_id = 'staff' and role = 'hr'`)).employee_id, STAFF);
  ok(await api.setAccountAccess(admin, { membershipId: M_STAFF, roles: ["staff", "chairman"], administrator: true }));
  assert.deepEqual(await roles(STAFF), [
    { role: "chairman", is_active: true, is_config_admin: true },
    { role: "hr", is_active: false, is_config_admin: false },
    { role: "staff", is_active: true, is_config_admin: true },
  ]);
  ok(await api.setAccountAccess(admin, { membershipId: M_STAFF, roles: ["staff"], administrator: false }));

  refused(await api.setAccountAccess(admin, { membershipId: M_ADMIN, roles: ["hr", "staff"], administrator: true }), /your own/);
  refused(await api.setAccountAccess(admin, { membershipId: M_STAFF, roles: [], administrator: false }), /at least one role/i);
  refused(await api.setAccountAccess(admin, { membershipId: M_CHAIR, roles: ["chairman", "staff"], administrator: false }), /employee/);
  refused(await api.setAccountAccess(admin, { membershipId: M_STAFF, roles: ["owner"] as never, administrator: false }), /role/i);
  ok(await api.setAccountAccess(admin, { membershipId: M_CHAIR, roles: ["chairman"], administrator: false }));
});

test("the last administrator cannot be removed, even by two acting on each other", async () => {
  const second = actor(M_SECOND, SECOND);
  ok(await api.setAccountAccess(admin, { membershipId: M_SECOND, roles: ["hr"], administrator: false }));
  refused(await api.setAccountAccess(second, { membershipId: M_ADMIN, roles: ["hr"], administrator: false }), /Administrator access required/);
  refused(await api.setPersonActive(second, { employeeId: ADMIN, isActive: false }), /Administrator access required/);
  assert.ok((await one("select count(*)::int n from worktrack_memberships where is_config_admin and is_active")).n);
  ok(await api.setAccountAccess(admin, { membershipId: M_SECOND, roles: ["hr"], administrator: true }));
});

test("reactivating restores only what deactivation switched off", async () => {
  ok(await api.setAccountAccess(admin, { membershipId: M_STAFF, roles: ["staff", "hr"], administrator: false }));
  ok(await api.setAccountAccess(admin, { membershipId: M_STAFF, roles: ["staff", "chairman"], administrator: false })); // HR removed on purpose
  ok(await api.setPersonActive(admin, { employeeId: STAFF, isActive: false }));
  assert.equal((await person(STAFF)).is_active, false);
  assert.ok((await roles(STAFF)).every((r) => !r.is_active), "every role of the account, including chairman");
  ok(await api.setPersonActive(admin, { employeeId: STAFF, isActive: false })); // repeating loses nothing
  ok(await api.setPersonActive(admin, { employeeId: STAFF, isActive: true }));
  assert.deepEqual((await roles(STAFF)).filter((r) => r.is_active).map((r) => r.role), ["chairman", "staff"]);
  refused(await api.setPersonActive(admin, { employeeId: ADMIN, isActive: false }), /your own/);

  // Deactivated before this change: no record of what was on, so restore staff only.
  await server.database.exec(`update employees set is_active = false where id = '${STAFF}';
    update worktrack_memberships set is_active = false, suspended_at = null, is_config_admin = true where microsoft_object_id = 'staff'`);
  const restored = ok(await api.setPersonActive(admin, { employeeId: STAFF, isActive: true }));
  assert.match(restored.message ?? "", /Staff/);
  assert.deepEqual((await roles(STAFF)).filter((r) => r.is_active), [{ role: "staff", is_active: true, is_config_admin: false }]);

  ok(await api.setPersonActive(admin, { membershipId: M_CHAIR, isActive: false }));
  assert.equal((await one(`select is_active from worktrack_memberships where id = '${M_CHAIR}'`)).is_active, false);
  ok(await api.setPersonActive(admin, { membershipId: M_CHAIR, isActive: true }));
  assert.equal((await one(`select is_active from worktrack_memberships where id = '${M_CHAIR}'`)).is_active, true);
});

test("an old deactivation without a Staff role does not lock the account", async () => {
  await server.database.exec(`
    insert into employees (id, full_name, job_title, is_active) values ('${id(7)}', 'Old Manager', 'Lead', false);
    insert into worktrack_memberships (employee_id, role, microsoft_tenant_id, microsoft_object_id, is_active, is_config_admin) values
      ('${id(7)}', 'hr', 't', 'old-manager', false, true), ('${id(7)}', 'chairman', 't', 'old-manager', false, false)`);
  const result = ok(await api.setPersonActive(admin, { employeeId: id(7), isActive: true }));
  assert.match(result.message ?? "", /Choose their roles/);
  assert.equal((await person(id(7))).is_active, true);
  assert.ok((await roles(id(7))).every((r) => !r.is_active), "nothing elevated comes back by itself");
  const listed = (await api.loadAdminDirectory(admin.membershipId)).people.find((p) => p.employeeId === id(7))!;
  assert.deepEqual(listed.roles, []);
  ok(await api.setAccountAccess(admin, { membershipId: listed.membershipId!, roles: ["hr"], administrator: false }));
});

test("only a person with no records can be removed", async () => {
  refused(await api.removeUnusedPerson(admin, { employeeId: STAFF }), /has records/);
  refused(await api.removeUnusedPerson(admin, { employeeId: ADMIN }), /your own/);
  const client = ok(await api.createClientOrganisation(admin, { name: "Removal Client" })).id!;
  ok(await api.setClientAccess(admin, { employeeId: UNUSED, organisationId: client, allowed: true }));
  ok(await api.removeUnusedPerson(admin, { employeeId: UNUSED }));
  assert.equal((await one(`select count(*)::int n from employees where id = '${UNUSED}'`)).n, 0);
  assert.equal((await one(`select full_name from employees where id = '${STAFF}'`)).full_name, "Staff Person");
});

test("the directory shows what an administrator needs", async () => {
  const directory = await api.loadAdminDirectory(admin.membershipId);
  const byName = new Map(directory.people.map((p) => [p.name, p]));
  assert.equal(byName.get("Admin Person")!.isSelf, true);
  assert.equal(byName.get("Admin Person")!.administrator, true);
  assert.equal(byName.get("No Sign In")!.membershipId, null);
  assert.equal(byName.get("No Sign In")!.canRemove, true);
  assert.equal(byName.get("Staff Person")!.canRemove, false);
  assert.deepEqual(byName.get("Staff Person")!.roles, ["staff"]);
  assert.ok(directory.people.some((p) => p.employeeId === null && p.roles.includes("chairman")), "accounts without an employee record");
  assert.equal(directory.organisations[0].isInternal, true);
  assert.ok(directory.organisations.some((o) => o.status === "archived" && o.services.length === 3));
  assert.ok(!JSON.stringify(directory).includes("microsoft"), "no identity identifiers are sent to the browser");
});

test("work history is untouched and every change is recorded", async () => {
  assert.equal(await server.database.transaction((tx) => originalValuesChecksum(adapter(tx))), history);
  const actions = (await rows<{ action: string }>("select distinct action from audit_events order by action")).map((r) => r.action);
  for (const action of ["access.grant", "access.revoke", "department.create", "department.status", "department.update", "employee.department",
    "member.access", "member.deactivate", "member.delete", "member.reactivate", "organisation.create", "organisation.status",
    "organisation.update", "service.create", "service.status", "service.update"]) assert.ok(actions.includes(action), action);
  assert.equal((await one(`select count(*)::int n from audit_events where actor_membership_id is distinct from '${M_ADMIN}'`)).n, 0);
});
