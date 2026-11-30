import "server-only";
import { asc, isNull } from "drizzle-orm";
import { db } from "./index";
import {
  auditEvents,
  complaintMessageAttachments,
  complaints,
  departments,
  employeeOrganisations,
  employees,
  invitationOrganisations,
  invitations,
  memberships,
  organisations,
  organisationServices,
  taskProgressUpdates,
  tasks,
  timeEntries,
  timeEntryAttachments,
} from "./schema";
import { isIdentity, ownerIdentity } from "./owner";
import { statusOf, type ServiceType, type Status } from "@/lib/admin/rules";
import type { WorkTrackRole } from "@/lib/auth/identity";
import { decryptInvitationToken, invitationStatus, type InvitationStatus } from "@/lib/worklog/invitations";

export interface AdminOrganisation {
  id: string;
  name: string;
  description: string | null;
  kind: "client" | "employer";
  isInternal: boolean;
  status: Status;
  /** People who may report work for a client. Everyone may report internal work. */
  peopleWithAccess: number;
  services: { id: string; name: string; serviceType: ServiceType; status: Status }[];
}

export interface AdminDepartment {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
}

export interface AdminPerson {
  /** Stable key for lists. */
  key: string;
  /** Null for accounts that have no employee profile, such as a Chairman. */
  employeeId: string | null;
  /** Null for people who have never been given a sign-in. */
  membershipId: string | null;
  name: string;
  jobTitle: string;
  departmentId: string | null;
  /** Typed by the person before departments existed. A hint for the administrator. */
  previousDepartment: string;
  isActive: boolean;
  roles: WorkTrackRole[];
  administrator: boolean;
  clientIds: string[];
  isSelf: boolean;
  isOwner: boolean;
  canRemove: boolean;
}

export interface AdminInvitation {
  id: string;
  email: string;
  role: string;
  status: InvitationStatus;
  departmentId: string | null;
  clientIds: string[];
  createdAt: string;
  expiresAt: string | null;
  /** Present only for pending link invitations, so an administrator can copy it again. */
  link: string | null;
  emailStatus: string | null;
  emailLastError: string | null;
}

