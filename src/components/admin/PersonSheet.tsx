"use client";

import { useState } from "react";
import type { AdminDirectory, AdminPerson } from "@/lib/db/admin-directory";
import { WORKTRACK_ROLES, type WorkTrackRole } from "@/lib/auth/identity";
import { Avatar, Confirm, Sheet, StatusTag, type Act } from "./shared";

const ROLE_CHOICES: Record<WorkTrackRole, { label: string; hint: string }> = {
  staff: { label: "Staff", hint: "Records their own work." },
  hr: { label: "HR / Head of Operations", hint: "Sees everyone’s work and reports." },
  chairman: { label: "Chairman", hint: "Organisation-wide board and reports." },
};

/** Everything an administrator can change about one account. */
export function PersonSheet({ person, data, busy, act, onClose }: {
  person: AdminPerson;
  data: AdminDirectory;
  busy: boolean;
  act: Act;
  onClose: () => void;
}) {
  // What was just chosen, shown at once while the server saves it.
  const [pendingClient, setPendingClient] = useState<{ id: string; allowed: boolean } | null>(null);
  const [pendingDepartment, setPendingDepartment] = useState<string | null>(null);

  const clients = data.organisations.filter(
    (o) => o.kind === "client" && (o.status === "active" || person.clientIds.includes(o.id))
  );
  const departments = data.departments.filter((d) => d.isActive || d.id === person.departmentId);
  // The owner's account, seen by anyone else, is read only. The server enforces every rule here.
  const owned = person.isOwner && !data.viewerIsOwner;
  const ownClientsLocked = person.isSelf && !data.viewerIsOwner;
  const statusForOwnerOnly = person.administrator && !data.viewerIsOwner;
  const target = person.employeeId ? { employeeId: person.employeeId } : { membershipId: person.membershipId };
  const canTransfer = data.viewerIsOwner && !person.isSelf && person.isActive && Boolean(person.membershipId) && person.roles.length > 0;
  const statusSection = !(person.isSelf || owned);

  return (
    <Sheet
      size="large"
      title={person.name}
      mark={<Avatar name={person.name} />}
      subtitle={<span className="wa-tags"><span>{person.jobTitle}</span><StatusTag status={person.isActive ? "active" : "inactive"} /></span>}
      onClose={onClose}
    >
      {owned ? <p className="wa-section wa-hint">This is the owner’s account. Only the owner can change its access.</p> : null}

      <div className={person.employeeId ? "wa-columns" : undefined}>
        {person.employeeId ? (
          <div>
            <div className="wa-section">
              <label className="wa-field">
                Department
                <select className="wa-input" value={pendingDepartment ?? person.departmentId ?? ""} disabled={busy}
                  onChange={async (e) => {
                    setPendingDepartment(e.target.value);
                    await act("setPersonDepartment", { employeeId: person.employeeId, departmentId: e.target.value || null }, "Department saved.");
                    setPendingDepartment(null);
                  }}>
                  <option value="">No department</option>
                  {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
                {!person.departmentId && person.previousDepartment ? <span className="wa-hint">Previously typed: {person.previousDepartment}</span> : null}
              </label>
            </div>

            <div className="wa-section">
              <fieldset className="wa-choices">
                <legend>Client access</legend>
                <p className="wa-hint">Everyone can report internal work. Tick the clients this person can also report work for. Each change saves at once.</p>
                {ownClientsLocked && !owned ? <p className="wa-hint">You can’t change your own client access. Ask another administrator.</p> : null}
                {clients.length ? (
                  <div className="wa-choices__grid">
                    {clients.map((o) => (
                      <label key={o.id} className="wa-choice">
                        <input type="checkbox" checked={pendingClient?.id === o.id ? pendingClient.allowed : person.clientIds.includes(o.id)}
                          disabled={busy || owned || ownClientsLocked || (!person.clientIds.includes(o.id) && (o.status !== "active" || !person.isActive))}
                          onChange={async (e) => {
                            const allowed = e.target.checked;
                            setPendingClient({ id: o.id, allowed });
                            await act("setClientAccess", { employeeId: person.employeeId, organisationId: o.id, allowed },
                              allowed ? `Access to ${o.name} given.` : `Access to ${o.name} removed.`);
                            setPendingClient(null);
                          }} />
                        <span>{o.name}{o.status !== "active" ? ` (${o.status})` : ""}</span>
                      </label>
                    ))}
                  </div>
                ) : <p className="wa-hint">No active clients yet. Add one under Organisations.</p>}
              </fieldset>
            </div>
          </div>
        ) : null}

        <div className="wa-section">
          {person.membershipId ? (
            // Rebuilt whenever the saved access changes, so the boxes never show an old choice.
            <AccessForm key={`${person.roles.join()} ${person.administrator}`} person={person} viewerIsOwner={data.viewerIsOwner} busy={busy} change={act} />
          ) : (
            <>
              <h3 className="wa-h3">Access</h3>
              <p className="wa-hint">This person has never been able to sign in. Invite them by their work email to give access.</p>
            </>
          )}
        </div>
      </div>

      {canTransfer ? (
        <div className="wa-section wa-band">
          <div>
            <h3 className="wa-h3">Ownership</h3>
            <p className="wa-hint">The owner decides who is an administrator. Transfer it only to an account you have verified.</p>
          </div>
          <Confirm label="Transfer ownership" question={`Make ${person.name} the owner? Only they can give it back.`} confirmLabel="Transfer" danger disabled={busy}
            onConfirm={() => act("transferOwnership", { membershipId: person.membershipId, confirm: true }, "Ownership transferred.")} />
        </div>
      ) : null}

      {!statusSection ? null : statusForOwnerOnly ? (
        <div className="wa-section wa-band">
          <div>
            <h3 className="wa-h3">Account status</h3>
            <p className="wa-hint">Only the owner can deactivate, reactivate or remove an administrator.</p>
          </div>
        </div>
      ) : (
        <div className="wa-section wa-band">
          <div>
            <h3 className="wa-h3">Account status</h3>
            <p className="wa-hint">A deactivated account cannot sign in. Its records are kept.</p>
          </div>
          <div className="wa-actions">
            {person.isActive ? (
              <Confirm label="Deactivate account" question="They will be signed out of WorkTrack." confirmLabel="Deactivate" danger disabled={busy}
                onConfirm={() => act("setPersonActive", { ...target, isActive: false }, "Account deactivated.")} />
            ) : (
              <button type="button" className="wa-button wa-button--small" disabled={busy}
                onClick={() => act("setPersonActive", { ...target, isActive: true }, "Account reactivated.")}>Reactivate account</button>
            )}
            {person.canRemove ? (
              <Confirm label="Remove account" question="No records exist. This cannot be undone." confirmLabel="Remove" danger disabled={busy}
                onConfirm={async () => {
                  if ((await act("removeUnusedPerson", { employeeId: person.employeeId }, `${person.name} removed.`)).ok) onClose();
                }} />
            ) : null}
          </div>
        </div>
      )}
    </Sheet>
  );
}

function AccessForm({ person, viewerIsOwner, busy, change }: { person: AdminPerson; viewerIsOwner: boolean; busy: boolean; change: Act }) {
  const [roles, setRoles] = useState<WorkTrackRole[]>(person.roles);
  const [administrator, setAdministrator] = useState(person.administrator);
  const locked = person.isSelf || (person.isOwner && !viewerIsOwner) || !person.isActive || busy;
  const changed = administrator !== person.administrator || [...roles].sort().join() !== [...person.roles].sort().join();

  return (
    <form
      className="wa-form"
      onSubmit={(event) => {
        event.preventDefault();
        void change("setAccountAccess", { membershipId: person.membershipId, roles, administrator }, "Access saved.");
      }}
    >
      <fieldset className="wa-choices">
        <legend>Access</legend>
        {WORKTRACK_ROLES.map((role) => (
          <label key={role} className="wa-choice wa-choice--tall">
            <input type="checkbox" checked={roles.includes(role)} disabled={locked || (role === "staff" && !person.employeeId)}
              onChange={(e) => setRoles(e.target.checked ? [...roles, role] : roles.filter((r) => r !== role))} />
            <span>{ROLE_CHOICES[role].label}<span className="wa-sub">{ROLE_CHOICES[role].hint}</span></span>
          </label>
        ))}
        <label className="wa-choice wa-choice--tall">
          <input type="checkbox" checked={administrator} disabled={locked || !viewerIsOwner} onChange={(e) => setAdministrator(e.target.checked)} />
          <span>
            Administrator
            <span className="wa-sub">Manages organisations, departments, users and Help &amp; Support.{viewerIsOwner ? "" : " Only the owner can change this."}</span>
          </span>
        </label>
      </fieldset>
      {person.isSelf ? <p className="wa-hint">You can’t change your own access. Ask another administrator.</p> : null}
      {!person.isActive ? <p className="wa-hint">Reactivate this account to change its access.</p> : null}
      <div className="wa-actions">
        <button type="submit" className="wa-button wa-button--primary" disabled={locked || !changed || !roles.length}>Save access</button>
        {!roles.length ? <span className="wa-hint">Choose at least one role, or deactivate the account.</span> : null}
      </div>
    </form>
  );
}
