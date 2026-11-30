"use client";

import { useState } from "react";
import { Briefcase, ChevronLeft, ChevronRight, Clock3, FileSpreadsheet, FileText, Folder, Layers, MapPin, Zap } from "lucide-react";
import { groupRows, projectFocus, summarise, type Filters, type Row } from "@/lib/reporting/analysis";
import { dayLabel, duration, LOCATION_LABELS, lookup, NOT_RECORDED } from "@/lib/reporting/labels";
import type { ReportData } from "@/lib/reporting/types";
import { Avatar, Figure } from "./ExecutiveShell";
import { Contributions, OrganisationTag } from "./Contributions";
import { DailyBreakdown } from "./DailyBreakdown";
import { WorkStatus } from "./WorkStatus";

export interface RecentReport {
  id: number;
  title: string;
  from: string;
  to: string;
  filters: Filters;
  type: "xlsx" | "csv" | "print";
}

export function EmployeeReportTable({ data, rows, filters, open }: {
  data: ReportData; rows: Row[]; filters: Filters; open: (employeeId: string) => void;
}) {
  const names = lookup(data);
  const [page, setPage] = useState(0);
  const [ascending, setAscending] = useState(true);
  const people = groupRows(rows, "employee", filters.hours).sort((left, right) =>
    names.personName(left.key).localeCompare(names.personName(right.key)) * (ascending ? 1 : -1));
  const pages = Math.ceil(people.length / 6);
  const current = Math.min(page, Math.max(0, pages - 1));
  if (!people.length) return <p className="ex-empty">No work records match these filters.</p>;
  return <>
    <div className="ex-report-table-wrap" tabIndex={0} role="region" aria-label="Employee reports">
      <table className="ex-reference-table ex-employee-reports">
        <thead><tr>
          <th scope="col" aria-sort={ascending ? "ascending" : "descending"}><button type="button" onClick={() => { setAscending(!ascending); setPage(0); }}>Employee {ascending ? "↑" : "↓"}</button></th>
          <th scope="col">{data.from === data.to && data.to === data.today ? "Today’s focus" : "Work focus"}</th>
          <th scope="col">Time</th><th scope="col">Entries</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col"><span className="ex-sr">Actions</span></th>
        </tr></thead>
        <tbody>{people.slice(current * 6, current * 6 + 6).map((person) => {
          const profile = names.person(person.key);
          const { sample, others } = projectFocus(person.rows, filters.hours)!;
          return <tr key={person.key} onClick={() => open(person.key)}>
            <th scope="row"><div className="ex-report-person"><Avatar name={names.personName(person.key)} avatarUrl={profile?.avatarUrl ?? null} size={44} />
              <div><button type="button" className="ex-report-person-name" onClick={(event) => {
                event.stopPropagation();
                open(person.key);
              }}>{names.personName(person.key)}</button>{profile?.active === false && <> <span className="ex-tag ex-tag--inactive">Inactive</span></>}</div>
            </div></th>
            <td><div className="ex-project-heading"><strong>{names.service(sample)}</strong><OrganisationTag id={sample.organisationId} name={names.organisation(sample.organisationId)} />
              {others > 0 && <span className="ex-muted">+{others} more</span>}</div>
              <small>{sample.description || NOT_RECORDED.description}</small></td>
            <td><strong>{duration(person.summary.coveredMinutes)}</strong>{person.summary.uncovered > 0 && <small>Known intervals</small>}</td>
            <td>{person.summary.entries}</td><td>{profile?.jobTitle}</td>
            <td><WorkStatus rows={person.rows} /></td><td><button type="button" className="ex-button ex-button--small" onClick={(event) => {
              event.stopPropagation();
              open(person.key);
            }}
              aria-label={`Details for ${names.personName(person.key)}`}>Details</button></td>
          </tr>;
        })}</tbody>
      </table>
    </div>
    <div className="ex-report-pagination">
      <p>Showing {current * 6 + 1}–{Math.min((current + 1) * 6, people.length)} of {people.length} employees</p>
      {pages > 1 && <nav aria-label="Report pages">
        <button type="button" className="ex-icon" disabled={current === 0} aria-label="Previous page" onClick={() => setPage(current - 1)}><ChevronLeft size={17} /></button>
        <span aria-current="page" className="ex-report-page-number">{current + 1}</span>
        <button type="button" className="ex-icon" disabled={current + 1 === pages} aria-label="Next page" onClick={() => setPage(current + 1)}><ChevronRight size={17} /></button>
      </nav>}
    </div>
  </>;
}

