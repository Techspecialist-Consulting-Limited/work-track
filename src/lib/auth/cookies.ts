/** Cookie names and lifetimes used by the sign-in flows. */

/**
 * Role carried into the session JWT. Set only by the invitation flow, from the
 * stored invitation record. Always validated against real memberships.
 */
export const LOGIN_ROLE_COOKIE = "wt_login_role";
export const LOGIN_ROLE_MAX_AGE = 60 * 15; // 15 minutes

export const INVITE_TOKEN_COOKIE = "wt_invite_token";
export const INVITE_TOKEN_MAX_AGE = 60 * 30; // 30 minutes

/**
 * Workspace chosen after sign-in by someone who holds more than one role.
 * A preference only — ignored unless the identity actually holds that role.
 */
export const WORKSPACE_ROLE_COOKIE = "wt_workspace_role";
export const WORKSPACE_ROLE_MAX_AGE = 60 * 60 * 24 * 30; // matches the session

/** Every flow cookie; cleared at the start of a fresh sign-in. */
export const SIGN_IN_FLOW_COOKIES = [
  LOGIN_ROLE_COOKIE,
  INVITE_TOKEN_COOKIE,
  WORKSPACE_ROLE_COOKIE,
] as const;

export function flowCookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  };
}
