"use client";

import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { BarChart3, CalendarDays, ChevronDown, ChevronLeft, Clock3, Download, FileText, Layers, Printer, RotateCcw, SlidersHorizontal, Users, X, Zap } from "lucide-react";
import {
  filterRows, NO_FILTERS, NONE, presetRange, PRESET_LABELS, qualityCounts, shiftDate, summarise, weekdaysWithoutWork,
  type Filters, type GroupBy, type Preset, type Row,
} from "@/lib/reporting/analysis";
import { caveats, downloadCsv, downloadWorkbook, periodLabel, reportFileName, type ReportRequest } from "@/lib/reporting/export";
import { dayLabel, describeFilters, duration, LOCATION_LABELS, lookup, NOT_RECORDED, serviceOptions } from "@/lib/reporting/labels";
import type { ReportData } from "@/lib/reporting/types";
import type { WorkLocation } from "@/lib/worklog/types";
import { getZonedDateKey } from "@/lib/worktrack/schedule-config";
import { Avatar, ExecutiveShell, Failure, Figure } from "./ExecutiveShell";
import { EmployeeDrawer } from "./EmployeeDrawer";
import { GroupedView } from "./GroupedView";
import { MultiSelect } from "./MultiSelect";
import { PrintReport } from "./PrintReport";
import { ReportingInsights } from "./ReportingInsights";
import { AnalyticsPanels, EmployeeReportTable, EmployeeWorkSummary, type RecentReport } from "./ReportViews";
import { useReport } from "./useReport";
import { notify } from "@/components/notify/store";

const DEFAULT_PRESET = "thisWeek";

export function Analytics() {
  const mounted = useSyncExternalStore(() => () => {}, () => true, () => false);
  if (!mounted) return <div className="grid min-h-dvh place-items-center text-sm text-[#555a78]">Loading Analytics &amp; Reports…</div>;
  return <Report />;
}

