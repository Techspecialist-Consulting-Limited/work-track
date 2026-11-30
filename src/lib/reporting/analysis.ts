/**
 * Every figure management sees comes from here. Pure, so the screens and the exports use the
 * same rules.
 *
 * Activity time is each entry counted in full. Time covered counts each minute once per person
 * and is never merged between people. Overlapping time is not divided between organisations.
 * Normal time and overtime are the recorded values.
 */
import { dayMetrics, timeCoverage, unionMinutes, type Interval } from "@/lib/worklog/coverage";
import { classifyWorkInterval, WORKTRACK_SCHEDULE } from "@/lib/worktrack/schedule-config";
import type { WorkLocation } from "@/lib/worklog/types";
import type { ReportBreak, ReportData, ReportNote, ReportPerson, ReportRecord } from "./types";

export type Hours = "all" | "normal" | "overtime";
export type AccountStatus = "all" | "active" | "inactive";
export type GroupBy = "organisation" | "service" | "employee" | "department" | "date";

/** Stands for "not recorded" in the organisation, project and department filters. */
export const NONE = "none";

export interface Filters {
  employeeIds: string[];
  organisationIds: string[];
  /** Project or service ids, or `none:<organisation>` for older records without one. */
  serviceKeys: string[];
  departmentIds: string[];
  locations: WorkLocation[];
  hours: Hours;
  status: AccountStatus;
  search: string;
}

export const NO_FILTERS: Filters = {
  employeeIds: [], organisationIds: [], serviceKeys: [], departmentIds: [], locations: [], hours: "all", status: "all", search: "",
};

export const serviceKey = (record: Pick<ReportRecord, "serviceId" | "organisationId">) =>
  record.serviceId ?? `${NONE}:${record.organisationId ?? NONE}`;

/* ---------------- dates ---------------- */

export function shiftDate(key: string, days: number): string {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days, 12)).toISOString().slice(0, 10);
}

/** 1 for Monday to 7 for Sunday. */
const weekday = (key: string) => new Date(`${key}T12:00:00Z`).getUTCDay() || 7;

export type Preset = "today" | "yesterday" | "thisWeek" | "lastWeek" | "thisMonth" | "custom";

export const PRESET_LABELS: Record<Preset, string> = {
  today: "Today", yesterday: "Yesterday", thisWeek: "This week", lastWeek: "Last week", thisMonth: "This month", custom: "Custom range",
};

/** Weeks start on Monday; "this" periods end today. */
export function presetRange(preset: Exclude<Preset, "custom">, today: string): { from: string; to: string } {
  const monday = shiftDate(today, 1 - weekday(today));
  if (preset === "today") return { from: today, to: today };
  if (preset === "yesterday") return { from: shiftDate(today, -1), to: shiftDate(today, -1) };
  if (preset === "thisWeek") return { from: monday, to: today };
  if (preset === "lastWeek") return { from: shiftDate(monday, -7), to: shiftDate(monday, -1) };
  return { from: `${today.slice(0, 8)}01`, to: today };
}

/* ---------------- the measures ---------------- */

export function countedMinutes(record: ReportRecord, hours: Hours): number {
  if (hours === "normal") return record.normalMinutes;
  if (hours === "overtime") return record.overtimeMinutes;
  return record.durationMinutes;
}

/**
 * When the counted time happened, or null when the record does not establish it: part of the
 * entry is counted and the schedule does not reproduce the stored split.
 */
export function countedIntervals(record: ReportRecord, hours: Hours): Interval[] | null {
  const whole: Interval = [new Date(record.startAt).getTime(), new Date(record.endAt).getTime()];
  const counted = countedMinutes(record, hours);
  if (counted <= 0) return [];
  if (hours === "all" || counted === record.durationMinutes) return [whole];
  const wanted = hours === "normal" ? "NORMAL" : "OVERTIME";
  const parts = classifyWorkInterval(new Date(record.startAt), new Date(record.endAt))
    .filter((segment) => segment.classification === wanted)
    .map((segment): Interval => [segment.startedAt.getTime(), segment.endedAt.getTime()]);
  const minutes = parts.reduce((total, [start, end]) => total + Math.round((end - start) / 60_000), 0);
  return minutes === counted ? parts : null;
}

export interface Flags {
  /** Shares some time with another of the same person's entries. */
  overlaps: boolean;
  /** Same person, times, work and description as another entry. */
  duplicate: boolean;
  /** Overlaps an entry that records the shared time differently as normal or overtime. */
  conflict: boolean;
}

