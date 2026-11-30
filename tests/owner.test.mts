// The protected owner: who may change administrator rights, transfer and recovery.
// Real server code and the owner script's logic on a temporary in-memory Postgres.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./support/server";
import type * as Admin from "../src/lib/db/admin-actions";
import type { loadAdminDirectory } from "../src/lib/db/admin-directory";
import type * as Actions from "../src/lib/db/worklog-actions";
import type { redeemChairmanInvitation } from "../src/lib/auth/authorize";
import type { WorkTrackMembership } from "../src/lib/auth/authorize";
import { assignOwner, recoverOwner } from "../scripts/owner-core.mjs";
import { adapter } from "../scripts/safety/verify.mjs";

process.env.AUTH_SECRET ??= "synthetic-test-secret";
process.env.WORKTRACK_ENV = "test";

type Modules = typeof Admin & Pick<typeof Actions, "inviteChairmanAction" | "createEmployeeInvitationAction" | "acceptEmployeeInvitation"> & {
  loadAdminDirectory: typeof loadAdminDirectory;
  redeemChairmanInvitation: typeof redeemChairmanInvitation;
};
let server: Awaited<ReturnType<typeof startServer<Modules>>>;
let api: Modules;

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const OWNER = id(1), ADMIN = id(2), STAFF = id(3), HR = id(4), CLIENT = id(21);
const M_OWNER = id(11), M_OWNER_STAFF = id(15), M_ADMIN = id(12), M_STAFF = id(13), M_HR = id(14);

const actor = (membershipId: string, employeeId: string, isConfigAdmin = true): WorkTrackMembership => ({
  membershipId, employeeId, isConfigAdmin, role: "hr", activeTeamId: null, employee: null, user: { id: "u" },
});
const owner = actor(M_OWNER, OWNER);
const admin = actor(M_ADMIN, ADMIN);

const rows = async <T = Record<string, unknown>,>(text: string) => (await server.database.query<T>(text)).rows;
const one = async <T = Record<string, unknown>,>(text: string) => (await rows<T>(text))[0];
const ok = (result: { ok: boolean; message?: string }) => assert.equal(result.ok, true, JSON.stringify(result));
const refused = (result: { ok: boolean; message?: string }, pattern: RegExp) => {
  assert.equal(result.ok, false, "expected a refusal");
  assert.match(result.message!, pattern);
};
const ownerMembership = async () => (await one<{ membership_id: string }>("select membership_id from worktrack_owner"))?.membership_id;
const script = <T,>(work: (db: ReturnType<typeof adapter>) => Promise<T>) => server.database.transaction((tx) => work(adapter(tx)));

before(async () => {
  server = await startServer<Modules>("owner", `
    export * from "./src/lib/db/admin-actions"; export { loadAdminDirectory } from "./src/lib/db/admin-directory";
    export { inviteChairmanAction, createEmployeeInvitationAction, acceptEmployeeInvitation } from "./src/lib/db/worklog-actions";
    export { redeemChairmanInvitation } from "./src/lib/auth/authorize";`);
  api = server.modules;
  await server.database.exec(`
    insert into organisations (id, name, kind) values ('${CLIENT}', 'Client', 'client');
    insert into employees (id, employee_code, full_name, job_title) values
      ('${OWNER}', 'syn-owner', 'Owner', 'Lead'), ('${ADMIN}', 'syn-admin', 'Other Admin', 'Lead'),
      ('${STAFF}', 'syn-staff', 'Staff', 'Engineer'), ('${HR}', 'syn-hr', 'Plain HR', 'Lead');
    insert into worktrack_memberships (id, employee_id, role, microsoft_tenant_id, microsoft_object_id, is_config_admin) values
      ('${M_OWNER}', '${OWNER}', 'hr', 't', 'owner', true), ('${M_OWNER_STAFF}', '${OWNER}', 'staff', 't', 'owner', false),
      ('${M_ADMIN}', '${ADMIN}', 'hr', 't', 'admin', true), ('${M_STAFF}', '${STAFF}', 'staff', 't', 'staff', false),
      ('${M_HR}', '${HR}', 'hr', 't', 'hr', false);
  `);
});

after(async () => {
  await server.database.close();
});

test("until an owner is assigned, nobody can change administrator rights", async () => {
  refused(await api.setAccountAccess(admin, { membershipId: M_STAFF, roles: ["staff"], administrator: true }), /Only the owner/);
  assert.equal((await api.loadAdminDirectory(M_ADMIN)).hasOwner, false);
});

test("the first owner is assigned by the script, once, to an active administrator", async () => {
  await assert.rejects(script((db) => assignOwner(db, { employeeCode: "syn-staff", authorisation: "REF-1" })), /administrator/);
  await assert.rejects(script((db) => assignOwner(db, { employeeCode: "syn-owner", authorisation: " " })), /authorisation/i);
  await script((db) => assignOwner(db, { employeeCode: "syn-owner", authorisation: "REF-1" }));
  assert.equal(await ownerMembership(), M_OWNER);
  await assert.rejects(script((db) => assignOwner(db, { employeeCode: "syn-admin", authorisation: "REF-2" })), /already/);
  const event = await one<{ new_values: Record<string, string> }>("select new_values from audit_events where action = 'owner.assign'");
  assert.equal(event.new_values.authorisation, "REF-1");
});

