// Recorded activity hours versus actual time covered. 25 November 2026 is a Wednesday.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dayMetrics, timeCoverage } from "../src/lib/worklog/coverage";
import { splitIntervalMinutes } from "../src/lib/worklog/time";
import type { BreakEntry, WorkEntry } from "../src/lib/worklog/types";

const DAY = "2026-11-25";
const at = (time: string, day = DAY) => new Date(`${day}T${time}:00+01:00`).toISOString();
const LATER = new Date(`2026-11-26T12:00:00+01:00`);

let n = 0;
function work(start: string, end: string, options: Partial<WorkEntry> & { day?: string } = {}): WorkEntry {
  const startAt = at(start, options.day);
  const endAt = at(end, options.day);
  const minutes = (new Date(endAt).getTime() - new Date(startAt).getTime()) / 60_000;
  const split = options.isReportedOvertime ? { normalMinutes: 0, overtimeMinutes: minutes } : splitIntervalMinutes(startAt, endAt);
  return {
    id: `e${n++}`, employeeId: "one", description: "x", startAt, endAt, workLocation: "office", isReportedOvertime: false,
    createdAt: startAt, revisions: [], ...split, ...options,
  };
}
const rest = (start: string, end: string | null, day = DAY, employeeId = "one"): BreakEntry =>
  ({ id: `b${n++}`, employeeId, startAt: at(start, day), endAt: end ? at(end, day) : null, createdAt: at(start, day) });

test("overlapping activities count once in the time covered", () => {
  const result = timeCoverage([work("09:00", "10:00"), work("09:30", "10:30")]);
  assert.deepEqual(
    { activity: result.activityMinutes, covered: result.coveredMinutes, excess: result.overlapMinutes, count: result.activityCount },
    { activity: 120, covered: 90, excess: 30, count: 2 });
});

test("nested, identical, touching and separate intervals", () => {
  const result = timeCoverage([
    work("09:00", "12:00"), work("10:00", "11:00"), work("10:00", "11:00"), // nested and identical
    work("12:00", "13:00"), // touches
    work("14:00", "15:00"), work("14:30", "14:45"),
  ]);
  assert.deepEqual([result.activityMinutes, result.coveredMinutes, result.overlapMinutes], [180 + 60 + 60 + 60 + 60 + 15, 300, 135]);
  assert.deepEqual(timeCoverage([]), { activityMinutes: 0, coveredMinutes: 0, overlapMinutes: 0, activityCount: 0, normalMinutes: 0, overtimeMinutes: 0, conflicts: [] });
});

test("coverage is calculated per person, never merged between people", () => {
  const result = timeCoverage([work("09:00", "10:00"), work("09:00", "10:00", { employeeId: "two" })]);
  assert.deepEqual([result.coveredMinutes, result.overlapMinutes], [120, 0]);
});

test("unlogged time is scheduled time not covered by work or breaks, each minute once", () => {
  const entries = [work("09:00", "11:00"), work("10:00", "12:00"), work("16:00", "18:00")];
  const metrics = dayMetrics(entries, [rest("12:00", "13:00")], DAY, LATER);
  assert.equal(metrics.coveredMinutes, 180 + 120);
  assert.equal(metrics.breakMinutes, 60);
  // Scheduled 09:00–17:00 is 480; covered inside it: 09–12 (180), break 60, 16–17 (60).
  assert.equal(metrics.unloggedMinutes, 480 - 300);
  assert.equal(metrics.overtimeMinutes, 60);
});

test("overtime keeps its recorded value at the schedule boundaries", () => {
  const metrics = dayMetrics([work("08:00", "09:30"), work("09:00", "10:00"), work("16:30", "17:30")], [], DAY, LATER);
  assert.equal(metrics.normalMinutes, 30 + 60 + 30);
  assert.equal(metrics.overtimeMinutes, 60 + 30);
  assert.equal(metrics.activityMinutes, 90 + 60 + 60);
  assert.equal(metrics.coveredMinutes, 120 + 60);
  assert.deepEqual(metrics.conflicts, [], "both sides of the 09:00 overlap are normal time");
});

test("reported overtime inside working hours covers the time and is flagged where it conflicts", () => {
  const normal = work("10:00", "11:00");
  const overtime = work("10:30", "11:30", { isReportedOvertime: true });
  const metrics = dayMetrics([normal, overtime], [], DAY, LATER);
  assert.equal(metrics.overtimeMinutes, 60);
  assert.equal(metrics.normalMinutes, 60);
  assert.deepEqual(metrics.conflicts, [{ entryIds: [normal.id, overtime.id], minutes: 30 }]);
  assert.equal(metrics.unloggedMinutes, 480 - 90);
  // Nothing is reclassified.
  assert.deepEqual([normal.normalMinutes, overtime.overtimeMinutes], [60, 60]);
});

test("a weekend has no scheduled time, and today counts only what has passed", () => {
  const weekend = dayMetrics([work("10:00", "11:00", { day: "2026-11-28" })], [], "2026-11-28", new Date("2026-11-29T12:00:00+01:00"));
  assert.deepEqual([weekend.scheduledMinutes, weekend.unloggedMinutes, weekend.overtimeMinutes], [0, 0, 60]);
  const today = dayMetrics([work("09:00", "10:00")], [], DAY, new Date(at("11:00")));
  assert.deepEqual([today.scheduledMinutes, today.unloggedMinutes], [120, 60]);
  assert.deepEqual(dayMetrics([], [], "2026-11-26", new Date(at("12:00"))).scheduledMinutes, 0, "a future day");
});

test("a running break covers time up to now, within its allowance", () => {
  const metrics = dayMetrics([work("09:00", "10:00")], [rest("10:00", null)], DAY, new Date(at("10:20")));
  assert.deepEqual([metrics.breakMinutes, metrics.unloggedMinutes], [20, 0]);
  const forgotten = dayMetrics([], [rest("10:00", null)], DAY, new Date(at("15:00")));
  assert.equal(forgotten.breakMinutes, 60);
});

test("only the requested day is counted", () => {
  const metrics = dayMetrics([work("09:00", "10:00"), work("09:00", "17:00", { day: "2026-11-24" })], [rest("12:00", "13:00", "2026-11-24")], DAY, LATER);
  assert.deepEqual([metrics.activityCount, metrics.activityMinutes, metrics.breakMinutes], [1, 60, 0]);
});
