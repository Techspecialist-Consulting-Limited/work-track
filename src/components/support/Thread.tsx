"use client";

import { useEffect, useRef } from "react";
import { FileText } from "lucide-react";
import type { SupportMode } from "@/lib/complaints/access";
import type { ComplaintMessage, ComplaintRecord, ComplaintStatus } from "@/lib/complaints/types";
import { formatFileSize } from "@/components/worklog/EvidenceAttachments";
import { formatWhen } from "./client";

export function StatusTag({ status, labels }: { status: ComplaintStatus; labels: Record<ComplaintStatus, string> }) {
  return <span className={`sp-status sp-status--${status}`}>{labels[status]}</span>;
}

/** A status change is worded for the reader; anything else shows exactly what was stored. */
const eventText = (message: ComplaintMessage, labels: Record<ComplaintStatus, string>) => {
  const to = message.meta?.type === "status_change" ? message.meta.toStatus : undefined;
  return to && labels[to] ? `Status: ${labels[to]}` : message.body;
};

interface Props {
  record: ComplaintRecord;
  /** Whose screen this is: their side's messages sit on the right. */
  side: SupportMode;
  labels: Record<ComplaintStatus, string>;
}

/** One conversation, oldest first. */
export function Thread({ record, side, labels }: Props) {
  const end = useRef<HTMLLIElement>(null);
  const count = record.messages.length;
  const seen = useRef(count);

  // A message that arrives while the conversation is open is brought into view.
  useEffect(() => {
    if (count > seen.current) end.current?.scrollIntoView({ block: "nearest" });
    seen.current = count;
  }, [count]);

  return (
    <ol className="sp-thread" aria-label="Conversation">
      {record.messages.map((message) => {
        const change = message.meta?.type === "status_change" ? message.meta : undefined;
        if (side === "staff" && change?.fromStatus && change.toStatus && labels[change.fromStatus] === labels[change.toStatus]) return null;
        if (message.senderType === "system") {
          return (
            <li key={message.id} className="sp-event">
              <span>{eventText(message, labels)}</span>
              <time dateTime={message.createdAt}>{formatWhen(message.createdAt)}</time>
            </li>
          );
        }
        const mine = message.senderType === side;
        return (
          <li key={message.id} className="sp-message" data-mine={mine || undefined}>
            <p className="sp-message__from">
              <strong>{side === "staff" && mine ? "You" : message.senderName}</strong>
              {side === "staff" && !mine ? <span className="sp-badge">Support</span> : null}
              <time dateTime={message.createdAt}>{formatWhen(message.createdAt)}</time>
            </p>
            <div className="sp-bubble">
              {message.meta?.type === "resolution" ? <span className="sp-badge sp-badge--resolved">Resolution</span> : null}
              <p>{message.body}</p>
              {message.attachments.length ? (
                <ul className="sp-files" aria-label="Attachments">
                  {message.attachments.map((file) => (
                    <li key={file.id}>
                      <a href={`/api/complaints/attachments/${file.id}`} target="_blank" rel="noreferrer">
                        <FileText size={14} aria-hidden="true" />
                        <span>{file.fileName}</span>
                        <small>{formatFileSize(file.sizeBytes)}</small>
                      </a>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </li>
        );
      })}
      <li ref={end} aria-hidden="true" />
    </ol>
  );
}
