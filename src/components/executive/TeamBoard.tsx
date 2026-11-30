"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { BarChart3, ChevronLeft, ChevronRight, Clock3, Download, FileText, Search, Users, Zap } from "lucide-react";
import { NO_FILTERS, projectFocus, shiftDate, teamBoard, type BoardOptions, type BoardRow } from "@/lib/reporting/analysis";
import { downloadWorkbook, reportFileName } from "@/lib/reporting/export";
import { dayLabel, duration, lookup, type Lookup } from "@/lib/reporting/labels";
import { getZonedDateKey } from "@/lib/worktrack/schedule-config";
import { Avatar, ExecutiveShell, Failure, Figure } from "./ExecutiveShell";
import { EmployeeDrawer } from "./EmployeeDrawer";
import { OrganisationTag } from "./Contributions";
import { WorkStatus } from "./WorkStatus";
import { useReport } from "./useReport";
import { notify } from "@/components/notify/store";

const NO_OPTIONS: BoardOptions = { search: "", organisationId: "", status: "all" };

function preview(row: BoardRow, names: Lookup) {
  const focus = projectFocus(row.rows);
  if (!focus) return <span className="ex-muted">No work recorded</span>;
  const { sample, others } = focus;
  return <div>
    <div className="ex-project-heading">
      <strong>{names.service(sample)}</strong>
      <OrganisationTag id={sample.organisationId} name={names.organisation(sample.organisationId)} />
      {others > 0 && <span className="ex-muted">+{others} more</span>}
    </div>
    {sample.description.trim() && <p>{sample.description.trim()}</p>}
  </div>;
}

/** Today at a glance: who has reported, on what, and for how long. */
export function TeamBoard() {
  const mounted = useSyncExternalStore(() => () => {}, () => true, () => false);
  if (!mounted) return <div className="grid min-h-dvh place-items-center text-sm text-[#555a78]">Loading team board…</div>;
  return <Board />;
}

