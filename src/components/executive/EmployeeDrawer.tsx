"use client";

import { useId, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, Coffee, Download, FileText, Zap } from "lucide-react";
import { NO_FILTERS, personDay, shiftDate } from "@/lib/reporting/analysis";
import { downloadWorkbook, reportFileName } from "@/lib/reporting/export";
import { dayLabel, duration, statusLabel, timeRange } from "@/lib/reporting/labels";
import { Avatar, Failure, Figure } from "./ExecutiveShell";
import { DailyWorkTable } from "./DailyWorkTable";
import { ReportDrawer } from "./ReportDrawer";
import { useReport } from "./useReport";
import { notify } from "@/components/notify/store";

interface Props {
  employeeId: string;
  initialDate: string;
  today: string;
  /** Shown while the day is loading. */
  name: string;
  onClose: () => void;
}

export function EmployeeDrawer({ employeeId, initialDate, today, name, onClose }: Props) {
  const [date, setDate] = useState(initialDate);
  const [exporting, setExporting] = useState(false);
  const { data, error, loading, reload } = useReport(date, date, employeeId);
  const title = useId();

  const person = data?.people.find((p) => p.id === employeeId);
  const day = data ? personDay(data, employeeId, date, new Date()) : null;
  const shownName = person?.name ?? name;

  async function exportDay() {
    if (!data) return;
    setExporting(true);
    try {
      await downloadWorkbook(
        { data, filters: { ...NO_FILTERS, employeeIds: [employeeId] }, title: `Daily work report: ${shownName}` },
        reportFileName(data, "daily", "xlsx", shownName)
      );
    } catch {
      notify("The spreadsheet could not be created. Try again.", "error");
    } finally {
      setExporting(false);
    }
  }

  return (
    <ReportDrawer title={shownName} onClose={onClose} daily
      avatar={<Avatar name={shownName} avatarUrl={null} size={60} />}
      context={[person?.jobTitle, person && !person.active ? "Inactive" : ""].filter(Boolean).join(" · ")}
      navigation={
        <div className="ex-drawer__dates">
          <button type="button" className="ex-icon" aria-label="Previous day" onClick={() => setDate(shiftDate(date, -1))}>
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <p aria-live="polite"><CalendarDays size={18} aria-hidden="true" /> {dayLabel(date)}</p>
          <button type="button" className="ex-icon" aria-label="Next day" disabled={date >= today} onClick={() => setDate(shiftDate(date, 1))}>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
          <button type="button" className="ex-button ex-button--small" disabled={date === today} onClick={() => setDate(today)}>Today</button>
        </div>}
      footer={<>
        <button type="button" className="ex-button ex-button--primary" onClick={() => void exportDay()} disabled={!data || exporting}>
          <Download size={16} aria-hidden="true" /> {exporting ? "Preparing…" : "Export This Day"}
        </button>
      </>}>
          {error ? <Failure message={error} onRetry={() => void reload()} /> : null}
          {loading || (!data && !error) ? <p className="ex-empty" role="status">Loading this day…</p> : null}
          {data && day ? (
            <>
              <dl className="ex-figures">
                <Figure label="Time covered" value={duration(day.summary.coveredMinutes)} tone="purple" icon={<Clock3 size={24} />} />
                <Figure label="Break time" value={duration(day.breakMinutes)} tone="green" icon={<Coffee size={24} />} />
                <Figure label="Recorded overtime" value={duration(day.summary.overtimeMinutes)} tone="gold" icon={<Zap size={24} />}
                  note={day.summary.overtimeMinutes !== day.summary.overtimeCoveredMinutes && !day.summary.overtimeUncovered ? `${duration(day.summary.overtimeCoveredMinutes)} of clock time` : undefined} />
                <Figure label="Work entries" value={String(day.summary.entries)} tone="blue" icon={<FileText size={24} />} />
              </dl>

              <section aria-labelledby={`${title}-report`}>
                <h3 id={`${title}-report`} className="ex-day-title">Daily Work Report</h3>
                <DailyWorkTable key={date} data={data} day={day} />
              </section>
              {day.rows.length > 0 && <details className="ex-extras">
                <summary>Chronological entries and breaks</summary>
                <ol>{day.timeline.map((item) => item.kind === "break"
                  ? <li key={item.rest.id}>{timeRange(item.rest)} · Break{item.rest.endAt ? ` · ${duration(Math.round((Date.parse(item.rest.endAt) - Date.parse(item.rest.startAt)) / 60_000))}` : ""}</li>
                  : <li key={item.row.id}>{timeRange(item.row)} · {item.row.description.trim() || "Description not recorded"} · {statusLabel(item.row)}</li>)}</ol>
              </details>}

              {day.notes.length ? (
                <details className="ex-extras">
                  <summary>Historical notes from this day</summary>
                  <p className="ex-muted">Historical notes on tasks that have no recorded time.</p>
                  <ul className="ex-notes">
                    {day.notes.map((note) => (
                      <li key={note.id}>
                        <span>{note.task}, {note.kind === "progress" ? "progress note" : "status"}</span>
                        <p>{note.text}</p>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </>
          ) : null}
    </ReportDrawer>
  );
}
