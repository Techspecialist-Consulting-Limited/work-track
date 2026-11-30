"use client";

import { Fragment, useId, useState } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Paperclip } from "lucide-react";
import type { Hours, Row } from "@/lib/reporting/analysis";
import { dayLabel, description, duration, earlierLabel, lookup, timeRange } from "@/lib/reporting/labels";
import type { ReportData } from "@/lib/reporting/types";
import { formatTime } from "@/lib/worklog/time";
import { RecordDetails } from "./RecordDetails";

export type SortKey = "date" | "employee" | "organisation" | "time" | "duration";
export interface TableState {
  sort: SortKey;
  ascending: boolean;
  page: number;
  size: number;
}
export const FIRST_PAGE: TableState = { sort: "date", ascending: false, page: 0, size: 25 };

interface Props {
  data: ReportData;
  rows: Row[];
  hours: Hours;
  state: TableState;
  onState: (state: TableState) => void;
  onOpenDay: (employeeId: string, date: string) => void;
  caption: string;
}

/** The work people reported, a page at a time. */
export function RecordsTable({ data, rows, hours, state, onState, onOpenDay, caption }: Props) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const id = useId();
  const names = lookup(data);
  const compare: Record<SortKey, (a: Row, b: Row) => number> = {
    date: (a, b) => a.date.localeCompare(b.date),
    employee: (a, b) => names.personName(a.employeeId).localeCompare(names.personName(b.employeeId)),
    organisation: (a, b) => `${names.organisation(a.organisationId)} ${names.service(a)}`.localeCompare(`${names.organisation(b.organisationId)} ${names.service(b)}`),
    time: (a, b) => formatTime(a.startAt).localeCompare(formatTime(b.startAt)),
    duration: (a, b) => (hours === "all" ? a.durationMinutes - b.durationMinutes : a.counted - b.counted),
  };
  // Equal rows keep the order of time, so a day reads from morning to evening.
  const sorted = [...rows].sort((a, b) => compare[state.sort](a, b) * (state.ascending ? 1 : -1) || a.startAt.localeCompare(b.startAt) || a.id.localeCompare(b.id));
  const pages = Math.max(1, Math.ceil(sorted.length / state.size));
  const page = Math.min(state.page, pages - 1);
  const shown = sorted.slice(page * state.size, (page + 1) * state.size);
  const counted = hours === "normal" ? "Normal counted" : hours === "overtime" ? "Overtime counted" : null;
  const columns = counted ? 7 : 6;

  const header = (key: SortKey, text: string, className?: string) => (
    <th scope="col" className={className} aria-sort={state.sort === key ? (state.ascending ? "ascending" : "descending") : undefined}>
      <button type="button" onClick={() => onState({ ...state, sort: key, ascending: state.sort === key ? !state.ascending : key !== "date" && key !== "duration", page: 0 })}>
        {text}
        {state.sort === key ? (state.ascending ? <ArrowUp size={13} aria-hidden="true" /> : <ArrowDown size={13} aria-hidden="true" />) : null}
      </button>
    </th>
  );
  const toggle = (rowId: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(rowId)) next.add(rowId);
      return next;
    });

  if (!rows.length) return <p className="ex-empty">No work records match these filters.</p>;

  return (
    <div className="ex-records">
      <table>
        <caption className="ex-sr">{caption}</caption>
        <thead>
          <tr>
            {header("date", "Date")}
            {header("employee", "Employee")}
            {header("organisation", "Organisation / Project or Service")}
            <th scope="col">Work Performed</th>
            {header("time", "Time")}
            {header("duration", "Duration", "ex-number")}
            {counted ? <th scope="col" className="ex-number">{counted}</th> : null}
          </tr>
        </thead>
        <tbody>
          {shown.map((row, index) => {
            const expanded = open.has(row.id);
            const newDay = state.sort === "date" && index > 0 && shown[index - 1].date !== row.date;
            return (
              <Fragment key={row.id}>
                <tr data-newday={newDay || undefined} data-open={expanded || undefined}>
                  <td className="ex-records__date">{dayLabel(row.date)}</td>
                  <td className="ex-records__who">
                    <button type="button" className="ex-link" onClick={() => onOpenDay(row.employeeId, row.date)}
                      aria-label={`Open ${names.personName(row.employeeId)}’s day, ${dayLabel(row.date)}`}>
                      {names.personName(row.employeeId)}
                    </button>
                    {names.person(row.employeeId)?.active === false ? <span className="ex-tag ex-tag--inactive">Inactive</span> : null}
                  </td>
                  <td className="ex-records__what">
                    <strong>{names.organisation(row.organisationId)}</strong>
                    <span>{names.service(row)}</span>
                  </td>
                  <td className="ex-records__text">
                    <p data-missing={!row.description.trim() || undefined}>{description(row)}</p>
                    {earlierLabel(row) ? <p className="ex-earlier">Older record. {earlierLabel(row)}</p> : null}
                    <span className="ex-row-tools">
                      {row.attachments.length ? <span className="ex-attached"><Paperclip size={13} aria-hidden="true" />{row.attachments.length} {row.attachments.length === 1 ? "file" : "files"}</span> : null}
                      {row.overlaps ? <span className="ex-tag ex-tag--overlap">Overlaps</span> : null}
                      {row.overtimeMinutes ? <span className="ex-tag ex-tag--overtime">Overtime {duration(row.overtimeMinutes)}</span> : null}
                      <button type="button" className="ex-link" aria-expanded={expanded} onClick={() => toggle(row.id)}>
                        {expanded ? "Hide details" : "Details"}
                        <span className="ex-sr"> for {names.personName(row.employeeId)}, {dayLabel(row.date)} {timeRange(row)}</span>
                      </button>
                    </span>
                  </td>
                  <td className="ex-records__time">{timeRange(row)}</td>
                  <td className="ex-number ex-records__length">{duration(row.durationMinutes)}</td>
                  {counted ? <td className="ex-number ex-records__counted" data-label={counted}>{duration(row.counted)}</td> : null}
                </tr>
                {expanded ? (
                  <tr className="ex-records__more">
                    <td colSpan={columns}><RecordDetails data={data} row={row} /></td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      <div className="ex-pages">
        <p role="status">Records {page * state.size + 1} to {page * state.size + shown.length} of {sorted.length}</p>
        <div>
          <label htmlFor={`${id}-size`}>Per page</label>
          <select id={`${id}-size`} className="ex-input" value={state.size} onChange={(e) => onState({ ...state, size: Number(e.target.value), page: 0 })}>
            {[25, 50, 100].map((size) => <option key={size} value={size}>{size}</option>)}
          </select>
        </div>
        <div>
          <button type="button" className="ex-button ex-button--small" disabled={page === 0} onClick={() => onState({ ...state, page: page - 1 })}>
            <ChevronLeft size={15} aria-hidden="true" /> Previous
          </button>
          <span>Page {page + 1} of {pages}</span>
          <button type="button" className="ex-button ex-button--small" disabled={page >= pages - 1} onClick={() => onState({ ...state, page: page + 1 })}>
            Next <ChevronRight size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