test("other administrators manage users but cannot touch administrator rights", async () => {
  ok(await api.setClientAccess(admin, { employeeId: STAFF, organisationId: CLIENT, allowed: true }));
  ok(await api.setAccountAccess(admin, { membershipId: M_STAFF, roles: ["staff", "hr"], administrator: false }));
  ok(await api.setPersonActive(admin, { employeeId: STAFF, isActive: false }));
  ok(await api.setPersonActive(admin, { employeeId: STAFF, isActive: true }));
  refused(await api.setAccountAccess(admin, { membershipId: M_STAFF, roles: ["staff"], administrator: true }), /Only the owner/);
  ok(await api.setAccountAccess(owner, { membershipId: M_HR, roles: ["hr"], administrator: true }));
  refused(await api.setAccountAccess(admin, { membershipId: M_HR, roles: ["hr"], administrator: false }), /Only the owner/);
  refused(await api.setPersonActive(admin, { employeeId: HR, isActive: false }), /Only the owner/);
  refused(await api.removeUnusedPerson(admin, { employeeId: HR }), /Only the owner/);
  ok(await api.setAccountAccess(owner, { membershipId: M_HR, roles: ["hr"], administrator: false }));
});

test("nobody else can change the owner", async () => {
  const before = await rows("select id, is_active, is_config_admin, role::text from worktrack_memberships where microsoft_object_id = 'owner' order by id");
  refused(await api.setAccountAccess(admin, { membershipId: M_OWNER, roles: ["staff"], administrator: false }), /owner/);
  refused(await api.setAccountAccess(admin, { membershipId: M_OWNER_STAFF, roles: ["staff", "hr"], administrator: true }), /owner/);
  refused(await api.setPersonActive(admin, { employeeId: OWNER, isActive: false }), /owner/);
  refused(await api.setPersonActive(admin, { membershipId: M_OWNER_STAFF, isActive: false }), /owner/);
  refused(await api.removeUnusedPerson(admin, { employeeId: OWNER }), /owner/);
  refused(await api.setClientAccess(admin, { employeeId: OWNER, organisationId: CLIENT, allowed: true }), /owner/);
  assert.deepEqual(await rows("select id, is_active, is_config_admin, role::text from worktrack_memberships where microsoft_object_id = 'owner' order by id"), before);
});

test("administrators cannot change their own access; only the owner may set their own clients", async () => {
  refused(await api.setAccountAccess(admin, { membershipId: M_ADMIN, roles: ["hr", "staff"], administrator: true }), /your own/);
  refused(await api.setClientAccess(admin, { employeeId: ADMIN, organisationId: CLIENT, allowed: true }), /your own/);
  refused(await api.setAccountAccess(owner, { membershipId: M_OWNER, roles: ["hr"], administrator: false }), /your own/);
  refused(await api.setPersonActive(owner, { employeeId: OWNER, isActive: false }), /your own/);
  ok(await api.setClientAccess(owner, { employeeId: OWNER, organisationId: CLIENT, allowed: true }));
});

test("the database itself refuses to weaken or remove the owner", async () => {
  for (const statement of [
    `update worktrack_memberships set is_active = false where id = '${M_OWNER}'`,
    `update worktrack_memberships set is_config_admin = false where id = '${M_OWNER}'`,
    `update worktrack_memberships set microsoft_object_id = 'someone-else' where id = '${M_OWNER}'`,
    `delete from worktrack_memberships where id = '${M_OWNER}'`,
    `update employees set is_active = false where id = '${OWNER}'`,
    "delete from worktrack_owner",
    "truncate worktrack_owner",
    `update worktrack_owner set membership_id = '${M_STAFF}'`,
  ]) await assert.rejects(server.database.exec(statement), /owner/i, statement);
});

test("an invitation from someone else cannot change the owner's account", async () => {
  const invite = (await api.createEmployeeInvitationAction(admin, { id: id(60), email: "owner@example.test", role: "staff", clientOrganisationIds: [] })) as { inviteToken: string };
  const accepted = await api.acceptEmployeeInvitation({ oid: "owner", tid: "t", email: "owner@example.test" }, invite.inviteToken);
  assert.equal(accepted.ok, false);
  assert.match((accepted as { message: string }).message, /owner/);
});

