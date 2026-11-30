/** How records are worded, on screen and in exports. Missing information is said, never filled in. */
import { formatMinutes, formatTime } from "@/lib/worklog/time";
import { WORK_STATUSES, workStatusLabel, type WorkStatus } from "@/lib/worklog/work-status";
import { NONE, type Filters, type GroupBy, type Row } from "./analysis";
import type { ReportData, ReportRecord } from "./types";
import type { WorkLocation } from "@/lib/worklog/types";

export const NOT_RECORDED = {
  organisation: "Unclassified",
  service: "Project / Service Not Recorded",
  description: "Description Not Recorded",
  location: "Location Not Recorded",
  department: "Department Not Recorded",
} as const;

/** The status recorded on an entry, in words. Older records usually have none. */
export const statusLabel = (record: Pick<ReportRecord, "workStatus">) => workStatusLabel(record.workStatus);

/** Each different status among some records, in a fixed order, with "none recorded" last. */
export function statusesOf(records: Pick<ReportRecord, "workStatus">[]): (WorkStatus | null)[] {
  const found = new Set(records.map((record) => record.workStatus ?? null));
  return [...WORK_STATUSES, null].filter((status) => found.has(status));
}

export const LOCATION_LABELS: Record<WorkLocation, string> = {
  office: "Office",
  home: "Home",
  other: "Other",
  unknown: NOT_RECORDED.location,
};

export const ORIGIN_LABELS = { app: "New entry", legacy: "Older record", legacy_rebuilt: "Rebuilt older record" } as const;

export const GROUP_LABELS: Record<GroupBy, string> = {
  organisation: "Organisation",
  service: "Project or service",
  employee: "Employee",
  department: "Department",
  date: "Date",
};

/** "6h 30m", or "0m". */
export const duration = formatMinutes;
export const timeRange = (record: { startAt: string; endAt: string | null }) =>
  `${formatTime(record.startAt)}–${record.endAt ? formatTime(record.endAt) : "now"}`;

const dayFormat = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" });
export const dayLabel = (key: string) => dayFormat.format(new Date(`${key}T12:00:00Z`));

export function lookup(data: ReportData) {
  const people = new Map(data.people.map((p) => [p.id, p]));
  const organisations = new Map(data.organisations.map((o) => [o.id, o]));
  const services = new Map(data.services.map((s) => [s.id, s]));
  const departments = new Map(data.departments.map((d) => [d.id, d]));
  return {
    person: (id: string) => people.get(id),
    personName: (id: string) => people.get(id)?.name ?? "Unknown employee",
    organisation: (id: string | null) => (id ? organisations.get(id)?.name : undefined) ?? NOT_RECORDED.organisation,
    isInternal: (id: string | null) => Boolean(id && organisations.get(id)?.isInternal),
    service: (record: ReportRecord) => (record.serviceId ? services.get(record.serviceId)?.name : undefined) ?? NOT_RECORDED.service,
    serviceType: (record: ReportRecord) => (record.serviceId ? services.get(record.serviceId)?.type : undefined),
    serviceById: (id: string) => services.get(id),
    department: (id: string | null) => (id ? departments.get(id)?.name : undefined) ?? NOT_RECORDED.department,
  };
}
export type Lookup = ReturnType<typeof lookup>;

export const description = (record: ReportRecord) => record.description.trim() || NOT_RECORDED.description;

/** The label an older record carried, named as such so it is not read as a project or a description. */
export const earlierLabel = (record: ReportRecord) => (record.earlier?.label ? `Earlier label: ${record.earlier.label}` : null);

export function dataNotes(record: Row): string[] {
  return [
    record.origin === "legacy_rebuilt" ? "Rebuilt older record" : record.origin === "legacy" ? "Older record" : null,
    !record.description.trim() ? "No description" : null,
    record.location === "unknown" ? "Location not recorded" : null,
    !record.serviceId ? "No project or service" : null,
    !record.organisationId ? "No organisation" : null,
    record.overlaps ? "Overlaps another entry" : null,
    record.duplicate ? "Identical to another entry" : null,
    record.conflict ? "Conflicting normal and overtime" : null,
  ].filter((note): note is string => Boolean(note));
}

