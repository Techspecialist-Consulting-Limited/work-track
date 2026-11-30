"use client";

import { Fragment, useId, useState } from "react";
import { CalendarDays, ChevronRight, Clock3, Coffee, MapPin, Maximize2, Minimize2 } from "lucide-react";
import { summarise, type Filters, type Row } from "@/lib/reporting/analysis";
import { reportBreaks } from "@/lib/reporting/export";
import { dayLabel, duration, LOCATION_LABELS, lookup, NOT_RECORDED, timeRange } from "@/lib/reporting/labels";
import type { ReportData } from "@/lib/reporting/types";
import { OrganisationTag } from "./Contributions";
import { RecordDetails } from "./RecordDetails";
import { WorkStatus } from "./WorkStatus";

export function DailyBreakdown({ data, rows, filters }: { data: ReportData; rows: Row[]; filters: Filters }) {
  const workByDate = Map.groupBy(rows, (row) => row.date);
  const breaksByDate = Map.groupBy(reportBreaks(data, filters) ?? [], (rest) => rest.date);
  const dates = [...new Set([...workByDate.keys(), ...breaksByDate.keys()])].sort((left, right) => right.localeCompare(left));
  const [expanded, setExpanded] = useState<Set<string> | null>(null);
  const [details, setDetails] = useState<string | null>(null);
  const sectionId = useId();
  const open = expanded ?? new Set(dates.slice(0, 1));
  const allExpanded = dates.every((date) => open.has(date));
  const names = lookup(data);
  const toggleDate = (date: string) => {
    const next = new Set(open);
    if (next.has(date)) next.delete(date);
    else next.add(date);
    setExpanded(next);
  };
  const countedLabel = filters.hours === "normal" ? "Normal time" : filters.hours === "overtime" ? "Overtime" : "Duration";
  if (!dates.length) return <p className="ex-empty">No work or breaks match the selected period and filters.</p>;

  return <section className="ex-breakdown" aria-label="Daily breakdown">
    <div className="ex-breakdown__tools">
      <button type="button" className="ex-button ex-button--small" onClick={() => setExpanded(new Set(allExpanded ? [] : dates))}>
        {allExpanded ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
        {allExpanded ? "Collapse all" : "Expand all"}
      </button>
    </div>
    <div className="ex-breakdown__scroll" tabIndex={0} role="region" aria-label="Daily work and breaks">
      <table className="ex-reference-table ex-breakdown__table">
        <thead><tr>{["Time", "Project / Service", "Work Performed", countedLabel, "Status", "Location", "Actions"].map((label) =>
          <th scope="col" key={label}>{label === "Actions" ? <span className="ex-sr">{label}</span> : label}</th>)}</tr></thead>
        {dates.map((date) => {
          const work = workByDate.get(date) ?? [];
          const summary = summarise(work, filters.hours);
          const isOpen = open.has(date);
          const dayId = `${sectionId}-${date}`;
          const timeline = isOpen ? [
            ...work.map((row) => ({ kind: "work" as const, ...row })),
            ...(breaksByDate.get(date) ?? []).map((rest) => ({ kind: "break" as const, ...rest })),
          ].sort((left, right) => left.startAt.localeCompare(right.startAt) || left.id.localeCompare(right.id)) : [];
          return <Fragment key={date}>
            <tbody className="ex-breakdown__heading"><tr>
              <th colSpan={7} scope="row">
                <button type="button" aria-expanded={isOpen} aria-controls={dayId} onClick={() => toggleDate(date)}>
                  <ChevronRight className="ex-breakdown__chevron" size={16} aria-hidden="true" />
                  <CalendarDays size={16} aria-hidden="true" />
                  <span>{dayLabel(date)}</span>
                  <small>({summary.entries} {summary.entries === 1 ? "entry" : "entries"})</small>
                  <span className="ex-breakdown__totals">
                    <Clock3 size={15} aria-hidden="true" />
                    <span>{duration(summary.coveredMinutes)} covered{summary.uncovered > 0 && " (known intervals)"}</span>
                    {summary.overtimeMinutes > 0 && <span className="ex-breakdown__overtime">({duration(summary.overtimeMinutes)} OT)</span>}
                  </span>
                </button>
              </th>
            </tr></tbody>
            <tbody id={dayId} hidden={!isOpen}>
              {timeline.map((entry) => {
                if (entry.kind === "break") return <tr className="ex-breakdown__break" key={entry.id}>
                  <td>{timeRange(entry)}</td>
                  <td><span className="ex-day-inline"><Coffee size={16} aria-hidden="true" /> Break</span></td>
                  <td />
                  <td><strong>{entry.endAt ? duration(Math.round((Date.parse(entry.endAt) - Date.parse(entry.startAt)) / 60_000)) : "Running"}</strong></td>
                  <td /><td /><td />
                </tr>;
                const showDetails = details === entry.id;
                return <Fragment key={entry.id}>
                  <tr>
                    <td>{timeRange(entry)}</td>
                    <td><div className="ex-project-heading"><strong>{names.service(entry)}</strong>
                      <OrganisationTag id={entry.organisationId} name={names.organisation(entry.organisationId)} /></div></td>
                    <td>{entry.description.trim() || NOT_RECORDED.description}</td>
                    <td><strong>{duration(entry.counted)}</strong></td>
                    <td><WorkStatus rows={[entry]} /></td>
                    <td><span className="ex-day-inline"><MapPin size={14} aria-hidden="true" /> {LOCATION_LABELS[entry.location]}</span></td>
                    <td><button type="button" className="ex-button ex-button--small" aria-expanded={showDetails}
                      aria-label={`${showDetails ? "Close" : "Show"} details for ${timeRange(entry)} on ${dayLabel(date)}`}
                      onClick={() => setDetails(showDetails ? null : entry.id)}>{showDetails ? "Close" : "Details"}</button></td>
                  </tr>
                  {showDetails && <tr className="ex-day-detail"><td colSpan={7}><RecordDetails data={data} row={entry} /></td></tr>}
                </Fragment>;
              })}
            </tbody>
          </Fragment>;
        })}
      </table>
    </div>
  </section>;
}
