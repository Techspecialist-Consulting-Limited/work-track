"use client";

import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Search, X } from "lucide-react";
import type { AdminDirectory } from "@/lib/db/admin-directory";
import type { Status } from "@/lib/admin/rules";
import { organisationColour, organisationTagName } from "@/lib/reporting/contributions";
import { ask, notify } from "@/components/notify/store";

export interface AdminReply {
  ok: boolean;
  message?: string;
  id?: string;
  inviteId?: string;
  inviteToken?: string;
  emailStatus?: string;
}

export type Act = (action: string, payload: Record<string, unknown>, done?: string) => Promise<AdminReply>;

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The directory, and a way to change it that always re-reads what the server holds. */
export function useDirectory() {
  const [data, setData] = useState<AdminDirectory | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/directory", { cache: "no-store" });
      if (!response.ok) throw new Error(((await response.json().catch(() => null)) as AdminReply | null)?.message);
      setData((await response.json()) as AdminDirectory);
      setLoadError(null);
    } catch (e) {
      setLoadError((e instanceof Error && e.message) || "Could not load. Check your connection and try again.");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is set only after the request resolves
    void load();
  }, [load]);

  const act: Act = useCallback(
    async (action, payload, done) => {
      setBusy(true);
      let reply: AdminReply;
      try {
        const response = await fetch("/api/admin/actions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, payload }),
        });
        reply = (await response.json()) as AdminReply;
      } catch {
        reply = { ok: false, message: "Could not reach the server. Try again." };
      }
      await load();
      if (reply.ok) notify(reply.message ?? done ?? "Saved.");
      else notify(reply.message ?? "That change could not be saved.", "error");
      setBusy(false);
      return reply;
    },
    [load]
  );

  return { data, loadError, busy, act, reload: load };
}

export function PageHeader({ title, lead, children }: { title: string; lead: string; children?: ReactNode }) {
  return (
    <div className="wa-head">
      <div>
        <h1 className="wa-title">{title}</h1>
        <p className="wa-lead">{lead}</p>
      </div>
      {children}
    </div>
  );
}

/** Loading, and a failure to load. The result of a change is shown as a notification card. */
export function Feedback({ loading, loadError, onRetry }: { loading: boolean; loadError: string | null; onRetry: () => void }) {
  return (
    <>
      {loadError ? (
        <div className="wa-alert" role="alert">
          {loadError}{" "}
          <button type="button" className="wa-button wa-button--small" onClick={onRetry}>Try again</button>
        </div>
      ) : null}
      {loading && !loadError ? <p className="wa-empty" role="status">Loading…</p> : null}
    </>
  );
}

/* ---------------- finding things ---------------- */

export function SearchBox({ label, placeholder, value, onChange }: { label: string; placeholder: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="wa-search">
      <Search size={16} aria-hidden="true" />
      <input className="wa-input" type="search" aria-label={label} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/** A small set of views, each saying how many it holds. */
export function Segments<T extends string>({ label, value, options, onChange }: {
  label: string;
  value: T;
  options: { id: T; label: string; count?: number }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="wa-segments" role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.id} type="button" aria-pressed={value === option.id} onClick={() => onChange(option.id)}>
          {option.label}
          {option.count === undefined ? null : <span>{option.count}</span>}
        </button>
      ))}
    </div>
  );
}

/* ---------------- who and what ---------------- */

/** An organisation's colour, the same one its tag carries in the executive reports. */
const toneOf = (organisationId: string): CSSProperties => {
  const [background, color] = organisationColour(organisationId);
  return { background, color };
};

const initials = (text: string) => {
  const words = text.split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : text.slice(0, 2)).toUpperCase();
};

export function OrgMark({ id, name }: { id: string; name: string }) {
  return <span className="wa-mark" style={toneOf(id)} aria-hidden="true">{initials(organisationTagName(name))}</span>;
}

export function OrgTag({ id, name }: { id: string; name: string }) {
  return <span className="wa-org" style={toneOf(id)} title={name}>{organisationTagName(name)}</span>;
}

export function Avatar({ name }: { name: string }) {
  return <span className="wa-avatar" aria-hidden="true">{initials(name)}</span>;
}

const STATUS_LABEL: Record<Status, string> = { active: "Active", inactive: "Inactive", archived: "Archived" };

export function StatusTag({ status }: { status: Status }) {
  return <span className={`wa-tag wa-tag--${status}`}>{STATUS_LABEL[status]}</span>;
}

/* ---------------- windows and forms ---------------- */

/**
 * A centred window on the native dialog element: the keyboard stays inside, Escape or a click
 * outside closes it, and focus returns to whatever opened it.
 */
export function Sheet({ title, subtitle, mark, footer, size = "small", onClose, children }: {
  title: string;
  subtitle?: ReactNode;
  mark?: ReactNode;
  footer?: ReactNode;
  size?: "small" | "large";
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement as HTMLElement | null;
    if (dialog && !dialog.open) dialog.showModal();
    // The first field, where there is one; otherwise the browser's default.
    dialog?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => {
      dialog?.close();
      // Back to whatever opened the window.
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`wa-dialog wa-dialog--${size}`}
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onMouseDown={(event) => {
        // The window fills its own box, so only a click on the backdrop lands on the dialog itself.
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="wa-window">
        <header>
          {mark}
          <div>
            <h2 id={heading} className="wa-h2">{title}</h2>
            {subtitle ? <div className="wa-sub">{subtitle}</div> : null}
          </div>
          <button type="button" className="wa-close" onClick={onClose} aria-label="Close">
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        <div className="wa-dialog-body">{children}</div>
        {footer ? <footer>{footer}</footer> : null}
      </div>
    </dialog>
  );
}

/** A consequential action asks once, on a card, before it happens. */
export function Confirm({ label, question, confirmLabel, danger = false, quiet = false, disabled, onConfirm }: {
  label: string;
  question: string;
  confirmLabel: string;
  danger?: boolean;
  quiet?: boolean;
  disabled?: boolean;
  onConfirm: () => void;
}) {
  return (
    <button type="button" disabled={disabled}
      className={`wa-button wa-button--small${danger ? " wa-button--danger" : ""}${quiet ? " wa-button--quiet" : ""}`}
      onClick={async () => {
        if (await ask({ title: label, message: question, confirm: confirmLabel, tone: danger ? "error" : "warning" })) onConfirm();
      }}>
      {label}
    </button>
  );
}

/** Name and optional description, for creating and renaming. */
export function NameForm({ initialName = "", initialDescription = "", submitLabel, busy, hint, onSubmit, onCancel }: {
  initialName?: string;
  initialDescription?: string;
  submitLabel: string;
  busy: boolean;
  hint?: string;
  onSubmit: (values: { name: string; description: string }) => void;
  onCancel?: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState(initialDescription);
  return (
    <form
      className="wa-form wa-section"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit({ name, description });
      }}
    >
      <label className="wa-field">
        Name
        <input className="wa-input" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} data-autofocus autoFocus />
      </label>
      <label className="wa-field">
        Description (optional)
        <textarea className="wa-input" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} rows={3} />
      </label>
      {hint ? <p className="wa-hint">{hint}</p> : null}
      <div className="wa-actions wa-actions--end">
        {onCancel ? <button type="button" className="wa-button" onClick={onCancel}>Cancel</button> : null}
        <button type="submit" className="wa-button wa-button--primary" disabled={busy || name.trim().length < 2}>{submitLabel}</button>
      </div>
    </form>
  );
}
