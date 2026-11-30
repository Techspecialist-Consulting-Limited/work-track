/**
 * Management exports, made from the same rows and measures as the screen, so they agree with it.
 * Every matching record is written, not only the page being viewed. Evidence is named, never
 * linked: files are opened inside WorkTrack by someone allowed to.
 */
import ExcelJS from "exceljs";
import { formatTime } from "@/lib/worklog/time";
import { filterRows, groupKey, groupRows, summarise, type Filters, type GroupBy, type Row } from "./analysis";
import { dataNotes, dayLabel, DEFINITIONS, describeFilters, description, groupName, GROUP_LABELS, LOCATION_LABELS, lookup, ORIGIN_LABELS, statusLabel } from "./labels";
import type { ReportBreak, ReportData } from "./types";

export interface ReportRequest {
  data: ReportData;
  filters: Filters;
  title: string;
  /** Set for the grouped view. */
  groupBy?: GroupBy;
  selectedGroupKey?: string;
}

function exportRows({ data, filters, groupBy, selectedGroupKey }: ReportRequest) {
  const rows = filterRows(data, filters);
  return groupBy && selectedGroupKey !== undefined ? rows.filter((row) => groupKey(row, groupBy) === selectedGroupKey) : rows;
}
const breakMinutes = (rest: ReportBreak) => (rest.endAt ? Math.round((Date.parse(rest.endAt) - Date.parse(rest.startAt)) / 60_000) : 0);

/** Breaks belong to no organisation, project, location or description, so they are listed only when none of those is filtered. */
export function reportBreaks(data: ReportData, filters: Filters): ReportBreak[] | null {
  if (filters.organisationIds.length || filters.serviceKeys.length || filters.departmentIds.length || filters.locations.length || filters.search.trim() || filters.hours !== "all") return null;
  const people = lookup(data);
  return data.breaks.filter((b) =>
    (!filters.employeeIds.length || filters.employeeIds.includes(b.employeeId)) &&
    (filters.status === "all" || people.person(b.employeeId)?.active === (filters.status === "active")));
}

export const periodLabel = (data: Pick<ReportData, "from" | "to">) => (data.from === data.to ? dayLabel(data.from) : `${dayLabel(data.from)} to ${dayLabel(data.to)}`);
export const generatedLabel = (data: ReportData) => `${dayLabel(data.today)}, ${formatTime(data.generatedAt)} (Lagos), for ${data.viewer.name}`;

/** The headline figures, worded for the hours being counted. Minutes unless marked as a count. */
export function headline(rows: Row[], filters: Filters): { label: string; value: number; count?: boolean }[] {
  const s = summarise(rows, filters.hours);
  const part = filters.hours === "normal" ? "Normal time" : filters.hours === "overtime" ? "Overtime" : null;
  return [
    { label: "Employees reporting", value: s.people, count: true },
    { label: "Work entries", value: s.entries, count: true },
    { label: part ? `${part} counted` : "Activity time", value: s.activityMinutes },
    { label: part ? `${part} covered` : "Time covered", value: s.coveredMinutes },
    ...(part ? [{ label: "Full duration of these entries", value: s.fullMinutes }] : []),
    ...(filters.hours === "all" ? [{ label: "Overlap", value: s.overlapMinutes }] : []),
    ...(filters.hours !== "normal" ? [{ label: "Recorded overtime", value: s.overtimeMinutes }] : []),
    ...(filters.hours === "all" ? [{ label: "Recorded normal time", value: s.normalMinutes }, { label: "Overtime covered", value: s.overtimeCoveredMinutes }] : []),
  ];
}

export function caveats(rows: Row[], filters: Filters): string[] {
  const s = summarise(rows, filters.hours);
  return [
    s.uncovered ? `${s.uncovered} entries are left out of time covered: when their counted time happened is not recorded.` : null,
    filters.hours === "all" && s.overtimeUncovered ? `${s.overtimeUncovered} entries are left out of overtime covered for the same reason.` : null,
    s.conflicts ? `${s.conflicts} pairs of overlapping entries record the same time differently as normal and overtime. Nothing has been changed.` : null,
    s.overlapMinutes ? "Entries overlap, so activity time by client, project or service can add up to more than time covered." : null,
  ].filter((text): text is string => Boolean(text));
}

