// Management reporting figures, filters, groups and exports. 25 November 2026 is a Wednesday.
import { test } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import {
  countedIntervals, filterRows, flagRecords, groupRows, internalSplit, NO_FILTERS, personDay, presetRange, summarise, teamBoard,
  weekdaysWithoutWork, type Filters,
} from "../src/lib/reporting/analysis";
import { buildReportCsv, buildReportWorkbook, headline, reportBreaks, reportFileName, safeText } from "../src/lib/reporting/export";
import { describeFilters, serviceOptions } from "../src/lib/reporting/labels";
import { contributionDays, organisationColour, organisationColours, organisationTagName } from "../src/lib/reporting/contributions";
import type { ReportData, ReportPerson, ReportRecord } from "../src/lib/reporting/types";
import { splitIntervalMinutes } from "../src/lib/worklog/time";

const DAY = "2026-11-25";
const at = (time: string, day = DAY) => new Date(`${day}T${time}:00+01:00`).toISOString();

let n = 0;
function record(employeeId: string, start: string, end: string, extra: Partial<ReportRecord> & { day?: string } = {}): ReportRecord {
  const { day = DAY, ...rest } = extra;
  const startAt = at(start, day);
  const endAt = at(end, day);
  const minutes = (Date.parse(endAt) - Date.parse(startAt)) / 60_000;
  const split = rest.reportedOvertime ? { normalMinutes: 0, overtimeMinutes: minutes } : splitIntervalMinutes(startAt, endAt);
  const id = `r${String(++n).padStart(3, "0")}`;
  return {
    id, employeeId, date: day, startAt, endAt, createdAt: startAt, updatedAt: startAt, revisionCount: 0, durationMinutes: minutes,
    reportedOvertime: false, origin: "app", organisationId: "a", serviceId: "a-support", departmentId: "eng",
    description: `Work on ${id}`, location: "office", evidenceLink: null, attachments: [], earlier: null, ...split, ...rest,
  };
}
const person = (id: string, extra: Partial<ReportPerson> = {}): ReportPerson =>
  ({ id, name: `Person ${id}`, jobTitle: "Engineer", avatarUrl: null, active: true, anonymised: false, eligible: true, ...extra });

function dataset(records: ReportRecord[], extra: Partial<ReportData> = {}): ReportData {
  return {
    from: DAY, to: DAY, today: DAY, generatedAt: at("18:00"),
    viewer: { name: "Manager", jobTitle: "HR", avatarUrl: null, employeeId: null, role: "hr", isAdministrator: false },
    people: [person("one"), person("two"), person("three"), person("gone", { active: false, eligible: false, name: "Former Employee — Reference 0A1B2C" })],
    organisations: [
      { id: "in", name: "TechSpecialist", isInternal: true, retired: false },
      { id: "a", name: "Client A", isInternal: false, retired: false },
      { id: "b", name: "Client B", isInternal: false, retired: true },
    ],
    services: [
      { id: "in-dev", organisationId: "in", name: "Application Development", type: "project", retired: false },
      { id: "a-support", organisationId: "a", name: "IT Support", type: "service", retired: false },
      { id: "b-support", organisationId: "b", name: "IT Support", type: "service", retired: true },
    ],
    departments: [{ id: "eng", name: "Engineering" }, { id: "ops", name: "Operations" }],
    records, breaks: [], notes: [], ...extra,
  };
}
const filters = (change: Partial<Filters>): Filters => ({ ...NO_FILTERS, ...change });

test("contributions join touching ranges, preserve gaps and retain every original record", () => {
  const shared = { description: "Investigated checkout errors" };
  const records = [
    record("one", "10:00", "11:00", shared),
    record("one", "09:00", "10:00", { ...shared, evidenceLink: "https://example.invalid" }),
    record("one", "09:30", "10:30", shared),
    record("one", "12:00", "13:00", shared),
    record("one", "13:00", "14:00", { description: "Investigated Checkout errors" }),
    record("two", "09:00", "10:00", shared),
    record("one", "09:00", "10:00", { ...shared, organisationId: "b", serviceId: "b-support" }),
  ];
  const [day] = contributionDays(filterRows(dataset(records), NO_FILTERS), "all");
  assert.equal(day.people.length, 2);
  const project = day.people.find((person) => person.employeeId === "one")!.projects.find(({ sample }) => sample.organisationId === "a")!;
  const contribution = project.contributions.find(({ description }) => description === shared.description)!;
  assert.equal(project.contributions.length, 2);
  assert.deepEqual(contribution.ranges.map(({ startAt, endAt }) => [startAt, endAt]), [[at("09:00"), at("11:00")], [at("12:00"), at("13:00")]]);
  assert.equal(contribution.summary.activityMinutes, 240);
  assert.equal(contribution.summary.coveredMinutes, 180);
  assert.deepEqual(contribution.records.map(({ id }) => id), [records[1].id, records[2].id, records[0].id, records[3].id]);
  assert.equal(contribution.records[0].evidenceLink, records[1].evidenceLink);
});

