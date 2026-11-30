import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { eq, and, or, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { auth } from "./auth";
import { bearerTokenFrom, EntraTokenError, verifyWorkTrackBearerToken } from "./entra-token";
import { pickWebRole, selectMembershipRole, type WorkTrackRole } from "./identity";
import { WORKSPACE_ROLE_COOKIE } from "./cookies";
import { invitationStatus, normalizeEmail } from "@/lib/worklog/invitations";
import { db } from "@/lib/db";
import { auditEvents, employees, employeeTeams, invitations, memberships } from "@/lib/db/schema";

export type { WorkTrackRole } from "./identity";
export type ManagementRole = "hr" | "chairman";

export interface WorkTrackMembership {
  membershipId: string;
  role: WorkTrackRole;
  employeeId: string | null;
  /** Configuration permission, separate from management reporting access. */
  isConfigAdmin: boolean;
  /** Last team selected by a staff member (validated against employee_teams). */
  activeTeamId: string | null;
  employee: {
    id: string;
    fullName: string;
    jobTitle: string;
    department: string;
    avatarUrl: string | null;
  } | null;
  user: { id: string; name?: string | null; email?: string | null };
}

/**
 * Core membership resolution shared by cookie sessions and bearer tokens.
 * `requestedRole` is a hint validated against the identity's actual active
 * memberships — never trusted on its own.
 */
type MembershipRow = {
  membershipId: string;
  role: WorkTrackRole;
  employeeId: string | null;
  isConfigAdmin: boolean;
  activeTeamId: string | null;
  employee: {
    id: string;
    fullName: string;
    jobTitle: string;
    department: string;
    avatarUrl: string | null;
  } | null;
};

async function fetchMembershipRows(tid: string, oid: string): Promise<MembershipRow[]> {
  return db
    .select({
      membershipId: memberships.id,
      role: memberships.role,
      employeeId: memberships.employeeId,
      isConfigAdmin: memberships.isConfigAdmin,
      activeTeamId: memberships.activeTeamId,
      employee: {
        id: employees.id,
        fullName: employees.fullName,
        jobTitle: employees.jobTitle,
        department: employees.department,
        avatarUrl: employees.avatarUrl,
      },
    })
    .from(memberships)
    .leftJoin(employees, eq(memberships.employeeId, employees.id))
    .where(
      and(
        eq(memberships.microsoftTenantId, tid),
        eq(memberships.microsoftObjectId, oid),
        eq(memberships.isActive, true),
        or(isNull(employees.id), eq(employees.isActive, true))
      )
    );
}

function pickMembership(
  rows: MembershipRow[],
  requestedRole: string | null | undefined
): MembershipRow | null {
  const selection = selectMembershipRole(rows, requestedRole);
  if (!selection.ok) return null;
  const row = rows.find((r) => r.role === selection.role);
  if (!row || (row.employeeId && !row.employee)) return null;
  return row;
}

function toMembership(
  row: MembershipRow,
  user: { id?: string; name?: string | null; email?: string | null }
): WorkTrackMembership {
  return {
    membershipId: row.membershipId,
    role: row.role,
    employeeId: row.employeeId,
    isConfigAdmin: row.isConfigAdmin,
    activeTeamId: row.activeTeamId,
    employee: row.employeeId ? row.employee : null,
    user: { id: user.id ?? "", name: user.name, email: user.email },
  };
}

async function resolveMembership(identity: {
  tid: string;
  oid: string;
  requestedRole?: string | null;
  user: { id?: string; name?: string | null; email?: string | null };
}): Promise<WorkTrackMembership | null> {
  const rows = await fetchMembershipRows(identity.tid, identity.oid);
  const row = pickMembership(rows, identity.requestedRole);
  return row ? toMembership(row, identity.user) : null;
}

/** Resolve the signed-in identity to an active WorkTrack membership, or null. */
export async function getMembership(): Promise<WorkTrackMembership | null> {
  const session = await auth();
  const user = session?.user;
  if (!user) return null;

  const tid = (user as { tid?: string }).tid;
  const oid = (user as { oid?: string }).oid;
  const sessionRole = (user as { role?: string }).role;
  if (!tid || !oid) return null;

  const chosenRole = (await cookies()).get(WORKSPACE_ROLE_COOKIE)?.value;
  const rows = await fetchMembershipRows(tid, oid);
  const role = pickWebRole(rows, [chosenRole, sessionRole]);
  const row = role ? pickMembership(rows, role) : null;
  return row ? toMembership(row, { id: user.id ?? "", name: user.name, email: user.email }) : null;
}

/**
 * Lists every active membership an authenticated Entra identity holds —
 * used by the mobile session-discovery endpoint so the client can present
 * role selection. Each entry is server-verified; nothing is client-supplied.
 */
export async function listMembershipsForIdentity(identity: {
  tid: string;
  oid: string;
}): Promise<
  {
    role: WorkTrackRole;
    isConfigAdmin: boolean;
    employeeId: string | null;
    activeTeamId: string | null;
    employeeName: string | null;
  }[]
> {
  const rows = await fetchMembershipRows(identity.tid, identity.oid);
  return rows.map((row) => ({
    role: row.role,
    isConfigAdmin: row.isConfigAdmin,
    employeeId: row.employeeId,
    activeTeamId: row.activeTeamId,
    employeeName: row.employee?.fullName ?? null,
  }));
}

/**
 * Resolves a membership for an already-authenticated Entra identity
 * (used by mobile flows such as invitation redemption where the caller
 * verified the bearer token themselves).
 */
export async function getMembershipForIdentity(identity: {
  tid: string;
  oid: string;
  role?: string | null;
  name?: string | null;
  email?: string | null;
}): Promise<WorkTrackMembership | null> {
  return resolveMembership({
    tid: identity.tid,
    oid: identity.oid,
    requestedRole: identity.role,
    user: { name: identity.name, email: identity.email },
  });
}

/** Header carrying the role a multi-membership mobile user is acting as. */
export const MOBILE_ROLE_HEADER = "x-worktrack-role";

/**
 * Request-aware membership resolution for API routes.
 *
 * - `Authorization: Bearer <Entra access token>` → verified JWT → identity
 *   resolved against WorkTrack memberships. The role comes from the
 *   `x-worktrack-role` header and is validated against the identity's real
 *   memberships; single-membership identities resolve without it.
 * - No bearer header → falls back to the Auth.js cookie session (web).
 *
 * Returns null when unauthenticated; throws AuthzError(401) when the token
 * is invalid or the requested role is not held by the identity.
 */
export async function getRequestMembership(request: Request): Promise<WorkTrackMembership | null> {
  const token = bearerTokenFrom(request);
  if (!token) return getMembership();

  let identity;
  try {
    identity = await verifyWorkTrackBearerToken(token);
  } catch (e) {
    if (e instanceof EntraTokenError) {
      throw new AuthzError(401, "Invalid or expired access token.");
    }
    throw e;
  }

  const requestedRole = request.headers.get(MOBILE_ROLE_HEADER);
  const rows = await fetchMembershipRows(identity.tid, identity.oid);
  const selection = selectMembershipRole(rows, requestedRole);
  // Token is valid but the identity/role is not authorized — 403, not 401,
  // so clients don't treat it as a token-expiry problem.
  if (!selection.ok) {
    if (selection.reason === "role_required") {
      throw new AuthzError(
        403,
        "Multiple WorkTrack roles found — send the x-worktrack-role header."
      );
    }
    throw new AuthzError(403, "No active WorkTrack membership for this account.");
  }

  const row = pickMembership(rows, selection.role);
  if (!row) throw new AuthzError(403, "No active WorkTrack membership for this account.");
  return toMembership(row, { name: identity.name, email: identity.email });
}

export class AuthzError extends Error {
  constructor(
    public status: 401 | 403,
    message: string
  ) {
    super(message);
  }
}

export async function requireMembership(): Promise<WorkTrackMembership> {
  const membership = await getMembership();
  if (!membership) throw new AuthzError(401, "Authentication required.");
  return membership;
}

export async function requireStaff(): Promise<WorkTrackMembership & { employeeId: string }> {
  const membership = await requireMembership();
  if (membership.role !== "staff" || !membership.employeeId) {
    throw new AuthzError(403, "Staff access requires a staff membership linked to an employee.");
  }
  return membership as WorkTrackMembership & { employeeId: string };
}

export async function requireManagement(): Promise<WorkTrackMembership> {
  const membership = await requireMembership();
  if (membership.role !== "hr" && membership.role !== "chairman") {
    throw new AuthzError(403, "Management access required.");
  }
  return membership;
}

/**
 * Configuration permission is granted per membership and is deliberately
 * separate from HR/chairman reporting access. Every config mutation re-checks
 * this server-side.
 */
export async function requireConfigAdmin(): Promise<WorkTrackMembership> {
  const membership = await requireMembership();
  if (!membership.isConfigAdmin) {
    throw new AuthzError(403, "Configuration admin access required.");
  }
  return membership;
}

/** Team ids the given employee is explicitly assigned to. */
export async function getAuthorizedTeamIds(employeeId: string): Promise<string[]> {
  const rows = await db
    .select({ teamId: employeeTeams.teamId })
    .from(employeeTeams)
    .where(eq(employeeTeams.employeeId, employeeId));
  return rows.map((row) => row.teamId);
}

/** True when the employee belongs to the team. */
export async function isEmployeeInTeam(employeeId: string, teamId: string): Promise<boolean> {
  const rows = await db
    .select({ id: employeeTeams.id })
    .from(employeeTeams)
    .where(and(eq(employeeTeams.employeeId, employeeId), eq(employeeTeams.teamId, teamId)))
    .limit(1);
  return rows.length > 0;
}

/**
 * Classifies an Entra identity's WorkTrack access state regardless of
 * active flags — used during sign-in to distinguish "never registered"
 * from "deactivated" (which must be reactivated by an admin, not self-service).
 */
export async function identityAccessState(identity: {
  oid?: string;
  tid?: string;
}): Promise<"active" | "deactivated" | "none"> {
  if (!identity.oid || !identity.tid) return "none";
  const rows = await db
    .select({
      isActive: memberships.isActive,
      employeeActive: employees.isActive,
      hasEmployee: sql<boolean>`${memberships.employeeId} is not null`,
    })
    .from(memberships)
    .leftJoin(employees, eq(memberships.employeeId, employees.id))
    .where(
      and(
        eq(memberships.microsoftTenantId, identity.tid),
        eq(memberships.microsoftObjectId, identity.oid)
      )
    );
  if (rows.length === 0) {
    // Employee profile may exist without any membership row (edge case).
    const orphan = await db
      .select({ isActive: employees.isActive })
      .from(employees)
      .where(eq(employees.employeeCode, `emp-${identity.oid.slice(0, 8)}`))
      .limit(1);
    if (orphan.length > 0) return orphan[0].isActive ? "none" : "deactivated";
    return "none";
  }
  const anyUsable = rows.some(
    (r) => r.isActive && (!r.hasEmployee || r.employeeActive !== false)
  );
  return anyUsable ? "active" : "deactivated";
}

/**
 * Redeems a pending chairman invitation (issued by HR/chairman, matched on the
 * signed-in Entra email — there is no link for these). Revoked and expired
 * invitations are refused, and an identity that already has a chairman row,
 * active or not, is left untouched. Returns true when access was granted.
 */
export async function redeemChairmanInvitation(user: {
  oid?: string;
  tid?: string;
  email?: string | null;
}): Promise<boolean> {
  if (!user.oid || !user.tid || !user.email) return false;

  const invite = (
    await db
      .select()
      .from(invitations)
      .where(
        and(eq(invitations.email, normalizeEmail(user.email)), eq(invitations.role, "chairman"))
      )
      .limit(1)
  )[0];
  if (!invite || invitationStatus(invite) !== "pending") return false;
  // Only an administrator may grant Chairman access.
  if (invite.invitedByMembershipId) {
    const inviter = (
      await db.select({ isAdmin: memberships.isConfigAdmin, isActive: memberships.isActive }).from(memberships)
        .where(eq(memberships.id, invite.invitedByMembershipId)).limit(1)
    )[0];
    if (!inviter?.isAdmin || !inviter.isActive) return false;
  }

  const inserted = await db
    .insert(memberships)
    .values({
      role: "chairman",
      microsoftTenantId: user.tid,
      microsoftObjectId: user.oid,
      employeeId: null,
      isActive: true,
    })
    .onConflictDoNothing()
    .returning({ id: memberships.id });
  if (inserted.length === 0) return false;
  await db.insert(auditEvents).values({
    action: "member.invite_accept",
    entityType: "invitation",
    entityId: invite.id,
    newValues: { role: "chairman", membershipId: inserted[0].id },
  });

  await db
    .update(invitations)
    .set({ acceptedAt: new Date(), updatedAt: new Date() })
    .where(eq(invitations.id, invite.id));

  return true;
}

/** True when a staff/HR invitation link is still waiting to be used by this email. */
export async function hasPendingEmployeeInvitation(email: string | null | undefined): Promise<boolean> {
  if (!email) return false;
  const rows = await db
    .select()
    .from(invitations)
    .where(
      and(
        eq(invitations.email, normalizeEmail(email)),
        inArray(invitations.role, ["staff", "hr"]),
        isNotNull(invitations.tokenHash)
      )
    );
  return rows.some((invite) => invitationStatus(invite) === "pending");
}

/** Page-level guard: resolves membership and enforces the allowed roles. */
export async function requirePageAccess(
  allowed: WorkTrackRole[]
): Promise<WorkTrackMembership> {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const membership = await getMembership();
  if (!membership) redirect("/auth/complete");
  if (!allowed.includes(membership.role)) {
    redirect(membership.role === "staff" ? "/" : "/executive");
  }
  return membership;
}

/** Page-level guard for configuration screens (separate from reporting roles). */
export async function requireConfigAdminPage(): Promise<WorkTrackMembership> {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const membership = await getMembership();
  if (!membership) redirect("/auth/complete");
  if (!membership.isConfigAdmin) {
    redirect(membership.role === "staff" ? "/" : "/executive");
  }
  return membership;
}