export function AnalyticsPanels({ data, rows, filters, recent, viewReports, viewProjects, openRecent }: {
  data: ReportData; rows: Row[]; filters: Filters; recent: RecentReport[];
  viewReports: () => void; viewProjects: (key?: string) => void; openRecent: (report: RecentReport) => void;
}) {
  const names = lookup(data);
  const total = summarise(rows, filters.hours);
  const organisations = groupRows(rows, "organisation", filters.hours);
  const projects = groupRows(rows, "service", filters.hours);
  const normal = filters.hours === "overtime" ? 0 : total.normalMinutes;
  const overtime = filters.hours === "normal" ? 0 : total.overtimeMinutes;
  const classified = normal + overtime;
  const percent = (minutes: number, base: number) => base ? `${(minutes * 100 / base).toFixed(1)}%` : "0%";
  return <div className="ex-dashboard-panels">
    <section className="ex-dashboard-panel ex-dashboard-time">
      <h2>Normal vs Overtime</h2>
      <div className="ex-time-chart">
        <div className="ex-time-ring" style={{ background: classified ? `conic-gradient(#6540dc 0 ${percent(normal, classified)}, #e9a021 0)` : "#ece9f5" }}>
          <div><strong>{duration(classified)}</strong><small>Total classified time</small></div>
        </div>
        <dl>{[["Normal time", normal], ["Overtime", overtime]].map(([label, minutes]) =>
          <div key={label}><dt>{label}</dt><dd>{duration(Number(minutes))}</dd><dd>{percent(Number(minutes), classified)}</dd></div>)}</dl>
      </div>
    </section>
    <section className="ex-dashboard-panel ex-dashboard-org">
      <h2>Activity by organisation</h2>
      {!organisations.length && <p className="ex-muted">No activity for these filters.</p>}
      {organisations.map(({ key, summary, rows: own }) => <div className="ex-org-bar-row" key={key}>
        {own[0].organisationId ? <OrganisationTag id={own[0].organisationId} name={names.organisation(own[0].organisationId)} /> : <span>Unclassified</span>}
        <span className="ex-org-track" aria-hidden="true"><span style={{ width: percent(summary.activityMinutes, organisations[0].summary.activityMinutes) }} /></span>
        <strong>{duration(summary.activityMinutes)}</strong><small>{percent(summary.activityMinutes, total.activityMinutes)}</small>
      </div>)}
    </section>
    <section className="ex-dashboard-panel ex-dashboard-projects">
      <h2><Briefcase size={18} aria-hidden="true" /> Project / Service performance</h2>
      <div className="ex-dashboard-table-wrap"><table className="ex-reference-table">
        <thead><tr>{["Project / Service", "Organisation", "Activity time", "Time covered", "Entries", "Employees"].map((label) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>{projects.slice(0, 5).map(({ key, summary, rows: own }) => <tr key={key}>
          <th scope="row"><button className="ex-dashboard-project" type="button" onClick={() => viewProjects(key)}><Folder size={16} aria-hidden="true" /> {names.service(own[0])}</button></th>
          <td><OrganisationTag id={own[0].organisationId} name={names.organisation(own[0].organisationId)} /></td>
          <td>{duration(summary.activityMinutes)}</td><td>{duration(summary.coveredMinutes)}{summary.uncovered ? "*" : ""}</td><td>{summary.entries}</td><td>{summary.people}</td>
        </tr>)}</tbody>
      </table></div>
      {projects.some((project) => project.summary.uncovered) && <small>* Known intervals only</small>}
      <button type="button" className="ex-link" onClick={() => viewProjects()}>View all projects and services</button>
    </section>
    <section className="ex-dashboard-panel ex-dashboard-recent">
      <header><h2><FileText size={18} aria-hidden="true" /> Recent reports</h2><button type="button" className="ex-link" onClick={viewReports}>View all reports</button></header>
      {!recent.length && <p className="ex-muted">Reports you export or open for printing in this session appear here.</p>}
      <ul>{recent.map((report) => <li key={report.id}>
        <button type="button" className="ex-recent-entry" onClick={() => openRecent(report)}>
          <span className="ex-recent-icon" data-format={report.type}>{report.type === "print" ? <FileText size={20} /> : <FileSpreadsheet size={20} />}</span>
          <span><strong>{report.title}</strong><small>{dayLabel(report.from)} – {dayLabel(report.to)}</small></span>
          <span className="ex-report-status">{report.type === "print" ? "Print preview" : report.type.toUpperCase()}</span>
        </button>
      </li>)}</ul>
    </section>
  </div>;
}

export function EmployeeWorkSummary({ data, rows, filters, onDay }: {
  data: ReportData; rows: Row[]; filters: Filters; onDay: (employeeId: string, date: string) => void;
}) {
  const names = lookup(data);
  const [daily, setDaily] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const summary = summarise(rows, filters.hours);
  const projects = groupRows(rows, "service", filters.hours);
  return <>
    <dl className="ex-figures">
      <Figure label="Time covered" value={duration(summary.coveredMinutes)} note={summary.uncovered ? "Known intervals only" : undefined} tone="purple" icon={<Clock3 size={25} />} />
      <Figure label="Work entries" value={String(summary.entries)} tone="blue" icon={<Layers size={25} />} />
      <Figure label="Projects / Services" value={String(projects.filter((project) => project.rows[0].serviceId).length)} tone="green" icon={<Briefcase size={25} />} />
      <Figure label="Recorded overtime" value={duration(summary.overtimeMinutes)} tone="gold" icon={<Zap size={25} />} />
    </dl>
    <div className="ex-tabs" role="group" aria-label="Employee report view">
      <button type="button" aria-pressed={!daily} onClick={() => setDaily(false)}>Work Summary</button>
      <button type="button" aria-pressed={daily} onClick={() => setDaily(true)}>Daily Breakdown</button>
    </div>
    {daily ? <DailyBreakdown key={`${data.from}:${data.to}`} data={data} rows={rows} filters={filters} /> :
      <div className="ex-report-table-wrap" tabIndex={0} role="region" aria-label="Employee work summary">
        <table className="ex-reference-table ex-person-summary">
          <thead><tr>{["Project / Service", "Work Performed", "Duration", "Status", "Location", "Action"].map((label) => <th scope="col" key={label}>{label}</th>)}</tr></thead>
          {projects.map((project) => {
            const sample = project.rows[0];
            const descriptions = [...new Set(project.rows.map((row) => row.description.trim()).filter(Boolean))];
            const locations = [...new Set(project.rows.map((row) => LOCATION_LABELS[row.location]))];
            return <tbody key={project.key}>
              <tr><th scope="row"><div className="ex-report-person"><span className="ex-recent-icon"><Briefcase size={20} aria-hidden="true" /></span>
                <div><strong>{names.service(sample)}</strong><br /><OrganisationTag id={sample.organisationId} name={names.organisation(sample.organisationId)} /></div>
              </div></th><td>{descriptions[0] ?? NOT_RECORDED.description}{descriptions.length > 1 && <small>+{descriptions.length - 1} more contributions</small>}</td>
                <td><strong>{duration(project.summary.activityMinutes)}</strong></td><td><WorkStatus rows={project.rows} /></td>
                <td><span className="ex-day-inline"><MapPin size={16} aria-hidden="true" /> {locations.join(", ")}</span></td>
                <td><button type="button" className="ex-button ex-button--small" aria-expanded={expanded === project.key}
                  onClick={() => setExpanded(expanded === project.key ? null : project.key)}>{expanded === project.key ? "Close" : "Details"}</button></td>
              </tr>
              {expanded === project.key && <tr><td colSpan={6}><Contributions data={data} rows={project.rows} hours={filters.hours} projectInTitle onOpenDay={onDay} /></td></tr>}
            </tbody>;
          })}
        </table>
      </div>}
    {!rows.length && !daily && <p className="ex-empty">No work records match these filters.</p>}
  </>;
}