test("an invitation never brings back administrator rights", async () => {
  await server.database.exec(`
    insert into employees (id, full_name, job_title) values ('${id(5)}', 'Returning', 'Lead');
    insert into worktrack_memberships (employee_id, role, microsoft_tenant_id, microsoft_object_id, is_active, is_config_admin, suspended_at)
      values ('${id(5)}', 'hr', 't', 'returning', false, true, now())`);
  const invite = (await api.createEmployeeInvitationAction(admin, { id: id(61), email: "back@example.test", role: "hr" })) as { inviteToken: string };
  ok(await api.acceptEmployeeInvitation({ oid: "returning", tid: "t", email: "back@example.test" }, invite.inviteToken));
  assert.deepEqual(await one("select is_active, is_config_admin from worktrack_memberships where microsoft_object_id = 'returning'"),
    { is_active: true, is_config_admin: false });
});

test("only administrators invite a Chairman, and only their invitations are honoured", async () => {
  const hr = actor(M_HR, HR, false);
  refused(await api.inviteChairmanAction(hr, { email: "chair@example.test" }), /administrator/);
  assert.equal((await rows("select 1 from worktrack_invitations where role = 'chairman'")).length, 0);

  await server.database.exec(`insert into worktrack_invitations (email, role, invited_by_membership_id) values ('old@example.test', 'chairman', '${M_HR}')`);
  assert.equal(await api.redeemChairmanInvitation({ oid: "old-chair", tid: "t", email: "old@example.test" }), false);

  ok(await api.inviteChairmanAction(admin, { email: "chair@example.test" }));
  assert.equal(await api.redeemChairmanInvitation({ oid: "chair", tid: "t", email: "chair@example.test" }), true);
  assert.deepEqual(await one("select role::text, is_config_admin from worktrack_memberships where microsoft_object_id = 'chair'"),
    { role: "chairman", is_config_admin: false });
  assert.equal((await rows("select 1 from audit_events where action = 'member.invite_accept' and new_values ->> 'role' = 'chairman'")).length, 1);
});

test("the owner transfers ownership in one step, and it is recorded", async () => {
  refused(await api.transferOwnership(admin, { membershipId: M_ADMIN, confirm: true }), /Only the owner/);
  refused(await api.transferOwnership(owner, { membershipId: M_OWNER_STAFF, confirm: true }), /already/);
  refused(await api.transferOwnership(owner, { membershipId: M_STAFF } as never), /Confirm/);
  ok(await api.setPersonActive(owner, { employeeId: STAFF, isActive: false }));
  refused(await api.transferOwnership(owner, { membershipId: M_STAFF, confirm: true }), /active/);
  ok(await api.setPersonActive(owner, { employeeId: STAFF, isActive: true }));
  assert.equal(await ownerMembership(), M_OWNER, "refusals leave the owner in place");

  ok(await api.transferOwnership(owner, { membershipId: M_STAFF, confirm: true }));
  const next = await one<{ role: string; is_config_admin: boolean }>(
    `select m.role::text, m.is_config_admin from worktrack_owner o join worktrack_memberships m on m.id = o.membership_id`);
  assert.deepEqual(next, { role: "hr", is_config_admin: true });
  // The previous owner stays an administrator, without the owner's powers.
  assert.equal((await one(`select is_config_admin from worktrack_memberships where id = '${M_OWNER}'`)).is_config_admin, true);
  refused(await api.transferOwnership(owner, { membershipId: M_ADMIN, confirm: true }), /Only the owner/);
  refused(await api.setPersonActive(owner, { employeeId: STAFF, isActive: false }), /owner/);

  const event = await one<{ actor_membership_id: string; old_values: Record<string, string>; new_values: Record<string, string> }>(
    "select actor_membership_id, old_values, new_values from audit_events where action = 'owner.transfer'");
  assert.equal(event.actor_membership_id, M_OWNER);
  assert.equal(event.old_values.membershipId, M_OWNER);
  assert.ok(event.new_values.membershipId && event.new_values.transferredAt);
});

test("recovery needs written authorisation and a reason, and is recorded", async () => {
  await assert.rejects(script((db) => recoverOwner(db, { employeeCode: "syn-owner", authorisation: "BOARD-7", reason: "" })), /reason/i);
  await assert.rejects(script((db) => recoverOwner(db, { employeeCode: "nobody", authorisation: "BOARD-7", reason: "lost" })), /account/i);
  await script((db) => recoverOwner(db, { employeeCode: "syn-admin", authorisation: "BOARD-7", reason: "Owner lost access" }));
  assert.equal(await ownerMembership(), M_ADMIN);
  const event = await one<{ new_values: Record<string, string> }>("select new_values from audit_events where action = 'owner.recover'");
  assert.equal(event.new_values.authorisation, "BOARD-7");
  assert.equal(event.new_values.reason, "Owner lost access");
});

test("the directory marks the owner", async () => {
  const directory = await api.loadAdminDirectory(M_ADMIN);
  assert.equal(directory.hasOwner, true);
  assert.equal(directory.viewerIsOwner, true);
  assert.deepEqual(directory.people.filter((p) => p.isOwner).map((p) => p.name), ["Other Admin"]);
});
