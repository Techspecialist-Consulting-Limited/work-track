import { contributionDays, organisationColour, organisationTagName } from "@/lib/reporting/contributions";
import type { Hours, Row } from "@/lib/reporting/analysis";
import { dayLabel, duration, LOCATION_LABELS, lookup, NOT_RECORDED, timeRange } from "@/lib/reporting/labels";
import type { ReportData } from "@/lib/reporting/types";
import { RecordDetails } from "./RecordDetails";
import { WorkStatus } from "./WorkStatus";

export function OrganisationTag({ id, name }: { id: string | null; name: string }) {
  if (!id) return null;
  const [backgroundColor, color] = organisationColour(id);
  return <span className="ex-org-context" title={name} style={{ backgroundColor, color }}>
    <span aria-hidden="true">{organisationTagName(name)}</span>
    <span className="ex-sr">{name}</span>
  </span>;
}

export function Contributions({ data, rows, hours = "all", daily = false, printable = false, projectInTitle = false, onOpenDay }: {
  data: ReportData; rows: Row[]; hours?: Hours; daily?: boolean; printable?: boolean; projectInTitle?: boolean;
  onOpenDay?: (employeeId: string, date: string) => void;
}) {
  const names = lookup(data);
  if (!rows.length) return <p className="ex-empty">No work records match.</p>;
  return <div className={daily ? "ex-contributions ex-contributions--daily" : "ex-contributions"}>
    {contributionDays(rows, hours).map(({ date, people }) => (
      <section key={date}>
        {!daily && <h3>{dayLabel(date)}</h3>}
        {people.map(({ employeeId, projects }) => (
          <div className="ex-contributor" key={employeeId}>
            {!daily && <h4>{onOpenDay
              ? <button type="button" className="ex-link" onClick={() => onOpenDay(employeeId, date)}>{names.personName(employeeId)}</button>
              : names.personName(employeeId)}{names.person(employeeId)?.active === false ? " · Inactive" : ""}</h4>}
            {projects.map(({ key, sample, summary, contributions }) => (
              <section className="ex-project" key={key}>
                <div className="ex-project-heading">
                  {!projectInTitle && <>
                    <strong>{names.service(sample)}</strong>
                    <OrganisationTag id={sample.organisationId} name={names.organisation(sample.organisationId)} />
                  </>}
                  <span className="ex-project-time">{duration(summary.activityMinutes)} {hours === "all" ? "activity" : hours} · {duration(summary.coveredMinutes)} covered{summary.uncovered ? " (known intervals)" : ""}</span>
                </div>
                <ul>
                  {contributions.map(({ groupKey, description, records, ranges, summary }) => {
                    const files = records.reduce((total, record) => total + record.attachments.length, 0);
                    const links = records.filter((record) => record.evidenceLink).length;
                    return <li key={groupKey}>
                      <p>{description || NOT_RECORDED.description}</p>
                      <div className="ex-contribution-meta">
                        <WorkStatus rows={records} />
                        <span>{ranges.map(timeRange).join(", ")}{hours !== "all" ? " (original time ranges)" : ""}</span>
                        <span>{duration(summary.activityMinutes)} {hours === "all" ? "activity" : hours}</span>
                        {summary.overtimeMinutes > 0 && hours !== "overtime" && <span>{duration(summary.overtimeMinutes)} recorded overtime</span>}
                        {files > 0 && <span>{files} {files === 1 ? "attachment" : "attachments"}</span>}
                        {links > 0 && <span>{links} supporting {links === 1 ? "link" : "links"}</span>}
                        <span>Location: {[...new Set(records.map((record) => LOCATION_LABELS[record.location]))].join(", ")}</span>
                      </div>
                    </li>;
                  })}
                </ul>
                {!printable && <details>
                  <summary>Original records ({summary.entries})</summary>
                  {[...contributions.flatMap((item) => item.records)].sort((left, right) => left.startAt.localeCompare(right.startAt)).map((record) =>
                    <div key={record.id} className="ex-original">
                      <p><strong>{timeRange(record)}</strong> · {duration(record.durationMinutes)} · {record.description.trim() || NOT_RECORDED.description}</p>
                      <RecordDetails data={data} row={record} />
                    </div>
                  )}
                </details>}
              </section>
            ))}
          </div>
        ))}
      </section>
    ))}
  </div>;
}