function recordFields(data: ReportData, row: Row) {
  const names = lookup(data);
  const type = names.serviceType(row);
  return {
    employee: names.personName(row.employeeId),
    account: names.person(row.employeeId)?.active === false ? "Inactive" : "Active",
    organisation: names.organisation(row.organisationId),
    service: names.service(row),
    type: type ? (type === "project" ? "Project" : "Service") : "",
    description: description(row),
    status: statusLabel(row),
    location: LOCATION_LABELS[row.location],
    department: names.department(row.departmentId),
    origin: ORIGIN_LABELS[row.origin],
    earlier: row.earlier?.label ?? "",
    reported: row.reportedOvertime ? "Yes" : "No",
    evidence: [
      row.attachments.length ? `${row.attachments.length} file${row.attachments.length === 1 ? "" : "s"}: ${row.attachments.map((a) => a.fileName).join(", ")}` : "",
      row.evidenceLink ? "Link recorded (open in WorkTrack)" : "",
    ].filter(Boolean).join("; "),
    notes: dataNotes(row).join("; "),
  };
}

/* ---------------- Excel ---------------- */

export const XLSX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const DURATION = "[h]:mm";
/** Excel durations and times are fractions of a day. */
const days = (minutes: number) => minutes / 1440;
const clock = (iso: string) => {
  const [hour, minute] = formatTime(iso).split(":").map(Number);
  return days(hour * 60 + minute);
};
const calendar = (key: string) => new Date(`${key}T00:00:00Z`);

interface Column<T> {
  header: string;
  width: number;
  value: (item: T) => string | number | Date;
  format?: string;
  wrap?: boolean;
}

/** Text is stored as text, never as a formula, whatever it begins with. */
function table<T>(workbook: ExcelJS.Workbook, name: string, columns: Column<T>[], items: T[]) {
  const sheet = workbook.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }], pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  sheet.columns = columns.map((c, i) => ({ header: c.header, key: `c${i}`, width: c.width, style: { numFmt: c.format, alignment: { vertical: "top", wrapText: c.wrap } } }));
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF4A2FC4" } };
  header.alignment = { vertical: "middle", wrapText: true };
  for (const item of items) sheet.addRow(columns.map((c) => c.value(item)));
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  return sheet;
}

