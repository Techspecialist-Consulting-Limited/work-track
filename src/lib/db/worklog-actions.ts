import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "./index";
import {
  auditEvents,
  departments,
  employees,
  invitationOrganisations,
  invitations,
  memberships,
  organisations,
  tasks,
} from "./schema";
import { loadWorkLogDb } from "./worklog-data";
import { grantClientAccess, internalEmployerId } from "./employee-access";
import { isIdentity, ownerIdentity } from "./owner";
import { isUuid } from "@/lib/admin/rules";
import type { WorkTrackMembership } from "@/lib/auth/authorize";
import { validateReason } from "@/lib/worklog/validation";
import { validateProfileField } from "@/lib/worklog/onboarding";
import { deliverInvitationEmail } from "@/lib/email/deliver";
import {
  encryptInvitationToken,
  generateInvitationToken,
  hashInvitationToken,
  invitationExpiry,
  invitationStatus,
  normalizeEmail,
  validateInvitationAssignment,
  type InvitableRole,
} from "@/lib/worklog/invitations";
import type { WorkLogDatabase } from "@/lib/worklog/types";

export type ActionResult =
  | {
      ok: true;
      taskId?: string;
      subtaskId?: string;
      progressUpdateId?: string;
      message?: string;
      /** Raw single-use token — returned once so the admin can copy the link. */
      inviteToken?: string;
      inviteId?: string;
      /** Invitation email delivery outcome (sent | failed | skipped). */
      emailStatus?: string;
      emailError?: string;
    }
  | {
      ok: false;
      message: string;
    };

async function audit(
  membership: WorkTrackMembership,
  action: string,
  entityType: string,
  entityId: string | null,
  oldValues: unknown,
  newValues: unknown
) {
  await db.insert(auditEvents).values({
    actorMembershipId: membership.membershipId,
    action,
    entityType,
    entityId,
    oldValues: oldValues == null ? null : JSON.parse(JSON.stringify(oldValues)),
    newValues: newValues == null ? null : JSON.parse(JSON.stringify(newValues)),
  });
}

/** Snapshot for reconciliation — "team" scope is for management only. */
export async function snapshotFor(
  membership: WorkTrackMembership,
  scope?: string
): Promise<WorkLogDatabase> {
  const isManagement = membership.role === "hr" || membership.role === "chairman";
  if (scope === "team" && isManagement) return loadWorkLogDb();
  return membership.employeeId ? loadWorkLogDb({ employeeId: membership.employeeId }) : loadWorkLogDb();
}

/** Staff and HR with a linked employee record have their own work. A Chairman does not. */
function staffEmployeeId(membership: WorkTrackMembership): string {
  if (membership.role === "chairman" || !membership.employeeId) {
    throw new Error("FORBIDDEN");
  }
  return membership.employeeId;
}

