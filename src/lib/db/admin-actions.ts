import "server-only";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "./index";
import {
  auditEvents,
  complaintMessageAttachments,
  complaints,
  departments,
  employeeOrganisations,
  employeeTeams,
  employees,
  memberships,
  organisations,
  organisationServices,
  taskProgressUpdates,
  tasks,
  timeEntries,
  timeEntryAttachments,
  worktrackOwner,
} from "./schema";
import { grantClientAccess, type Transaction } from "./employee-access";
import { isIdentity, ownerIdentity, type OwnerIdentity } from "./owner";
import type { WorkTrackMembership } from "@/lib/auth/authorize";
import { isWorkTrackRole, WORKTRACK_ROLES, type WorkTrackRole } from "@/lib/auth/identity";
import { isStatus, isUuid, statusOf, type ServiceType, type Status } from "@/lib/admin/rules";
import { normalizeCatalogueKey, validateCatalogueName } from "@/lib/worklog/client-catalogue";

export type AdminResult = { ok: true; id?: string; message?: string } | { ok: false; message: string };

/** Stops the change and rolls the transaction back, with a message for the administrator. */
class Refused extends Error {}
const refuse = (message: string): never => {
  throw new Refused(message);
};

interface Actor {
  membershipId: string;
  tenantId: string;
  objectId: string;
  owner: OwnerIdentity | null;
  isOwner: boolean;
}

type Change = (tx: Transaction, actor: Actor) => Promise<Omit<Extract<AdminResult, { ok: true }>, "ok"> | void>;

/**
 * Every administrative change goes through here. Permission is read from the database inside
 * the transaction, never from the request, and changes are applied one at a time. Together with
 * "nobody changes their own access", that means an administrator always remains.
 */
