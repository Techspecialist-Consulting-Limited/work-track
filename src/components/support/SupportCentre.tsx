"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ArrowLeft, Check, ChevronRight, Clock3, Headphones, Layers, Pencil, Send } from "lucide-react";
import { REQUESTER_STATUS_LABELS, SUPPORT_LIMITS, type ComplaintRecord, type ComplaintStatus } from "@/lib/complaints/types";
import { dateKeyOf, formatDateLabel, formatTime } from "@/lib/worklog/time";
import type { ReportingOrganisation } from "@/lib/worklog/types";
import { formatWhen, listRequests, requestAction, supportFetch, SUPPORT_CHANGED } from "./client";
import { Thread } from "./Thread";
import { SubmitCard } from "@/components/notify/SubmitCard";
import { ask, notify } from "@/components/notify/store";
import { AttachButton, FileList, pickFiles, useUploads } from "./uploads";
import "./support.css";

/** Other parts of the screen open a new request with this event, for example for a missing service. */
export const HELP_EVENT = "worktrack:help";
export interface HelpDetail {
  /** The organisation being browsed when something was found to be missing. */
  organisation?: string;
}

interface Draft {
  subject: string;
  description: string;
  serviceId: string;
  files: File[];
}
const EMPTY: Draft = { subject: "", description: "", serviceId: "", files: [] };

/** The design's limit for a new request. Replies keep the longer one. */
const DESCRIPTION_MAX = 1000;
const FILES_HINT = "Up to 10 MB (PDF, DOC, DOCX, XLS, XLSX, PNG, JPG)";

