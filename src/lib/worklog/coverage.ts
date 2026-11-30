/**
 * The approved time measures (requirements, section 9). Pure, so the same figures can be used
 * by the staff screen, exports and later management reporting.
 *
 * Recorded activity time is the sum of every entry. Time covered counts each minute once per
 * person. Covered time is what people reported, not verified attendance.
 */
import { WORKTRACK_SCHEDULE, zonedDateTimeToDate } from "@/lib/worktrack/schedule-config";
import { dateKeyOf, splitIntervalMinutes } from "./time";
import { breakDeadline } from "./validation";
import type { BreakEntry, WorkEntry } from "./types";

/** The parts of a work entry the time measures need. */
export type TimedEntry = Pick<WorkEntry, "id" | "employeeId" | "startAt" | "endAt" | "normalMinutes" | "overtimeMinutes">;

/** Overlapping entries that disagree about whether the shared time was normal or overtime. */
export interface ClassificationConflict {
  entryIds: [string, string];
  /** Minutes of the shared time on which they disagree. */
  minutes: number;
}

export interface Coverage {
  activityMinutes: number;
  coveredMinutes: number;
  /** Activity time counted more than once because entries overlap. */
  overlapMinutes: number;
  activityCount: number;
  /** Recorded values, summed as stored. */
  normalMinutes: number;
  overtimeMinutes: number;
  conflicts: ClassificationConflict[];
}

export interface DayMetrics extends Coverage {
  breakMinutes: number;
  /** Scheduled working time that has passed on this day. */
  scheduledMinutes: number;
  unloggedMinutes: number;
}

export type Interval = readonly [number, number];

const MINUTE = 60_000;
const interval = (start: string, end: string): Interval => [new Date(start).getTime(), new Date(end).getTime()];

/** Length of the union of the intervals, optionally limited to a window. */
export function unionMinutes(intervals: Interval[], window?: Interval): number {
  const clipped = intervals
    .map(([s, e]): Interval => (window ? [Math.max(s, window[0]), Math.min(e, window[1])] : [s, e]))
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let reached = -Infinity;
  for (const [start, end] of clipped) {
    if (end <= reached) continue;
    total += end - Math.max(start, reached);
    reached = end;
  }
  return Math.round(total / MINUTE);
}

/** Normal minutes an entry claims for part of its own time, following what was recorded. */
function normalWithin(entry: TimedEntry, from: number, to: number): number {
  if (entry.normalMinutes === 0) return 0;
  const length = Math.round((to - from) / MINUTE);
  if (entry.overtimeMinutes === 0) return length;
  return splitIntervalMinutes(new Date(from).toISOString(), new Date(to).toISOString()).normalMinutes;
}

function conflictsBetween(entries: TimedEntry[]): ClassificationConflict[] {
  const sorted = [...entries].sort((a, b) => a.startAt.localeCompare(b.startAt) || a.id.localeCompare(b.id));
  const found: ClassificationConflict[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const [, end] = interval(sorted[i].startAt, sorted[i].endAt);
    for (let j = i + 1; j < sorted.length; j++) {
      const [otherStart, otherEnd] = interval(sorted[j].startAt, sorted[j].endAt);
      if (otherStart >= end) break;
      const to = Math.min(end, otherEnd);
      const minutes = Math.abs(normalWithin(sorted[i], otherStart, to) - normalWithin(sorted[j], otherStart, to));
      if (minutes) found.push({ entryIds: [sorted[i].id, sorted[j].id], minutes });
    }
  }
  return found;
}

/** Coverage of any set of entries, calculated separately for each person and added up. */
export function timeCoverage(entries: TimedEntry[]): Coverage {
  const people = new Map<string, TimedEntry[]>();
  for (const entry of entries) people.set(entry.employeeId, [...(people.get(entry.employeeId) ?? []), entry]);
  const result: Coverage = { activityMinutes: 0, coveredMinutes: 0, overlapMinutes: 0, activityCount: entries.length, normalMinutes: 0, overtimeMinutes: 0, conflicts: [] };
  for (const own of people.values()) {
    const intervals = own.map((e) => interval(e.startAt, e.endAt));
    result.activityMinutes += intervals.reduce((total, [s, e]) => total + Math.round((e - s) / MINUTE), 0);
    result.coveredMinutes += unionMinutes(intervals);
    result.conflicts.push(...conflictsBetween(own));
  }
  result.overlapMinutes = result.activityMinutes - result.coveredMinutes;
  result.normalMinutes = entries.reduce((total, e) => total + e.normalMinutes, 0);
  result.overtimeMinutes = entries.reduce((total, e) => total + e.overtimeMinutes, 0);
  return result;
}

/** One person's day. Pass only that person's entries and breaks. */
export function dayMetrics(entries: TimedEntry[], breaks: BreakEntry[], dateKey: string, now: Date = new Date()): DayMetrics {
  const dayEntries = entries.filter((e) => dateKeyOf(e.startAt) === dateKey);
  const dayBreaks = breaks.filter((b) => dateKeyOf(b.startAt) === dateKey);
  // A running break lasts until now, but never past its allowance.
  const breakIntervals = dayBreaks.map((b): Interval => {
    const end = b.endAt ? new Date(b.endAt).getTime() : Math.min(now.getTime(), breakDeadline(dayBreaks, b).getTime());
    const start = new Date(b.startAt).getTime();
    return [start, Math.max(start, end)];
  });

  const [y, m, d] = dateKey.split("-").map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay() || 7;
  const at = (time: string) => {
    const [hour, minute] = time.split(":").map(Number);
    return zonedDateTimeToDate(y, m, d, hour, minute).getTime();
  };
  const working = (WORKTRACK_SCHEDULE.workingDays as readonly number[]).includes(weekday);
  const opens = at(WORKTRACK_SCHEDULE.startTime);
  const window: Interval = [opens, working ? Math.max(opens, Math.min(at(WORKTRACK_SCHEDULE.endTime), now.getTime())) : opens];
  const scheduledMinutes = Math.round((window[1] - window[0]) / MINUTE);
  const accounted = unionMinutes([...dayEntries.map((e) => interval(e.startAt, e.endAt)), ...breakIntervals], window);

  return {
    ...timeCoverage(dayEntries),
    breakMinutes: breakIntervals.reduce((total, [s, e]) => total + Math.round((e - s) / MINUTE), 0),
    scheduledMinutes,
    unloggedMinutes: Math.max(0, scheduledMinutes - accounted),
  };
}