export type Row = ReportRecord & Flags & { counted: number };

const byTime = (a: ReportRecord, b: ReportRecord) =>
  a.startAt.localeCompare(b.startAt) || a.endAt.localeCompare(b.endAt) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

/** Marks each record against all of that person's records, whatever is filtered later. */
export function flagRecords(records: ReportRecord[]): Map<string, Flags> {
  const flags = new Map<string, Flags>(records.map((r) => [r.id, { overlaps: false, duplicate: false, conflict: false }]));
  const people = new Map<string, ReportRecord[]>();
  for (const record of records) {
    const own = people.get(record.employeeId);
    if (own) own.push(record);
    else people.set(record.employeeId, [record]);
  }
  for (const own of people.values()) {
    own.sort(byTime);
    const seen = new Map<string, string>();
    let reach = "";
    let holder = "";
    for (const record of own) {
      if (record.startAt < reach) {
        flags.get(record.id)!.overlaps = true;
        flags.get(holder)!.overlaps = true;
      }
      if (record.endAt > reach) {
        reach = record.endAt;
        holder = record.id;
      }
      const signature = [record.startAt, record.endAt, record.organisationId, record.serviceId, record.earlier?.label,
        record.description.trim().replace(/\s+/g, " ").toLocaleLowerCase()].join("\u0000");
      const first = seen.get(signature);
      if (first) {
        flags.get(first)!.duplicate = true;
        flags.get(record.id)!.duplicate = true;
      } else seen.set(signature, record.id);
    }
    for (const conflict of timeCoverage(own).conflicts) {
      for (const id of conflict.entryIds) flags.get(id)!.conflict = true;
    }
  }
  return flags;
}

/** The records that match every filter, in time order, with how many minutes of each count. */
export function filterRows(data: ReportData, filters: Filters): Row[] {
  const flags = flagRecords(data.records);
  const people = new Map(data.people.map((p) => [p.id, p]));
  const has = <T,>(chosen: T[], value: T) => !chosen.length || chosen.includes(value);
  const term = filters.search.trim().toLocaleLowerCase();
  return data.records
    .filter((record) =>
      has(filters.employeeIds, record.employeeId) &&
      (filters.status === "all" || people.get(record.employeeId)?.active === (filters.status === "active")) &&
      has(filters.organisationIds, record.organisationId ?? NONE) &&
      has(filters.serviceKeys, serviceKey(record)) &&
      has(filters.departmentIds, record.departmentId ?? NONE) &&
      has(filters.locations, record.location) &&
      (filters.hours === "all" || countedMinutes(record, filters.hours) > 0) &&
      (!term || record.description.toLocaleLowerCase().includes(term)))
    .sort(byTime)
    .map((record) => ({ ...record, ...flags.get(record.id)!, counted: countedMinutes(record, filters.hours) }));
}

export interface Summary {
  people: number;
  entries: number;
  /** Counted minutes of every matching entry added up. */
  activityMinutes: number;
  /** Counted time with each minute once per person. */
  coveredMinutes: number;
  /** Counted activity that is counted more than once because entries overlap. */
  overlapMinutes: number;
  /** Entries left out of time covered because when their counted time happened isn't recorded. */
  uncovered: number;
  /** Full length of the matching entries, whatever portion is counted. */
  fullMinutes: number;
  normalMinutes: number;
  overtimeMinutes: number;
  overtimeCoveredMinutes: number;
  overtimeUncovered: number;
  conflicts: number;
}

function coverage(rows: ReportRecord[], hours: Hours) {
  const people = new Map<string, Interval[]>();
  let known = 0;
  let unknown = 0;
  for (const row of rows) {
    const parts = countedIntervals(row, hours);
    if (!parts) {
      unknown++;
      continue;
    }
    known += countedMinutes(row, hours);
    const own = people.get(row.employeeId);
    if (own) own.push(...parts);
    else people.set(row.employeeId, [...parts]);
  }
  let covered = 0;
  for (const own of people.values()) covered += unionMinutes(own);
  return { covered, overlap: Math.max(0, known - covered), unknown };
}