/** Unread replies for this person and, for an administrator, requests waiting in the inbox. */
export function useSupportCounts() {
  const [counts, setCounts] = useState({ unread: 0, inboxUnread: 0 });
  useEffect(() => {
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      const reply = await supportFetch("/api/complaints?summary=1&view=mine");
      if (reply.ok) setCounts({ unread: reply.unread ?? 0, inboxUnread: reply.inboxUnread ?? 0 });
    };
    // New replies are noticed on return to the page and once a minute.
    const first = window.setTimeout(() => void check(), 0);
    const timer = window.setInterval(() => void check(), 60_000);
    const events = ["focus", SUPPORT_CHANGED];
    for (const name of events) window.addEventListener(name, check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      for (const name of events) window.removeEventListener(name, check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return counts;
}

/** What a request's status means to the person who sent it. */
function RequestStatus({ status }: { status: ComplaintStatus }) {
  const tone = status === "resolved" ? "done" : status === "awaiting_staff" ? "pending" : "in_progress";
  const Icon = status === "resolved" ? Check : Clock3;
  return (
    <span className="wl-status" data-status={tone}>
      <Icon size={15} aria-hidden="true" /> {REQUESTER_STATUS_LABELS[status]}
    </span>
  );
}

const updated = (iso: string) => `${formatDateLabel(dateKeyOf(iso)).replace(/^\w+,? /, "")}, ${formatTime(iso)}`;

interface PageProps {
  /** Whether this page is the one on screen. It stays mounted, so an unsent request is kept. */
  active: boolean;
  /** Brings this page forward when another part of the screen asks for help. */
  onOpen: () => void;
  options: ReportingOrganisation[];
}

/**
 * Help & Support for the person using the staff screen: a new request beside their own requests
 * and the conversations on them.
 */
export function SupportPage({ active, onOpen, options }: PageProps) {
  const [open, setOpen] = useState<string | null>(null);
  const [requests, setRequests] = useState<ComplaintRecord[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const suggested = useRef("");
  const form = useRef<HTMLFormElement>(null);

  const load = useCallback(async () => {
    const reply = await listRequests("mine");
    if (!reply.ok) return setLoadError(reply.message ?? "Your requests could not be loaded.");
    setLoadError(null);
    setRequests(reply.complaints ?? []);
  }, []);

  // While the page is on screen the conversation keeps up with replies.
  useEffect(() => {
    if (!active) return;
    const first = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 20_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [active, load]);

  useEffect(() => {
    const help = (event: Event) => {
      const organisation = (event as CustomEvent<HelpDetail>).detail?.organisation;
      const subject = organisation ? `Missing project or service: ${organisation}` : "Missing project or service";
      const previous = suggested.current;
      suggested.current = subject;
      // A subject the person wrote is kept; an earlier suggestion is replaced.
      setDraft((d) => (!d.subject.trim() || d.subject === previous ? { ...d, subject } : d));
      onOpen();
      window.setTimeout(() => form.current?.querySelector<HTMLElement>("textarea")?.focus(), 0);
    };
    window.addEventListener(HELP_EVENT, help);
    return () => window.removeEventListener(HELP_EVENT, help);
  }, [onOpen]);

  const current = open ? requests?.find((r) => r.id === open) : undefined;

  // A reply is read once its conversation is on screen.
  const unreadId = active && current?.unreadByStaff ? current.id : null;
  useEffect(() => {
    if (!unreadId) return;
    void requestAction("mine", unreadId, { type: "markRead" }).then((reply) => {
      if (!reply.ok) return;
      setRequests((list) => list?.map((r) => (r.id === unreadId ? { ...r, unreadByStaff: false } : r)) ?? list);
      window.dispatchEvent(new Event(SUPPORT_CHANGED));
    });
  }, [unreadId]);

  const show = setOpen;

  return (
    <>
      <div className="wl-hero">
        <svg className="wl-hero__wave" viewBox="0 0 560 150" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 150C130 132 190 38 330 26c96-8 140 44 230 52V0H150C140 70 70 128 0 150Z" />
        </svg>
        <span className="wl-hero__icon" aria-hidden="true"><Headphones size={44} /></span>
        <div>
          <h1>Help &amp; Support</h1>
          <p>Get assistance, report an issue, or request access and updates.</p>
        </div>
      </div>

      <div className="wl-support">
        <section className="wl-panel" aria-labelledby="support-new">
          <div className="wl-panel__head">
            <span aria-hidden="true"><Pencil size={22} /></span>
            <h2 id="support-new">Raise a Support Request</h2>
          </div>
          <div className="wl-panel__body wl-panel__body--form">
            <NewRequest
              form={form}
              draft={draft}
              options={options}
              onChange={setDraft}
              onSent={async (id, message) => {
                setDraft(EMPTY);
                suggested.current = "";
                await load();
                setOpen(id);
                notify(message, "success", "Request sent");
                window.dispatchEvent(new Event(SUPPORT_CHANGED));
              }}
            />
          </div>
        </section>

        <section className="wl-panel" aria-labelledby="support-mine">
          <div className="wl-panel__head">
            <span aria-hidden="true"><Layers size={22} /></span>
            <div>
              <h2 id="support-mine">My Support Requests</h2>
              <p>A list of your recent support requests and their current status.</p>
            </div>
          </div>
          <div className="wl-panel__body" tabIndex={0} role="region" aria-label="Your support requests">
            {loadError && !requests ? (
              <p className="ws-alert" role="alert">
                {loadError} <button type="button" className="ws-link" onClick={() => void load()}>Try again</button>
              </p>
            ) : !requests ? (
              <p className="wl-empty" role="status">Loading your requests…</p>
            ) : current ? (
              <>
                <button type="button" className="wl-button wl-back" onClick={() => show(null)}>
                  <ArrowLeft size={17} aria-hidden="true" /> All requests
                </button>
                <Request
                  key={current.id}
                  record={current}
                  onChanged={async (message) => {
                    await load();
                    notify(message);
                  }}
                  onWithdrawn={async () => {
                    await load();
                    setOpen(null);
                    notify("Request withdrawn.");
                  }}
                />
              </>
            ) : (
              <>
                {open ? <p className="wl-empty">This request is no longer available.</p> : null}
                <RequestList requests={requests} onOpen={show} />
              </>
            )}
          </div>
        </section>
      </div>
    </>
  );
}

function RequestList({ requests, onOpen }: { requests: ComplaintRecord[]; onOpen: (id: string) => void }) {
  if (!requests.length) {
    return <p className="wl-empty"><strong>No requests yet.</strong> When you ask an administrator for help, the conversation appears here.</p>;
  }
  return (
    <table className="wl-requests">
      <thead>
        <tr>{["Request ID", "Subject", "Status", "Last Updated", "Action"].map((label) => <th key={label} scope="col">{label}</th>)}</tr>
      </thead>
      <tbody>
        {requests.map((record) => (
          <tr key={record.id} data-unread={record.unreadByStaff || undefined}>
            <td className="wl-requests__id">{record.reference}</td>
            <td className="wl-requests__subject">
              {record.subject}
              {record.unreadByStaff ? <span className="wl-tag" data-tone="violet">New reply</span> : null}
            </td>
            <td className="wl-requests__status"><RequestStatus status={record.status} /></td>
            <td className="wl-requests__when">{updated(record.lastMessageAt)}</td>
            <td className="wl-requests__action">
              <button type="button" className="wl-view" onClick={() => onOpen(record.id)} aria-label={`View ${record.reference}, ${record.subject}`}>
                View <ChevronRight size={17} aria-hidden="true" />
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function NewRequest({ form, draft, options, onChange, onSent }: {
  form: React.RefObject<HTMLFormElement | null>;
  draft: Draft;
  options: ReportingOrganisation[];
  onChange: (draft: Draft) => void;
  onSent: (id: string, message: string) => void | Promise<void>;
}) {
  const [errors, setErrors] = useState<{ subject?: string; description?: string }>({});
  const [reviewing, setReviewing] = useState(false);
  const [sending, setSending] = useState(false);
  const lock = useRef(false);
  const id = useId();
  const required = <span className="wl-req" aria-hidden="true">*</span>;

  /** Checks the form, then asks about attachments before anything is sent. */
  function review() {
    const found: typeof errors = {};
    if (draft.subject.trim().length < SUPPORT_LIMITS.subjectMin) found.subject = "Enter a subject.";
    if (draft.description.trim().length < SUPPORT_LIMITS.descriptionMin) {
      found.description = `Describe what you need in at least ${SUPPORT_LIMITS.descriptionMin} characters.`;
    }
    setErrors(found);
    if (Object.keys(found).length) {
      window.requestAnimationFrame(() => form.current?.querySelector<HTMLElement>("[aria-invalid]")?.focus());
      return;
    }
    setReviewing(true);
  }

  async function send() {
    if (lock.current) return;
    lock.current = true;
    setSending(true);
    const body = new FormData();
    body.append("subject", draft.subject);
    body.append("description", draft.description);
    if (draft.serviceId) body.append("serviceId", draft.serviceId);
    for (const file of draft.files) body.append("files", file);
    const reply = await supportFetch("/api/complaints", { method: "POST", body });
    lock.current = false;
    setSending(false);
    setReviewing(false);
    if (!reply.ok || !reply.complaintId) return notify(reply.message ?? "Your request could not be sent. Try again.", "error");
    await onSent(reply.complaintId, [`Request sent as ${reply.reference}. Replies appear here.`, reply.warning].filter(Boolean).join(" "));
  }

  return (
    <form ref={form} className="wl-request-form" noValidate onSubmit={(event) => { event.preventDefault(); review(); }}>
      <div>
        <label className="wl-label" htmlFor={`${id}-subject`}>Subject {required}</label>
        <input id={`${id}-subject`} className="ws-input" value={draft.subject} maxLength={SUPPORT_LIMITS.subjectMax} required
          placeholder="Enter a short, clear subject"
          aria-invalid={Boolean(errors.subject) || undefined} aria-describedby={errors.subject ? `${id}-subject-error` : undefined}
          onChange={(e) => { onChange({ ...draft, subject: e.target.value }); setErrors((x) => ({ ...x, subject: undefined })); }} />
        {errors.subject ? <p id={`${id}-subject-error`} className="ws-error">{errors.subject}</p> : null}
      </div>
      <div className="wl-describe">
        <label className="wl-label" htmlFor={`${id}-description`}>Description {required}</label>
        <textarea id={`${id}-description`} className="ws-input wl-textarea wl-textarea--tall" value={draft.description} maxLength={DESCRIPTION_MAX} required
          placeholder="Provide details of your request, issue or the assistance you need."
          aria-invalid={Boolean(errors.description) || undefined} aria-describedby={errors.description ? `${id}-description-error` : undefined}
          onChange={(e) => { onChange({ ...draft, description: e.target.value }); setErrors((x) => ({ ...x, description: undefined })); }} />
        <div className="wl-counter">
          {errors.description ? <p id={`${id}-description-error`} className="ws-error">{errors.description}</p> : <span />}
          <span>{draft.description.length.toLocaleString("en-GB")}/{DESCRIPTION_MAX.toLocaleString("en-GB")}</span>
        </div>
      </div>
      <div>
        <label className="wl-label" htmlFor={`${id}-service`}>Related project / service</label>
        <select id={`${id}-service`} className="ws-input" value={draft.serviceId} data-empty={!draft.serviceId || undefined}
          onChange={(e) => onChange({ ...draft, serviceId: e.target.value })}>
          <option value="">Select project or service (optional)</option>
          {options.filter((organisation) => organisation.services.length).map((organisation) => (
            <optgroup key={organisation.id} label={organisation.name}>
              {organisation.services.map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}
            </optgroup>
          ))}
        </select>
      </div>
      <div className="wl-actions">
        <button type="submit" className="wl-button wl-button--primary">
          <Send size={18} aria-hidden="true" /> Submit request
        </button>
      </div>
      {reviewing ? (
        <SubmitCard
          title={draft.files.length ? "Ready to send?" : "Add an attachment?"}
          summary={draft.subject}
          confirm={draft.files.length ? "Send request" : "Send without attachment"}
          busy={sending}
          onBack={() => setReviewing(false)}
          onConfirm={() => void send()}
        >
          <div className="wl-attach">
            <AttachButton className="wl-button wl-button--soft" label="Add file" onFiles={(added) => {
              const picked = pickFiles(draft.files, added, SUPPORT_LIMITS.files);
              onChange({ ...draft, files: picked.files });
              if (picked.problem) notify(picked.problem, "error");
            }} />
            <span>{FILES_HINT}</span>
          </div>
          <FileList
            items={draft.files.map((file, index) => ({ key: String(index), name: file.name, size: file.size, status: "ready" }))}
            onRemove={(key) => onChange({ ...draft, files: draft.files.filter((_, index) => String(index) !== key) })}
          />
        </SubmitCard>
      ) : null}
    </form>
  );
}

function Request({ record, onChanged, onWithdrawn }: {
  record: ComplaintRecord;
  onChanged: (message: string) => void | Promise<void>;
  onWithdrawn: () => void | Promise<void>;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const refuse = (message: string) => notify(message, "error");
  const files = useUploads(record.id);
  const id = useId();
  const resolved = record.status === "resolved";

  async function send() {
    if (files.blocker) return refuse(files.blocker);
    if (resolved && text.trim().length < 5) return refuse("Say what still needs attention.");
    if (!resolved && !text.trim() && !files.ids.length) return refuse("Write a message or attach a file.");
    setBusy(true);
    const reply = await requestAction("mine", record.id,
      resolved ? { type: "reopen", reason: text, attachmentIds: files.ids } : { type: "reply", body: text, attachmentIds: files.ids });
    setBusy(false);
    if (!reply.ok) return refuse(reply.message ?? "Your message could not be sent. Try again.");
    setText("");
    files.clear();
    await onChanged(resolved ? "Request reopened." : "Reply sent.");
  }

  async function withdraw() {
    const sure = await ask({
      title: "Withdraw this request?", message: "You and administrators will no longer see it.", confirm: "Withdraw", cancel: "Keep it", tone: "error",
    });
    if (!sure) return;
    setBusy(true);
    const reply = await requestAction("mine", record.id, { type: "withdraw" });
    setBusy(false);
    if (!reply.ok) return refuse(reply.message ?? "The request could not be withdrawn.");
    await onWithdrawn();
  }

  return (
    <article className="sp-request">
      <div className="sp-request__head">
        <h3>{record.subject}</h3>
        <RequestStatus status={record.status} />
        <p className="ws-muted">{record.reference}, sent {formatWhen(record.submittedAt)}</p>
        {record.relatedService ? <p className="ws-muted">About {record.relatedService.name}, {record.relatedService.organisationName}</p> : null}
      </div>
      <Thread record={record} side="staff" labels={REQUESTER_STATUS_LABELS} />

      <form className="sp-form sp-composer" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        {resolved ? <p className="sp-resolved">This request is resolved. If you still need help, reopen it.</p> : null}
        {record.status === "awaiting_staff" ? <p className="ws-warning">An administrator needs more information from you.</p> : null}
        <div>
          <label className="ws-label" htmlFor={`${id}-text`}>{resolved ? "What still needs attention?" : "Reply"}</label>
          <textarea id={`${id}-text`} className="ws-input ws-textarea sp-textarea" value={text} maxLength={SUPPORT_LIMITS.messageMax}
            onChange={(e) => setText(e.target.value)} />
        </div>
        <FileList items={files.items} onRemove={files.remove} />
        <div className="sp-actions">
          <AttachButton className="ws-button" onFiles={(added) => void files.add(added)} />
          <button type="submit" className="ws-button ws-button--primary" disabled={busy}>
            <Send size={16} aria-hidden="true" /> {busy ? "Sending…" : resolved ? "Reopen request" : "Send reply"}
          </button>
        </div>
      </form>

      <div className="sp-withdraw">
        <button type="button" className="ws-link" disabled={busy} onClick={() => void withdraw()}>Withdraw request</button>
      </div>
    </article>
  );
}
