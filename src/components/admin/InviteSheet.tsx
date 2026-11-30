"use client";

import { useState } from "react";
import { CircleCheck } from "lucide-react";
import type { AdminDirectory } from "@/lib/db/admin-directory";
import { Sheet, type Act, type AdminReply } from "./shared";

const ROLES = [
  { id: "staff", label: "Staff", hint: "Records their own work." },
  { id: "hr", label: "HR / Head of Operations", hint: "Sees everyone’s work and reports." },
] as const;

/** Invite by work email. Microsoft sign-in and the link itself work as before. */
export function InviteSheet({ data, busy, act, onClose }: {
  data: AdminDirectory;
  busy: boolean;
  act: Act;
  onClose: () => void;
}) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"staff" | "hr">("staff");
  const [departmentId, setDepartmentId] = useState("");
  const [clientIds, setClientIds] = useState<string[]>([]);
  const [result, setResult] = useState<AdminReply | null>(null);
  const [copied, setCopied] = useState(false);
  const clients = data.organisations.filter((o) => o.kind === "client" && o.status === "active");
  const link = result?.inviteToken ? `${window.location.origin}/invite/${result.inviteToken}` : null;

  return (
    <Sheet title="Invite a person" subtitle={link ? undefined : "They sign in with this Microsoft work email."} onClose={onClose}>
      {link ? (
        <div className="wa-section wa-ready" role="status">
          <span className="wa-ready__icon" aria-hidden="true"><CircleCheck size={26} /></span>
          <h3 className="wa-h3">Invitation ready for {email}</h3>
          <p className="wa-hint">
            {result?.emailStatus === "sent" ? "The email has been sent." : "No email was sent. Share this link with them yourself."}
          </p>
          <p className="wa-link">{link}</p>
          <div className="wa-actions">
            <button type="button" className="wa-button wa-button--primary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(link);
                  setCopied(true);
                } catch {
                  window.prompt("Invitation link", link);
                }
              }}>
              {copied ? "Copied" : "Copy link"}
            </button>
            <button type="button" className="wa-button" onClick={onClose}>Done</button>
          </div>
        </div>
      ) : (
        <form
          className="wa-form wa-section"
          onSubmit={async (event) => {
            event.preventDefault();
            const reply = await act("createInvitation", { email, role, departmentId: departmentId || null, clientOrganisationIds: clientIds }, "Invitation created.");
            if (reply.ok) setResult(reply);
          }}
        >
          <label className="wa-field">
            Work email
            <input className="wa-input" type="email" required data-autofocus autoComplete="off" maxLength={254} placeholder="name@company.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <fieldset className="wa-choices">
            <legend>Role</legend>
            <div className="wa-choices__grid">
              {ROLES.map((option) => (
                <label key={option.id} className="wa-choice wa-choice--tall">
                  <input type="radio" name="invite-role" checked={role === option.id} onChange={() => setRole(option.id)} />
                  <span>{option.label}<span className="wa-sub">{option.hint}</span></span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="wa-field">
            Department (optional)
            <select className="wa-input" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
              <option value="">Decide later</option>
              {data.departments.filter((d) => d.isActive).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
          {clients.length ? (
            <fieldset className="wa-choices">
              <legend>Client access (optional)</legend>
              <div className="wa-choices__grid">
                {clients.map((o) => (
                  <label key={o.id} className="wa-choice">
                    <input type="checkbox" checked={clientIds.includes(o.id)}
                      onChange={(e) => setClientIds(e.target.checked ? [...clientIds, o.id] : clientIds.filter((id) => id !== o.id))} />
                    <span>{o.name}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          <div className="wa-actions wa-actions--end">
            <button type="button" className="wa-button" onClick={onClose}>Cancel</button>
            <button type="submit" className="wa-button wa-button--primary" disabled={busy || !email.trim()}>
              {busy ? "Creating…" : "Create invitation"}
            </button>
          </div>
        </form>
      )}
    </Sheet>
  );
}
