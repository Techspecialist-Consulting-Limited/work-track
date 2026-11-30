"use client";

import { useState } from "react";
import { MailPlus } from "lucide-react";
import type { AdminDirectory, AdminInvitation, AdminPerson } from "@/lib/db/admin-directory";
import type { WorkTrackRole } from "@/lib/auth/identity";
import { PersonSheet } from "./PersonSheet";
import { InviteSheet } from "./InviteSheet";
import { Avatar, Confirm, Feedback, OrgTag, PageHeader, SearchBox, Segments, StatusTag, useDirectory, type Act } from "./shared";

export const ROLE_LABELS: Record<WorkTrackRole, string> = { staff: "Staff", hr: "HR", chairman: "Chairman" };

const FILTERS = {
  active: { label: "Active", test: (p: AdminPerson) => p.isActive },
  inactive: { label: "Inactive", test: (p: AdminPerson) => !p.isActive },
  undepartmented: { label: "Without a department", test: (p: AdminPerson) => p.isActive && Boolean(p.employeeId) && !p.departmentId },
  administrators: { label: "Administrators", test: (p: AdminPerson) => p.isActive && p.administrator },
  everyone: { label: "Everyone", test: () => true },
};

/** How many client tags a row shows before counting the rest. */
const SHOWN = 3;