function Report() {
  const today = getZonedDateKey(new Date());
  const [preset, setPreset] = useState<Preset>(DEFAULT_PRESET);
  const [custom, setCustom] = useState(() => presetRange(DEFAULT_PRESET, today));
  const range = preset === "custom" ? custom : presetRange(preset, today);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [more, setMore] = useState(false);
  const [view, setView] = useState<"records" | "grouped" | "analytics">(() => window.location.hash === "#analytics" ? "analytics" : "records");
  const [employee, setEmployee] = useState<string | null>(null);
  const [recent, setRecent] = useState<RecentReport[]>([]);
  const [exportMenu, setExportMenu] = useState(false);
  const [periodMenu, setPeriodMenu] = useState(false);
  const [insightsOpen, setInsightsOpen] = useState(false);
  const nextReportId = useRef(0);
  const mainFilters = useRef<HTMLElement>(null);
  const [groupBy, setGroupBy] = useState<GroupBy>("service");
  const [day, setDay] = useState<{ employeeId: string; date: string; name: string } | null>(null);
  const [printing, setPrinting] = useState<ReportRequest | null>(null);
  const [exporting, setExporting] = useState<"xlsx" | "csv" | null>(null);
  const backwards = range.from > range.to;
  const { data, error, loading, viewer, reload } = useReport(range.from, backwards ? range.from : range.to);
  const dayCount = Math.round((Date.parse(range.to) - Date.parse(range.from)) / 86_400_000) + 1;
  const compareOffset = Math.max(7, Math.ceil(dayCount / 7) * 7);
  const previous = useReport(shiftDate(range.from, -compareOffset), shiftDate(backwards ? range.from : range.to, -compareOffset));
  const closePrint = useCallback(() => setPrinting(null), []);

  const change = (patch: Partial<Filters>) => {
    setFilters((current) => ({ ...current, ...patch }));
  };
  const choosePreset = (next: Preset) => {
    if (next === "custom") setCustom(range);
    setPreset(next);
  };
  const chooseDate = (patch: Partial<{ from: string; to: string }>) => {
    setCustom({ ...range, ...patch });
    setPreset("custom");
  };
  const reset = () => {
    setPreset(DEFAULT_PRESET);
    setFilters(NO_FILTERS);
  };

  const ready = data && !backwards ? data : null;
  const rows: Row[] = ready ? filterRows(ready, filters) : [];
  const names = ready ? lookup(ready) : null;
  const person = employee ? names?.person(employee) : undefined;
  const summaryMode = employee !== null;
  const mode = summaryMode ? "summary" : view === "analytics" ? "analytics" : "reports";
  const exportFilters = employee ? { ...filters, employeeIds: [employee] } : filters;
  const summaryRows = employee ? rows.filter((row) => row.employeeId === employee) : rows;
  const title = summaryMode ? `Work Summary — ${person?.name ?? "Employee"}` : "Work Report";
  const request = (): ReportRequest => ({ data: ready!, filters: exportFilters, title, groupBy: !summaryMode && view === "grouped" ? groupBy : undefined });
  const openDay = (employeeId: string, date: string) => setDay({ employeeId, date, name: names!.personName(employeeId) });
  const showView = (next: typeof view) => {
    setView(next);
    window.scrollTo(0, 0);
  };
  const openEmployee = (employeeId: string) => {
    setEmployee(employeeId);
    window.scrollTo(0, 0);
  };
  const remember = (type: RecentReport["type"]) => {
    const report = { id: ++nextReportId.current, title, ...range, type, filters: exportFilters };
    setRecent((current) => [report, ...current].slice(0, 4));
  };
  const openRecent = (report: RecentReport) => {
    setEmployee(null);
    setFilters(report.filters);
    setCustom({ from: report.from, to: report.to });
    setPreset("custom");
    showView("records");
  };

  async function exportAs(kind: "xlsx" | "csv") {
    if (!ready || !summaryRows.length) return;
    setExportMenu(false);
    setExporting(kind);
    try {
      const file = reportFileName(ready, view === "grouped" ? `report-by-${groupBy}` : "report", kind);
      if (kind === "xlsx") await downloadWorkbook(request(), file);
      else downloadCsv(request(), file);
      remember(kind);
    } catch {
      notify("The file could not be created. Try again.", "error");
    } finally {
      setExporting(null);
    }
  }

  if (printing) return <ExecutiveShell viewer={viewer} current="reports" reportMode={mode} onProfileSaved={() => void reload()}><PrintReport request={printing} onClose={closePrint} /></ExecutiveShell>;

  const applied = ready ? describeFilters(ready, filters) : [];
  const advanced = filters.serviceKeys.length + filters.departmentIds.length + filters.locations.length + (filters.hours !== "all" ? 1 : 0) + (filters.status !== "all" ? 1 : 0);
  const measured = summarise(rows, filters.hours);
  const baseline = previous.data && summarise(filterRows(previous.data, filters), filters.hours);
  const changeNote = (current: number, before?: number) => mode === "analytics" && before
    ? `${new Intl.NumberFormat("en", { signDisplay: "exceptZero", style: "percent", maximumFractionDigits: 0 }).format((current - before) / before)} vs previous period` : undefined;
  const eligibleToday = ready && range.from === today && range.to === today && !applied.length
    ? ready.people.filter((profile) => profile.eligible) : [];
  const eligibleIds = new Set(eligibleToday.map((profile) => profile.id));
  const reportingToday = new Set(rows.filter((row) => eligibleIds.has(row.employeeId)).map((row) => row.employeeId)).size;
  const showReportingRate = eligibleToday.length > 0 && reportingToday === measured.people;
  const oneEmployee = filters.employeeIds.length === 1 ? filters.employeeIds[0] : null;
  const gaps = ready && oneEmployee ? weekdaysWithoutWork(ready, oneEmployee) : [];
  const classified = filters.organisationIds.length || filters.serviceKeys.length || filters.departmentIds.length || filters.locations.length || filters.search.trim() || filters.hours !== "all";
  const notes = ready && !classified
    ? ready.notes.filter((n) => n.unlinked && (!filters.employeeIds.length || filters.employeeIds.includes(n.employeeId)) &&
        (filters.status === "all" || names!.person(n.employeeId)?.active === (filters.status === "active")))
    : [];
  const quality = qualityCounts(rows);

  const organisationChoices = ready
    ? [
        ...ready.organisations.filter((o) => !o.retired || ready.records.some((r) => r.organisationId === o.id) || filters.organisationIds.includes(o.id))
          .map((o) => ({ id: o.id, label: o.name, note: o.isInternal ? "In-house" : o.retired ? "Retired" : "" })),
        ...(ready.records.some((r) => !r.organisationId) ? [{ id: NONE, label: NOT_RECORDED.organisation }] : []),
      ]
    : [];

  return (
    <ExecutiveShell
      viewer={viewer}
      current="reports"
      reportMode={mode}
      onProfileSaved={() => void reload()}
      heading={{
        title: summaryMode ? title : mode === "analytics" ? "Analytics & Reports" : "Reports",
        period: summaryMode ? person?.jobTitle ?? "" : mode === "analytics" ? "Work insights, trends and reporting for management" : "Work reporting summary and details for the selected period",
      }}
      navigation={summaryMode && <div className="ex-summary-nav">
        <button type="button" className="ex-icon" aria-label="Back to reports" onClick={() => { setEmployee(null); setPeriodMenu(false); }}><ChevronLeft size={22} /></button>
        <Avatar name={person?.name ?? "Employee"} avatarUrl={person?.avatarUrl ?? null} size={66} />
      </div>}
      tools={
        <>
          {summaryMode ? <button type="button" className="ex-button" aria-expanded={periodMenu} onClick={() => setPeriodMenu(!periodMenu)}>
            <CalendarDays size={17} aria-hidden="true" /> {periodLabel(range)} <ChevronDown size={16} aria-hidden="true" />
          </button> : mode === "reports" && <button type="button" className="ex-button" onClick={() => showView("analytics")}><BarChart3 size={17} aria-hidden="true" /> Analytics</button>}
          <div className="ex-report-export" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setExportMenu(false); }}
            onKeyDown={(event) => { if (event.key === "Escape" && exportMenu) { setExportMenu(false); event.currentTarget.querySelector("button")?.focus(); } }}>
            <button type="button" className="ex-button ex-button--primary" aria-expanded={exportMenu}
              onClick={() => setExportMenu(!exportMenu)} disabled={!summaryRows.length || exporting !== null}>
              <Download size={17} aria-hidden="true" /> {exporting ? "Preparing…" : mode === "reports" ? "Export to Excel" : "Export"} <ChevronDown size={16} aria-hidden="true" />
            </button>
            {exportMenu && <div className="ex-report-export-options">
              <button type="button" className="ex-button" onClick={() => void exportAs("xlsx")}>Excel (.xlsx)</button>
              <button type="button" className="ex-button" onClick={() => void exportAs("csv")}>CSV</button>
            </div>}
          </div>
          {!summaryMode && <button type="button" className="ex-button" aria-label="Print / PDF"
            onClick={() => { remember("print"); setPrinting(request()); }} disabled={!rows.length}>
            <Printer size={17} aria-hidden="true" /> {mode === "analytics" && "Print / PDF"}
          </button>}
        </>
      }
    >
      {(!summaryMode || periodMenu) && <section className="ex-filters" aria-label="Filters" ref={mainFilters}>
        <div className="ex-filters__main">
          <div className="ex-field">
            <label htmlFor="report-period">Period</label>
            <select id="report-period" className="ex-input" value={preset} onChange={(e) => choosePreset(e.target.value as Preset)}>
              {(Object.keys(PRESET_LABELS) as Preset[]).map((key) => <option key={key} value={key}>{PRESET_LABELS[key]}</option>)}
            </select>
          </div>
          <div className="ex-field">
            <label htmlFor="report-from">From</label>
            <input id="report-from" className="ex-input" type="date" value={range.from} max={today} onChange={(e) => e.target.value && chooseDate({ from: e.target.value })} />
          </div>
          <div className="ex-field">
            <label htmlFor="report-to">To</label>
            <input id="report-to" className="ex-input" type="date" value={range.to} max={today} onChange={(e) => e.target.value && chooseDate({ to: e.target.value })} />
          </div>
          <MultiSelect label="Organisation" all="All organisations" chosen={filters.organisationIds} options={organisationChoices}
            onChange={(organisationIds) => change({
              organisationIds,
              // A project or service of an organisation no longer chosen is dropped.
              serviceKeys: !organisationIds.length ? filters.serviceKeys : filters.serviceKeys.filter((key) =>
                organisationIds.includes(key.startsWith(`${NONE}:`) ? key.slice(NONE.length + 1) : ready?.services.find((s) => s.id === key)?.organisationId ?? "")),
            })} />
          {mode === "reports" && <MultiSelect label="Employee" all="All employees" chosen={filters.employeeIds} onChange={(employeeIds) => change({ employeeIds })}
            options={(ready?.people ?? []).map((p) => ({ id: p.id, label: p.name, note: p.active ? "" : "Inactive" }))} />}
          <button type="button" className="ex-link ex-reference-reset" onClick={reset} disabled={!applied.length && preset === DEFAULT_PRESET}><RotateCcw size={16} aria-hidden="true" /> Reset filters</button>
        </div>
        {!summaryMode && <div className="ex-report-filter-actions">
          <button type="button" className="ex-button ex-button--small" aria-expanded={more} onClick={() => {
            setMore(!more);
            if (!more) requestAnimationFrame(() => mainFilters.current?.querySelector<HTMLInputElement>("[type=search]")?.focus());
          }}>
            <SlidersHorizontal size={15} aria-hidden="true" /> {more ? "Fewer filters" : "More filters"}{advanced > 0 && ` (${advanced})`}
          </button>
          {view !== "grouped" && <button type="button" className="ex-button ex-button--small" onClick={() => showView("grouped")}>Grouped analysis</button>}
          {view === "grouped" && <button type="button" className="ex-button ex-button--small" onClick={() => showView("records")}>Employee reports</button>}
        </div>}
        {more ? (
          <div className="ex-filters__more">
            <div className="ex-field">
              <label htmlFor="report-search-descriptions">Search descriptions</label>
              <input id="report-search-descriptions" className="ex-input" type="search" value={filters.search} onChange={(e) => change({ search: e.target.value })} />
            </div>
            {mode === "analytics" && <MultiSelect label="Employee" all="All employees" chosen={filters.employeeIds} onChange={(employeeIds) => change({ employeeIds })}
              options={(ready?.people ?? []).map((p) => ({ id: p.id, label: p.name }))} />}
            <MultiSelect label="Projects and services" all="All projects and services" chosen={filters.serviceKeys} onChange={(serviceKeys) => change({ serviceKeys })}
              options={ready ? serviceOptions(ready, filters.organisationIds) : []} />
            <MultiSelect label="Departments" all="All departments" chosen={filters.departmentIds} onChange={(departmentIds) => change({ departmentIds })}
              options={[...(ready?.departments ?? []).map((d) => ({ id: d.id, label: d.name })), { id: NONE, label: NOT_RECORDED.department }]} />
            <MultiSelect label="Work location" all="All locations" chosen={filters.locations} onChange={(locations) => change({ locations: locations as WorkLocation[] })}
              options={(["office", "home", ...(ready?.records.some((r) => r.location === "other") ? ["other"] : []), "unknown"] as WorkLocation[]).map((id) => ({ id, label: LOCATION_LABELS[id] }))} />
            <div className="ex-field">
              <label htmlFor="report-hours">Hours</label>
              <select id="report-hours" className="ex-input" value={filters.hours} onChange={(e) => change({ hours: e.target.value as Filters["hours"] })}>
                <option value="all">All time</option>
                <option value="normal">Normal time only</option>
                <option value="overtime">Overtime only</option>
              </select>
            </div>
            <div className="ex-field">
              <label htmlFor="report-employee-account">Employee account</label>
              <select id="report-employee-account" className="ex-input" value={filters.status} onChange={(e) => change({ status: e.target.value as Filters["status"] })}>
                <option value="all">Active and inactive</option>
                <option value="active">Active only</option>
                <option value="inactive">Inactive only</option>
              </select>
            </div>
          </div>
        ) : null}
        {applied.length ? (
          <ul className="ex-chips" aria-label="Filters in use">
            {applied.map((filter) => (
              <li key={filter.key}>
                <button type="button" onClick={() => change({ [filter.key]: NO_FILTERS[filter.key] })} aria-label={`Remove filter ${filter.label}: ${filter.value}`}>
                  <span>{filter.label}: {filter.value}</span>
                  <X size={13} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </section>}

      {backwards ? <p className="ex-alert" role="alert">Choose a start date on or before the end date.</p> : null}
      {error && !backwards ? <Failure message={error} onRetry={() => void reload()} /> : null}

      {!ready ? (
        !error && !backwards ? <p className="ex-empty" role="status">{loading ? "Loading records…" : "Nothing to show."}</p> : null
      ) : summaryMode ? (
        <EmployeeWorkSummary key={employee} data={ready} rows={summaryRows} filters={exportFilters} onDay={openDay} />
      ) : (
        <>
          <dl className="ex-figures ex-reference-metrics" aria-label="Summary of the records shown">
            <Figure label="Employees reporting" value={showReportingRate ? `${reportingToday} of ${eligibleToday.length}` : String(measured.people)}
              note={mode === "analytics" && showReportingRate ? `${Math.round(reportingToday * 100 / eligibleToday.length)}% reporting today` : undefined}
              tone="purple" icon={<Users size={24} />} />
            <Figure label="Work entries" value={String(measured.entries)} tone="blue" icon={<FileText size={24} />} note={changeNote(measured.entries, baseline?.entries)} />
            <Figure label={filters.hours === "all" ? "Activity time" : filters.hours === "normal" ? "Normal time counted" : "Overtime counted"}
              value={duration(measured.activityMinutes)} tone="green" icon={<Clock3 size={24} />} note={changeNote(measured.activityMinutes, baseline?.activityMinutes)} />
            <Figure label="Time covered" value={duration(measured.coveredMinutes)} tone={mode === "analytics" ? "purple" : "blue"} icon={<Layers size={24} />}
              note={measured.uncovered ? "Known intervals only" : changeNote(measured.coveredMinutes, baseline?.coveredMinutes)} />
            <Figure label="Recorded overtime" value={duration(measured.overtimeMinutes)} tone="gold" icon={<Zap size={24} />} note={changeNote(measured.overtimeMinutes, baseline?.overtimeMinutes)} />
          </dl>
          {view === "records" ? (
            <EmployeeReportTable key={JSON.stringify([range, filters])} data={ready} rows={rows} filters={filters} open={openEmployee} />
          ) : view === "grouped" ? (
            <GroupedView data={ready} rows={rows} filters={filters} groupBy={groupBy} onGroupBy={setGroupBy} />
          ) : (
            <AnalyticsPanels data={ready} rows={rows} filters={filters} recent={recent} viewReports={() => showView("records")}
              openRecent={openRecent} viewProjects={(key) => { if (key) change({ serviceKeys: [key] }); setGroupBy("service"); showView("grouped"); }} />
          )}
          <details className="ex-reference-notes" onToggle={(event) => setInsightsOpen(event.currentTarget.open)}>
            <summary>Reporting insights and data notes</summary>
            {caveats(rows, filters).map((item) => <p key={item} className="ex-muted">{item}</p>)}
            {insightsOpen && <ReportingInsights data={ready} rows={rows} filters={filters} />}
            <Extras data={ready} oneEmployee={oneEmployee} gaps={gaps} notes={notes} quality={quality} />
          </details>
        </>
      )}

      {day ? <EmployeeDrawer key={`${day.employeeId}-${day.date}`} employeeId={day.employeeId} name={day.name} initialDate={day.date} today={today} onClose={() => setDay(null)} /> : null}
    </ExecutiveShell>
  );
}

/** Further facts, folded away until wanted. */
function Extras({ data, oneEmployee, gaps, notes, quality }: {
  data: ReportData;
  oneEmployee: string | null;
  gaps: string[];
  notes: ReportData["notes"];
  quality: { label: string; count: number }[];
}) {
  const names = lookup(data);
  return (
    <div className="ex-extras">
      {oneEmployee ? (
        <details>
          <summary>Weekdays with no work entries ({gaps.length})</summary>
          <p className="ex-muted">For {names.personName(oneEmployee)}, up to today. Leave, holidays and start dates are not recorded, so a day here does not mean an absence.</p>
          {gaps.length ? <ul className="ex-days">{gaps.map((day) => <li key={day}>{dayLabel(day)}</li>)}</ul> : <p>Every weekday in the period has work recorded.</p>}
        </details>
      ) : null}
      {notes.length ? (
        <details>
          <summary>Earlier task notes with no recorded time ({notes.length})</summary>
          <p className="ex-muted">Historical notes dated in this period. They appear on no work record.</p>
          <ul className="ex-notes">
            {notes.map((note) => (
              <li key={note.id}>
                <span>{dayLabel(note.date)}, {names.personName(note.employeeId)}, {note.task}</span>
                <p>{note.text}</p>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {quality.length ? (
        <details>
          <summary>About the quality of these records</summary>
          <dl className="ex-quality">
            {quality.map((item) => <div key={item.label}><dt>{item.label}</dt><dd>{item.count}</dd></div>)}
          </dl>
          <p className="ex-muted">Nothing is corrected or left out because of these.</p>
        </details>
      ) : null}
    </div>
  );
}
