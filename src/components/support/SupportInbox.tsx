"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { ArrowLeft, MessagesSquare, Send } from "lucide-react";
import { INBOX_STATUS_LABELS, SUPPORT_LIMITS, type ComplaintRecord } from "@/lib/complaints/types";
import { Avatar, PageHeader, SearchBox, Segments } from "@/components/admin/shared";
import { formatWhen, listRequests, requestAction, SUPPORT_CHANGED } from "./client";
import { StatusTag, Thread } from "./Thread";
import { AttachButton, FileList, useUploads } from "./uploads";
import "./support.css";
import { notify } from "@/components/notify/store";

type Show = "open" | "resolved" | "all";
const SHOWS: { id: Show; label: string }[] = [
  { id: "open", label: "Open" },
  { id: "resolved", label: "Resolved" },
  { id: "all", label: "All" },
];
const inShow = (record: ComplaintRecord, show: Show) => show === "all" || (record.status === "resolved") === (show === "resolved");

/** Every request from staff, newest activity first, beside the one being answered. */
export function SupportInbox() {
  const [requests, setRequests] = useState<ComplaintRecord[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [show, setShow] = useState<Show>("open");
  const [query, setQuery] = useState("");

  const load = useCallback(async () => {
    const reply = await listRequests("inbox");
    if (!reply.ok) return setLoadError(reply.message ?? "The inbox could not be loaded.");
    setLoadError(null);
    setRequests(reply.complaints ?? []);
  }, []);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") void load();
    };
    const first = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(refresh, 20_000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [load]);

  const selected = requests?.find((r) => r.id === selectedId) ?? null;

  const unreadId = selected?.unreadByManagement ? selected.id : null;
  useEffect(() => {
    if (!unreadId) return;
    void requestAction("inbox", unreadId, { type: "markRead" }).then((reply) => {
      if (!reply.ok) return;
      setRequests((list) => list?.map((r) => (r.id === unreadId ? { ...r, unreadByManagement: false } : r)) ?? list);
      window.dispatchEvent(new Event(SUPPORT_CHANGED));
    });
  }, [unreadId]);

  const term = query.trim().toLocaleLowerCase();
  const found = (requests ?? []).filter((r) => !term || `${r.employee.name} ${r.subject} ${r.reference}`.toLocaleLowerCase().includes(term));
  const listed = found.filter((r) => inShow(r, show));
  const unread = (requests ?? []).filter((r) => r.unreadByManagement).length;

  return (
    <>
      <PageHeader title="Help & Support" lead={!requests ? "Requests from staff." : unread ? `${unread} unread ${unread === 1 ? "request" : "requests"}.` : "Nothing unread."} />

      {loadError ? (
        <div className="wa-alert" role="alert">
          {loadError} <button type="button" className="wa-button wa-button--small" onClick={() => void load()}>Try again</button>
        </div>
      ) : null}

      <div className="wa-split sp-inbox" data-chosen={Boolean(selected)}>
        <div className="wa-panel sp-inbox__side">
          <div className="sp-inbox__find">
            <Segments label="Show requests" value={show} onChange={setShow}
              options={SHOWS.map(({ id, label }) => ({ id, label, count: requests ? found.filter((r) => inShow(r, id)).length : undefined }))} />
            <SearchBox label="Search requests by person, subject or reference" placeholder="Search person, subject or reference" value={query} onChange={setQuery} />
          </div>
          <div className="sp-inbox__list">
            {!requests ? (
              <p className="sp-note" role="status">{loadError ? "Nothing to show." : "Loading requests…"}</p>
            ) : !listed.length ? (
              <p className="sp-note">
                {term ? "Nothing matches that search here." : show === "open" ? "No open requests." : show === "resolved" ? "Nothing resolved yet." : "No requests yet."}
              </p>
            ) : (
              <ul className="wa-list">
                {listed.map((record) => (
                  <li key={record.id}>
                    <button type="button" className="wa-item sp-item" aria-current={record.id === selectedId || undefined} data-unread={record.unreadByManagement || undefined}
                      onClick={() => setSelectedId(record.id)}>
                      <Avatar name={record.employee.name} />
                      <span>
                        <strong>{record.employee.name}</strong>
                        <small className="sp-item__subject">{record.subject}</small>
                        <small>{formatWhen(record.lastMessageAt)}</small>
                      </span>
                      <span className="sp-list__tags">
                        {record.unreadByManagement ? <span className="sp-new">Unread</span> : null}
                        <StatusTag status={record.status} labels={INBOX_STATUS_LABELS} />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="wa-detail">
          <button type="button" className="wa-button wa-button--small wa-phone-only" onClick={() => setSelectedId(null)}>
            <ArrowLeft size={15} aria-hidden="true" /> Back to inbox
          </button>
          {selected ? (
            <Answer key={selected.id} record={selected} onChanged={async (message) => { await load(); notify(message); window.dispatchEvent(new Event(SUPPORT_CHANGED)); }} />
          ) : (
            <div className="sp-inbox__none">
              <MessagesSquare size={28} aria-hidden="true" />
              <p>Choose a request to read it and reply.</p>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function Answer({ record, onChanged }: { record: ComplaintRecord; onChanged: (message: string) => void | Promise<void> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const files = useUploads(record.id);
  const id = useId();
  const resolved = record.status === "resolved";
  const person = record.employee;

  const refuse = (message: string) => notify(message, "error");

  async function run(body: Record<string, unknown>, done: string, clears = true) {
    setBusy(true);
    const reply = await requestAction("inbox", record.id, body);
    setBusy(false);
    if (!reply.ok) return refuse(reply.message ?? "That could not be saved. Try again.");
    if (clears) {
      setText("");
      files.clear();
    }
    await onChanged(done);
  }

  function reply(requestInfo: boolean) {
    if (files.blocker) return refuse(files.blocker);
    if (!text.trim() && !files.ids.length) return refuse("Write a message or attach a file.");
    void run({ type: "reply", body: text, attachmentIds: files.ids, requestInfo }, requestInfo ? "Sent. Waiting for the employee." : "Reply sent.");
  }

  function resolve() {
    if (files.items.length) return refuse("Send the files as a reply first, then resolve the request.");
    if (!text.trim()) return refuse("Write how it was resolved, then choose Resolve.");
    void run({ type: "setStatus", toStatus: "resolved", resolutionBody: text }, "Request resolved.");
  }

  return (
    <article className="wa-panel sp">
      <div className="wa-section sp-request__head">
        <h2 className="wa-h2">{record.subject}</h2>
        <StatusTag status={record.status} labels={INBOX_STATUS_LABELS} />
        <p className="wa-sub">From {person.name}, {record.reference}, sent {formatWhen(record.submittedAt)}</p>
        {record.relatedService ? <p className="wa-sub">About {record.relatedService.name}, {record.relatedService.organisationName}</p> : null}
        <details className="sp-about">
          <summary>Employee details</summary>
          <dl>
            <dt>Department</dt><dd>{person.department || "None assigned"}</dd>
            <dt>Job title</dt><dd>{person.jobTitle || "Not recorded"}</dd>
            <dt>Employee ID</dt><dd>{person.employeeCode}</dd>
            <dt>Account</dt><dd>{person.active ? "Active" : "Deactivated"}</dd>
          </dl>
        </details>
      </div>

      <div className="sp-inbox__talk">
        <div className="wa-section">
          <Thread record={record} side="management" labels={INBOX_STATUS_LABELS} />
        </div>
        <div className="wa-section">
          <details className="sp-about">
            <summary>Status history</summary>
            <ol className="sp-history">
              {record.statusHistory.map((entry) => (
                <li key={entry.id}>
                  <strong>{INBOX_STATUS_LABELS[entry.toStatus]}</strong>
                  <span>{entry.changedByName}, {formatWhen(entry.changedAt)}</span>
                  {entry.note ? <span>{entry.note}</span> : null}
                </li>
              ))}
            </ol>
          </details>
        </div>
      </div>

      <form className="wa-section sp-form sp-inbox__reply" onSubmit={(event) => { event.preventDefault(); reply(false); }}>
        <label className="wa-field" htmlFor={`${id}-reply`}>
          Reply
          <textarea id={`${id}-reply`} className="wa-input" rows={3} value={text} maxLength={SUPPORT_LIMITS.messageMax}
            onChange={(e) => setText(e.target.value)} />
        </label>
        <FileList items={files.items} onRemove={files.remove} />
        <div className="sp-actions">
          <AttachButton className="wa-button" onFiles={(added) => void files.add(added)} />
          {resolved ? (
            <button type="button" className="wa-button" disabled={busy} onClick={() => void run({ type: "setStatus", toStatus: "reopened" }, "Request reopened.", false)}>
              Reopen request
            </button>
          ) : (
            <>
              <button type="button" className="wa-button" disabled={busy} onClick={() => reply(true)}>Ask for more information</button>
              <button type="button" className="wa-button" disabled={busy} onClick={resolve}>Resolve</button>
            </>
          )}
          <button type="submit" className="wa-button wa-button--primary" disabled={busy}><Send size={15} aria-hidden="true" /> Send reply</button>
        </div>
        {!resolved ? <p className="wa-hint">Resolve sends what you have written as the resolution and closes the request.</p> : null}
      </form>
    </article>
  );
}
