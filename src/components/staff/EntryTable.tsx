"use client";

import { Ban, Building2, Check, Coffee, ExternalLink, Home, Hourglass, MapPin, Paperclip, Pencil, RefreshCw, Trash2 } from "lucide-react";
import { ask } from "@/components/notify/store";
import { durationMinutes, formatMinutes, formatTime } from "@/lib/worklog/time";
import { organisationTagName } from "@/lib/reporting/contributions";
import { STATUS_NOT_RECORDED, WORK_STATUS_LABELS, type WorkStatus } from "@/lib/worklog/work-status";
import type { BreakEntry, WorkEntry, WorkLogDatabase } from "@/lib/worklog/types";
import { describeEntry, organisationTone } from "./labels";

export const STATUS_ICONS: Record<WorkStatus, typeof Check> = { done: Check, in_progress: RefreshCw, pending: Hourglass, blocked: Ban };

export const PLACES = {
  office: { label: "Office", icon: Building2 },
  home: { label: "Home", icon: Home },
  other: { label: "Other", icon: MapPin },
  unknown: { label: "Not recorded", icon: MapPin },
} as const;

const COLUMNS = ["Time", "Project / Service", "Work Performed", "Duration", "Status", "Location", "Actions"];

interface Props {
  db: WorkLogDatabase;
  entries: WorkEntry[];
  breaks: BreakEntry[];
  empty: string;
  onEdit: (entry: WorkEntry) => void;
  onDelete: (entry: WorkEntry) => void;
}

/** One day's work and breaks as a table, in time order. On a narrow panel each row becomes a block. */
export function EntryTable({ db, entries, breaks, empty, onEdit, onDelete }: Props) {
  const timeline = [
    ...entries.map((entry) => ({ at: entry.startAt, entry, brk: null })),
    ...breaks.map((brk) => ({ at: brk.startAt, entry: null, brk })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  if (!timeline.length) return <p className="wl-empty">{empty}</p>;

  return (
    <table className="wl-table">
      <thead>
        <tr>{COLUMNS.map((column) => <th key={column} scope="col">{column}</th>)}</tr>
      </thead>
      <tbody>
        {timeline.map((item) =>
          item.entry ? (
            <EntryRow key={item.entry.id} db={db} entry={item.entry} onEdit={onEdit} onDelete={onDelete} />
          ) : (
            <BreakRow key={item.brk!.id} brk={item.brk!} />
          )
        )}
      </tbody>
    </table>
  );
}

const range = (start: string, end: string | null) => `${formatTime(start)} – ${end ? formatTime(end) : "now"}`;

function EntryRow({ db, entry, onEdit, onDelete }: Pick<Props, "db" | "onEdit" | "onDelete"> & { entry: WorkEntry }) {
  const { title, context, older } = describeEntry(db, entry);
  const files = db.attachments.filter((row) => row.entryId === entry.id);
  const when = range(entry.startAt, entry.endAt);
  const place = PLACES[entry.workLocation];
  const Status = entry.workStatus ? STATUS_ICONS[entry.workStatus] : null;

  return (
    <tr className="wl-row">
      <td className="wl-cell-time">{when}</td>
      <td className="wl-cell-what">
        <strong>{title}</strong>
        {older ? (
          <>
            {context ? <small>{context}</small> : null}
            <span className="wl-tag wl-tag--older">Older record</span>
          </>
        ) : entry.organisationName ? (
          <span className="wl-tag" data-tone={organisationTone(db, entry.organisationId)} title={entry.organisationName}>
            {organisationTagName(entry.organisationName)}
          </span>
        ) : null}
      </td>
      <td className="wl-cell-work">
        <p>{entry.description.trim() || <span className="ws-muted">No description was recorded.</span>}</p>
        {files.length || entry.evidenceLink ? (
          <ul className="ws-files">
            {entry.evidenceLink ? (
              <li><a href={entry.evidenceLink} target="_blank" rel="noopener noreferrer"><ExternalLink size={13} aria-hidden="true" /> Evidence link</a></li>
            ) : null}
            {files.map((file) => (
              <li key={file.id}>
                <a href={`/api/worklog/attachments/${file.id}`} target="_blank" rel="noopener noreferrer"><Paperclip size={13} aria-hidden="true" /> {file.fileName}</a>
              </li>
            ))}
          </ul>
        ) : null}
      </td>
      <td className="wl-cell-length">
        <strong>{formatMinutes(durationMinutes(entry.startAt, entry.endAt))}</strong>
        {entry.overtimeMinutes > 0 ? <span className="wl-tag wl-tag--overtime">Overtime {formatMinutes(entry.overtimeMinutes)}</span> : null}
      </td>
      <td className="wl-cell-status">
        {entry.workStatus && Status ? (
          <span className="wl-status" data-status={entry.workStatus}><Status size={15} aria-hidden="true" /> {WORK_STATUS_LABELS[entry.workStatus]}</span>
        ) : (
          <span className="ws-muted">{STATUS_NOT_RECORDED}</span>
        )}
      </td>
      <td className="wl-cell-place">
        <span><place.icon size={17} aria-hidden="true" /> {place.label}</span>
      </td>
      <td className="wl-cell-actions">
        <button type="button" className="ws-icon" aria-label={`Edit ${title}, ${when}`} onClick={() => onEdit(entry)}><Pencil size={17} aria-hidden="true" /></button>
        <button type="button" className="ws-icon" aria-label={`Delete ${title}, ${when}`}
          onClick={async () => {
            if (await ask({ title: "Delete this entry?", message: `${title}, ${when}.`, confirm: "Delete", cancel: "Keep", tone: "error" })) onDelete(entry);
          }}>
          <Trash2 size={17} aria-hidden="true" />
        </button>
      </td>
    </tr>
  );
}

/** A break is a time and a length, as recorded. Staff cannot change it. */
function BreakRow({ brk }: { brk: BreakEntry }) {
  return (
    <tr className="wl-row wl-row--break">
      <td className="wl-cell-time"><Coffee size={18} aria-hidden="true" /> {range(brk.startAt, brk.endAt)}</td>
      <td className="wl-cell-what"><strong>Break</strong></td>
      <td className="wl-cell-work" />
      <td className="wl-cell-length"><strong>{brk.endAt ? formatMinutes(durationMinutes(brk.startAt, brk.endAt)) : "Running"}</strong></td>
      <td className="wl-cell-status" />
      <td className="wl-cell-place" />
      <td className="wl-cell-actions" />
    </tr>
  );
}
