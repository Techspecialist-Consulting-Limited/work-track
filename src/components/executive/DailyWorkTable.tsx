"use client";

import { Fragment, useState } from "react";
import { Coffee, Link2, MapPin, Paperclip } from "lucide-react";
import type { personDay } from "@/lib/reporting/analysis";
import { contributionDays } from "@/lib/reporting/contributions";
import { duration, LOCATION_LABELS, lookup, NOT_RECORDED, timeRange } from "@/lib/reporting/labels";
import type { ReportData } from "@/lib/reporting/types";
import { OrganisationTag } from "./Contributions";
import { RecordDetails } from "./RecordDetails";
import { WorkStatus } from "./WorkStatus";

export function DailyWorkTable({ data, day }: { data: ReportData; day: ReturnType<typeof personDay> }) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const names = lookup(data);
  const work = contributionDays(day.rows, "all").flatMap(({ people }) =>
    people.flatMap(({ projects }) => projects.flatMap(({ sample, contributions }) =>
      contributions.map((contribution, index) => ({
        kind: "work" as const,
        startAt: contribution.ranges[0].startAt,
        id: contribution.records[0].id,
        sample,
        firstInProject: index === 0,
        ...contribution,
      })))));
  const breaks = day.breaks.map((rest) => ({ kind: "break" as const, startAt: rest.startAt, id: rest.id, rest }));
  const timeline = [...work, ...breaks].sort((left, right) => left.startAt.localeCompare(right.startAt));
  if (!timeline.length) return <p className="ex-empty">No work or breaks recorded on this date.</p>;
  return <div className="ex-day-table-wrap" tabIndex={0} role="region" aria-label="Daily work report table">
    <table className="ex-day-table">
      <thead><tr>{["Time", "Project / Service", "Work Performed", "Duration", "Status", "Action", "Location"].map((label) =>
        <th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>
        {timeline.map((item) => {
          if (item.kind === "break") return <tr key={item.id} className="ex-day-break">
            <td>{timeRange(item.rest)}</td>
            <td><span className="ex-day-inline"><Coffee size={17} aria-hidden="true" /> Break</span></td>
            <td />
            <td><strong>{item.rest.endAt ? duration(Math.round((Date.parse(item.rest.endAt) - Date.parse(item.rest.startAt)) / 60_000)) : "Running"}</strong></td>
            <td /><td /><td />
          </tr>;
          const { id, description, ranges, sample, records, summary, firstInProject } = item;
          const files = records.reduce((total, record) => total + record.attachments.length, 0);
          const hasLink = records.some((record) => record.evidenceLink);
          const locations = [...new Set(records.map((record) => LOCATION_LABELS[record.location]))].join(", ");
          const open = expanded === id;
          return <Fragment key={id}>
            <tr>
              <td>{ranges.map((range) => <div key={range.startAt}>{timeRange(range)}</div>)}</td>
              <td><strong className="ex-day-project">{names.service(sample)}</strong>
                {firstInProject && <OrganisationTag id={sample.organisationId} name={names.organisation(sample.organisationId)} />}</td>
              <td>{description || NOT_RECORDED.description}</td>
              <td><strong>{duration(summary.activityMinutes)}</strong></td>
              <td><WorkStatus rows={records} /></td>
              <td>
                <div className="ex-day-inline">
                  {files > 0 && <span aria-label={`${files} attachments`} className="ex-day-inline"><Paperclip size={15} aria-hidden="true" /> {files}</span>}
                  {hasLink && <span aria-label="Supporting link"><Link2 size={17} aria-hidden="true" /></span>}
                  <button type="button" className="ex-button ex-button--small" aria-expanded={open} onClick={() => setExpanded(open ? null : id)}>{open ? "Close" : "Details"}</button>
                </div>
              </td>
              <td><span className="ex-day-inline"><MapPin size={15} aria-hidden="true" /> {locations}</span></td>
            </tr>
            {open && <tr className="ex-day-detail"><td colSpan={7}>
              {records.map((record) => <section key={record.id} className="ex-original">
                <strong>{timeRange(record)} · {duration(record.durationMinutes)}</strong>
                <RecordDetails data={data} row={record} />
              </section>)}
            </td></tr>}
          </Fragment>;
        })}
      </tbody>
    </table>
  </div>;
}
