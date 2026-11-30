/** Pure administration rules, shared by the server and unit tests. */

export type Status = "active" | "inactive" | "archived";
export type ServiceType = "project" | "service";

export const statusOf = (row: { isActive: boolean; archivedAt: Date | null }): Status =>
  row.archivedAt ? "archived" : row.isActive ? "active" : "inactive";

export const isStatus = (value: unknown): value is Status => value === "active" || value === "inactive" || value === "archived";

export const isUuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
