"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { UserPlus, X } from "lucide-react";
import { inviteChairman } from "@/lib/worklog/repository";
import { notify } from "@/components/notify/store";

/** Administrators only: invite the chairman by email. They activate on first Entra sign-in. */
export function InviteChairman({ isAdministrator, className }: { isAdministrator: boolean; className: string }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (busy) return;
    setBusy(true);
    const result = await inviteChairman(email);
    setBusy(false);
    if (!result?.ok) return notify(result?.message ?? "Could not send the invitation. Try again.", "error");
    notify(`Invitation sent to ${email.trim()}. They’ll get chairman access when they sign in with that Microsoft account.`, "info", "Invitation sent");
    setEmail("");
    setOpen(false);
  }

  // The server enforces this; hiding the button only avoids offering what would be refused.
  if (!isAdministrator) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
        }}
        aria-haspopup="dialog"
        className={className}
      >
        <UserPlus size={15} aria-hidden="true" />
        Invite Chairman
      </button>

      {open ? (
        <InviteDialog onClose={() => setOpen(false)}>
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-[#17172B]">Invite Chairman</h2>
              <p className="mt-1 text-[13px] leading-5 text-[#666783]">
                Enter their Microsoft work email. Once they sign in with that account, they&apos;ll get chairman access automatically.
              </p>
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={() => setOpen(false)}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[#777A91] transition hover:bg-[#F5F4FB] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6C45F5]"
            >
              <X size={17} aria-hidden="true" />
            </button>
          </div>

          <label htmlFor="chairman-email" className="mb-1.5 block text-xs font-semibold text-[#4A4665]">
            Microsoft email
          </label>
          <input
            id="chairman-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void submit();
            }}
            placeholder="name@company.com"
            className="h-11 w-full rounded-xl border border-[#E2E2EE] bg-white px-3 text-[16px] text-[#17172B] outline-none transition placeholder:text-[#A9A9BC] focus:border-[#6C45F5] focus:ring-2 focus:ring-[#6C45F5]/20 sm:text-sm"
          />

          <div className="mt-5 flex gap-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="h-11 flex-1 rounded-xl border border-[#E7E6F0] text-sm font-semibold text-[#4A4665] transition hover:bg-[#F7F6FC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6C45F5]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void submit()}
              disabled={busy || !email.trim()}
              className="h-11 flex-1 rounded-xl bg-[#6C45F5] text-sm font-bold text-white transition hover:bg-[#5935DE] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6C45F5] focus-visible:ring-offset-2 disabled:opacity-50"
            >
              {busy ? "Sending…" : "Send invite"}
            </button>
          </div>
        </InviteDialog>
      ) : null}
    </>
  );
}

/** On the native dialog element, as the other windows are: the keyboard stays inside, Escape or a click outside closes. */
function InviteDialog({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    const opener = document.activeElement as HTMLElement | null;
    if (element && !element.open) element.showModal();
    element?.querySelector("input")?.focus();
    return () => {
      element?.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <dialog
      ref={dialog}
      aria-label="Invite chairman"
      className="m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-sm overflow-y-auto rounded-3xl bg-white p-0 shadow-2xl backdrop:bg-[#17172B]/40"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:p-6">{children}</div>
    </dialog>,
    document.body
  );
}