export function summarise(rows: ReportRecord[], hours: Hours = "all"): Summary {
  const total = (pick: (r: ReportRecord) => number) => rows.reduce((sum, row) => sum + pick(row), 0);
  const counted = coverage(rows, hours);
  const overtime = coverage(rows, "overtime");
  return {
    people: new Set(rows.map((r) => r.employeeId)).size,
    entries: rows.length,
    activityMinutes: total((r) => countedMinutes(r, hours)),
    coveredMinutes: counted.covered,
    overlapMinutes: counted.overlap,
    uncovered: counted.unknown,
    fullMinutes: total((r) => r.durationMinutes),
    normalMinutes: total((r) => r.normalMinutes),
    overtimeMinutes: total((r) => r.overtimeMinutes),
    overtimeCoveredMinutes: overtime.covered,
    overtimeUncovered: overtime.unknown,
    conflicts: timeCoverage(rows).conflicts.length,
  };
}

/* ---------------- grouping ---------------- */

export function groupKey(record: ReportRecord, by: GroupBy): string {
  if (by === "organisation") return record.organisationId ?? NONE;
  if (by === "service") return serviceKey(record);
  if (by === "employee") return record.employeeId;
  if (by === "department") return record.departmentId ?? NONE;
  return record.date;
}

export interface Group<R extends ReportRecord = Row> {
  key: string;
  rows: R[];
  summary: Summary;
}

/** Groups in date order for dates; otherwise the most time first. */
export function groupRows<R extends ReportRecord>(rows: R[], by: GroupBy, hours: Hours): Group<R>[] {
  const groups = new Map<string, R[]>();
  for (const row of rows) {
    const key = groupKey(row, by);
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }
  const result = [...groups].map(([key, own]) => ({ key, rows: own, summary: summarise(own, hours) }));
  const measure = (g: Group<R>) => (by === "employee" ? g.summary.coveredMinutes : g.summary.activityMinutes);
  return result.sort((a, b) => (by === "date" ? a.key.localeCompare(b.key) : measure(b) - measure(a) || a.key.localeCompare(b.key)));
}

/**
 * What a person mainly worked on in the records given: the project or service with the most
 * recorded activity, the earlier one when two are equal. `others` counts the rest.
 */
export function projectFocus<R extends ReportRecord>(records: R[], hours: Hours = "all") {
  const projects = [...Map.groupBy(records, serviceKey)].map(([key, own]) => {
    const rows = [...own].sort(byTime);
    return { key, rows, minutes: rows.reduce((total, row) => total + countedMinutes(row, hours), 0) };
  });
  projects.sort((a, b) => b.minutes - a.minutes || byTime(a.rows[0], b.rows[0]) || a.key.localeCompare(b.key));
  const main = projects[0];
  if (!main) return null;
  return {
    rows: main.rows,
    /** The first record that says what was done. */
    sample: main.rows.find((row) => row.description.trim()) ?? main.rows[0],
    others: projects.length - 1,
  };
}

/** Time for the in-house organisation, for clients, and for records naming no organisation. */
export function internalSplit(data: ReportData, rows: ReportRecord[], hours: Hours) {
  const internal = new Set(data.organisations.filter((o) => o.isInternal).map((o) => o.id));
  return {
    internal: summarise(rows.filter((r) => r.organisationId && internal.has(r.organisationId)), hours),
    external: summarise(rows.filter((r) => r.organisationId && !internal.has(r.organisationId)), hours),
    unclassified: summarise(rows.filter((r) => !r.organisationId), hours),
  };
}

/* ---------------- the Team Board ---------------- */

export interface BoardOptions {
  search: string;
  /** An organisation id, or "" for all. */
  organisationId: string;
  status: "all" | "logged" | "none";
}

export interface BoardRow {
  person: ReportPerson;
  rows: Row[];
  summary: Summary;
  logged: boolean;
}

export interface Board {
  rows: BoardRow[];
  /** People shown who reported work, counting only current staff when a population is given. */
  logged: number;
  /** Current staff who could have reported; null for past dates and organisation views. */
  population: number | null;
  /** People who reported but are not part of the population. */
  others: number;
  entries: number;
  coveredMinutes: number;
  overtimeMinutes: number;
}

/**
 * One day, one row per person. An organisation filter selects that organisation's entries, so
 * only people with such work are shown. Figures describe exactly the rows shown. How many were
 * expected is stated only for today: who was employed on an earlier date is not recorded.
 */
