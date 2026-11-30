"use client";

import { useState } from "react";
import { Plus, UserRoundPlus } from "lucide-react";
import type { AdminDepartment, AdminPerson } from "@/lib/db/admin-directory";
import { Avatar, Confirm, Feedback, NameForm, PageHeader, plural, Sheet, StatusTag, useDirectory, type Act } from "./shared";

const UNASSIGNED = "unassigned";
const people = (n: number) => plural(n, "person", "people");
/** How many faces a row shows before counting the rest. */
const SHOWN = 5;

export function DepartmentsView() {
  const { data, loadError, busy, act, reload } = useDirectory();
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const departments = data?.departments ?? [];
  const staff = (data?.people ?? []).filter((p) => p.employeeId && p.isActive);
  const unassigned = staff.filter((p) => !p.departmentId);
  const opened = departments.find((d) => d.id === openId) ?? null;

  return (
    <>
      <PageHeader title="Departments" lead="Where people sit in TechSpecialist. A department never limits what work someone can report.">
        <button type="button" className="wa-button wa-button--primary" onClick={() => setCreating(true)} disabled={!data}>
          <Plus size={16} aria-hidden="true" /> Add department
        </button>
      </PageHeader>
      <Feedback loading={!data} loadError={loadError} onRetry={reload} />

      {data && unassigned.length ? (
        <div className="wa-notice">
          <span className="wa-notice__icon" aria-hidden="true"><UserRoundPlus size={18} /></span>
          <p><strong>{people(unassigned.length)}</strong> {unassigned.length === 1 ? "has" : "have"} no department.</p>
          <button type="button" className="wa-button wa-button--small" onClick={() => setOpenId(UNASSIGNED)}>Assign people</button>
        </div>
      ) : null}

      {data ? (
        departments.length ? (
          <div className="wa-panel">
            <table className="wa-table wa-departments">
              <thead>
                <tr>
                  <th scope="col">Department</th>
                  <th scope="col">People</th>
                  <th scope="col">Status</th>
                  <th scope="col"><span className="wa-sr">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {departments.map((d) => {
                  const members = staff.filter((p) => p.departmentId === d.id);
                  return (
                    <tr key={d.id} className="wa-click" onClick={() => setOpenId(d.id)}>
                      <th scope="row">
                        <span className="wa-name">{d.name}</span>
                        {d.description ? <span className="wa-sub wa-clip">{d.description}</span> : null}
                      </th>
                      <td data-label="People">
                        <span className="wa-faces">
                          {members.slice(0, SHOWN).map((p) => <span key={p.key} title={p.name}><Avatar name={p.name} /></span>)}
                          <span className="wa-faces__count">{members.length ? people(members.length) : "No one yet"}</span>
                        </span>
                      </td>
                      <td data-label="Status"><StatusTag status={d.isActive ? "active" : "inactive"} /></td>
                      <td className="wa-end">
                        <button type="button" className="wa-button wa-button--small" aria-label={`Manage ${d.name}`}
                          onClick={(event) => { event.stopPropagation(); setOpenId(d.id); }}>Manage</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="wa-empty">No departments yet. Add the first one, then assign people to it.</p>
        )
      ) : null}

      {creating ? (
        <Sheet title="Add a department" onClose={() => setCreating(false)}>
          <NameForm
            submitLabel="Add department"
            busy={busy}
            onCancel={() => setCreating(false)}
            onSubmit={async (values) => {
              const reply = await act("createDepartment", values, `${values.name.trim()} added.`);
              if (reply.ok) {
                setCreating(false);
                setOpenId(reply.id ?? null);
              }
            }}
          />
        </Sheet>
      ) : null}
      {opened ? <Members key={opened.id} department={opened} staff={staff} departments={departments} busy={busy} act={act} onClose={() => setOpenId(null)} /> : null}
      {openId === UNASSIGNED ? <Unassigned people={unassigned} departments={departments} busy={busy} act={act} onClose={() => setOpenId(null)} /> : null}
    </>
  );
}

function Members({ department, staff, departments, busy, act, onClose }: {
  department: AdminDepartment;
  staff: AdminPerson[];
  departments: AdminDepartment[];
  busy: boolean;
  act: Act;
  onClose: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState("");
  const members = staff.filter((p) => p.departmentId === department.id);
  const others = staff.filter((p) => p.departmentId !== department.id);
  const nameOf = (id: string | null) => departments.find((d) => d.id === id)?.name;

  return (
    <Sheet
      size="large"
      title={department.name}
      subtitle={<span className="wa-tags"><StatusTag status={department.isActive ? "active" : "inactive"} /><span>{people(members.length)}</span></span>}
      onClose={onClose}
      footer={editing ? undefined : (
        <>
          <div className="wa-actions">
            {department.isActive ? (
              <Confirm label="Deactivate" question="Stop new assignments? Members stay." confirmLabel="Deactivate" disabled={busy}
                onConfirm={() => act("setDepartmentActive", { departmentId: department.id, isActive: false }, `${department.name} deactivated.`)} />
            ) : (
              <button type="button" className="wa-button wa-button--small" disabled={busy}
                onClick={() => act("setDepartmentActive", { departmentId: department.id, isActive: true }, `${department.name} activated.`)}>Activate</button>
            )}
          </div>
          <button type="button" className="wa-button" disabled={busy} onClick={() => setEditing(true)}>Edit details</button>
        </>
      )}
    >
      {editing ? (
        <NameForm
          initialName={department.name}
          initialDescription={department.description ?? ""}
          submitLabel="Save changes"
          busy={busy}
          onCancel={() => setEditing(false)}
          onSubmit={async (values) => {
            if ((await act("updateDepartment", { departmentId: department.id, ...values }, "Department saved.")).ok) setEditing(false);
          }}
        />
      ) : (
        <>
          {department.description ? <div className="wa-section wa-about"><p>{department.description}</p></div> : null}
          <div className="wa-section">
            <h3 className="wa-h3">People</h3>
            {department.isActive ? (
              <form
                className="wa-addline wa-addline--one"
                onSubmit={async (event) => {
                  event.preventDefault();
                  const person = others.find((p) => p.employeeId === adding);
                  const reply = await act("setPersonDepartment", { employeeId: adding, departmentId: department.id }, `${person?.name} added.`);
                  if (reply.ok) setAdding("");
                }}
              >
                <label className="wa-field">
                  Add a person
                  <select className="wa-input" value={adding} onChange={(e) => setAdding(e.target.value)}>
                    <option value="">Choose a person…</option>
                    {others.map((p) => (
                      <option key={p.key} value={p.employeeId!}>
                        {p.name}{nameOf(p.departmentId) ? ` (moves from ${nameOf(p.departmentId)})` : ""}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="submit" className="wa-button wa-button--primary" disabled={busy || !adding}>Add</button>
              </form>
            ) : null}
            {members.length ? (
              <ul className="wa-rows">
                {members.map((p) => (
                  <li key={p.key} className="wa-row">
                    <Avatar name={p.name} />
                    <div>
                      <span className="wa-name">{p.name}</span>
                      <span className="wa-sub">{p.jobTitle}</span>
                    </div>
                    <button type="button" className="wa-button wa-button--small wa-button--quiet" disabled={busy} aria-label={`Remove ${p.name} from ${department.name}`}
                      onClick={() => act("setPersonDepartment", { employeeId: p.employeeId, departmentId: null }, `${p.name} removed.`)}>Remove</button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="wa-empty">No one is in this department yet.</p>
            )}
          </div>
        </>
      )}
    </Sheet>
  );
}

function Unassigned({ people: list, departments, busy, act, onClose }: {
  people: AdminPerson[];
  departments: AdminDepartment[];
  busy: boolean;
  act: Act;
  onClose: () => void;
}) {
  const open = departments.filter((d) => d.isActive);
  return (
    <Sheet size="large" title="No department" subtitle={open.length ? "Choose a department for each person." : "Add a department first, then assign people to it."} onClose={onClose}>
      <div className="wa-section">
        {list.length ? (
          <ul className="wa-rows">
            {list.map((p) => (
              <li key={p.key} className="wa-row">
                <Avatar name={p.name} />
                <div>
                  <span className="wa-name">{p.name}</span>
                  <span className="wa-sub">{p.jobTitle}{p.previousDepartment ? `. Previously typed: ${p.previousDepartment}` : ""}</span>
                </div>
                <select className="wa-input wa-assign" aria-label={`Department for ${p.name}`} value="" disabled={busy || !open.length}
                  onChange={(e) => act("setPersonDepartment", { employeeId: p.employeeId, departmentId: e.target.value }, `${p.name} assigned.`)}>
                  <option value="" disabled>Assign to…</option>
                  {open.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </li>
            ))}
          </ul>
        ) : (
          <p className="wa-empty">Everyone has a department.</p>
        )}
      </div>
    </Sheet>
  );
}
