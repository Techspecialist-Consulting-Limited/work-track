/**
 * Pure post-authentication routing rules for the web sign-in. No server-only
 * imports so unit tests can exercise them; the database reads that feed these
 * rules live in `complete-sign-in.ts`.
 */
import { pickWebRole, WORKTRACK_ROLES, type WorkTrackRole } from "./identity";

export type AccessState = "active" | "deactivated" | "none";

export type SignInStep =
  | { kind: "enter"; role: WorkTrackRole }
  | { kind: "choose-workspace"; roles: WorkTrackRole[] }
  | { kind: "onboarding" }
  | { kind: "open-invitation" }
  | { kind: "deactivated" };

export function resolveSignInStep(input: {
  accessState: AccessState;
  /** Roles of the identity's usable (active) memberships, read from the DB. */
  roles: readonly WorkTrackRole[];
  preferences: readonly (string | null | undefined)[];
  /** A redeemable staff/HR invitation exists for the signed-in email. */
  hasPendingInvitation: boolean;
}): SignInStep {
  // Deactivated accounts are reactivated by an administrator, never here.
  if (input.accessState === "deactivated") return { kind: "deactivated" };

  if (input.roles.length === 0) {
    // An invited person's team, client and role are already configured on the
    // invitation. Self-service onboarding would create a conflicting setup, so
    // they are sent to their single-use link instead.
    return input.hasPendingInvitation ? { kind: "open-invitation" } : { kind: "onboarding" };
  }

  const candidates = input.roles.map((role) => ({ role }));
  const role = pickWebRole(candidates, input.preferences);
  if (role) return { kind: "enter", role };

  return {
    kind: "choose-workspace",
    roles: WORKTRACK_ROLES.filter((r) => input.roles.includes(r)),
  };
}

/**
 * Plain-language message for the `?error=` code Auth.js appends when sign-in
 * fails. The code comes from the URL, so it only ever selects from this fixed
 * set and is never echoed back.
 */
export function signInErrorMessage(code: string | string[] | undefined): string | null {
  if (!code) return null;
  switch (Array.isArray(code) ? code[0] : code) {
    case "AccessDenied":
      return "That account isn’t allowed to use WorkTrack. Sign in with your work Microsoft account, or ask your administrator.";
    case "Configuration":
      return "Sign-in is unavailable right now. Try again in a few minutes, or tell your administrator.";
    default:
      return "Microsoft sign-in didn’t finish. Try again.";
  }
}
