/**
 * Who may see a support request, and as what. Pure rules, used by every support route.
 *
 * "mine" is the person's own requests, from their staff or HR workspace.
 * "inbox" is everyone's, and needs administrator permission.
 * Without a view (the mobile client), a person's own requests come first.
 */

export type SupportView = "mine" | "inbox";
export type SupportMode = "staff" | "management";
export type SupportScope = { type: "staff"; employeeId: string } | { type: "management" };

interface Viewer {
  role: "staff" | "hr" | "chairman";
  employeeId: string | null;
  isConfigAdmin: boolean;
}

export const supportView = (value: unknown): SupportView | undefined =>
  value === "mine" || value === "inbox" ? value : undefined;

/** The employee this person raises requests as, if they have a staff or HR workspace. */
export const requesterId = (viewer: Viewer): string | null =>
  viewer.role === "staff" || viewer.role === "hr" ? viewer.employeeId : null;

/** Which requests a list may hold, or null when this person may not have that list. */
export function listScope(viewer: Viewer, view?: SupportView): SupportScope | null {
  const own = requesterId(viewer);
  if (view !== "inbox" && own) return { type: "staff", employeeId: own };
  if (view !== "mine" && viewer.isConfigAdmin) return { type: "management" };
  return null;
}

/** How this person acts on one request, or null when it is not theirs to see. */
export function requestMode(viewer: Viewer, ownerEmployeeId: string, view?: SupportView): SupportMode | null {
  if (view !== "inbox" && requesterId(viewer) === ownerEmployeeId) return "staff";
  if (view !== "mine" && viewer.isConfigAdmin) return "management";
  return null;
}