function Board() {
  const today = getZonedDateKey(new Date());
  const [chosen, setChosen] = useState<string | null>(null);
  const date = chosen ?? today;
  const [options, setOptions] = useState<BoardOptions>(NO_OPTIONS);
  const [selected, setSelected] = useState<{ id: string; name: string } | null>(null);
  const [exporting, setExporting] = useState(false);
  const { data, error, loading, viewer, reload } = useReport(date, date);

  const board = data ? teamBoard(data, date, options) : null;
  const names = data ? lookup(data) : null;
  const filtered = Boolean(options.search.trim() || options.organisationId || options.status !== "all");
  const organisationName = options.organisationId && names ? names.organisation(options.organisationId) : "";
  const organisations = data?.organisations.filter((o) => !o.retired || data.records.some((r) => r.organisationId === o.id) || o.id === options.organisationId) ?? [];
  const show = (value: string) => setChosen(value >= today ? null : value);
  const change = (patch: Partial<BoardOptions>) => setOptions((current) => ({ ...current, ...patch }));

  const othersInactive = board?.rows.every((r) => !r.logged || r.person.eligible || !r.person.active) ?? true;
  const loggedNote = !board ? undefined
    : organisationName ? `with work for ${organisationName}`
      : board.population !== null
        ? `current staff${board.others ? `; ${board.others} ${othersInactive ? "inactive" : "outside current staff"} also reported` : ""}`
        : "reported on this date";

  async function exportDay() {
    if (!data || !board) return;
    setExporting(true);
    try {
      // The workbook holds the people and the work on screen.
      await downloadWorkbook(
        {
          data,
          filters: {
            ...NO_FILTERS,
            organisationIds: options.organisationId ? [options.organisationId] : [],
            employeeIds: filtered ? board.rows.map((r) => r.person.id) : [],
          },
          title: "Team report",
        },
        reportFileName(data, "team", "xlsx")
      );
    } catch {
      notify("The spreadsheet could not be created. Try again.", "error");
    } finally {
      setExporting(false);
    }
  }

  return (
    <ExecutiveShell
      viewer={viewer}
      current="board"
      onProfileSaved={() => void reload()}
      heading={{ title: "Team Board", period: `${dayLabel(date)}${date === today ? ", today" : ""}` }}
      tools={<>
        <button type="button" className="ex-button" onClick={() => void exportDay()} disabled={!board?.rows.length || exporting}>
          <Download size={18} aria-hidden="true" /> {exporting ? "Preparing…" : "Export Excel"}
        </button>
        <Link href="/executive/reports#analytics" className="ex-button ex-button--primary"><BarChart3 size={18} aria-hidden="true" /> Analytics</Link>
      </>}
      navigation={
      <div className="ex-datenav">
        <button type="button" className="ex-icon" aria-label="Previous day" onClick={() => show(shiftDate(date, -1))}>
          <ChevronLeft size={18} aria-hidden="true" />
        </button>
        <input className="ex-input" type="date" aria-label="Reporting date" value={date} max={today} data-past={date !== today || undefined}
          onChange={(e) => e.target.value && show(e.target.value)} />
        <button type="button" className="ex-icon" aria-label="Next day" disabled={date >= today} onClick={() => show(shiftDate(date, 1))}>
          <ChevronRight size={18} aria-hidden="true" />
        </button>
        <button type="button" className="ex-button ex-button--small" disabled={date === today} onClick={() => setChosen(null)}>Today</button>
      </div>}
    >

      {error ? <Failure message={error} onRetry={() => void reload()} /> : null}

      <dl className="ex-figures" aria-label="Daily summary">
        <Figure label="Staff who logged" note={filtered ? loggedNote : undefined} tone="purple" icon={<Users size={24} />}
          value={!board ? "—" : board.population !== null ? `${board.logged} of ${board.population}` : String(board.logged)} />
        <Figure label="Work entries" value={board ? String(board.entries) : "—"} tone="gold" icon={<FileText size={24} />} />
        <Figure label="Time covered" value={board ? duration(board.coveredMinutes) : "—"} tone="purple" icon={<Clock3 size={24} />} />
        <Figure label="Recorded overtime" value={board ? duration(board.overtimeMinutes) : "—"} tone="green" icon={<Zap size={24} />} />
      </dl>

      <div className="ex-toolbar">
        <div className="ex-board-search"><Search size={21} aria-hidden="true" />
          <input className="ex-input" type="search" aria-label="Search employees" placeholder="Search employee or role…" value={options.search}
            onChange={(e) => change({ search: e.target.value })} />
        </div>
        <select className="ex-input" aria-label="Organisation" value={options.organisationId} onChange={(e) => change({ organisationId: e.target.value })}>
          <option value="">All organisations</option>
          {organisations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
        <select className="ex-input" aria-label="Work entry filter" value={options.status} onChange={(e) => change({ status: e.target.value as BoardOptions["status"] })}>
          <option value="all">All staff</option>
          <option value="logged">With work entries</option>
          <option value="none">Without work entries</option>
        </select>
      </div>

      {filtered && board ? (
        <p className="ex-scope" role="status">
          Figures cover {board.rows.length} {board.rows.length === 1 ? "person" : "people"} shown
          {organisationName ? ` and only their work for ${organisationName}` : ""}.{" "}
          <button type="button" className="ex-link" onClick={() => setOptions(NO_OPTIONS)}>Clear filters</button>
        </p>
      ) : null}

      {loading || (!data && !error) ? (
        <p className="ex-empty" role="status">Loading this day…</p>
      ) : board && names ? (
        board.rows.length ? (
          <table className="ex-board">
            <thead>
              <tr>
                <th scope="col">Employee</th>
                <th scope="col">{date === today ? "Today’s Focus" : "Day’s Focus"}</th>
                <th scope="col" className="ex-number" title="Time covered">Time</th>
                <th scope="col" className="ex-number">Entries</th>
                <th scope="col">Role</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {board.rows.map((row) => (
                <tr key={row.person.id} data-logged={row.logged || undefined} onClick={() => setSelected({ id: row.person.id, name: row.person.name })}>
                  <td className="ex-board__who">
                    <div className="ex-board-person">
                    <Avatar name={row.person.name} avatarUrl={row.person.avatarUrl} size={46} />
                    <span>
                      <button type="button" aria-label={`View ${row.person.name}’s work details`}
                        onClick={(e) => { e.stopPropagation(); setSelected({ id: row.person.id, name: row.person.name }); }}>
                        {row.person.name}
                      </button>
                      {!row.person.active ? <span className="ex-tag ex-tag--inactive">Inactive</span> : null}
                    </span>
                    </div>
                  </td>
                  <td className="ex-board__focus">{preview(row, names)}</td>
                  <td className="ex-number ex-board__time">
                    {row.logged ? duration(row.summary.coveredMinutes) : "—"}
                    {row.summary.overtimeMinutes > 0 && <span className="ex-tag ex-tag--overtime">Overtime {duration(row.summary.overtimeMinutes)}</span>}
                  </td>
                  <td className="ex-number ex-board__entries" data-label={row.summary.entries === 1 ? "entry" : "entries"}>{row.summary.entries}</td>
                  <td className="ex-board__role">{row.person.jobTitle}</td>
                  <td className="ex-board__status"><WorkStatus rows={row.rows} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="ex-empty">
            {filtered ? "Nobody matches these filters on this date." : "No work has been logged on this date."}
          </p>
        )
      ) : null}

      {selected ? (
        <EmployeeDrawer key={selected.id} employeeId={selected.id} name={selected.name} initialDate={date} today={today} onClose={() => setSelected(null)} />
      ) : null}
    </ExecutiveShell>
  );
}