async function asAdministrator(membership: WorkTrackMembership, change: Change): Promise<AdminResult> {
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('worktrack:administration'))`);
      const row = (
        await tx
          .select({ membership: memberships, employeeActive: employees.isActive })
          .from(memberships)
          .leftJoin(employees, eq(memberships.employeeId, employees.id))
          .where(eq(memberships.id, membership.membershipId))
          .limit(1)
      )[0];
      if (!row?.membership.isActive || !row.membership.isConfigAdmin || row.employeeActive === false) {
        refuse("Administrator access required.");
      }
      const identity = { tenantId: row.membership.microsoftTenantId, objectId: row.membership.microsoftObjectId };
      const owner = await ownerIdentity(tx);
      const result = await change(tx, { membershipId: row.membership.id, ...identity, owner, isOwner: isIdentity(owner, identity) });
      return { ok: true as const, ...result };
    });
  } catch (error) {
    if (error instanceof Refused) return { ok: false, message: error.message };
    const code = (error as { code?: string; cause?: { code?: string } }).code ?? (error as { cause?: { code?: string } }).cause?.code;
    if (code === "23505") return { ok: false, message: "That already exists." };
    throw error;
  }
}

async function record(tx: Transaction, actor: Actor, action: string, entityType: string, entityId: string, oldValues: unknown, newValues: unknown) {
  const plain = (value: unknown) => (value == null ? null : JSON.parse(JSON.stringify(value)));
  await tx.insert(auditEvents).values({
    actorMembershipId: actor.membershipId,
    action,
    entityType,
    entityId,
    oldValues: plain(oldValues),
    newValues: plain(newValues),
  });
}

function checkedName(name: unknown): string {
  const checked = validateCatalogueName(typeof name === "string" ? name : "");
  return checked.ok ? checked.name : refuse(checked.message);
}

const text = (value: unknown) => (typeof value === "string" ? value.trim().slice(0, 500) || null : null);

/** Same name ignoring case and spacing. */
const sameName = (a: string, b: string) => normalizeCatalogueKey(a) === normalizeCatalogueKey(b);

const statusFields = (status: Status, current: { archivedAt: Date | null }) => ({
  isActive: status === "active",
  archivedAt: status === "archived" ? (current.archivedAt ?? new Date()) : null,
  updatedAt: new Date(),
});

/* ---------------- organisations ---------------- */

async function organisation(tx: Transaction, organisationId: unknown) {
  const row = isUuid(organisationId)
    ? (await tx.select().from(organisations).where(eq(organisations.id, organisationId)).limit(1))[0]
    : undefined;
  return row ?? refuse("Organisation not found.");
}

async function assertOrganisationNameFree(tx: Transaction, kind: string, name: string, ignoreId?: string) {
  const rows = await tx.select().from(organisations).where(eq(organisations.kind, kind));
  const clash = rows.find((row) => row.id !== ignoreId && sameName(row.name, name));
  if (clash) refuse(`"${clash.name}" already exists${clash.archivedAt ? " in the archive. Restore it instead." : "."}`);
}

export function createClientOrganisation(membership: WorkTrackMembership, input: { name: string; description?: string | null }) {
  return asAdministrator(membership, async (tx, actor) => {
    const name = checkedName(input.name);
    await assertOrganisationNameFree(tx, "client", name);
    const [{ id }] = await tx
      .insert(organisations)
      .values({ name, kind: "client", description: text(input.description), createdByMembershipId: actor.membershipId })
      .returning({ id: organisations.id });
    await record(tx, actor, "organisation.create", "organisation", id, null, { name, kind: "client" });
    return { id };
  });
}

export function updateOrganisation(membership: WorkTrackMembership, input: { organisationId: string; name?: string; description?: string | null }) {
  return asAdministrator(membership, async (tx, actor) => {
    const current = await organisation(tx, input.organisationId);
    const set: Partial<typeof organisations.$inferInsert> = { updatedAt: new Date() };
    if (input.name !== undefined) {
      set.name = checkedName(input.name);
      await assertOrganisationNameFree(tx, current.kind, set.name, current.id);
    }
    if (input.description !== undefined) set.description = text(input.description);
    await tx.update(organisations).set(set).where(eq(organisations.id, current.id));
    await record(tx, actor, "organisation.update", "organisation", current.id, { name: current.name, description: current.description }, set);
    return { id: current.id };
  });
}

export function setOrganisationStatus(membership: WorkTrackMembership, input: { organisationId: string; status: Status }) {
  return asAdministrator(membership, async (tx, actor) => {
    const current = await organisation(tx, input.organisationId);
    if (!isStatus(input.status)) refuse("Choose active, inactive or archived.");
    if (current.isInternal && input.status !== "active") refuse("The internal organisation is always active.");
    await tx.update(organisations).set(statusFields(input.status, current)).where(eq(organisations.id, current.id));
    await record(tx, actor, "organisation.status", "organisation", current.id, { status: statusOf(current) }, { status: input.status });
    return { id: current.id };
  });
}

/* ---------------- projects and services ---------------- */

const SERVICE_TYPES: readonly ServiceType[] = ["project", "service"];
const checkedType = (value: unknown): ServiceType =>
  SERVICE_TYPES.includes(value as ServiceType) ? (value as ServiceType) : refuse("Choose project or service.");

async function service(tx: Transaction, serviceId: unknown) {
  const row = isUuid(serviceId)
    ? (await tx.select().from(organisationServices).where(eq(organisationServices.id, serviceId)).limit(1))[0]
    : undefined;
  return row ?? refuse("Project or service not found.");
}

async function assertServiceNameFree(tx: Transaction, organisationId: string, name: string, ignoreId?: string) {
  const rows = await tx
    .select()
    .from(organisationServices)
    .where(and(eq(organisationServices.organisationId, organisationId), isNull(organisationServices.archivedAt)));
  const clash = rows.find((row) => row.id !== ignoreId && sameName(row.name, name));
  if (clash) refuse(`This organisation already has "${clash.name}".`);
}

export function createService(membership: WorkTrackMembership, input: { organisationId: string; name: string; serviceType: ServiceType }) {
  return asAdministrator(membership, async (tx, actor) => {
    const owner = await organisation(tx, input.organisationId);
    if (owner.archivedAt) refuse("This organisation is archived. Restore it first.");
    const name = checkedName(input.name);
    const serviceType = checkedType(input.serviceType);
    await assertServiceNameFree(tx, owner.id, name);
    const [{ id }] = await tx
      .insert(organisationServices)
      .values({ organisationId: owner.id, name, serviceType, createdByMembershipId: actor.membershipId })
      .returning({ id: organisationServices.id });
    await record(tx, actor, "service.create", "organisation_service", id, null, { organisationId: owner.id, name, serviceType });
    return { id };
  });
}

export function updateService(membership: WorkTrackMembership, input: { serviceId: string; name?: string; serviceType?: ServiceType }) {
  return asAdministrator(membership, async (tx, actor) => {
    const current = await service(tx, input.serviceId);
    const set: Partial<typeof organisationServices.$inferInsert> = { updatedAt: new Date() };
    if (input.name !== undefined) {
      set.name = checkedName(input.name);
      if (!current.archivedAt) await assertServiceNameFree(tx, current.organisationId, set.name, current.id);
    }
    if (input.serviceType !== undefined) set.serviceType = checkedType(input.serviceType);
    await tx.update(organisationServices).set(set).where(eq(organisationServices.id, current.id));
    await record(tx, actor, "service.update", "organisation_service", current.id, { name: current.name, serviceType: current.serviceType }, set);
    return { id: current.id };
  });
}

export function setServiceStatus(membership: WorkTrackMembership, input: { serviceId: string; status: Status }) {
  return asAdministrator(membership, async (tx, actor) => {
    const current = await service(tx, input.serviceId);
    if (!isStatus(input.status)) refuse("Choose active, inactive or archived.");
    if (current.archivedAt && input.status !== "archived") await assertServiceNameFree(tx, current.organisationId, current.name, current.id);
    await tx.update(organisationServices).set(statusFields(input.status, current)).where(eq(organisationServices.id, current.id));
    await record(tx, actor, "service.status", "organisation_service", current.id, { status: statusOf(current) }, { status: input.status });
    return { id: current.id };
  });
}

/* ---------------- departments ---------------- */

async function department(tx: Transaction, departmentId: unknown) {
  const row = isUuid(departmentId)
    ? (await tx.select().from(departments).where(eq(departments.id, departmentId)).limit(1))[0]
    : undefined;
  return row ?? refuse("Department not found.");
}

async function assertDepartmentNameFree(tx: Transaction, name: string, ignoreId?: string) {
  const clash = (await tx.select().from(departments)).find((row) => row.id !== ignoreId && sameName(row.name, name));
  if (clash) refuse(`"${clash.name}" already exists.`);
}

export function createDepartment(membership: WorkTrackMembership, input: { name: string; description?: string | null }) {
  return asAdministrator(membership, async (tx, actor) => {
    const name = checkedName(input.name);
    await assertDepartmentNameFree(tx, name);
    const [{ id }] = await tx
      .insert(departments)
      .values({ name, description: text(input.description), createdByMembershipId: actor.membershipId })
      .returning({ id: departments.id });
    await record(tx, actor, "department.create", "department", id, null, { name });
    return { id };
  });
}

export function updateDepartment(membership: WorkTrackMembership, input: { departmentId: string; name?: string; description?: string | null }) {
  return asAdministrator(membership, async (tx, actor) => {
    const current = await department(tx, input.departmentId);
    const set: Partial<typeof departments.$inferInsert> = { updatedAt: new Date() };
    if (input.name !== undefined) {
      set.name = checkedName(input.name);
      await assertDepartmentNameFree(tx, set.name, current.id);
    }
    if (input.description !== undefined) set.description = text(input.description);
    await tx.update(departments).set(set).where(eq(departments.id, current.id));
    await record(tx, actor, "department.update", "department", current.id, { name: current.name }, set);
    return { id: current.id };
  });
}

export function setDepartmentActive(membership: WorkTrackMembership, input: { departmentId: string; isActive: boolean }) {
  return asAdministrator(membership, async (tx, actor) => {
    const current = await department(tx, input.departmentId);
    const isActive = input.isActive === true;
    await tx.update(departments).set({ isActive, updatedAt: new Date() }).where(eq(departments.id, current.id));
    await record(tx, actor, "department.status", "department", current.id, { isActive: current.isActive }, { isActive });
    return { id: current.id };
  });
}

/* ---------------- people ---------------- */

async function employee(tx: Transaction, employeeId: unknown) {
  const row = isUuid(employeeId)
    ? (await tx.select().from(employees).where(eq(employees.id, employeeId)).limit(1))[0]
    : undefined;
  // Anonymised records of removed people are history anchors, not people to manage.
  return row && !row.employeeCode?.startsWith("deleted-") ? row : refuse("Person not found.");
}

export function setPersonDepartment(membership: WorkTrackMembership, input: { employeeId: string; departmentId: string | null }) {
  return asAdministrator(membership, async (tx, actor) => {
    const person = await employee(tx, input.employeeId);
    const target = input.departmentId === null ? null : await department(tx, input.departmentId);
    if (target && !target.isActive) refuse("That department is inactive.");
    // Only the profile changes. Work records keep whatever they were recorded with.
    await tx.update(employees).set({ departmentId: target?.id ?? null, updatedAt: new Date() }).where(eq(employees.id, person.id));
    await record(tx, actor, "employee.department", "employee", person.id, { departmentId: person.departmentId }, { departmentId: target?.id ?? null });
    return { id: person.id };
  });
}

export function setClientAccess(membership: WorkTrackMembership, input: { employeeId: string; organisationId: string; allowed: boolean }) {
  return asAdministrator(membership, async (tx, actor) => {
    const person = await employee(tx, input.employeeId);
    const rows = await accountMemberships(tx, { employeeId: person.id });
    protectOwner(actor, rows);
    if (!actor.isOwner && rows.some((row) => sameIdentity(row, actor))) refuse("You can't change your own access. Ask another administrator.");
    const target = await organisation(tx, input.organisationId);
    if (target.kind !== "client") refuse("Access is only given to client organisations. Everyone can report internal work.");
    let changed: boolean;
    if (input.allowed === true) {
      if (!target.isActive || target.archivedAt) refuse("That client is not active.");
      if (!person.isActive) refuse("Reactivate this person before giving client access.");
      changed = await grantClientAccess(tx, person.id, target.id, actor.membershipId);
    } else {
      const revoked = await tx
        .update(employeeOrganisations)
        .set({ revokedAt: new Date(), revokedByMembershipId: actor.membershipId })
        .where(and(eq(employeeOrganisations.employeeId, person.id), eq(employeeOrganisations.organisationId, target.id), isNull(employeeOrganisations.revokedAt)))
        .returning({ id: employeeOrganisations.id });
      changed = revoked.length > 0;
    }
    if (changed) {
      await record(tx, actor, input.allowed ? "access.grant" : "access.revoke", "employee", person.id, null, { organisationId: target.id });
    }
    return { id: person.id };
  });
}

/* ---------------- accounts: roles and status ---------------- */

type MembershipRow = typeof memberships.$inferSelect;

const sameIdentity = (row: MembershipRow, other: { tenantId: string; objectId: string }) =>
  row.microsoftTenantId === other.tenantId && row.microsoftObjectId === other.objectId;

const rowIdentity = (row: MembershipRow) => ({ tenantId: row.microsoftTenantId, objectId: row.microsoftObjectId });

/** Holds administrator rights now, or will again when the account is reactivated. */
const isAdministratorAccount = (rows: MembershipRow[]) => rows.some((row) => row.isConfigAdmin && (row.isActive || row.suspendedAt));

function protectOwner(actor: Actor, rows: MembershipRow[]) {
  if (!actor.isOwner && rows.some((row) => isIdentity(actor.owner, rowIdentity(row)))) {
    refuse("Only the owner can change the owner's account.");
  }
}

/** Switching an administrator off or on gives or removes administrator rights. */
function onlyOwnerForAdministrators(actor: Actor, rows: MembershipRow[]) {
  if (!actor.isOwner && isAdministratorAccount(rows)) refuse("Only the owner can deactivate, reactivate or remove an administrator.");
}

/** Every membership of the Microsoft identities linked to a person or to one membership. */
async function accountMemberships(tx: Transaction, input: { employeeId?: string; membershipId?: string }): Promise<MembershipRow[]> {
  const linked = isUuid(input.employeeId)
    ? await tx.select().from(memberships).where(eq(memberships.employeeId, input.employeeId))
    : isUuid(input.membershipId)
      ? await tx.select().from(memberships).where(eq(memberships.id, input.membershipId))
      : [];
  if (!linked.length) return [];
  return tx
    .select()
    .from(memberships)
    .where(or(...linked.map((row) =>
      and(eq(memberships.microsoftTenantId, row.microsoftTenantId), eq(memberships.microsoftObjectId, row.microsoftObjectId)))));
}

export function setAccountAccess(
  membership: WorkTrackMembership,
  input: { membershipId: string; roles: WorkTrackRole[]; administrator: boolean }
) {
  return asAdministrator(membership, async (tx, actor) => {
    const rows = await accountMemberships(tx, { membershipId: input.membershipId });
    const anchor = rows.find((row) => row.id === input.membershipId) ?? refuse("Account not found.");
    if (rows.some((row) => sameIdentity(row, actor))) refuse("You can't change your own access. Ask another administrator.");
    protectOwner(actor, rows);
    if (!Array.isArray(input.roles) || !input.roles.every((role) => isWorkTrackRole(role))) refuse("Choose a valid role.");
    const wanted = new Set(input.roles);
    if (!wanted.size) refuse("Choose at least one role, or deactivate the account instead.");
    const administrator = input.administrator === true;
    if (!actor.isOwner && administrator !== isAdministratorAccount(rows)) refuse("Only the owner can give or remove administrator rights.");
    const employeeId = rows.find((row) => row.employeeId)?.employeeId ?? null;
    if (employeeId) {
      const person = await employee(tx, employeeId);
      if (!person.isActive) refuse("Reactivate this person before changing their access.");
    }
    if (wanted.has("staff") && !employeeId) refuse("The Staff role needs an employee profile. This account has none.");

    for (const role of WORKTRACK_ROLES) {
      const existing = rows.find((row) => row.role === role);
      if (wanted.has(role)) {
        const set = { isActive: true, isConfigAdmin: administrator, suspendedAt: null, updatedAt: new Date() };
        if (existing) {
          await tx.update(memberships).set(set).where(eq(memberships.id, existing.id));
        } else {
          await tx.insert(memberships).values({
            ...set,
            role,
            // Chairman accounts are not employee records.
            employeeId: role === "chairman" ? null : employeeId,
            microsoftTenantId: anchor.microsoftTenantId,
            microsoftObjectId: anchor.microsoftObjectId,
          });
        }
      } else if (existing && (existing.isActive || existing.isConfigAdmin || existing.suspendedAt)) {
        await tx
          .update(memberships)
          .set({ isActive: false, isConfigAdmin: false, suspendedAt: null, updatedAt: new Date() })
          .where(eq(memberships.id, existing.id));
      }
    }
    const held = rows.filter((row) => row.isActive);
    await record(tx, actor, "member.access", employeeId ? "employee" : "membership", employeeId ?? anchor.id,
      { roles: held.map((row) => row.role).sort(), administrator: held.some((row) => row.isConfigAdmin) },
      { roles: [...wanted].sort(), administrator });
    return {};
  });
}

export function setPersonActive(membership: WorkTrackMembership, input: { employeeId?: string; membershipId?: string; isActive: boolean }) {
  return asAdministrator(membership, async (tx, actor) => {
    const rows = await accountMemberships(tx, input);
    const person = input.employeeId ? await employee(tx, input.employeeId) : null;
    if (!person && !rows.length) refuse("Person not found.");
    if (rows.some((row) => sameIdentity(row, actor))) refuse("You can't deactivate your own account.");
    protectOwner(actor, rows);
    onlyOwnerForAdministrators(actor, rows);
    const employeeId = person?.id ?? rows.find((row) => row.employeeId)?.employeeId ?? null;
    const isActive = input.isActive === true;
    let message: string | undefined;

    if (!isActive) {
      const on = rows.filter((row) => row.isActive).map((row) => row.id);
      if (on.length) {
        await tx.update(memberships).set({ isActive: false, suspendedAt: new Date(), updatedAt: new Date() }).where(inArray(memberships.id, on));
      }
    } else {
      let restore = rows.filter((row) => row.suspendedAt).map((row) => row.id);
      let withoutAdministrator = false;
      if (!restore.length && rows.length && !rows.some((row) => row.isActive)) {
        // Switched off before roles were remembered: give back as little as possible.
        const fallback = rows.length === 1 ? rows[0] : rows.find((row) => row.role === "staff");
        restore = fallback ? [fallback.id] : [];
        withoutAdministrator = true;
        if (rows.length > 1) {
          message = fallback
            ? "Reactivated with the Staff role only. Add any other roles under Access."
            : "Reactivated without sign-in access. Choose their roles under Access.";
        }
      }
      if (restore.length) {
        await tx
          .update(memberships)
          .set({ isActive: true, suspendedAt: null, ...(withoutAdministrator ? { isConfigAdmin: false } : {}), updatedAt: new Date() })
          .where(inArray(memberships.id, restore));
      }
    }
    if (employeeId) await tx.update(employees).set({ isActive, updatedAt: new Date() }).where(eq(employees.id, employeeId));
    const after = await accountMemberships(tx, input);
    const access = (list: MembershipRow[]) => {
      const on = list.filter((row) => row.isActive);
      return { roles: on.map((row) => row.role).sort(), administrator: on.some((row) => row.isConfigAdmin) };
    };
    await record(tx, actor, isActive ? "member.reactivate" : "member.deactivate", employeeId ? "employee" : "membership",
      employeeId ?? rows[0].id, { isActive: person?.isActive ?? rows.some((row) => row.isActive), ...access(rows) }, { isActive, ...access(after) });
    return { message };
  });
}

/**
 * Hands ownership to another active account in one step. The previous owner stays an
 * administrator. There is no way to leave the application without an owner.
 */
export function transferOwnership(membership: WorkTrackMembership, input: { membershipId: string; confirm: boolean }) {
  return asAdministrator(membership, async (tx, actor) => {
    if (!actor.isOwner) refuse("Only the owner can transfer ownership.");
    const rows = await accountMemberships(tx, { membershipId: input.membershipId });
    if (!rows.length) refuse("Account not found.");
    if (rows.some((row) => sameIdentity(row, actor))) refuse("That account already holds ownership.");
    if (input.confirm !== true) refuse("Confirm the transfer.");
    const employeeId = rows.find((row) => row.employeeId)?.employeeId;
    const person = employeeId ? await employee(tx, employeeId) : null;
    const active = rows.filter((row) => row.isActive);
    if (!active.length || person?.isActive === false) refuse("Ownership can only go to an active account.");

    await tx.update(memberships).set({ isConfigAdmin: true, updatedAt: new Date() }).where(inArray(memberships.id, active.map((row) => row.id)));
    const next = active.find((row) => row.role === "hr") ?? active.find((row) => row.role === "chairman") ?? active[0];
    const transferredAt = new Date();
    await tx.update(worktrackOwner).set({ membershipId: next.id, assignedAt: transferredAt });
    await record(tx, actor, "owner.transfer", "membership", next.id,
      { membershipId: actor.owner!.membershipId },
      { membershipId: next.id, employeeId: employeeId ?? null, authorisedBy: actor.membershipId, transferredAt });
    return { message: "Ownership transferred." };
  });
}

/** True when anything has ever been recorded by or about this person. */
async function hasRecords(tx: Transaction, employeeId: string, membershipIds: string[]): Promise<boolean> {
  // One query at a time: the production connection pool does not allow several in flight.
  const checks = [
    () => tx.select({ id: timeEntries.id }).from(timeEntries).where(eq(timeEntries.employeeId, employeeId)).limit(1),
    () => tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.employeeId, employeeId)).limit(1),
    () => tx.select({ id: taskProgressUpdates.id }).from(taskProgressUpdates).where(eq(taskProgressUpdates.authorEmployeeId, employeeId)).limit(1),
    () => tx.select({ id: complaints.id }).from(complaints).where(eq(complaints.employeeId, employeeId)).limit(1),
    () => tx.select({ id: timeEntryAttachments.id }).from(timeEntryAttachments).where(eq(timeEntryAttachments.employeeId, employeeId)).limit(1),
    () => tx.select({ id: complaintMessageAttachments.id }).from(complaintMessageAttachments).where(eq(complaintMessageAttachments.employeeId, employeeId)).limit(1),
  ];
  for (const check of checks) {
    if ((await check()).length) return true;
  }
  if (!membershipIds.length) return false;
  const acted = await tx.select({ id: auditEvents.id }).from(auditEvents).where(inArray(auditEvents.actorMembershipId, membershipIds)).limit(1);
  return acted.length > 0;
}

/** Removes an account created by mistake. Anyone with records is deactivated instead. */
export function removeUnusedPerson(membership: WorkTrackMembership, input: { employeeId: string }) {
  return asAdministrator(membership, async (tx, actor) => {
    const person = await employee(tx, input.employeeId);
    const rows = await accountMemberships(tx, { employeeId: person.id });
    if (rows.some((row) => sameIdentity(row, actor))) refuse("You can't remove your own account.");
    protectOwner(actor, rows);
    onlyOwnerForAdministrators(actor, rows);
    const kept = "This person has records, so they can only be deactivated.";
    if (await hasRecords(tx, person.id, rows.map((row) => row.id))) refuse(kept);
    try {
      await tx.transaction(async (inner) => {
        await inner.delete(employeeTeams).where(eq(employeeTeams.employeeId, person.id));
        await inner.delete(employeeOrganisations).where(eq(employeeOrganisations.employeeId, person.id));
        if (rows.length) await inner.delete(memberships).where(inArray(memberships.id, rows.map((row) => row.id)));
        await inner.delete(employees).where(eq(employees.id, person.id));
      });
    } catch {
      // Something else still refers to them (a project they added, an invitation they sent).
      refuse(kept);
    }
    await record(tx, actor, "member.delete", "employee", person.id, { name: person.fullName }, null);
    return {};
  });
}

/* ---------------- request dispatch ---------------- */

const ACTIONS = {
  createClientOrganisation,
  updateOrganisation,
  setOrganisationStatus,
  createService,
  updateService,
  setServiceStatus,
  createDepartment,
  updateDepartment,
  setDepartmentActive,
  setPersonDepartment,
  setClientAccess,
  setAccountAccess,
  setPersonActive,
  removeUnusedPerson,
  transferOwnership,
} as const;

export async function runAdminAction(membership: WorkTrackMembership, action: string, payload: unknown): Promise<AdminResult> {
  if (!Object.hasOwn(ACTIONS, action)) return { ok: false, message: "Unknown action." };
  const run = ACTIONS[action as keyof typeof ACTIONS] as (m: WorkTrackMembership, input: unknown) => Promise<AdminResult>;
  return run(membership, payload && typeof payload === "object" ? payload : {});
}
