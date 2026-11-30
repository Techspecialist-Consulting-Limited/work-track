"use client";

import { ExternalLink, FileText } from "lucide-react";
import type { Row } from "@/lib/reporting/analysis";
import { dataNotes, dayLabel, duration, ORIGIN_LABELS, LOCATION_LABELS, lookup, statusLabel } from "@/lib/reporting/labels";
import type { ReportData } from "@/lib/reporting/types";
import { formatFileSize } from "@/components/worklog/EvidenceAttachments";
import { dateKeyOf, formatTime } from "@/lib/worklog/time";

/** Only web addresses become links: anything else a person typed is shown as text. */
const webAddress = (value: string) => /^https?:\/\//i.test(value.trim());
const moment = (iso: string) => `${dayLabel(dateKeyOf(iso))}, ${formatTime(iso)}`;

/** Everything about one record that the main table leaves out. */
export function RecordDetails({ data, row }: { data: ReportData; row: Row }) {
  const names = lookup(data);
  const earlier = row.earlier;
  const notes = earlier?.taskId ? data.notes.filter((n) => n.taskId === earlier.taskId) : [];
  const flags = dataNotes(row);
  return (
    <div className="ex-details">
      <dl>
        <dt>Organisation</dt>
        <dd>{names.organisation(row.organisationId)}</dd>
        <dt>Recorded time</dt>
        <dd>
          Normal {duration(row.normalMinutes)}, overtime {duration(row.overtimeMinutes)}
          {row.reportedOvertime ? " (reported as overtime)" : ""}
        </dd>
        <dt>Department at the time</dt>
        <dd>{names.department(row.departmentId)}</dd>
        <dt>Evidence</dt>
        <dd>
          {row.attachments.length || row.evidenceLink ? (
            <ul className="ex-files">
              {row.attachments.map((file) => (
                <li key={file.id}>
                  <a href={`/api/worklog/attachments/${file.id}`} target="_blank" rel="noreferrer">
                    <FileText size={14} aria-hidden="true" />
                    <span>{file.fileName}</span>
                    <small>{formatFileSize(file.sizeBytes)}</small>
                  </a>
                </li>
              ))}
              {row.evidenceLink ? (
                <li>
                  {webAddress(row.evidenceLink) ? (
                    <a href={row.evidenceLink} target="_blank" rel="noreferrer noopener">
                      <ExternalLink size={14} aria-hidden="true" />
                      <span>{row.evidenceLink}</span>
                    </a>
                  ) : (
                    <span>{row.evidenceLink}</span>
                  )}
                </li>
              ) : null}
            </ul>
          ) : (
            "None attached"
          )}
        </dd>
        <dt>Entry</dt>
        <dd>
          {ORIGIN_LABELS[row.origin]}. Recorded {moment(row.createdAt)}.
          {row.revisionCount ? ` Changed ${row.revisionCount} ${row.revisionCount === 1 ? "time" : "times"}, last on ${moment(row.updatedAt)}.` : " Not changed since."}
        </dd>
        {flags.length ? (
          <>
            <dt>Data notes</dt>
            <dd>{flags.join("; ")}</dd>
          </>
        ) : null}
        <dt>Work status</dt>
        <dd>{statusLabel(row)}</dd>
        <dt>Location</dt>
        <dd>{LOCATION_LABELS[row.location]}</dd>
      </dl>
      {earlier ? (
        <div className="ex-history">
          <h4>Recorded this way before projects and services</h4>
          <dl>
            {earlier.task ? (<><dt>Task</dt><dd>{earlier.task}{earlier.taskStatus ? ` (task status today: ${earlier.taskStatus})` : ""}</dd></>) : null}
            {earlier.subtask ? (<><dt>Subtask</dt><dd>{earlier.subtask}</dd></>) : null}
            {earlier.category ? (<><dt>Category</dt><dd>{earlier.category}{earlier.subcategory ? `, ${earlier.subcategory}` : ""}</dd></>) : null}
            {!earlier.task && !earlier.category && earlier.label ? (<><dt>Label</dt><dd>{earlier.label}</dd></>) : null}
          </dl>
          {notes.length ? (
            <ul className="ex-notes">
              {notes.map((note) => (
                <li key={note.id}>
                  <span>{dayLabel(note.date)}, {note.kind === "progress" ? "progress note" : "status"}</span>
                  <p>{note.text}</p>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
