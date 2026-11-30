// How recorded work is presented to management: its status, location, focus and breaks, on
// screen, in print and in both exports. 25 November 2026 is a Wednesday.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ExcelJS from "exceljs";
import { filterRows, NO_FILTERS, personDay, projectFocus, summarise } from "../src/lib/reporting/analysis";
import { buildReportCsv, buildReportWorkbook } from "../src/lib/reporting/export";
import { statusesOf, statusLabel } from "../src/lib/reporting/labels";
import { contributionDays } from "../src/lib/reporting/contributions";
import type { ReportData, ReportRecord } from "../src/lib/reporting/types";
import { Contributions } from "../src/components/executive/Contributions";
import { DailyWorkTable } from "../src/components/executive/DailyWorkTable";
import { WorkStatus } from "../src/components/executive/WorkStatus";
import { timerTimes } from "../src/components/staff/timer";
import { findOverlappingWorkEntriesForTimeInput } from "../src/components/worklog/shared";
import type { WorkEntry } from "../src/lib/worklog/types";

const DAY = "2026-11-25";
const at = (time: string) => new Date(`${DAY}T${time}:00+01:00`).toISOString();

let n = 0;
function record(start: string, end: string, extra: Partial<ReportRecord> = {}): ReportRecord {
  const minutes = (Date.parse(at(end)) - Date.parse(at(start))) / 60_000;
  const id = `p${String(++n).padStart(3, "0")}`;
  return {
    id, employeeId: "one", date: DAY, startAt: at(start), endAt: at(end), createdAt: at(start), updatedAt: at(start), revisionCount: 0,
    durationMinutes: minutes, normalMinutes: minutes, overtimeMinutes: 0, reportedOvertime: false, origin: "app", organisationId: "a",
    serviceId: "support", departmentId: null, description: "Reviewed the release", location: "office", evidenceLink: null,
    attachments: [], earlier: null, ...extra,
  };
}
/** An older record on a task that is "Done" today. Nothing was recorded about its status. */
const older = (start: string, end: string) => record(start, end, {
  origin: "legacy", serviceId: null, description: "Older work", location: "home",
  earlier: { label: "Old task", taskId: "t", task: "Old task", subtask: null, category: null, subcategory: null, taskStatus: "Done" },
});
const dataset = (records: ReportRecord[], breaks: ReportData["breaks"] = []): ReportData => ({
  from: DAY, to: DAY, today: DAY, generatedAt: at("18:00"),
  viewer: { name: "Manager", jobTitle: "HR", avatarUrl: null, employeeId: null, role: "hr", isAdministrator: false },
  people: [{ id: "one", name: "Person One", jobTitle: "Engineer", avatarUrl: null, active: true, anonymised: false, eligible: true }],
  organisations: [{ id: "a", name: "Client A", isInternal: false, retired: false }],
  services: [
    { id: "support", organisationId: "a", name: "IT Support", type: "service", retired: false },
    { id: "build", organisationId: "a", name: "Application Build", type: "project", retired: false },
  ],
  departments: [], records, breaks, notes: [],
});
const mixed = () => [
  record("09:00", "10:00", { workStatus: "done" }),
  record("10:00", "11:00", { workStatus: "pending" }),
  record("11:00", "11:30"),
  older("13:00", "14:00"),
  record("14:00", "15:00", { workStatus: "done", location: "home" }),
];

test("a status is the one recorded, never a task's status today", () => {
  assert.equal(statusLabel(older("09:00", "10:00")), "Not recorded");
  assert.deepEqual(statusesOf(mixed()), ["done", "pending", null]);
  const html = renderToStaticMarkup(createElement(WorkStatus, { rows: [older("09:00", "10:00")] }));
  assert.match(html, />Not recorded</);
  assert.doesNotMatch(html, /Done/);
  assert.equal(renderToStaticMarkup(createElement(WorkStatus, { rows: [] })), "", "nothing to say about no work");
});

test("entries are shown together only when description and status both match, keeping every minute", () => {
  const records = mixed();
  const [day] = contributionDays(filterRows(dataset(records), NO_FILTERS), "all");
  const contributions = day.people[0].projects.flatMap((project) => project.contributions);
  const support = contributions.filter((item) => item.description === "Reviewed the release");
  assert.deepEqual(support.map((item) => [item.records[0].workStatus ?? null, item.records.length]), [["done", 2], ["pending", 1], [null, 1]]);
  assert.equal(new Set(contributions.map((item) => item.groupKey)).size, contributions.length);
  assert.equal(contributions.reduce((total, item) => total + item.summary.activityMinutes, 0), summarise(records).activityMinutes);
});