test("organisation tags use stable colours and readable foreground contrast", () => {
  assert.equal(organisationTagName("TechSpecialist Consult Limited"), "TechSpecialist");
  assert.equal(organisationTagName("Atlas Health"), "Atlas Health");
  assert.equal(organisationColour("stable-id"), organisationColour("stable-id"));
  function luminance(hex: string) {
    const channels = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255)
      .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  }
  for (const [background, foreground] of organisationColours) {
    assert.ok((luminance(background) + 0.05) / (luminance(foreground) + 0.05) >= 4.5);
  }
});
const figures = (records: ReportRecord[], hours: Filters["hours"] = "all") => {
  const s = summarise(records, hours);
  return [s.activityMinutes, s.coveredMinutes, s.overlapMinutes];
};

test("activity and covered time for separate, partial, full, nested and chained overlaps", () => {
  assert.deepEqual(figures([record("one", "09:00", "10:00"), record("one", "10:00", "11:00"), record("one", "12:00", "13:00")]), [180, 180, 0]);
  assert.deepEqual(figures([record("one", "09:00", "10:00"), record("one", "09:30", "10:30")]), [120, 90, 30]);
  assert.deepEqual(figures([record("one", "09:00", "10:00"), record("one", "09:00", "10:00")]), [120, 60, 60]);
  assert.deepEqual(figures([record("one", "09:00", "12:00"), record("one", "10:00", "11:00")]), [240, 180, 60]);
  assert.deepEqual(figures([record("one", "09:00", "10:00"), record("one", "09:30", "10:30"), record("one", "10:15", "11:15"), record("one", "09:45", "10:00")]), [195, 135, 60]);
});

test("different people working at once are never merged", () => {
  assert.deepEqual(figures([record("one", "09:00", "10:00"), record("two", "09:00", "10:00")]), [120, 120, 0]);
});

test("overlap across clients stays whole for each client and is not divided", () => {
  const rows = [record("one", "09:00", "10:00"), record("one", "09:30", "10:30", { organisationId: "b", serviceId: "b-support" })];
  const groups = groupRows(filterRows(dataset(rows), NO_FILTERS), "organisation", "all");
  assert.deepEqual(groups.map((g) => [g.key, g.summary.activityMinutes, g.summary.coveredMinutes]), [["a", 60, 60], ["b", 60, 60]]);
  assert.equal(summarise(rows).coveredMinutes, 90, "less than the groups added together");
  assert.equal(groups.reduce((t, g) => t + g.summary.activityMinutes, 0), summarise(rows).activityMinutes);
});

test("overtime-only counts the overtime portion, not the whole entry", () => {
  const rows = [record("one", "08:00", "09:30"), record("one", "10:00", "11:00"), record("one", "16:30", "18:00")];
  const overtime = filterRows(dataset(rows), filters({ hours: "overtime" }));
  assert.deepEqual(overtime.map((r) => [r.counted, r.durationMinutes]), [[60, 90], [60, 90]]);
  const s = summarise(overtime, "overtime");
  assert.deepEqual([s.activityMinutes, s.coveredMinutes, s.fullMinutes, s.overtimeMinutes, s.uncovered], [120, 120, 180, 120, 0]);
  const normal = filterRows(dataset(rows), filters({ hours: "normal" }));
  assert.deepEqual([summarise(normal, "normal").activityMinutes, summarise(normal, "normal").coveredMinutes], [120, 120]);
});

