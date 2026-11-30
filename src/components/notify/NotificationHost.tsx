"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { AlertTriangle, Check, Info, X } from "lucide-react";
import { currentNotice, dismiss, subscribe, type Notice, type Tone } from "./store";
import "./notify.css";

/** How long a confirmation of success stays before closing itself. */
const SUCCESS_MS = 3500;

const ICONS: Record<Tone, typeof Check> = { success: Check, error: X, warning: AlertTriangle, info: Info };

export function NotificationHost() {
  const notice = useSyncExternalStore(subscribe, currentNotice, () => null);
  return notice ? <NotificationCard key={notice.id} notice={notice} /> : null;
}

/** On the native dialog element, so it sits above any other panel and keeps the keyboard inside. */
function NotificationCard({ notice }: { notice: Notice }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const [held, setHeld] = useState(false);
  const titleId = useId();
  const messageId = useId();
  const Icon = ICONS[notice.tone];
  const passing = !notice.confirm && notice.tone === "success";

  useEffect(() => {
    const element = dialog.current;
    const opener = document.activeElement as HTMLElement | null;
    if (element && !element.open) element.showModal();
    // For a question, the choice that changes nothing has focus.
    first.current?.focus();
    return () => {
      element?.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  // Success closes on its own, unless the pointer is resting on the card.
  useEffect(() => {
    if (!passing || held) return;
    const timer = window.setTimeout(() => dismiss(notice.id), SUCCESS_MS);
    return () => window.clearTimeout(timer);
  }, [passing, held, notice.id]);

  return (
    <dialog ref={dialog} className="wn" data-tone={notice.tone} role={notice.confirm || notice.tone === "error" ? "alertdialog" : "dialog"}
      aria-labelledby={titleId} aria-describedby={messageId}
      onCancel={(event) => { event.preventDefault(); dismiss(notice.id); }}
      onClick={(event) => { if (event.target === event.currentTarget && !notice.confirm) dismiss(notice.id); }}>
      <div className="wn-card" onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}>
        <span className="wn-icon" aria-hidden="true"><Icon size={28} /></span>
        <h2 id={titleId}>{notice.title}</h2>
        <p id={messageId}>{notice.message}</p>
        <div className="wn-actions">
          {notice.confirm ? (
            <>
              <button ref={first} type="button" className="wn-button" onClick={() => dismiss(notice.id)}>{notice.confirm.cancel}</button>
              <button type="button" className="wn-button wn-button--primary" onClick={() => dismiss(notice.id, true)}>{notice.confirm.label}</button>
            </>
          ) : (
            <button ref={first} type="button" className="wn-button wn-button--primary" onClick={() => dismiss(notice.id)}>OK</button>
          )}
        </div>
      </div>
    </dialog>
  );
}