test("Excel and CSV give each record the same status, and reconcile with the screen", async () => {
  const data = dataset(mixed());
  const shown = filterRows(data, NO_FILTERS);
  const expected = shown.map(statusLabel);
  assert.deepEqual(expected, ["Done", "Pending", "Not recorded", "Not recorded", "Done"]);
  const request = { data, filters: NO_FILTERS, title: "Work report" };
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await (await buildReportWorkbook(request)).xlsx.writeBuffer());
  const sheet = book.getWorksheet("Work Records")!;
  const headers = sheet.getRow(1).values as string[];
  const column = (name: string) => shown.map((_, i) => String(sheet.getRow(i + 2).getCell(headers.indexOf(name)).value));
  assert.deepEqual(column("Work status"), expected);
  assert.deepEqual(column("Location"), ["Office", "Office", "Office", "Home", "Home"]);
  const lines = buildReportCsv(request).trim().split("\r\n").map((line) => line.slice(1, -1).split('","'));
  const index = lines[0].indexOf("Work status");
  assert.deepEqual(lines.slice(1).map((line) => line[index]), expected);
  const minutes = lines[0].indexOf("Duration (minutes)");
  assert.equal(lines.slice(1).reduce((total, line) => total + Number(line[minutes]), 0), summarise(shown).activityMinutes);
});

test("the printed report states status and location", () => {
  const data = dataset(mixed());
  const html = renderToStaticMarkup(createElement(Contributions, { data, rows: filterRows(data, NO_FILTERS), printable: true }));
  for (const label of ["Done", "Pending", "Not recorded"]) assert.match(html, new RegExp(`>${label}<`));
  assert.match(html, /Location: Office, Home/, "entries shown together name each place");
  assert.match(html, /Location: Home/);
});

test("the daily report table has a status column, and a break row holds only time, name and length", () => {
  const data = dataset(mixed(), [{ id: "b1", employeeId: "one", date: DAY, startAt: at("12:00"), endAt: at("12:45"), createdAt: at("12:00") }]);
  const html = renderToStaticMarkup(createElement(DailyWorkTable, { data, day: personDay(data, "one", DAY, new Date(at("18:00"))) }));
  assert.match(html, /<th scope="col">Status<\/th>/);
  const rest = html.match(/<tr class="ex-day-break">(.*?)<\/tr>/)![1];
  assert.doesNotMatch(rest, /—/);
  assert.match(rest, /Break/);
  assert.match(rest, /45m/);
  assert.equal(rest.match(/<td/g)!.length, 7);
});

test("focus is the project with the most recorded time, and counts the others", () => {
  const records = [
    record("09:00", "10:00"),
    record("10:00", "11:00", { serviceId: "build", description: "" }),
    record("11:00", "12:30", { serviceId: "build", description: "Built the form" }),
  ];
  const focus = projectFocus(records)!;
  assert.deepEqual([focus.sample.serviceId, focus.sample.description, focus.others], ["build", "Built the form", 1]);
  assert.equal(projectFocus([record("11:00", "12:00", { serviceId: "build" }), record("09:00", "10:00")])!.sample.serviceId, "support", "equal time: the earlier one");
  const overtime = [record("09:00", "12:00"), record("17:00", "18:00", { serviceId: "build", normalMinutes: 0, overtimeMinutes: 60 })];
  assert.equal(projectFocus(overtime, "overtime")!.sample.serviceId, "build", "follows the hours being counted");
  assert.equal(projectFocus([]), null);
});

test("a timer's times are checked for overlap exactly as typed times are", () => {
  const recorded = [{ id: "w1", employeeId: "one", startAt: at("09:00"), endAt: at("10:00") }] as WorkEntry[];
  const timed = timerTimes(at("09:30"), new Date(at("09:50")));
  assert.deepEqual(timed, { start: "09:30", end: "09:50" });
  const check = (start: string, end: string) => findOverlappingWorkEntriesForTimeInput(recorded, "one", DAY, start, end).map((entry) => entry.id);
  assert.deepEqual(check(timed.start, timed.end), ["w1"]);
  assert.deepEqual(check("09:30", "09:50"), ["w1"]);
  const clear = timerTimes(at("10:00"), new Date(at("10:20")));
  assert.deepEqual(check(clear.start, clear.end), []);
});