test("normal and overtime boundaries, manual overtime and weekends", () => {
  const boundary = record("one", "08:59", "09:01");
  assert.deepEqual([boundary.normalMinutes, boundary.overtimeMinutes], [1, 1]);
  const manual = record("one", "10:00", "11:00", { reportedOvertime: true });
  assert.deepEqual(countedIntervals(manual, "overtime"), [[Date.parse(manual.startAt), Date.parse(manual.endAt)]]);
  assert.deepEqual(countedIntervals(manual, "normal"), []);
  const weekend = record("one", "10:00", "11:00", { day: "2026-11-28" });
  assert.deepEqual([weekend.overtimeMinutes, summarise([weekend], "overtime").coveredMinutes], [60, 60]);
});

test("overlapping overtime is summed as recorded and also shown once", () => {
  const rows = [record("one", "18:00", "19:00"), record("one", "18:00", "19:00", { description: "Other work" })];
  const s = summarise(rows);
  assert.deepEqual([s.overtimeMinutes, s.overtimeCoveredMinutes], [120, 60]);
});

test("a stored split the schedule can't explain is counted but not placed in time", () => {
  const odd = record("one", "10:00", "12:00", { normalMinutes: 90, overtimeMinutes: 30 });
  assert.equal(countedIntervals(odd, "overtime"), null);
  const s = summarise([odd], "overtime");
  assert.deepEqual([s.activityMinutes, s.coveredMinutes, s.uncovered], [30, 0, 1]);
  assert.equal(summarise([odd]).overtimeUncovered, 1);
});

test("conflicting classifications and identical entries are flagged, never changed", () => {
  const normal = record("one", "10:00", "11:00", { description: "Same" });
  const over = record("one", "10:30", "11:30", { reportedOvertime: true });
  const twin = record("one", "10:00", "11:00", { description: " same " });
  const flags = flagRecords([normal, over, twin]);
  assert.deepEqual([flags.get(normal.id)!.conflict, flags.get(over.id)!.conflict], [true, true]);
  assert.deepEqual([flags.get(normal.id)!.duplicate, flags.get(twin.id)!.duplicate, flags.get(over.id)!.duplicate], [true, true, false]);
  assert.equal(summarise([normal, over]).conflicts, 1);
  assert.deepEqual([normal.normalMinutes, over.overtimeMinutes], [60, 60]);
});

test("overlap marks follow all of a person's work, even when a filter hides the other entry", () => {
  const rows = [record("one", "09:00", "10:00"), record("one", "09:30", "10:30", { organisationId: "b", serviceId: "b-support" }), record("two", "09:00", "10:00")];
  const shown = filterRows(dataset(rows), filters({ organisationIds: ["a"] }));
  assert.deepEqual(shown.map((r) => r.overlaps), [true, false]);
});

test("filtered time covered is the union of the matching intervals only", () => {
  const rows = [record("one", "09:00", "11:00"), record("one", "10:00", "12:00", { organisationId: "b", serviceId: "b-support" })];
  assert.equal(summarise(filterRows(dataset(rows), filters({ organisationIds: ["b"] }))).coveredMinutes, 120);
});

test("filters work together on what each record says", () => {
  const rows = [
    record("one", "09:00", "10:00", { description: "Fixed the camera" }),
    record("one", "10:00", "11:00", { organisationId: "b", serviceId: "b-support", departmentId: "ops", location: "home" }),
    record("two", "09:00", "10:00", { organisationId: "in", serviceId: "in-dev", departmentId: null }),
    record("gone", "09:00", "10:00", { origin: "legacy", serviceId: null, departmentId: null, description: "", location: "unknown" }),
    record("three", "09:00", "10:00", { origin: "legacy", organisationId: null, serviceId: null, departmentId: null }),
  ];
  const data = dataset(rows);
  const ids = (change: Partial<Filters>) => filterRows(data, filters(change)).map((r) => r.id);
  const [camera, b, internal, old, unclassified] = rows.map((r) => r.id);
  assert.deepEqual(ids({ employeeIds: ["one", "two"] }).sort(), [camera, b, internal].sort());
  assert.deepEqual(ids({ organisationIds: ["a", "b"] }).sort(), [camera, b, old].sort(), "by the record, not the person");
  assert.deepEqual(ids({ organisationIds: ["none"] }), [unclassified]);
  assert.deepEqual(ids({ serviceKeys: ["b-support"] }), [b], "same name, different organisation");
  assert.deepEqual(ids({ serviceKeys: ["none:a"] }), [old]);
  assert.deepEqual(ids({ departmentIds: ["ops"] }), [b]);
  assert.deepEqual(ids({ departmentIds: ["none"] }).sort(), [internal, old, unclassified].sort(), "never the department today");
  assert.deepEqual(ids({ locations: ["unknown"] }), [old]);
  assert.deepEqual(ids({ status: "inactive" }), [old]);
  assert.deepEqual(ids({ search: "  CAMERA " }), [camera]);
  assert.deepEqual(ids({ search: "camera", employeeIds: ["two"] }), []);
  assert.deepEqual(ids({}), [camera, internal, old, unclassified, b].sort((x, y) => {
    const find = (id: string) => rows.find((r) => r.id === id)!;
    return find(x).startAt.localeCompare(find(y).startAt) || x.localeCompare(y);
  }), "chronological, with a fixed order for equal times");
  assert.deepEqual(serviceOptions(data, ["b"]).map((o) => `${o.group}: ${o.label}`), ["Client B: IT Support"]);
  assert.ok(serviceOptions(data, []).some((o) => o.id === "none:a" && o.label === "Project / Service Not Recorded"));
  assert.deepEqual(describeFilters(data, filters({ organisationIds: ["b"], serviceKeys: ["b-support"], hours: "overtime" })).map((f) => f.value),
    ["Client B", "Client B: IT Support", "Overtime only"]);
});

