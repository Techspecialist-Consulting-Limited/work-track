"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { Paperclip, Send, X } from "lucide-react";
import "./notify.css";

interface Props {
  title: string;
  /** What is about to be saved or sent, in a line or two. */
  summary: ReactNode;
  /** The attachment controls. */
  children: ReactNode;
  confirm: string;
  busy: boolean;
  /** For example while a file is still uploading. */
  waiting?: boolean;
  onConfirm: () => void;
  onBack: () => void;
}

/** The last step of a form: add an attachment if there is one, then save. */
export function SubmitCard({ title, summary, children, confirm, busy, waiting, onConfirm, onBack }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  useEffect(() => {
    const element = dialog.current;
    const opener = document.activeElement as HTMLElement | null;
    if (element && !element.open) element.showModal();
    primary.current?.focus();
    return () => {
      element?.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  return (
    <dialog ref={dialog} className="wn wn--submit" data-tone="info" aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onBack(); }}>
      <div className="wn-card">
        <button type="button" className="wn-close" aria-label="Back to the form" onClick={onBack}><X size={18} aria-hidden="true" /></button>
        <span className="wn-icon" aria-hidden="true"><Paperclip size={26} /></span>
        <h2 id={titleId}>{title}</h2>
        <p>{summary}</p>
        <div className="wn-attach">{children}</div>
        <div className="wn-actions">
          <button type="button" className="wn-button" onClick={onBack} disabled={busy}>Back</button>
          <button ref={primary} type="button" className="wn-button wn-button--primary" onClick={onConfirm} disabled={busy || waiting}>
            <Send size={17} aria-hidden="true" /> {busy ? "Saving…" : waiting ? "Uploading…" : confirm}
          </button>
        </div>
      </div>
    </dialog>
  );
}
