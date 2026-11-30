"use client";

import { filterRows, internalSplit, shiftDate, summarise, type Filters, type Row } from "@/lib/reporting/analysis";
import { dayLabel, duration } from "@/lib/reporting/labels";
import type { ReportData } from "@/lib/reporting/types";
import { useReport } from "./useReport";

export function ReportingInsights({ data, rows, filters }: { data: ReportData; rows: Row[]; filters: Filters }) {
  const periodDays = Math.round((Date.parse(data.to) - Date.parse(data.from)) / 86_400_000) + 1;
  const offset = Math.ceil(periodDays / 7) * 7;
  const from = shiftDate(data.from, -offset);
  const to = shiftDate(data.to, -offset);
  const previous = useReport(from, to);
  const current = summarise(rows, filters.hours);
  const baseline = previous.data && summarise(filterRows(previous.data, filters), filters.hours);
  const allocation = internalSplit(data, rows, filters.hours);
  const daily = Map.groupBy(rows, (record) => record.date);
  const days = Array.from({ length: periodDays }, (_, index) => shiftDate(data.to, -index)).filter((day) => day <= data.today);
  const eligible = data.people.filter((person) => person.eligible && filters.status !== "inactive" &&
    (!filters.employeeIds.length || filters.employeeIds.includes(person.id)));
  const filteredWork = filters.organisationIds.length || filters.serviceKeys.length || filters.departmentIds.length ||
    filters.locations.length || filters.search.trim() || filters.hours !== "all";
  const workToday = new Set(data.records.filter((row) => row.date === data.today).map((row) => row.employeeId));
  const gaps = !filteredWork && days.includes(data.today) && ![0, 6].includes(new Date(data.today).getUTCDay())
    ? eligible.filter((person) => !workToday.has(person.id)) : [];

  return <section className="ex-extras" aria-label="Reporting insights">
    <details>
      <summary>How does reported work compare with the previous equivalent period?</summary>
      <p className="ex-muted">Comparison period {dayLabel(from)} to {dayLabel(to)}. Both ranges use the same weekdays and filters.</p>
      {baseline ? <ul>
        <li>Reporters: {current.people} vs {baseline.people}</li>
        <li>Activity: {duration(current.activityMinutes)} vs {duration(baseline.activityMinutes)}</li>
        <li>Time covered: {duration(current.coveredMinutes)} vs {duration(baseline.coveredMinutes)}{current.uncovered || baseline.uncovered ? " (known intervals)" : ""}</li>
        <li>Recorded overtime: {duration(current.overtimeMinutes)} vs {duration(baseline.overtimeMinutes)}</li>
      </ul> : <p>{previous.error ?? "Loading comparison…"}</p>}
    </details>
    <details>
      <summary>How is recorded activity allocated between internal and client work?</summary>
      <p>Internal {duration(allocation.internal.activityMinutes)} · Clients {duration(allocation.external.activityMinutes)}
        {allocation.unclassified.entries > 0 && ` · Unclassified ${duration(allocation.unclassified.activityMinutes)}`}</p>
    </details>
    <details>
      <summary>How does reporting coverage vary by date?</summary>
      <table className="ex-groups">
        <thead><tr><th scope="col">Date</th><th scope="col">Reporters</th><th scope="col">Activity</th><th scope="col">Covered</th><th scope="col">Recorded overtime</th></tr></thead>
        <tbody>{days.map((day) => {
          const dailySummary = summarise(daily.get(day) ?? [], filters.hours);
          return <tr key={day}><th scope="row">{dayLabel(day)}</th>
            <td data-label="Reporters">{dailySummary.people}</td>
            <td data-label="Activity">{duration(dailySummary.activityMinutes)}</td>
            <td data-label="Covered">{duration(dailySummary.coveredMinutes)}{dailySummary.uncovered ? " (known intervals)" : ""}</td>
            <td data-label="Recorded overtime">{duration(dailySummary.overtimeMinutes)}</td>
          </tr>;
        })}</tbody>
      </table>
      {gaps.length > 0 && <p>Eligible employees with no work recorded so far today: {gaps.map((person) => person.name).join(", ")}.</p>}
      <p className="ex-muted">This view measures recorded work. Leave, holidays and past reporting eligibility are unavailable.</p>
    </details>
  </section>;
}