function configAdminOnly(membership: WorkTrackMembership): ActionResult | null {
  if (!membership.isConfigAdmin) {
    return { ok: false, message: "Configuration admin access required." };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Management review                                                  */
/* ------------------------------------------------------------------ */

export async function setManagementReviewAction(
  membership: WorkTrackMembership,
  taskId: string,
  status: "accepted" | "needs_changes",
  note?: string
): Promise<ActionResult> {
  if (membership.role !== "hr" && membership.role !== "chairman") {
    return { ok: false, message: "Management access required." };
  }
  const task = (await db.select().from(tasks).where(eq(tasks.id, taskId)).limit(1))[0];
  if (!task) return { ok: false, message: "Task not found." };
  if (task.currentStatus !== "done") {
    return { ok: false, message: "Only Done tasks can be reviewed." };
  }
  if (status === "needs_changes") {
    const check = validateReason(note, "requesting changes");
    if (!check.ok) return check;
  }
  await db
    .update(tasks)
    .set({
      managementReview: {
        status,
        note: note?.trim() || undefined,
        reviewedAt: new Date().toISOString(),
      },
      updatedAt: new Date(),
    })
    .where(eq(tasks.id, taskId));
  await audit(membership, "task.review", "task", taskId, null, { status, note });
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* Profile / invitations                                              */
/* ------------------------------------------------------------------ */

const AVATAR_DATA_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=\r\n]+$/;
const AVATAR_MAX_CHARS = 400_000; // ~300KB binary

export async function updateProfileAction(
  membership: WorkTrackMembership,
  input: { fullName?: string; avatarUrl?: string | null; jobTitle?: string }
): Promise<ActionResult> {
  const employeeId = staffEmployeeId(membership);
  const employee = (await db.select().from(employees).where(eq(employees.id, employeeId)).limit(1))[0];
  if (!employee) return { ok: false, message: "Employee record not found." };

  const set: Partial<typeof employees.$inferInsert> = { updatedAt: new Date() };
  if (input.fullName !== undefined) {
    const name = input.fullName.trim();
    if (name.length < 2 || name.length > 120) {
      return { ok: false, message: "Enter your full name (2–120 characters)." };
    }
    set.fullName = name;
  }
  if (input.jobTitle !== undefined) {
    const jobTitle = validateProfileField(input.jobTitle, 80);
    if (!jobTitle) return { ok: false, message: "Enter a job title." };
    set.jobTitle = jobTitle;
  }
  if (input.avatarUrl !== undefined) {
    if (input.avatarUrl === null || input.avatarUrl === "") {
      set.avatarUrl = null;
    } else if (input.avatarUrl.startsWith("https://")) {
      set.avatarUrl = input.avatarUrl.slice(0, 2000);
    } else if (AVATAR_DATA_URL.test(input.avatarUrl) && input.avatarUrl.length <= AVATAR_MAX_CHARS) {
      set.avatarUrl = input.avatarUrl;
    } else {
      return { ok: false, message: "Photo must be a PNG, JPG or WebP image under ~300KB, or an https image link." };
    }
  }
  await db.update(employees).set(set).where(eq(employees.id, employeeId));
  await audit(membership, "profile.update", "employee", employeeId, null, {
    fullName: set.fullName ?? null,
    jobTitle: set.jobTitle ?? null,
    avatarChanged: input.avatarUrl !== undefined,
  });
  return { ok: true };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Administrators invite the chairman by email; redeemed on their first Entra sign-in. */
export async function inviteChairmanAction(
  membership: WorkTrackMembership,
  input: { email: string }
): Promise<ActionResult> {
  if (!membership.isConfigAdmin) {
    return { ok: false, message: "Only an administrator can invite a Chairman." };
  }
  const email = input.email.trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) {
    return { ok: false, message: "Enter a valid email address." };
  }
  if (membership.user.email && email === membership.user.email.toLowerCase()) {
    return { ok: false, message: "That's your own account." };
  }

  await db
    .insert(invitations)
    .values({
      email,
      role: "chairman",
      invitedByMembershipId: membership.membershipId,
    })
    .onConflictDoUpdate({
      target: [invitations.email, invitations.role],
      set: {
        invitedByMembershipId: membership.membershipId,
        acceptedAt: null,
        revokedAt: null,
        expiresAt: null,
        updatedAt: new Date(),
      },
    });
  await audit(membership, "member.invite", "invitation", null, null, { email, role: "chairman" });
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* Employee invitations (config-admin managed, token-based)            */
/* ------------------------------------------------------------------ */

async function employeeInvitationRow(invitationId: string) {
  return (
    await db.select().from(invitations).where(eq(invitations.id, invitationId)).limit(1)
  )[0];
}

/** Creates or refreshes a pending employee invitation and returns the raw token once. */
export async function createEmployeeInvitationAction(
  membership: WorkTrackMembership,
  input: {
    id: string;
    email: string;
    role: string;
    departmentId?: string | null;
    clientOrganisationIds?: string[];
  }
): Promise<ActionResult> {
  const denied = configAdminOnly(membership);
  if (denied) return denied;

  const email = normalizeEmail(input.email);
  const checked = validateInvitationAssignment({ email, role: input.role });
  if (!checked.ok) return checked;

  const departmentId = input.departmentId || null;
  if (departmentId) {
    const department = isUuid(departmentId)
      ? (await db.select().from(departments).where(eq(departments.id, departmentId)).limit(1))[0]
      : undefined;
    if (!department?.isActive) return { ok: false, message: "Select an active department." };
  }
  const clientIds = [...new Set(Array.isArray(input.clientOrganisationIds) ? input.clientOrganisationIds : [])];
  if (clientIds.length) {
    const found = clientIds.every(isUuid)
      ? await db
          .select({ id: organisations.id })
          .from(organisations)
          .where(and(inArray(organisations.id, clientIds), eq(organisations.kind, "client"), eq(organisations.isActive, true)))
      : [];
    if (found.length !== clientIds.length) return { ok: false, message: "Choose active client organisations only." };
  }

  const token = generateInvitationToken();
  const saved = await db.transaction(async (tx) => {
    const values = {
      email,
      role: input.role as InvitableRole,
      invitedByMembershipId: membership.membershipId,
      tokenHash: hashInvitationToken(token),
      tokenCipher: encryptInvitationToken(token),
      expiresAt: invitationExpiry(),
      revokedAt: null,
      acceptedAt: null,
      employerOrganisationId: await internalEmployerId(tx),
      departmentId,
      // Replaced by the department and client access above.
      clientOrganisationId: null,
      workArrangement: null,
      teamId: null,
      updatedAt: new Date(),
    };
    // One invitation per email and role: inviting again refreshes the same row.
    const [row] = await tx
      .insert(invitations)
      .values({ id: input.id, ...values })
      .onConflictDoUpdate({ target: [invitations.email, invitations.role], set: values })
      .returning({ id: invitations.id });
    await tx.delete(invitationOrganisations).where(eq(invitationOrganisations.invitationId, row.id));
    if (clientIds.length) {
      await tx.insert(invitationOrganisations).values(clientIds.map((organisationId) => ({ invitationId: row.id, organisationId })));
    }
    return row;
  });
  await audit(membership, "member.invite_employee", "invitation", saved.id, null, {
    email,
    role: input.role,
    departmentId,
    clientOrganisationIds: clientIds,
  });
  // Email delivery happens AFTER the invitation commit — Graph latency must
  // never hold the DB transaction open, and a send failure never loses the invite.
  const delivery = await deliverInvitationEmail(saved.id);
  return {
    ok: true,
    inviteId: saved.id,
    inviteToken: token,
    emailStatus: delivery.status,
    ...(delivery.detail && delivery.status === "failed" ? { emailError: delivery.detail } : {}),
  };
}

/** Regenerates the token and expiry for a pending invitation (resend). */
export async function resendEmployeeInvitationAction(
  membership: WorkTrackMembership,
  input: { invitationId: string }
): Promise<ActionResult> {
  const denied = configAdminOnly(membership);
  if (denied) return denied;
  const invite = await employeeInvitationRow(input.invitationId);
  if (!invite) return { ok: false, message: "Invitation not found." };
  if (invitationStatus(invite) !== "pending") {
    return { ok: false, message: "Only pending invitations can be resent." };
  }
  const token = generateInvitationToken();
  await db
    .update(invitations)
    .set({
      tokenHash: hashInvitationToken(token),
      tokenCipher: encryptInvitationToken(token),
      expiresAt: invitationExpiry(),
      updatedAt: new Date(),
    })
    .where(eq(invitations.id, invite.id));
  await audit(membership, "member.invite_resend", "invitation", invite.id, null, { email: invite.email });
  const delivery = await deliverInvitationEmail(invite.id);
  return {
    ok: true,
    inviteId: invite.id,
    inviteToken: token,
    emailStatus: delivery.status,
    ...(delivery.detail && delivery.status === "failed" ? { emailError: delivery.detail } : {}),
  };
}

/**
 * Retries email delivery for a pending invitation WITHOUT regenerating the
 * token — reuses the stored encrypted token so the link stays identical.
 */
export async function retryInvitationEmailAction(
  membership: WorkTrackMembership,
  input: { invitationId: string }
): Promise<ActionResult> {
  const denied = configAdminOnly(membership);
  if (denied) return denied;
  const invite = await employeeInvitationRow(input.invitationId);
  if (!invite) return { ok: false, message: "Invitation not found." };
  if (invitationStatus(invite) !== "pending") {
    return { ok: false, message: "Only pending invitations can be emailed." };
  }
  const delivery = await deliverInvitationEmail(invite.id);
  await audit(membership, "member.invite_email_retry", "invitation", invite.id, null, {
    email: invite.email,
    emailStatus: delivery.status,
  });
  return {
    ok: true,
    emailStatus: delivery.status,
    ...(delivery.detail && delivery.status === "failed" ? { emailError: delivery.detail } : {}),
  };
}

export async function revokeEmployeeInvitationAction(
  membership: WorkTrackMembership,
  input: { invitationId: string }
): Promise<ActionResult> {
  const denied = configAdminOnly(membership);
  if (denied) return denied;
  const invite = await employeeInvitationRow(input.invitationId);
  if (!invite) return { ok: false, message: "Invitation not found." };
  if (invitationStatus(invite) !== "pending") {
    return { ok: false, message: "Only pending invitations can be revoked." };
  }
  await db
    .update(invitations)
    .set({ revokedAt: new Date(), updatedAt: new Date() })
    .where(eq(invitations.id, invite.id));
  await audit(membership, "member.invite_revoke", "invitation", invite.id, null, { email: invite.email });
  return { ok: true };
}

/**
 * Redeems a token invitation after Entra sign-in. The invited email must match
 * the authenticated identity; all assignments come from the stored invitation.
 */
export async function acceptEmployeeInvitation(
  identity: { oid?: string; tid?: string; email?: string | null; name?: string | null },
  rawToken: string
): Promise<{ ok: true; role: "staff" | "hr" } | { ok: false; message: string }> {
  if (!identity.oid || !identity.tid || !identity.email) {
    return { ok: false, message: "Your Microsoft account could not be verified." };
  }
  const tokenHash = hashInvitationToken(rawToken);
  const invite = (
    await db.select().from(invitations).where(eq(invitations.tokenHash, tokenHash)).limit(1)
  )[0];
  if (!invite || !invite.tokenHash) {
    return { ok: false, message: "This invitation link is invalid." };
  }
  const status = invitationStatus(invite);
  if (status === "accepted") return { ok: false, message: "This invitation has already been used." };
  if (status === "revoked") return { ok: false, message: "This invitation has been revoked." };
  if (status === "expired") return { ok: false, message: "This invitation has expired. Ask your administrator for a new one." };
  if (invite.email !== normalizeEmail(identity.email)) {
    return { ok: false, message: "This invitation was issued to a different email address." };
  }
  if (invite.role !== "staff" && invite.role !== "hr") {
    return { ok: false, message: "This invitation cannot be redeemed here." };
  }
  // Only the owner changes the owner's account, including through an invitation.
  const owner = await ownerIdentity(db);
  if (isIdentity(owner, { tenantId: identity.tid, objectId: identity.oid })) {
    const inviter = invite.invitedByMembershipId
      ? (await db.select().from(memberships).where(eq(memberships.id, invite.invitedByMembershipId)).limit(1))[0]
      : undefined;
    if (!inviter || !isIdentity(owner, { tenantId: inviter.microsoftTenantId, objectId: inviter.microsoftObjectId })) {
      return { ok: false, message: "This is the owner's account. Only the owner can change it." };
    }
  }

  // Reuse an existing employee profile for this Entra identity when present.
  const existingMemberships = await db
    .select({ employeeId: memberships.employeeId })
    .from(memberships)
    .where(
      and(
        eq(memberships.microsoftTenantId, identity.tid),
        eq(memberships.microsoftObjectId, identity.oid)
      )
    );
  let employeeId = existingMemberships.find((row) => row.employeeId)?.employeeId ?? null;

  // Invitations made before client access lists held a single client.
  const invited = await db
    .select({ organisationId: invitationOrganisations.organisationId })
    .from(invitationOrganisations)
    .where(eq(invitationOrganisations.invitationId, invite.id));
  const clientIds = [...new Set([...invited.map((row) => row.organisationId), ...(invite.clientOrganisationId ? [invite.clientOrganisationId] : [])])];

  const profile = await db.transaction(async (tx) => {
    let id = employeeId;
    if (id) {
      const current = (await tx.select().from(employees).where(eq(employees.id, id)).limit(1))[0];
      // An existing profile only gains what the invitation grants; nothing is replaced
      // except the department the administrator chose.
      await tx
        .update(employees)
        .set({
          employerOrganisationId: current?.employerOrganisationId ?? invite.employerOrganisationId,
          departmentId: invite.departmentId ?? current?.departmentId ?? null,
          updatedAt: new Date(),
        })
        .where(eq(employees.id, id));
    } else {
      const fullName =
        identity.name?.trim() ||
        identity.email!.split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
      id = (
        await tx
          .insert(employees)
          .values({
            employeeCode: `emp-${identity.oid!.slice(0, 8)}`,
            fullName,
            jobTitle: "Team Member",
            department: "",
            employerOrganisationId: invite.employerOrganisationId ?? (await internalEmployerId(tx)),
            departmentId: invite.departmentId,
          })
          .returning({ id: employees.id })
      )[0]?.id ?? null;
    }
    if (!id) return null;
    for (const organisationId of clientIds) await grantClientAccess(tx, id, organisationId, invite.invitedByMembershipId);
    return { employeeId: id };
  });
  if (!profile) return { ok: false, message: "Your employee profile could not be created." };
  employeeId = profile.employeeId;

  await db
    .insert(memberships)
    .values({
      role: invite.role,
      microsoftTenantId: identity.tid,
      microsoftObjectId: identity.oid,
      employeeId,
      isActive: true,
    })
    .onConflictDoNothing();
  await db
    .update(memberships)
    // An invitation grants a role, never administrator rights.
    .set({ isActive: true, isConfigAdmin: false, suspendedAt: null, employeeId, updatedAt: new Date() })
    .where(
      and(
        eq(memberships.microsoftTenantId, identity.tid),
        eq(memberships.microsoftObjectId, identity.oid),
        eq(memberships.role, invite.role),
        eq(memberships.isActive, false)
      )
    );

  await db
    .update(invitations)
    .set({ acceptedAt: new Date(), updatedAt: new Date() })
    .where(eq(invitations.id, invite.id));
  await db.insert(auditEvents).values({
    action: "member.invite_accept",
    entityType: "invitation",
    entityId: invite.id,
    newValues: { email: invite.email, role: invite.role, employeeId },
  });
  return { ok: true, role: invite.role as "staff" | "hr" };
}

/* ------------------------------------------------------------------ */
/* Self-service registration                                          */
/* ------------------------------------------------------------------ */

/**
 * Self-service staff registration. Called only after the onboarding form is
 * completed — nothing is provisioned at Microsoft sign-in time. Identity
 * comes from the verified Auth.js session (tid/oid); the client never
 * supplies employee ids, orgs it isn't allowed, or roles.
 *
 * Idempotent: if a staff membership already exists for this identity the
 * call succeeds without creating duplicates (safe resume after abandonment).
 * A transaction-scoped advisory lock serializes concurrent submissions for
 * the same identity so two tabs cannot create duplicate employees.
 */
export async function completeStaffOnboarding(
  identity: { oid?: string; tid?: string; name?: string | null },
  input: {
    jobTitle?: string;
    /** Still sent by the mobile prototype; kept only as a hint for the administrator. */
    department?: string;
  }
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!identity.oid || !identity.tid) {
    return { ok: false, message: "Your Microsoft account could not be verified." };
  }
  const oid = identity.oid;
  const tid = identity.tid;

  const jobTitle = validateProfileField(input.jobTitle, 80) || "Team Member";
  const department = validateProfileField(input.department, 80);

  try {
    return await db.transaction(async (tx) => {
      // Serializes concurrent registrations for the same Entra identity.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`${tid}:${oid}`}))`
      );

      // Resume-safe / no duplicate roles: any existing ACTIVE membership for
      // this identity means onboarding is already complete (any role).
      const existing = await tx
        .select({ isActive: memberships.isActive })
        .from(memberships)
        .where(
          and(
            eq(memberships.microsoftTenantId, tid),
            eq(memberships.microsoftObjectId, oid)
          )
        );
      if (existing.some((row) => row.isActive)) return { ok: true as const };
      // Only deactivated memberships: an administrator decides, not this form.
      if (existing.length > 0) {
        return {
          ok: false as const,
          message: "Your account was deactivated. Ask an administrator to reactivate it.",
        };
      }

      // A deactivated employee profile must be reactivated by an admin —
      // self-service must not resurrect it.
      const employeeCode = `emp-${oid.slice(0, 8)}`;
      const existingEmployee = (
        await tx.select().from(employees).where(eq(employees.employeeCode, employeeCode)).limit(1)
      )[0];
      if (existingEmployee && !existingEmployee.isActive) {
        return {
          ok: false as const,
          message: "Your account was deactivated. Ask an administrator to reactivate it.",
        };
      }

      const employerOrganisationId =
        existingEmployee?.employerOrganisationId ?? (await internalEmployerId(tx));
      const fullName =
        identity.name?.trim() ||
        `Team Member ${oid.slice(0, 8).toUpperCase()}`;

      let employeeId = existingEmployee?.id ?? null;
      if (employeeId) {
        await tx
          .update(employees)
          .set({ fullName, jobTitle, department, employerOrganisationId, isActive: true, updatedAt: new Date() })
          .where(eq(employees.id, employeeId));
      } else {
        employeeId = (
          await tx
            .insert(employees)
            .values({ employeeCode, fullName, jobTitle, department, employerOrganisationId })
            .returning({ id: employees.id })
        )[0]?.id ?? null;
      }
      if (!employeeId) return { ok: false as const, message: "Your employee profile could not be created." };

      // Registering grants no client access and no department: an administrator does that.

      await tx
        .insert(memberships)
        .values({
          role: "staff",
          microsoftTenantId: tid,
          microsoftObjectId: oid,
          employeeId,
          isActive: true,
        })
        .onConflictDoNothing();

      await tx.insert(auditEvents).values({
        action: "member.self_register",
        entityType: "employee",
        entityId: employeeId,
        newValues: { employerOrganisationId },
      });
      return { ok: true as const };
    });
  } catch (e) {
    // Concurrent submission lost the unique-index race — treat as success.
    if (typeof e === "object" && e !== null && (e as { code?: string }).code === "23505") {
      return { ok: true };
    }
    throw e;
  }
}
