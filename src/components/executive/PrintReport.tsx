"use client";

import { useEffect, useRef } from "react";
import { Printer, X } from "lucide-react";
import { filterRows, groupRows } from "@/lib/reporting/analysis";
import { caveats, generatedLabel, headline, periodLabel, reportBreaks, type ReportRequest } from "@/lib/reporting/export";
import { DEFINITIONS, describeFilters, duration, groupName, GROUP_LABELS } from "@/lib/reporting/labels";
import { Contributions, OrganisationTag } from "./Contributions";

/**
 * The report laid out for paper. Printing uses the browser, which can also save it as a PDF,
 * so no document library is needed.
 */
export function PrintReport({ request, onClose }: { request: ReportRequest; onClose: () => void }) {
  const { data, filters, title, groupBy } = request;
  const rows = filterRows(data, filters);
  const applied = describeFilters(data, filters);
  const breaks = reportBreaks(data, filters);
  const groups = groupBy ? groupRows(rows, groupBy, filters.hours) : null;
  const part = filters.hours === "normal" ? "Normal counted" : filters.hours === "overtime" ? "Overtime counted" : null;
  const top = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previous = document.title;
    // The browser proposes this as the file name when saving a PDF.
    document.title = `${title} ${data.from === data.to ? data.from : `${data.from} to ${data.to}`}`;
    top.current?.focus();
    const escape = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    document.addEventListener("keydown", escape);
    return () => {
      document.title = previous;
      document.removeEventListener("keydown", escape);
    };
  }, [title, data.from, data.to, onClose]);

  return (
    <div className="ex-print" ref={top} tabIndex={-1} aria-label="Printable report" role="region">
      <div className="ex-print__tools">
        <p>Choose “Save as PDF” in the print window to keep a PDF.</p>
        <button type="button" className="ex-button ex-button--primary" onClick={() => window.print()}><Printer size={16} aria-hidden="true" /> Print or save as PDF</button>
        <button type="button" className="ex-button" onClick={onClose}><X size={16} aria-hidden="true" /> Close</button>
      </div>
      <article className="ex-sheet">
        <header>
          <p>WorkTrack</p>
          <h1>{title}</h1>
          <p>{periodLabel(data)}</p>
          <p>Generated {generatedLabel(data)}. Confidential.</p>
        </header>
        <section>
          <h2>Filters</h2>
          <p>{applied.length ? applied.map((f) => `${f.label}: ${f.value}`).join("; ") : "None: every genuine record in the period."}</p>
        </section>
        <section>
          <h2>Summary</h2>
          <dl>
            {headline(rows, filters).map((item) => (
              <div key={item.label}><dt>{item.label}</dt><dd>{item.count ? item.value : duration(item.value)}</dd></div>
            ))}
            {breaks ? <div><dt>Break time (finished breaks)</dt><dd>{duration(breaks.reduce((t, b) => t + (b.endAt ? Math.round((Date.parse(b.endAt) - Date.parse(b.startAt)) / 60_000) : 0), 0))}</dd></div> : null}
          </dl>
          {caveats(rows, filters).map((text) => <p key={text}>{text}</p>)}
        </section>
        {groups && groups.length ? (
          <section>
            <h2>By {GROUP_LABELS[groupBy!].toLowerCase()}</h2>
            <table>
              <thead>
                <tr><th>{GROUP_LABELS[groupBy!]}</th><th>{part ?? "Activity time"}</th><th>Time covered</th><th>Entries</th><th>Employees</th><th>Overtime</th></tr>
              </thead>
              <tbody>
                {groups.map((group) => {
                  const name = groupName(data, groupBy!, group.key, group.rows[0]);
                  return (
                    <tr key={group.key}>
                      <td>{name.label} {groupBy === "service" && <OrganisationTag id={group.rows[0].organisationId} name={name.context} />}</td>
                      <td>{duration(group.summary.activityMinutes)}</td>
                      <td>{duration(group.summary.coveredMinutes)}</td>
                      <td>{group.summary.entries}</td>
                      <td>{group.summary.people}</td>
                      <td>{duration(group.summary.overtimeMinutes)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        ) : null}
        <section>
          <h2>Contributions ({rows.length} original records)</h2>
          <Contributions data={data} rows={rows} hours={filters.hours} printable />
        </section>
        <section>
          <h2>What the figures mean</h2>
          {DEFINITIONS.map(([term, meaning]) => <p key={term}><strong>{term}.</strong> {meaning}</p>)}
        </section>
      </article>
    </div>
  );
}
