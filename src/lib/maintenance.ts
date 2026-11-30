/**
 * Recovery switch. Set WORKTRACK_MAINTENANCE on the host and redeploy:
 *   "read-only" — people can sign in and read; nothing new can be saved.
 *   "closed"    — nothing is served. Use when someone could see what they should not.
 * Unset (or "off") is normal service. No data is touched either way.
 */
export type MaintenanceMode = "off" | "read-only" | "closed";

export function maintenanceMode(value: string | undefined): MaintenanceMode {
  const wanted = value?.trim().toLowerCase();
  if (!wanted || wanted === "off") return "off";
  // A misspelt value must not leave the application open.
  return wanted === "read-only" ? "read-only" : "closed";
}

/** Signing in and out must keep working while the application is read-only. */
const SIGN_IN = /^\/(api\/auth(\/|$)|login\/?$|auth\/complete\/?$)/;

export function maintenanceRefusal(mode: MaintenanceMode, method: string, path: string): string | null {
  if (mode === "off") return null;
  if (mode === "closed") return "WorkTrack is paused for maintenance. Your saved work is safe. Please try again later.";
  if (method === "GET" || method === "HEAD" || method === "OPTIONS" || SIGN_IN.test(path)) return null;
  return "WorkTrack is read-only for maintenance, so this was not saved. Please try again later.";
}