export function UsersView() {
  const { data, loadError, busy, act, reload } = useDirectory();
  const [tab, setTab] = useState<"people" | "invitations">("people");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<keyof typeof FILTERS>("active");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);

  const departmentName = (id: string | null) => data?.departments.find((d) => d.id === id)?.name;
  const clientName = (id: string) => data?.organisations.find((o) => o.id === id)?.name ?? "";
  const term = search.trim().toLowerCase();
  const people = (data?.people ?? []).filter(
    (p) => FILTERS[filter].test(p) && (!term || `${p.name} ${p.jobTitle} ${departmentName(p.departmentId) ?? ""}`.toLowerCase().includes(term))
  );
  const opened = data?.people.find((p) => p.key === openKey) ?? null;
  const close = () => {
    // The window gives focus back to what opened it. A row can be redrawn while its window is open
    // (for example after reactivating); then that is gone, so the person's row is found again.
    const key = openKey;
    if (key) window.requestAnimationFrame(() => {
      if (document.activeElement === document.body) document.querySelector<HTMLElement>(`[data-person="${key}"]`)?.focus();
    });
    setOpenKey(null);
    setInviting(false);
  };

  return (
    <>
      <PageHeader title="Users" lead="Who can sign in, what they can do, and which clients they can report work for.">
        <button type="button" className="wa-button wa-button--primary" onClick={() => setInviting(true)} disabled={!data}>
          <MailPlus size={16} aria-hidden="true" /> Invite person
        </button>
      </PageHeader>
      <Feedback loading={!data} loadError={loadError} onRetry={reload} />

      {data && !data.hasOwner ? (
        <p className="wa-alert">No owner is assigned yet, so administrator rights cannot be changed.</p>
      ) : null}

      {data ? (
        <>
          <div className="wa-toolbar">
            <Segments label="People or invitations" value={tab} onChange={setTab}
              options={[{ id: "people", label: "People", count: data.people.filter((p) => p.isActive).length }, { id: "invitations", label: "Invitations", count: data.invitations.length }]} />
            {tab === "people" ? (
              <>
                <SearchBox label="Search people" placeholder="Search by name, job title or department" value={search} onChange={setSearch} />
                <select className="wa-input wa-filter" aria-label="Show" value={filter} onChange={(e) => setFilter(e.target.value as keyof typeof FILTERS)}>
                  {Object.entries(FILTERS).map(([id, f]) => <option key={id} value={id}>{f.label}</option>)}
                </select>
              </>
            ) : null}
          </div>

          {tab === "people" ? (
            people.length ? (
              <div className="wa-panel">
                <table className="wa-table wa-people">
                  <thead>
                    <tr>
                      <th scope="col">Name</th>
                      <th scope="col">Department</th>
                      <th scope="col">Access</th>
                      <th scope="col">Clients</th>
                      <th scope="col">Status</th>
                      <th scope="col"><span className="wa-sr">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {people.map((p) => (
                      <tr key={p.key} className="wa-click" onClick={() => setOpenKey(p.key)}>
                        <th scope="row">
                          <span className="wa-who">
                            <Avatar name={p.name} />
                            <span>
                              <button type="button" className="wa-person" data-person={p.key} onClick={(event) => { event.stopPropagation(); setOpenKey(p.key); }}>
                                {p.name}{p.isSelf ? " (you)" : ""}
                              </button>
                              <span className="wa-sub">{p.jobTitle}</span>
                            </span>
                          </span>
                        </th>
                        <td data-label="Department" data-empty={!p.employeeId}>
                          {departmentName(p.departmentId) ?? (p.employeeId ? <span className="wa-sub">No department</span> : null)}
                        </td>
                        <td data-label="Access">
                          <span className="wa-tags">
                            {p.roles.map((role) => <span key={role} className="wa-tag">{ROLE_LABELS[role]}</span>)}
                            {p.isOwner ? <span className="wa-tag wa-tag--solid">Owner</span> : p.administrator ? <span className="wa-tag wa-tag--solid">Administrator</span> : null}
                            {!p.membershipId ? <span className="wa-sub">No sign-in</span> : null}
                          </span>
                        </td>
                        <td data-label="Clients" data-empty={!p.clientIds.length}>
                          {p.clientIds.length ? (
                            <span className="wa-tags" title={p.clientIds.map(clientName).join(", ")}>
                              {p.clientIds.slice(0, SHOWN).map((id) => <OrgTag key={id} id={id} name={clientName(id)} />)}
                              {p.clientIds.length > SHOWN ? <span className="wa-sub">+{p.clientIds.length - SHOWN} more</span> : null}
                            </span>
                          ) : null}
                        </td>
                        <td data-label="Status"><StatusTag status={p.isActive ? "active" : "inactive"} /></td>
                        <td className="wa-end">
                          <button type="button" className="wa-button wa-button--small" aria-label={`Manage ${p.name}`}
                            onClick={(event) => { event.stopPropagation(); setOpenKey(p.key); }}>Manage</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="wa-empty">No one matches. Try another name or choose “Everyone”.</p>
            )
          ) : (
            <Invitations data={data} busy={busy} act={act} />
          )}
        </>
      ) : null}

      {data && opened ? <PersonSheet key={opened.key} person={opened} data={data} busy={busy} act={act} onClose={close} /> : null}
      {data && inviting ? <InviteSheet data={data} busy={busy} act={act} onClose={close} /> : null}
    </>
  );
}

const INVITATION_TONE = { pending: "inactive", accepted: "active", expired: "archived", revoked: "danger" } as const;
const day = (iso: string) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" }).format(new Date(iso));

function Invitations({ data, busy, act }: { data: AdminDirectory; busy: boolean; act: Act }) {
  const [copied, setCopied] = useState<string | null>(null);
  if (!data.invitations.length) return <p className="wa-empty">No invitations yet. Use “Invite person” to send the first one.</p>;

  async function copy(invite: AdminInvitation) {
    try {
      await navigator.clipboard.writeText(invite.link!);
      setCopied(invite.id);
    } catch {
      window.prompt("Invitation link", invite.link!);
    }
  }

  return (
    <div className="wa-panel">
      <table className="wa-table wa-invitations">
        <thead>
          <tr>
            <th scope="col">Invited</th>
            <th scope="col">Role</th>
            <th scope="col">Department and clients</th>
            <th scope="col">Status</th>
            <th scope="col"><span className="wa-sr">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {data.invitations.map((invite) => {
            const department = data.departments.find((d) => d.id === invite.departmentId)?.name;
            const waiting = invite.status === "pending";
            return (
              <tr key={invite.id}>
                <th scope="row">
                  <span className="wa-name">{invite.email}</span>
                  <span className="wa-sub">
                    {waiting && invite.expiresAt ? `Expires ${day(invite.expiresAt)}` : `Created ${day(invite.createdAt)}`}
                    {waiting && invite.emailStatus ? `. Email ${invite.emailStatus === "skipped" ? "not sent" : invite.emailStatus}` : ""}
                    {waiting && invite.emailLastError ? `: ${invite.emailLastError}` : ""}
                  </span>
                </th>
                <td data-label="Role">{ROLE_LABELS[invite.role as WorkTrackRole] ?? invite.role}</td>
                <td data-label="Department and clients" data-empty={!department && !invite.clientIds.length}>
                  {department ? <span className="wa-block">{department}</span> : null}
                  <span className="wa-tags">
                    {invite.clientIds.map((id) => <OrgTag key={id} id={id} name={data.organisations.find((o) => o.id === id)?.name ?? ""} />)}
                  </span>
                </td>
                <td data-label="Status">
                  <span className={`wa-tag wa-tag--${INVITATION_TONE[invite.status]}`}>{invite.status[0].toUpperCase() + invite.status.slice(1)}</span>
                </td>
                <td className="wa-end">
                  {/* Chairman invitations are issued from the management board and have no link. */}
                  {waiting && invite.role !== "chairman" ? (
                    <div className="wa-actions wa-actions--end">
                      {invite.link ? (
                        <button type="button" className="wa-button wa-button--small" onClick={() => void copy(invite)}>{copied === invite.id ? "Copied" : "Copy link"}</button>
                      ) : null}
                      {invite.emailStatus === "failed" || invite.emailStatus === "skipped" ? (
                        <button type="button" className="wa-button wa-button--small wa-button--quiet" disabled={busy} onClick={() => act("retryInvitationEmail", { invitationId: invite.id }, "Email tried again.")}>Retry email</button>
                      ) : null}
                      <button type="button" className="wa-button wa-button--small wa-button--quiet" disabled={busy} onClick={() => act("resendInvitation", { invitationId: invite.id }, "New link made. Older links no longer work.")}>Resend</button>
                      <Confirm label="Revoke" question="Stop this link working?" confirmLabel="Revoke" danger quiet disabled={busy}
                        onConfirm={() => act("revokeInvitation", { invitationId: invite.id }, "Invitation revoked.")} />
                    </div>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