test("groups and the internal split add up to the summary", () => {
  const rows = filterRows(dataset([
    record("one", "09:00", "10:00"), record("one", "10:00", "12:00", { organisationId: "in", serviceId: "in-dev" }),
    record("two", "09:00", "10:00", { day: "2026-11-24", departmentId: "ops" }), record("two", "11:00", "12:00", { organisationId: null, serviceId: null }),
  ]), NO_FILTERS);
  const total = summarise(rows);
  for (const by of ["organisation", "service", "employee", "department", "date"] as const) {
    const groups = groupRows(rows, by, "all");
    assert.equal(groups.reduce((t, g) => t + g.summary.activityMinutes, 0), total.activityMinutes, by);
    assert.equal(groups.reduce((t, g) => t + g.summary.entries, 0), total.entries, by);
    assert.equal(groups.flatMap((g) => g.rows).length, rows.length, by);
  }
  assert.deepEqual(groupRows(rows, "date", "all").map((g) => g.key), ["2026-11-24", DAY]);
  const split = internalSplit(dataset(rows), rows, "all");
  assert.deepEqual([split.internal.activityMinutes, split.external.activityMinutes, split.unclassified.activityMinutes], [120, 120, 60]);
});

test("date presets start weeks on Monday and end at today", () => {
  assert.deepEqual(presetRange("today", DAY), { from: DAY, to: DAY });
  assert.deepEqual(presetRange("yesterday", "2026-12-01"), { from: "2026-11-30", to: "2026-11-30" });
  assert.deepEqual(presetRange("thisWeek", DAY), { from: "2026-11-23", to: DAY });
  assert.deepEqual(presetRange("lastWeek", "2026-11-29"), { from: "2026-11-16", to: "2026-11-22" }, "Sunday belongs to the week that began on Monday");
  assert.deepEqual(presetRange("thisMonth", DAY), { from: "2026-11-01", to: DAY });
});

test("the board counts current staff today, and states no expectation for the past", () => {
  const data = dataset([
    record("one", "09:00", "10:00"), record("one", "09:30", "10:30", { organisationId: "b", serviceId: "b-support" }),
    record("gone", "09:00", "10:00", { origin: "legacy" }), record("two", "09:00", "10:00", { day: "2026-11-24" }),
  ]);
  const options = { search: "", organisationId: "", status: "all" as const };
  const today = teamBoard(data, DAY, options);
  assert.deepEqual([today.logged, today.population, today.others, today.entries, today.coveredMinutes], [1, 3, 1, 3, 150]);
  assert.deepEqual(today.rows.map((r) => [r.person.id, r.logged]), [["gone", true], ["one", true], ["three", false], ["two", false]]);
  const past = teamBoard(data, "2026-11-24", options);
  assert.deepEqual([past.logged, past.population, past.entries], [1, null, 1]);
  assert.ok(!past.rows.some((r) => r.person.id === "gone"), "a person who left is listed only on days they reported");
  const client = teamBoard(data, DAY, { ...options, organisationId: "b" });
  assert.deepEqual([client.rows.map((r) => r.person.id), client.entries, client.coveredMinutes, client.population], [["one"], 1, 60, null], "only that client's work");
  assert.deepEqual(teamBoard(data, DAY, { ...options, status: "none" }).rows.map((r) => r.person.id), ["three", "two"]);
  const found = teamBoard(data, DAY, { ...options, search: "person one" });
  assert.deepEqual([found.rows.length, found.logged, found.population, found.entries], [1, 1, 1, 2]);
});

