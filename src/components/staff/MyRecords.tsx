"use client";

import { Fragment, useEffect, useId, useRef, useState } from "react";
import {
  ArrowDown, ArrowUp, Briefcase, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Clock3, Download, ExternalLink, Layers, Paperclip, Pencil, Search,
  Trash2, Zap,
} from "lucide-react";
import { organisationTagName } from "@/lib/reporting/contributions";
import { presetRange, shiftDate } from "@/lib/reporting/analysis";
import { timeCoverage } from "@/lib/worklog/coverage";
import { TASK_STATUS_LABELS } from "@/lib/worklog/config";
import { downloadWorkLogWorkbook } from "@/lib/worklog/export-xlsx";
import { getProgressUpdatesForTask, getSubtaskById, getTaskById } from "@/lib/worklog/selectors";
import { dateKeyOf, durationMinutes, formatDateLabel, formatMinutes, formatTime } from "@/lib/worklog/time";
import { WORK_STATUSES, WORK_STATUS_LABELS } from "@/lib/worklog/work-status";
import type { WorkEntry, WorkLogDatabase } from "@/lib/worklog/types";
import { formatFileSize } from "@/components/worklog/EvidenceAttachments";
import { ask, notify } from "@/components/notify/store";
import { PLACES, STATUS_ICONS } from "./EntryTable";
import { describeEntry, organisationTone } from "./labels";

const PAGE_SIZE = 8;
const COLUMNS = ["Time", "Project / Service", "Organisation", "Work Performed", "Status", "Duration", "Location"];

interface Props {
  db: WorkLogDatabase;
  employeeId: string;
  todayKey: string;
  loading: boolean;
  onEdit: (entry: WorkEntry) => void;
  onDelete: (entry: WorkEntry) => void;
}

/** The project, service or older classification an entry was recorded against. */
function workOf(db: WorkLogDatabase, entry: WorkEntry) {
  const { title, context, older } = describeEntry(db, entry);
  const category = db.clientCategories.find((row) => row.id === entry.clientCategoryId);
  const organisationId = entry.organisationId ?? category?.clientOrganisationId;
  const organisation = db.organisations.find((row) => row.id === organisationId);
  return {
    title,
    context,
    older,
    organisationId,
    organisation: entry.organisationName ?? organisation?.name,
    key: entry.serviceId ?? `${organisationId ?? ""}|${title}`,
  };
}

const monthBefore = (today: string) => {
  const end = shiftDate(`${today.slice(0, 8)}01`, -1);
  return { from: `${end.slice(0, 8)}01`, to: end };
};