export function groupName(data: ReportData, by: GroupBy, key: string, sample: ReportRecord): { label: string; context: string } {
  const names = lookup(data);
  if (by === "organisation") return { label: names.organisation(sample.organisationId), context: names.isInternal(sample.organisationId) ? "In-house" : sample.organisationId ? "Client" : "" };
  if (by === "service") return { label: names.service(sample), context: names.organisation(sample.organisationId) };
  if (by === "employee") {
    const person = names.person(key);
    return { label: names.personName(key), context: [person?.jobTitle, person && !person.active ? "Inactive" : ""].filter(Boolean).join(", ") };
  }
  if (by === "department") return { label: names.department(sample.departmentId), context: "" };
  return { label: dayLabel(key), context: "" };
}

/** The options of a project or service filter, each named with its organisation. */
export function serviceOptions(data: ReportData, organisationIds: string[]) {
  const names = lookup(data);
  const used = new Set(data.records.map((r) => r.serviceId ?? `${NONE}:${r.organisationId ?? NONE}`));
  const wanted = (id: string) => !organisationIds.length || organisationIds.includes(id);
  const configured = data.services
    .filter((s) => wanted(s.organisationId) && (!s.retired || used.has(s.id)))
    .map((s) => ({ id: s.id, label: s.name, group: names.organisation(s.organisationId), note: s.retired ? "Retired" : "" }));
  const missing = [...used]
    .filter((key) => key.startsWith(`${NONE}:`))
    .map((key) => key.slice(NONE.length + 1))
    .filter(wanted)
    .map((organisationId) => ({
      id: `${NONE}:${organisationId}`, label: NOT_RECORDED.service,
      group: names.organisation(organisationId === NONE ? null : organisationId), note: "",
    }));
  return [...configured, ...missing].sort((a, b) => a.group.localeCompare(b.group) || a.label.localeCompare(b.label));
}

/** The filters in words, for the screen's chips and the head of every export. */
export function describeFilters(data: ReportData, filters: Filters): { key: keyof Filters; label: string; value: string }[] {
  const names = lookup(data);
  const options = serviceOptions(data, []);
  const list: { key: keyof Filters; label: string; value: string }[] = [];
  const add = (key: keyof Filters, label: string, values: string[]) => {
    if (values.length) list.push({ key, label, value: values.join(", ") });
  };
  add("employeeIds", "Employee", filters.employeeIds.map(names.personName));
  add("organisationIds", "Organisation", filters.organisationIds.map((id) => names.organisation(id === NONE ? null : id)));
  add("serviceKeys", "Project or service", filters.serviceKeys.map((key) => {
    const option = options.find((o) => o.id === key) ?? (names.serviceById(key) && { label: names.serviceById(key)!.name, group: names.organisation(names.serviceById(key)!.organisationId) });
    return option ? `${option.group}: ${option.label}` : key;
  }));
  add("departmentIds", "Department", filters.departmentIds.map((id) => names.department(id === NONE ? null : id)));
  add("locations", "Location", filters.locations.map((l) => LOCATION_LABELS[l]));
  if (filters.hours !== "all") list.push({ key: "hours", label: "Hours", value: filters.hours === "normal" ? "Normal time only" : "Overtime only" });
  if (filters.status !== "all") list.push({ key: "status", label: "Account", value: filters.status === "active" ? "Active employees" : "Inactive employees" });
  if (filters.search.trim()) list.push({ key: "search", label: "Description contains", value: filters.search.trim() });
  return list;
}

/** What each figure means. Printed with every report. */
export const DEFINITIONS: [string, string][] = [
  ["Activity time", "Each work entry counted in full and added up."],
  ["Time covered", "The time a person's entries span, each minute once. Calculated for each person, then added."],
  ["Overlap", "Activity time counted more than once because entries overlap. It is not divided between clients or services, so their activity can add up to more than time covered."],
  ["Overtime", "The overtime recorded on each entry under the existing policy. Overlapping overtime entries are each counted."],
  ["Overtime covered", "Overtime time with each minute once per person, where the record establishes when it was."],
  ["Normal or overtime only", "Only that recorded portion of each entry is counted; the full duration is shown beside it."],
  ["Limits", "These are reported work logs. They are not attendance, leave, productivity or verified delivery. Breaks belong to no organisation."],
];