test("a person's day is chronological with breaks in place", () => {
  const data = dataset([record("one", "11:00", "12:00"), record("one", "09:00", "10:00"), record("two", "09:00", "10:00")], {
    breaks: [{ id: "b1", employeeId: "one", date: DAY, startAt: at("10:00"), endAt: at("10:30"), createdAt: at("10:00") }],
  });
  const day = personDay(data, "one", DAY, new Date(at("18:00")));
  assert.deepEqual(day.timeline.map((i) => (i.kind === "work" ? i.row.startAt : "break")), [at("09:00"), "break", at("11:00")]);
  assert.deepEqual([day.summary.coveredMinutes, day.breakMinutes, day.summary.entries], [120, 30, 2]);
});

test("weekdays without work stop at today and skip weekends", () => {
  const data = dataset([record("one", "09:00", "10:00", { day: "2026-11-23" })], { from: "2026-11-20", to: "2026-11-30", today: DAY });
  assert.deepEqual(weekdaysWithoutWork(data, "one"), ["2026-11-20", "2026-11-24", DAY]);
});

const exportData = () => dataset([
  record("one", "08:00", "10:00", { description: '=HYPERLINK("http://example.test","x")', attachments: [{ id: "f1", fileName: "+cmd.csv", mimeType: "text/csv", sizeBytes: 3 }], evidenceLink: "https://private.example/token" }),
  record("one", "09:00", "10:00", { description: "Line one\nLine \"two\", three" }),
  record("gone", "17:00", "18:00", { origin: "legacy_rebuilt", description: "", location: "unknown", serviceId: null, departmentId: null, earlier: { label: "Old task", taskId: "t", task: "Old task", subtask: null, category: null, subcategory: null, taskStatus: "Done" } }),
], { breaks: [{ id: "b1", employeeId: "one", date: DAY, startAt: at("12:00"), endAt: at("12:45"), createdAt: at("12:00") }] });

const sheetRows = (sheet: ExcelJS.Worksheet) => {
  const headers = (sheet.getRow(1).values as string[]).slice(1);
  const rows: Record<string, ExcelJS.CellValue>[] = [];
  sheet.eachRow((line, i) => {
    if (i > 1) rows.push(Object.fromEntries(headers.map((h, c) => [h, line.getCell(c + 1).value])));
  });
  return rows;
};
/** A duration cell reads back as a number, or as a date counted from Excel's day zero. */
const minutesOf = (value: ExcelJS.CellValue) =>
  Math.round(value instanceof Date ? (value.getTime() - Date.UTC(1899, 11, 30)) / 60_000 : Number(value) * 1440);

test("the workbook matches the report, keeps text as text and names evidence without links", async () => {
  const data = exportData();
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await (await buildReportWorkbook({ data, filters: NO_FILTERS, title: "Work report" })).xlsx.writeBuffer());
  assert.deepEqual(book.worksheets.map((s) => s.name), ["Report Summary", "Work Records", "Breaks"]);
  const rows = sheetRows(book.getWorksheet("Work Records")!);
  assert.equal(rows.length, 3);
  const shown = filterRows(data, NO_FILTERS);
  assert.equal(rows.reduce((t, r) => t + minutesOf(r["Duration"]), 0), summarise(shown).activityMinutes);
  assert.equal(rows.reduce((t, r) => t + minutesOf(r["Overtime"]), 0), summarise(shown).overtimeMinutes);
  const formula = book.getWorksheet("Work Records")!.getRow(2).getCell(7);
  assert.equal(formula.type, ExcelJS.ValueType.String);
  assert.equal(formula.value, '=HYPERLINK("http://example.test","x")');
  assert.match(String(rows[0]["Evidence"]), /1 file: \+cmd\.csv; Link recorded \(open in WorkTrack\)/);
  assert.ok(!JSON.stringify(rows).includes("private.example"));
  const old = rows.find((r) => r["Record"] === "Rebuilt older record")!;
  assert.deepEqual([old["Work performed"], old["Location"], old["Project / Service"], old["Department at the time"], old["Earlier label"], old["Account"], old["Employee"]],
    ["Description Not Recorded", "Location Not Recorded", "Project / Service Not Recorded", "Department Not Recorded", "Old task", "Inactive", "Former Employee — Reference 0A1B2C"]);
  const summary = new Map<string, ExcelJS.CellValue>();
  // The first occurrence of a label is its figure; the definitions repeat some labels further down.
  book.getWorksheet("Report Summary")!.eachRow((line) => {
    const label = String(line.getCell(1).value);
    if (!summary.has(label)) summary.set(label, line.getCell(2).value);
  });
  for (const item of headline(shown, NO_FILTERS)) assert.equal(item.count ? summary.get(item.label) : minutesOf(summary.get(item.label)!), item.value, item.label);
  assert.equal(minutesOf(summary.get("Break time (finished breaks)")!), 45);
});