export async function buildReportWorkbook(request: ReportRequest): Promise<ExcelJS.Workbook> {
  const { data, filters, title, groupBy, selectedGroupKey } = request;
  const rows = exportRows(request);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "WorkTrack";
  workbook.created = new Date(data.generatedAt);

  const summary = workbook.addWorksheet("Report Summary", { pageSetup: { fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  summary.columns = [{ width: 34 }, { width: 90, style: { alignment: { vertical: "top", wrapText: true, horizontal: "left" } } }];
  const heading = (text: string) => {
    summary.addRow([text]).font = { bold: true, size: 13, color: { argb: "FF4A2FC4" } };
  };
  heading(title);
  summary.addRow(["Reporting period", periodLabel(data)]);
  summary.addRow(["Generated", generatedLabel(data)]);
  const applied = describeFilters(data, filters);
  if (!applied.length) summary.addRow(["Filters", selectedGroupKey === undefined ? "None: every genuine record in the period" : "Selected group only"]);
  for (const filter of applied) summary.addRow([`Filter: ${filter.label}`, filter.value]);
  if (groupBy) summary.addRow(["Grouped by", GROUP_LABELS[groupBy]]);
  summary.addRow([]);
  heading("Figures");
  for (const item of headline(rows, filters)) {
    const row = summary.addRow([item.label, item.count ? item.value : days(item.value)]);
    row.getCell(2).numFmt = item.count ? "0" : DURATION;
  }
  const breaks = selectedGroupKey === undefined ? reportBreaks(data, filters) : null;
  if (breaks) {
    const row = summary.addRow(["Break time (finished breaks)", days(breaks.reduce((sum, b) => sum + breakMinutes(b), 0))]);
    row.getCell(2).numFmt = DURATION;
  }
  for (const text of caveats(rows, filters)) summary.addRow(["Note", text]);
  summary.addRow([]);
  heading("What the figures mean");
  for (const definition of DEFINITIONS) summary.addRow(definition);

  const names = lookup(data);
  const part = filters.hours === "normal" ? "Normal time counted" : filters.hours === "overtime" ? "Overtime counted" : null;
  const columns: Column<Row>[] = [
    { header: "Date", width: 16, format: "ddd d mmm yyyy", value: (r) => calendar(r.date) },
    { header: "Employee", width: 24, wrap: true, value: (r) => recordFields(data, r).employee },
    { header: "Account", width: 10, value: (r) => recordFields(data, r).account },
    { header: "Organisation", width: 24, wrap: true, value: (r) => recordFields(data, r).organisation },
    { header: "Project / Service", width: 26, wrap: true, value: (r) => recordFields(data, r).service },
    { header: "Type", width: 9, value: (r) => recordFields(data, r).type },
    { header: "Work performed", width: 60, wrap: true, value: (r) => recordFields(data, r).description },
    { header: "Start", width: 8, format: "hh:mm", value: (r) => clock(r.startAt) },
    { header: "End", width: 8, format: "hh:mm", value: (r) => clock(r.endAt) },
    { header: "Duration", width: 10, format: DURATION, value: (r) => days(r.durationMinutes) },
    { header: "Normal", width: 9, format: DURATION, value: (r) => days(r.normalMinutes) },
    { header: "Overtime", width: 10, format: DURATION, value: (r) => days(r.overtimeMinutes) },
    ...(part ? [{ header: part, width: 14, format: DURATION, value: (r: Row) => days(r.counted) }] : []),
    { header: "Work status", width: 14, value: (r) => recordFields(data, r).status },
    { header: "Location", width: 22, value: (r) => recordFields(data, r).location },
    { header: "Department at the time", width: 24, wrap: true, value: (r) => recordFields(data, r).department },
    { header: "Record", width: 20, value: (r) => recordFields(data, r).origin },
    { header: "Earlier label", width: 28, wrap: true, value: (r) => recordFields(data, r).earlier },
    { header: "Overtime reported", width: 11, value: (r) => recordFields(data, r).reported },
    { header: "Evidence", width: 30, wrap: true, value: (r) => recordFields(data, r).evidence },
    { header: "Data notes", width: 36, wrap: true, value: (r) => recordFields(data, r).notes },
  ];

  if (groupBy) {
    const groups = groupRows(rows, groupBy, filters.hours);
    const label = (group: (typeof groups)[number]) => groupName(data, groupBy, group.key, group.rows[0]);
    table(workbook, "Grouped Summary", [
      { header: GROUP_LABELS[groupBy], width: 32, wrap: true, value: (g) => label(g).label },
      { header: "Detail", width: 24, wrap: true, value: (g) => label(g).context },
      { header: part ?? "Activity time", width: 14, format: DURATION, value: (g) => days(g.summary.activityMinutes) },
      { header: "Time covered", width: 13, format: DURATION, value: (g) => days(g.summary.coveredMinutes) },
      { header: "Work entries", width: 12, value: (g) => g.summary.entries },
      { header: "Employees", width: 11, value: (g) => g.summary.people },
      { header: "Recorded normal", width: 15, format: DURATION, value: (g) => days(g.summary.normalMinutes) },
      { header: "Recorded overtime", width: 17, format: DURATION, value: (g) => days(g.summary.overtimeMinutes) },
      { header: "Employees involved", width: 44, wrap: true, value: (g) => [...new Set(g.rows.map((r) => names.personName(r.employeeId)))].join(", ") },
    ] satisfies Column<(typeof groups)[number]>[], groups);
    const supporting = groups.flatMap((group) => group.rows.map((row) => ({ row, group: label(group) })));
    table(workbook, "Supporting Work Records", [
      { header: "Group", width: 32, wrap: true, value: (s) => [s.group.label, groupBy === "service" ? s.group.context : ""].filter(Boolean).join(", ") },
      ...columns.map((c) => ({ ...c, value: (s: (typeof supporting)[number]) => c.value(s.row) })),
    ], supporting);
  } else {
    table(workbook, "Work Records", columns, rows);
  }

  if (breaks?.length) {
    table(workbook, "Breaks", [
      { header: "Date", width: 16, format: "ddd d mmm yyyy", value: (b: ReportBreak) => calendar(b.date) },
      { header: "Employee", width: 24, value: (b) => names.personName(b.employeeId) },
      { header: "Start", width: 8, format: "hh:mm", value: (b) => clock(b.startAt) },
      { header: "End", width: 10, format: "hh:mm", value: (b) => (b.endAt ? clock(b.endAt) : "Running") },
      { header: "Duration", width: 10, format: DURATION, value: (b) => days(breakMinutes(b)) },
    ], breaks);
  }
  return workbook;
}

/* ---------------- CSV ---------------- */

/** A spreadsheet treats text starting like this as a formula; a leading apostrophe keeps it text. */
export const safeText = (value: string) => (/^[\s]*[=+\-@]|^[\t\r]/.test(value) ? `'${value}` : value);

const csvCell = (value: string | number) => `"${(typeof value === "number" ? String(value) : safeText(value)).replaceAll('"', '""')}"`;

export function buildReportCsv(request: ReportRequest): string {
  const { data, filters, groupBy } = request;
  const rows = exportRows(request);
  const groups = groupBy ? groupRows(rows, groupBy, filters.hours) : null;
  const items = groups
    ? groups.flatMap((g) => {
        const name = groupName(data, groupBy!, g.key, g.rows[0]);
        return g.rows.map((row) => ({ row, group: [name.label, groupBy === "service" ? name.context : ""].filter(Boolean).join(", ") }));
      })
    : rows.map((row) => ({ row, group: "" }));
  const headers = [
    ...(groupBy ? [`Group (${GROUP_LABELS[groupBy]})`] : []),
    "Entry ID", "Date", "Employee", "Account", "Organisation", "Project / Service", "Type", "Work performed", "Start", "End",
    "Duration (minutes)", "Normal (minutes)", "Overtime (minutes)", "Counted (minutes)", "Work status", "Location", "Department at the time",
    "Record", "Earlier label", "Overtime reported", "Evidence", "Data notes",
  ];
  const lines = items.map(({ row, group }) => {
    const f = recordFields(data, row);
    return [
      ...(groupBy ? [group] : []),
      row.id, row.date, f.employee, f.account, f.organisation, f.service, f.type, f.description, formatTime(row.startAt), formatTime(row.endAt),
      row.durationMinutes, row.normalMinutes, row.overtimeMinutes, row.counted, f.status, f.location, f.department, f.origin, f.earlier, f.reported, f.evidence, f.notes,
    ].map(csvCell).join(",");
  });
  // The byte order mark lets Excel read names and descriptions correctly.
  return `﻿${[headers.map(csvCell).join(","), ...lines].join("\r\n")}\r\n`;
}

/* ---------------- files ---------------- */

const slug = (text: string) => text.normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60).toLowerCase() || "employee";

export function reportFileName(data: ReportData, kind: string, extension: "xlsx" | "csv", person?: string): string {
  const period = data.from === data.to ? data.from : `${data.from}_to_${data.to}`;
  return `worktrack-${kind}${person ? `_${slug(person)}` : ""}_${period}.${extension}`;
}

function save(content: BlobPart, type: string, fileName: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export async function downloadWorkbook(request: ReportRequest, fileName: string) {
  const workbook = await buildReportWorkbook(request);
  save(await workbook.xlsx.writeBuffer(), XLSX_MIME_TYPE, fileName);
}

export const downloadCsv = (request: ReportRequest, fileName: string) => save(buildReportCsv(request), "text/csv;charset=utf-8", fileName);