export function teamBoard(data: ReportData, date: string, options: BoardOptions): Board {
  const filters: Filters = { ...NO_FILTERS, organisationIds: options.organisationId ? [options.organisationId] : [] };
  const matching = filterRows({ ...data, records: data.records.filter((r) => r.date === date) }, filters);
  const term = options.search.trim().toLocaleLowerCase();
  const found = data.people.filter((p) => !term || `${p.name} ${p.jobTitle}`.toLocaleLowerCase().includes(term));
  const all = found
    .map((person): BoardRow => {
      const rows = matching.filter((r) => r.employeeId === person.id);
      return { person, rows, summary: summarise(rows), logged: rows.length > 0 };
    })
    .filter((row) => row.logged || (row.person.eligible && !options.organisationId));
  const rows = all
    .filter((row) => options.status === "all" || row.logged === (options.status === "logged"))
    .sort((a, b) => a.person.name.localeCompare(b.person.name) || a.person.id.localeCompare(b.person.id));

  const counted = date === data.today && !options.organisationId;
  const logged = rows.filter((r) => r.logged);
  const shown = summarise(rows.flatMap((r) => r.rows));
  return {
    rows,
    logged: counted ? logged.filter((r) => r.person.eligible).length : logged.length,
    population: counted ? found.filter((p) => p.eligible).length : null,
    others: counted ? logged.filter((r) => !r.person.eligible).length : 0,
    entries: shown.entries,
    coveredMinutes: shown.coveredMinutes,
    overtimeMinutes: shown.overtimeMinutes,
  };
}

/* ---------------- one person's day ---------------- */

export type TimelineItem = { kind: "work"; row: Row } | { kind: "break"; rest: ReportBreak };

export function personDay(data: ReportData, employeeId: string, date: string, now: Date) {
  const rows = filterRows({ ...data, records: data.records.filter((r) => r.date === date) }, { ...NO_FILTERS, employeeIds: [employeeId] });
  const breaks = data.breaks.filter((b) => b.employeeId === employeeId && b.date === date).sort((a, b) => a.startAt.localeCompare(b.startAt) || a.id.localeCompare(b.id));
  // Stable: work comes before a break that starts at the same moment.
  const timeline: TimelineItem[] = [
    ...rows.map((row): TimelineItem => ({ kind: "work", row })),
    ...breaks.map((rest): TimelineItem => ({ kind: "break", rest })),
  ].sort((a, b) => (a.kind === "work" ? a.row.startAt : a.rest.startAt).localeCompare(b.kind === "work" ? b.row.startAt : b.rest.startAt));
  return {
    rows,
    breaks,
    timeline,
    summary: summarise(rows),
    breakMinutes: dayMetrics(rows, breaks, date, now).breakMinutes,
    notes: data.notes.filter((n): n is ReportNote => n.unlinked && n.employeeId === employeeId && n.date === date),
  };
}

/* ---------------- gaps and quality ---------------- */

/** Past and present weekdays in the range with no work recorded by this person. Leave and holidays are not known. */
export function weekdaysWithoutWork(data: ReportData, employeeId: string): string[] {
  const worked = new Set(data.records.filter((r) => r.employeeId === employeeId).map((r) => r.date));
  const days: string[] = [];
  const last = data.to < data.today ? data.to : data.today;
  for (let day = data.from; day <= last; day = shiftDate(day, 1)) {
    if ((WORKTRACK_SCHEDULE.workingDays as readonly number[]).includes(weekday(day)) && !worked.has(day)) days.push(day);
  }
  return days;
}

export function qualityCounts(rows: Row[]) {
  const count = (test: (r: Row) => boolean) => rows.filter(test).length;
  return [
    { label: "Older records", count: count((r) => r.origin !== "app") },
    { label: "Rebuilt older records", count: count((r) => r.origin === "legacy_rebuilt") },
    { label: "No description", count: count((r) => !r.description.trim()) },
    { label: "Location not recorded", count: count((r) => r.location === "unknown") },
    { label: "No project or service", count: count((r) => !r.serviceId) },
    { label: "No organisation", count: count((r) => !r.organisationId) },
    { label: "No department", count: count((r) => !r.departmentId) },
    { label: "Overlapping another entry", count: count((r) => r.overlaps) },
    { label: "Identical to another entry", count: count((r) => r.duplicate) },
    { label: "Conflicting normal and overtime", count: count((r) => r.conflict) },
    { label: "Overtime interval not established", count: count((r) => countedIntervals(r, "overtime") === null) },
  ].filter((item) => item.count > 0);
}