test("a filtered, grouped workbook has the groups and exactly their records", async () => {
  const data = exportData();
  const chosen = filters({ hours: "overtime" });
  const book = await buildReportWorkbook({ data, filters: chosen, title: "Work report", groupBy: "employee" });
  assert.deepEqual(book.worksheets.map((s) => s.name), ["Report Summary", "Grouped Summary", "Supporting Work Records"], "no breaks under an hours filter");
  const groups = sheetRows(book.getWorksheet("Grouped Summary")!);
  const records = sheetRows(book.getWorksheet("Supporting Work Records")!);
  assert.equal(records.length, filterRows(data, chosen).length);
  assert.equal(groups.reduce((t, g) => t + minutesOf(g["Overtime counted"]), 0), records.reduce((t, r) => t + minutesOf(r["Overtime counted"]), 0));
  assert.deepEqual(records.map((r) => [minutesOf(r["Duration"]), minutesOf(r["Overtime counted"])]).sort(), [[120, 60], [60, 60]].sort());
  assert.equal(reportBreaks(data, filters({ organisationIds: ["a"] })), null, "breaks belong to no client");
});

test("a drill-down export retains report filters and only includes the selected group", async () => {
  const data = dataset([
    record("one", "09:00", "10:00", { description: "Reviewed notes" }),
    record("one", "09:30", "10:30", { description: "Tested integration" }),
    record("two", "09:00", "10:00", { description: "Reviewed notes" }),
  ]);
  const chosen = filters({ search: "reviewed" });
  const request = { data, filters: chosen, title: "Selected employee", groupBy: "employee", selectedGroupKey: "one" } as const;
  const book = await buildReportWorkbook(request);
  const rows = sheetRows(book.getWorksheet("Supporting Work Records")!);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]["Work performed"], "Reviewed notes");
  assert.match(buildReportCsv(request), /Overlaps another entry/);
  assert.equal((buildReportCsv(request).match(/"r\d+",/g) ?? []).length, 1);
});

test("CSV holds every matching record and cannot start a formula", () => {
  const data = exportData();
  const csv = buildReportCsv({ data, filters: NO_FILTERS, title: "Work report" });
  assert.ok(csv.startsWith("﻿"));
  assert.match(csv, /"'=HYPERLINK\(""http:\/\/example\.test"",""x""\)"/);
  assert.ok(csv.includes('"Line one\nLine ""two"", three"'));
  assert.ok(!csv.includes("private.example"));
  assert.equal((csv.match(/"r\d{3}",/g) ?? []).length, 3);
  assert.match(buildReportCsv({ data, filters: NO_FILTERS, title: "x", groupBy: "organisation" }), /^﻿"Group \(Organisation\)"/);
  for (const text of ["=1+1", "+1", "-1", "@a", "  =x", "\tx", "\rx"]) assert.ok(safeText(text).startsWith("'"), JSON.stringify(text));
  assert.equal(safeText("Fixed the = sign"), "Fixed the = sign");
});

test("file names describe the report", () => {
  assert.equal(reportFileName(exportData(), "daily", "xlsx", "Former Employee — Reference 0A1B2C"), `worktrack-daily_former-employee-reference-0a1b2c_${DAY}.xlsx`);
  assert.equal(reportFileName({ ...exportData(), from: "2026-11-01" }, "report", "csv"), `worktrack-report_2026-11-01_to_${DAY}.csv`);
});