export interface AdminDirectory {
  /** Until an owner is assigned, nobody can change administrator rights. */
  hasOwner: boolean;
  viewerIsOwner: boolean;
  organisations: AdminOrganisation[];
  departments: AdminDepartment[];
  people: AdminPerson[];
  invitations: AdminInvitation[];
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/**
 * Everything the administration screens show. The caller must already have checked that the
 * viewer is an administrator. Microsoft identifiers never leave the server.
 */
export async function loadAdminDirectory(viewerMembershipId: string, origin?: string): Promise<AdminDirectory> {
  const [orgRows, serviceRows, departmentRows, employeeRows, memberRows, grantRows, inviteRows, inviteOrgRows] = await Promise.all([
    db.select().from(organisations).orderBy(asc(organisations.name)),
    db.select().from(organisationServices).orderBy(asc(organisationServices.name)),
    db.select().from(departments).orderBy(asc(departments.name)),
    db.select().from(employees),
    db.select().from(memberships),
    db.select().from(employeeOrganisations).where(isNull(employeeOrganisations.revokedAt)),
    db.select().from(invitations).orderBy(asc(invitations.createdAt)),
    db.select().from(invitationOrganisations),
  ]);

  const recorded = await Promise.all([
    db.selectDistinct({ id: timeEntries.employeeId }).from(timeEntries),
    db.selectDistinct({ id: tasks.employeeId }).from(tasks),
    db.selectDistinct({ id: taskProgressUpdates.authorEmployeeId }).from(taskProgressUpdates),
    db.selectDistinct({ id: complaints.employeeId }).from(complaints),
    db.selectDistinct({ id: timeEntryAttachments.employeeId }).from(timeEntryAttachments),
    db.selectDistinct({ id: complaintMessageAttachments.employeeId }).from(complaintMessageAttachments),
  ]);
  const withRecords = new Set(recorded.flat().map((row) => row.id));
  const actors = new Set((await db.selectDistinct({ id: auditEvents.actorMembershipId }).from(auditEvents)).map((row) => row.id));

  const identity = (row: (typeof memberRows)[number]) => `${row.microsoftTenantId}\u0000${row.microsoftObjectId}`;
  const accounts = new Map<string, typeof memberRows>();
  for (const row of memberRows) {
    if (row.microsoftTenantId === "deleted") continue;
    accounts.set(identity(row), [...(accounts.get(identity(row)) ?? []), row]);
  }
  const viewer = memberRows.find((row) => row.id === viewerMembershipId);
  const owner = await ownerIdentity(db);
  const owns = (row: (typeof memberRows)[number]) => isIdentity(owner, { tenantId: row.microsoftTenantId, objectId: row.microsoftObjectId });

  const describe = (rows: typeof memberRows) => {
    const on = rows.filter((row) => row.isActive);
    // Roles switched off with the account are shown, so the administrator sees what will return.
    const shown = on.length ? on : rows.filter((row) => row.suspendedAt);
    return {
      membershipId: (shown[0] ?? rows[0])?.id ?? null,
      roles: [...new Set(shown.map((row) => row.role))].sort(),
      administrator: shown.some((row) => row.isConfigAdmin),
      isSelf: Boolean(viewer) && rows.some((row) => identity(row) === identity(viewer!)),
      isOwner: rows.some(owns),
    };
  };

  const claimed = new Set<string>();
  const people: AdminPerson[] = employeeRows
    .filter((row) => !row.employeeCode?.startsWith("deleted-"))
    .map((row) => {
      const keys = [...new Set(memberRows.filter((m) => m.employeeId === row.id).map(identity))].filter((key) => accounts.has(key));
      keys.forEach((key) => claimed.add(key));
      const rows = keys.flatMap((key) => accounts.get(key)!);
      const account = describe(rows);
      return {
        key: row.id,
        employeeId: row.id,
        ...account,
        isActive: row.isActive,
        name: row.fullName,
        jobTitle: row.jobTitle,
        departmentId: row.departmentId,
        previousDepartment: row.department,
        clientIds: grantRows.filter((grant) => grant.employeeId === row.id).map((grant) => grant.organisationId),
        canRemove: !account.isSelf && !withRecords.has(row.id) && !rows.some((m) => actors.has(m.id)),
      };
    });
  for (const [key, rows] of accounts) {
    if (claimed.has(key)) continue;
    const account = describe(rows);
    const chairman = account.roles.includes("chairman") || rows.some((row) => row.role === "chairman");
    people.push({
      key: rows[0].id,
      employeeId: null,
      ...account,
      isActive: rows.some((row) => row.isActive),
      name: chairman ? "Chairman account" : "Sign-in account",
      jobTitle: "No employee profile",
      departmentId: null,
      previousDepartment: "",
      clientIds: [],
      canRemove: false,
    });
  }

  const listed: AdminOrganisation[] = orgRows
    .map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      kind: row.kind as AdminOrganisation["kind"],
      isInternal: row.isInternal,
      status: statusOf(row),
      peopleWithAccess: grantRows.filter((grant) => grant.organisationId === row.id).length,
      services: serviceRows
        .filter((s) => s.organisationId === row.id)
        .map((s) => ({ id: s.id, name: s.name, serviceType: s.serviceType, status: statusOf(s) })),
    }))
    .sort((a, b) => Number(b.isInternal) - Number(a.isInternal) || byName(a, b));

  return {
    hasOwner: Boolean(owner),
    viewerIsOwner: Boolean(viewer) && owns(viewer!),
    organisations: listed,
    departments: departmentRows.map((row) => ({ id: row.id, name: row.name, description: row.description, isActive: row.isActive })),
    people: people.sort((a, b) => Number(b.isActive) - Number(a.isActive) || byName(a, b)),
    invitations: inviteRows.reverse().map((row) => {
      const status = invitationStatus(row);
      const token = status === "pending" && row.tokenCipher ? decryptInvitationToken(row.tokenCipher) : null;
      // Invitations made before client access lists held a single client.
      const clientIds = inviteOrgRows.filter((o) => o.invitationId === row.id).map((o) => o.organisationId);
      if (!clientIds.length && row.clientOrganisationId) clientIds.push(row.clientOrganisationId);
      return {
        id: row.id,
        email: row.email,
        role: row.role,
        status,
        departmentId: row.departmentId,
        clientIds,
        createdAt: row.createdAt.toISOString(),
        expiresAt: row.expiresAt?.toISOString() ?? null,
        link: token && origin ? `${origin.replace(/\/$/, "")}/invite/${token}` : null,
        emailStatus: row.emailStatus ?? null,
        emailLastError: row.emailLastError ?? null,
      };
    }),
  };
}