/** The person's own history for any period: totals, filters, every entry, and an export. */
export function MyRecords({ db, employeeId, todayKey, loading, onEdit, onDelete }: Props) {
  // Nothing chosen means this month, which moves on by itself.
  const [chosen, setChosen] = useState<{ from: string; to: string } | null>(null);
  const range = chosen ?? presetRange("thisMonth", todayKey);
  const [project, setProject] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [ascending, setAscending] = useState(false);
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const id = useId();

  const mine = db.entries.filter((e) => e.employeeId === employeeId);
  const inRange = mine.filter((e) => dateKeyOf(e.startAt) >= range.from && dateKeyOf(e.startAt) <= range.to);
  const projects = [...new Map(mine.map((e) => {
    const work = workOf(db, e);
    return [work.key, [work.title, work.organisation && organisationTagName(work.organisation)].filter(Boolean).join(", ")] as const;
  }))].sort((a, b) => a[1].localeCompare(b[1]));
  const term = search.trim().toLocaleLowerCase();
  const found = inRange
    .filter((e) =>
      (!project || workOf(db, e).key === project) &&
      (!status || (status === "none" ? !e.workStatus : e.workStatus === status)) &&
      (!term || e.description.toLocaleLowerCase().includes(term)))
    // Newest first, and within a day the latest work first, unless the date is sorted the other way.
    .sort((a, b) => a.startAt.localeCompare(b.startAt) * (ascending ? 1 : -1) || a.id.localeCompare(b.id));
  const filtered = Boolean(project || status || term);
  const totals = timeCoverage(found);
  const pages = Math.max(1, Math.ceil(found.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const shown = found.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);

  /** A new filter starts again from the first page. */
  const apply = (change: () => void) => {
    change();
    setPage(0);
    setOpen(null);
  };

  async function exportShown() {
    setExporting(true);
    try {
      const ids = new Set(found.map((e) => e.id));
      // The file holds what is on screen. Breaks belong to no project, status or description.
      await downloadWorkLogWorkbook(
        { ...db, entries: db.entries.filter((e) => ids.has(e.id)), breaks: filtered ? [] : db.breaks },
        { fromKey: range.from, toKey: range.to, employeeId },
        `worktrack-my-records_${range.from}_to_${range.to}.xlsx`
      );
    } catch {
      notify("The spreadsheet could not be created. Try again.", "error");
    } finally {
      setExporting(false);
    }
  }

  const figures = [
    { label: "Total entries", value: String(found.length), tone: "violet", icon: Layers },
    { label: "Total time covered", value: formatMinutes(totals.coveredMinutes), tone: "blue", icon: Clock3 },
    { label: "Projects / Services", value: String(new Set(found.flatMap((e) => e.serviceId ?? [])).size), tone: "green", icon: Briefcase },
    { label: "Total overtime", value: formatMinutes(totals.overtimeMinutes), tone: "amber", icon: Zap },
  ];

  return (
    <>
      <div className="wl-title">
        <h1>My Records</h1>
        <p>Your personal reporting history and past work entries.</p>
      </div>

      <dl className="wl-figures wl-figures--four" aria-label="Totals for the records shown">
        {figures.map(({ label, value, tone, icon: Icon }) => (
          <div key={label} className="wl-figure" data-tone={tone}>
            <span aria-hidden="true"><Icon size={26} /></span>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>

      <section className="wl-filters" aria-label="Filters">
        <DateRange range={range} today={todayKey} onChange={(next) => apply(() => setChosen(next))} />
        <div>
          <label className="wl-label" htmlFor={`${id}-project`}>Project / Service</label>
          <select id={`${id}-project`} className="ws-input" value={project} onChange={(e) => apply(() => setProject(e.target.value))}>
            <option value="">All projects / services</option>
            {projects.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </div>
        <div>
          <label className="wl-label" htmlFor={`${id}-status`}>Status</label>
          <select id={`${id}-status`} className="ws-input" value={status} onChange={(e) => apply(() => setStatus(e.target.value))}>
            <option value="">All statuses</option>
            {WORK_STATUSES.map((value) => <option key={value} value={value}>{WORK_STATUS_LABELS[value]}</option>)}
            <option value="none">Not recorded</option>
          </select>
        </div>
        <div className="wl-search">
          <Search size={19} aria-hidden="true" />
          <input className="ws-input" type="search" aria-label="Search work performed" placeholder="Search work performed…" value={search}
            onChange={(e) => apply(() => setSearch(e.target.value))} />
        </div>
        <button type="button" className="wl-button wl-button--primary wl-export" disabled={exporting || !found.length} onClick={() => void exportShown()}>
          <Download size={18} aria-hidden="true" /> {exporting ? "Preparing…" : "Export"}
        </button>
      </section>

      <section className="wl-panel wl-records" aria-label="Work entries">
        {loading ? (
          <p className="wl-empty" role="status">Loading your records…</p>
        ) : !found.length ? (
          <p className="wl-empty">{filtered ? "No entries match these filters." : "Nothing was recorded in these dates."}</p>
        ) : (
          <>
            <div className="wl-records__scroll" tabIndex={0} role="region" aria-label="Entries">
            <table>
              <thead>
                <tr>
                  <th scope="col" aria-sort={ascending ? "ascending" : "descending"}>
                    <button type="button" onClick={() => apply(() => setAscending(!ascending))}>
                      Date {ascending ? <ArrowUp size={15} aria-hidden="true" /> : <ArrowDown size={15} aria-hidden="true" />}
                    </button>
                  </th>
                  {COLUMNS.map((column) => <th key={column} scope="col">{column}</th>)}
                </tr>
              </thead>
              <tbody>
                {shown.map((entry) => {
                  const work = workOf(db, entry);
                  const expanded = open === entry.id;
                  const place = PLACES[entry.workLocation];
                  const Status = entry.workStatus ? STATUS_ICONS[entry.workStatus] : null;
                  const attached = db.attachments.some((row) => row.entryId === entry.id) || Boolean(entry.evidenceLink);
                  const date = formatDateLabel(dateKeyOf(entry.startAt));
                  return (
                    <Fragment key={entry.id}>
                      {/* The whole row opens the entry; the date is the button a keyboard reaches. */}
                      <tr className="wl-record" data-open={expanded || undefined} onClick={() => setOpen(expanded ? null : entry.id)}>
                        <td className="wl-record__date">
                          <button type="button" aria-expanded={expanded} aria-label={`${date}, ${formatTime(entry.startAt)}: details of ${work.title}`}
                            onClick={(e) => { e.stopPropagation(); setOpen(expanded ? null : entry.id); }}>
                            <ChevronRight size={15} aria-hidden="true" />{date}
                          </button>
                        </td>
                        <td className="wl-record__time">{formatTime(entry.startAt)} – {formatTime(entry.endAt)}</td>
                        <td className="wl-record__what">
                          <strong>{work.title}</strong>
                          {work.older ? <span className="wl-tag wl-tag--older">Older record</span> : null}
                        </td>
                        <td className="wl-record__org">
                          {work.organisation ? (
                            <span className="wl-tag" data-tone={organisationTone(db, work.organisationId)} title={work.organisation}>
                              {organisationTagName(work.organisation)}
                            </span>
                          ) : <span className="ws-muted">Not recorded</span>}
                        </td>
                        <td className="wl-record__text">
                          {entry.description.trim() || <span className="ws-muted">No description was recorded.</span>}
                          {attached ? <span className="wl-record__file"><Paperclip size={13} aria-hidden="true" /><span className="ws-sr">Has attachments</span></span> : null}
                        </td>
                        <td className="wl-record__status">
                          {entry.workStatus && Status ? (
                            <span className="wl-status" data-status={entry.workStatus}><Status size={15} aria-hidden="true" /> {WORK_STATUS_LABELS[entry.workStatus]}</span>
                          ) : (
                            <span className="ws-muted">Not recorded</span>
                          )}
                        </td>
                        <td className="wl-record__length">
                          {formatMinutes(durationMinutes(entry.startAt, entry.endAt))}
                          {entry.overtimeMinutes > 0 ? <span className="wl-tag wl-tag--overtime">Overtime {formatMinutes(entry.overtimeMinutes)}</span> : null}
                        </td>
                        <td className="wl-record__place"><span><place.icon size={18} aria-hidden="true" /> {place.label}</span></td>
                      </tr>
                      {expanded ? (
                        <tr className="wl-record__more">
                          <td colSpan={COLUMNS.length + 1}>
                            <EntryDetails db={db} entry={entry} onEdit={onEdit} onDelete={(target) => { setOpen(null); onDelete(target); }} />
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
            </div>
            <div className="wl-pages">
              <p role="status">Showing {current * PAGE_SIZE + 1} – {current * PAGE_SIZE + shown.length} of {found.length} {found.length === 1 ? "entry" : "entries"}{totals.overlapMinutes ? `. ${formatMinutes(totals.overlapMinutes)} of overlap is counted once in time covered.` : ""}</p>
              {pages > 1 ? <Pages current={current} pages={pages} onPage={(next) => { setPage(next); setOpen(null); }} /> : null}
            </div>
          </>
        )}
      </section>
    </>
  );
}

/** First and last pages, those around the current one, and a gap where pages are left out. */
function pageList(current: number, pages: number): (number | null)[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i);
  const start = Math.max(1, Math.min(current - 1, pages - 5));
  const near = current < 4 ? [1, 2, 3, 4] : current > pages - 5 ? [pages - 5, pages - 4, pages - 3, pages - 2] : [start, start + 1, start + 2];
  return [0, ...(near[0] > 1 ? [null] : []), ...near, ...(near[near.length - 1] < pages - 2 ? [null] : []), pages - 1];
}

function Pages({ current, pages, onPage }: { current: number; pages: number; onPage: (page: number) => void }) {
  return (
    <nav aria-label="Pages of entries">
      <button type="button" aria-label="Previous page" disabled={current === 0} onClick={() => onPage(current - 1)}><ChevronLeft size={17} aria-hidden="true" /></button>
      {pageList(current, pages).map((n, index) =>
        n === null ? (
          <span key={`gap-${index}`} aria-hidden="true">…</span>
        ) : (
          <button key={n} type="button" aria-current={n === current ? "page" : undefined} aria-label={`Page ${n + 1}`} onClick={() => onPage(n)}>{n + 1}</button>
        )
      )}
      <button type="button" aria-label="Next page" disabled={current === pages - 1} onClick={() => onPage(current + 1)}><ChevronRight size={17} aria-hidden="true" /></button>
    </nav>
  );
}

function DateRange({ range, today, onChange }: { range: { from: string; to: string }; today: string; onChange: (range: { from: string; to: string }) => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  const presets: [string, { from: string; to: string }][] = [
    ["This week", presetRange("thisWeek", today)],
    ["Last week", presetRange("lastWeek", today)],
    ["This month", presetRange("thisMonth", today)],
    ["Last month", monthBefore(today)],
  ];

  return (
    <div className="wl-range" ref={root}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.preventDefault();
        setOpen(false);
        trigger.current?.focus();
      }}>
      <span className="wl-label" id={`${id}-label`}>Date range</span>
      <button ref={trigger} type="button" className="ws-input" aria-expanded={open} aria-labelledby={`${id}-label ${id}-value`} onClick={() => setOpen(!open)}>
        <CalendarDays size={18} aria-hidden="true" />
        <span id={`${id}-value`}>{formatDateLabel(range.from)} – {formatDateLabel(range.to)}</span>
        <ChevronDown size={18} aria-hidden="true" />
      </button>
      {open ? (
        <div className="wl-range__panel" role="group" aria-label="Choose dates">
          <div className="wl-range__presets">
            {presets.map(([label, value]) => (
              <button key={label} type="button" aria-pressed={value.from === range.from && value.to === range.to}
                onClick={() => { onChange(value); setOpen(false); trigger.current?.focus(); }}>
                {label}
              </button>
            ))}
          </div>
          {/* A start after the end moves the end with it, and the other way round. */}
          <label>From<input className="ws-input" type="date" value={range.from} max={today}
            onChange={(e) => e.target.value && onChange({ from: e.target.value, to: e.target.value > range.to ? e.target.value : range.to })} /></label>
          <label>To<input className="ws-input" type="date" value={range.to} max={today}
            onChange={(e) => e.target.value && onChange({ from: e.target.value < range.from ? e.target.value : range.from, to: e.target.value })} /></label>
        </div>
      ) : null}
    </div>
  );
}

/** What the row has no room for: evidence, what an older record held, and the actions. */
function EntryDetails({ db, entry, onEdit, onDelete }: Pick<Props, "db" | "onEdit" | "onDelete"> & { entry: WorkEntry }) {
  const { title, context, older } = describeEntry(db, entry);
  const files = db.attachments.filter((row) => row.entryId === entry.id);
  const when = `${formatTime(entry.startAt)}–${formatTime(entry.endAt)}`;
  return (
    <div className="wl-details">
      <p>
        {formatMinutes(entry.normalMinutes)} normal, {formatMinutes(entry.overtimeMinutes)} overtime.
        {older && context ? ` Recorded under ${context}.` : ""}
      </p>
      {files.length || entry.evidenceLink ? (
        <ul className="ws-files">
          {entry.evidenceLink ? (
            <li><a href={entry.evidenceLink} target="_blank" rel="noopener noreferrer"><ExternalLink size={13} aria-hidden="true" /> Evidence link</a></li>
          ) : null}
          {files.map((file) => (
            <li key={file.id}>
              <a href={`/api/worklog/attachments/${file.id}`} target="_blank" rel="noopener noreferrer">
                <Paperclip size={13} aria-hidden="true" /> {file.fileName} <span className="ws-muted">{formatFileSize(file.sizeBytes)}</span>
              </a>
            </li>
          ))}
        </ul>
      ) : <p className="ws-muted">No files or links.</p>}
      {older && entry.taskId ? <TaskHistory db={db} entry={entry} /> : null}
      <div className="wl-details__actions">
        <button type="button" className="ws-button ws-button--small" onClick={() => onEdit(entry)}><Pencil size={15} aria-hidden="true" /> Edit entry</button>
        <button type="button" className="ws-button ws-button--small"
          onClick={async () => {
            if (await ask({ title: "Delete this entry?", message: `${title}, ${when}.`, confirm: "Delete", cancel: "Keep", tone: "error" })) onDelete(entry);
          }}>
          <Trash2 size={15} aria-hidden="true" /> Delete entry
        </button>
      </div>
    </div>
  );
}

/** The task information recorded before tasks were retired. Read only. */
function TaskHistory({ db, entry }: { db: WorkLogDatabase; entry: WorkEntry }) {
  const task = getTaskById(db, entry.taskId!);
  if (!task) return null;
  const subtask = entry.subtaskId ? getSubtaskById(db, entry.subtaskId) : undefined;
  const notes = getProgressUpdatesForTask(db, task.id).filter((note) => !note.subtaskId || note.subtaskId === entry.subtaskId);
  const changes = db.statusHistory
    .filter((event) => event.taskId === task.id && (!event.subtaskId || event.subtaskId === entry.subtaskId))
    .sort((a, b) => a.changedAt.localeCompare(b.changedAt));
  const day = (iso: string) => formatDateLabel(dateKeyOf(iso));

  return (
    <details className="ws-history">
      <summary>Task history</summary>
      <dl>
        <dt>Task</dt>
        <dd>{task.title} ({TASK_STATUS_LABELS[task.currentStatus]}){task.description ? `. ${task.description}` : ""}</dd>
        {task.categoryName ? <><dt>Category</dt><dd>{task.categoryName}</dd></> : null}
        {subtask ? <><dt>Subtask</dt><dd>{subtask.title} ({TASK_STATUS_LABELS[subtask.status]}){subtask.description ? `. ${subtask.description}` : ""}</dd></> : null}
      </dl>
      {notes.length ? (
        <>
          <h4>Progress notes</h4>
          <ul>{notes.map((note) => <li key={note.id}><span className="ws-muted">{day(note.createdAt)}</span> {note.body}</li>)}</ul>
        </>
      ) : null}
      {changes.length ? (
        <>
          <h4>Status changes</h4>
          <ul>
            {changes.map((event) => (
              <li key={event.id}>
                <span className="ws-muted">{day(event.changedAt)}</span> {event.subtaskId ? "Subtask " : ""}
                {TASK_STATUS_LABELS[event.newStatus]}{event.changeNote ? `: ${event.changeNote}` : ""}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </details>
  );
}
