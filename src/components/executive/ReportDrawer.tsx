"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

export function ReportDrawer({ title, titleContext, context, avatar, navigation, footer, children, onClose, daily }: {
  title: string; titleContext?: ReactNode; context?: ReactNode; avatar?: ReactNode; navigation?: ReactNode;
  footer: ReactNode; children: ReactNode; onClose: () => void; daily?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    const opener = document.activeElement as HTMLElement | null;
    const root = document.documentElement;
    const { overflow, paddingRight } = root.style;
    const scrollbar = window.innerWidth - root.clientWidth;
    element?.showModal();
    close.current?.focus();
    root.style.overflow = "hidden";
    if (scrollbar) root.style.paddingRight = `${scrollbar}px`;
    return () => {
      root.style.overflow = overflow;
      root.style.paddingRight = paddingRight;
      element?.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return <dialog ref={dialog} className={daily ? "ex-drawer ex-drawer--daily" : "ex-drawer"} aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="ex-drawer__sheet">
      <header className="ex-drawer__head">
        {avatar}
        <div><h2 id={titleId} className="ex-project-heading">{title}{titleContext}</h2>{context && <p>{context}</p>}</div>
        {daily && navigation}
        <button ref={close} className="ex-icon" type="button" aria-label="Close report" onClick={onClose}><X size={20} aria-hidden="true" /></button>
      </header>
      {!daily && navigation}
      <div className="ex-drawer__body">{children}</div>
      <footer className="ex-drawer__foot">{footer}</footer>
    </div>
  </dialog>;
}
