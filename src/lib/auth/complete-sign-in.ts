import "server-only";
import { eq } from "drizzle-orm";
import {
  hasPendingEmployeeInvitation,
  identityAccessState,
  listMembershipsForIdentity,
  redeemChairmanInvitation,
} from "./authorize";
import { resolveSignInStep, type SignInStep } from "./sign-in-flow";
import { db } from "@/lib/db";
import { invitations } from "@/lib/db/schema";
import { acceptEmployeeInvitation } from "@/lib/db/worklog-actions";
import { hashInvitationToken, invitationStatus } from "@/lib/worklog/invitations";

export interface SignInIdentity {
  oid: string;
  tid: string;
  email?: string | null;
  name?: string | null;
}

export type SignInOutcome = SignInStep | { kind: "invitation-failed"; message: string };

async function isUsedInvitation(token: string): Promise<boolean> {
  const invite = (
    await db
      .select()
      .from(invitations)
      .where(eq(invitations.tokenHash, hashInvitationToken(token)))
      .limit(1)
  )[0];
  return Boolean(invite) && invitationStatus(invite!) === "accepted";
}

/**
 * Everything that happens between a verified Microsoft sign-in and the first
 * WorkTrack screen. The identity must come from the server session. Roles are
 * only ever read from the database or granted by an invitation an
 * administrator issued; nothing here is chosen by the person signing in.
 */
export async function completeSignIn(input: {
  identity: SignInIdentity;
  inviteToken?: string;
  preferences: readonly (string | null | undefined)[];
}): Promise<SignInOutcome> {
  const { identity, inviteToken, preferences } = input;

  // An invitation link takes precedence over ordinary routing.
  if (inviteToken) {
    const accepted = await acceptEmployeeInvitation(identity, inviteToken);
    if (accepted.ok) return { kind: "enter", role: accepted.role };
    // The link cookie outlives redemption, so a used link falls through to the
    // person's real access instead of locking them out.
    if (!(await isUsedInvitation(inviteToken))) {
      return { kind: "invitation-failed", message: accepted.message };
    }
  }

  let accessState = await identityAccessState(identity);
  let held = await listMembershipsForIdentity(identity);

  if (
    accessState !== "deactivated" &&
    !held.some((m) => m.role === "chairman") &&
    (await redeemChairmanInvitation(identity))
  ) {
    accessState = "active";
    held = await listMembershipsForIdentity(identity);
  }

  const roles = held.map((m) => m.role);
  return resolveSignInStep({
    accessState,
    roles,
    preferences,
    hasPendingInvitation:
      roles.length === 0 && (await hasPendingEmployeeInvitation(identity.email)),
  });
}
