"use client";

import { useState } from "react";
import { groupRows, type Filters, type GroupBy, type Row } from "@/lib/reporting/analysis";
import { describeFilters, duration, groupName, GROUP_LABELS, lookup } from "@/lib/reporting/labels";
import { downloadWorkbook, periodLabel, reportFileName } from "@/lib/reporting/export";
import type { ReportData } from "@/lib/reporting/types";
import { Contributions, OrganisationTag } from "./Contributions";
import { ReportDrawer } from "./ReportDrawer";
import { notify } from "@/components/notify/store";

interface Props {
  data: ReportData;
  rows: Row[];
  filters: Filters;
  groupBy: GroupBy;
  onGroupBy: (by: GroupBy) => void;
}

/** The same filtered records, compared by one thing at a time, with the records behind each line. */
export function GroupedView({ data, rows, filters, groupBy, onGroupBy }: Props) {
  const { hours } = filters;
  const [chosen, setChosen] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const groups = groupRows(rows, groupBy, hours);
  const selected = groups.find((g) => g.key === chosen);
  // People are compared by time covered; clients, services and the rest by activity.
  const byPerson = groupBy === "employee";
  const part = hours === "normal" ? "Normal time" : hours === "overtime" ? "Overtime" : null;
  const activityLabel = part ? `${part} counted` : "Activity time";
  const coveredLabel = part ? `${part} covered` : "Time covered";
  const value = (g: (typeof groups)[number]) => (byPerson ? g.summary.coveredMinutes : g.summary.activityMinutes);
  const largest = Math.max(1, ...groups.map(value));

  const selectedName = selected && groupName(data, groupBy, selected.key, selected.rows[0]).label;
  const applied = describeFilters(data, filters);
  async function exportGroup() {
    if (!selected || !selectedName) return;
    setExporting(true);
    try {
      await downloadWorkbook({ data, filters, groupBy, selectedGroupKey: selected.key, title: selectedName }, reportFileName(data, "group", "xlsx", selectedName));
    } catch {
      notify("The spreadsheet could not be created. Try again.", "error");
    } finally {
      setExporting(false);
    }
  }

  const barCell = (g: (typeof groups)[number], minutes: number) => (
    <span className="ex-bar-cell">
      <strong>{duration(minutes)}</strong>
      <span className="ex-meter" aria-hidden="true"><span style={{ transform: `scaleX(${value(g) / largest})` }} /></span>
    </span>
  );

  return (
    <div className="ex-grouped">
      <div className="ex-segmented" role="group" aria-label="Group by">
        {(Object.keys(GROUP_LABELS) as GroupBy[]).map((by) => (
          <button key={by} type="button" aria-pressed={groupBy === by} onClick={() => { onGroupBy(by); setChosen(null); }}>
            {GROUP_LABELS[by]}
          </button>
        ))}
      </div>

      {!groups.length ? (
        <p className="ex-empty">No work records match these filters.</p>
      ) : (
        <>
          <table className="ex-groups">
            <thead>
              <tr>
                <th scope="col">{GROUP_LABELS[groupBy]}</th>
                <th scope="col">{byPerson ? coveredLabel : activityLabel}</th>
                <th scope="col" className="ex-number">{byPerson ? activityLabel : coveredLabel}</th>
                <th scope="col" className="ex-number">Entries</th>
                <th scope="col" className="ex-number">Employees</th>
                <th scope="col" className="ex-number">Overtime</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => {
                const name = groupName(data, groupBy, group.key, group.rows[0]);
                return (
                  <tr key={group.key} data-chosen={group.key === chosen || undefined}>
                    <th scope="row">
                      <button type="button" aria-haspopup="dialog" onClick={() => setChosen(group.key)}>
                        {name.label}
                        <span className="ex-sr">: show records</span>
                      </button>
                      {groupBy === "service" ? <OrganisationTag id={group.rows[0].organisationId} name={name.context} /> : name.context ? <small>{name.context}</small> : null}
                    </th>
                    <td data-label={byPerson ? coveredLabel : activityLabel}>{barCell(group, value(group))}</td>
                    <td className="ex-number" data-label={byPerson ? activityLabel : coveredLabel}>{duration(byPerson ? group.summary.activityMinutes : group.summary.coveredMinutes)}</td>
                    <td className="ex-number" data-label="Entries">{group.summary.entries}</td>
                    <td className="ex-number" data-label="Employees">{group.summary.people}</td>
                    <td className="ex-number" data-label="Overtime">{duration(group.summary.overtimeMinutes)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {groupBy !== "employee" ? (
            <p className="ex-muted">Time covered is worked out within each line. Lines can share time, so don’t add them together.</p>
          ) : null}
        </>
      )}

      {selected && selectedName && (
        <ReportDrawer title={selectedName} context={periodLabel(data)} onClose={() => setChosen(null)}
          titleContext={groupBy === "service" && <OrganisationTag id={selected.rows[0].organisationId} name={lookup(data).organisation(selected.rows[0].organisationId)} />}
          footer={<>
            <button type="button" className="ex-button ex-button--primary" disabled={exporting} onClick={() => void exportGroup()}>
              {exporting ? "Preparing…" : "Export group to Excel"}
            </button>
          </>}>
          {applied.length > 0 && <p className="ex-muted">{applied.map(({ label, value }) => `${label}: ${value}`).join(" · ")}</p>}
          <p>{activityLabel}: {duration(selected.summary.activityMinutes)} · {coveredLabel}: {duration(selected.summary.coveredMinutes)}{selected.summary.uncovered ? " (known intervals)" : ""} · {selected.summary.entries} original records</p>
          <Contributions data={data} rows={selected.rows} hours={hours} projectInTitle={groupBy === "service"} />
        </ReportDrawer>
      )}
    </div>
  );
}
