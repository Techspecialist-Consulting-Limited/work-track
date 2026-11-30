"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import type { AdminOrganisation } from "@/lib/db/admin-directory";
import type { ServiceType, Status } from "@/lib/admin/rules";
import { Confirm, Feedback, NameForm, OrgMark, PageHeader, plural, SearchBox, Segments, Sheet, StatusTag, useDirectory, type Act } from "./shared";

const kindLabel = (o: AdminOrganisation) => (o.isInternal ? "Internal" : o.kind === "client" ? "Client" : "Employer");
const TYPE_LABELS: Record<ServiceType, string> = { project: "Project", service: "Service" };
const current = (o: AdminOrganisation) => o.services.filter((s) => s.status !== "archived");
const whoReports = (o: AdminOrganisation) =>
  o.isInternal ? "Everyone" : o.kind === "client" ? plural(o.peopleWithAccess, "person", "people") : "Not offered";

export function OrganisationsView() {
  const { data, loadError, busy, act, reload } = useDirectory();
  const [show, setShow] = useState<Status>("active");
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const all = data?.organisations ?? [];
  const term = search.trim().toLocaleLowerCase();
  // A search looks through organisation names and the names of their projects and services.
  const found = all.filter((o) => !term || [o.name, ...o.services.map((s) => s.name)].some((text) => text.toLocaleLowerCase().includes(term)));
  const listed = found.filter((o) => o.status === show);
  const opened = all.find((o) => o.id === openId) ?? null;
  const count = (status: Status) => found.filter((o) => o.status === status).length;

  return (
    <>
      <PageHeader title="Organisations" lead="TechSpecialist and its clients, with the projects and services people report work against.">
        <button type="button" className="wa-button wa-button--primary" onClick={() => setCreating(true)} disabled={!data}>
          <Plus size={16} aria-hidden="true" /> Add client
        </button>
      </PageHeader>
      <Feedback loading={!data} loadError={loadError} onRetry={reload} />
      {data && !all.some((o) => o.isInternal) ? (
        <p className="wa-alert">No organisation is marked as TechSpecialist yet. The data transition sets this.</p>
      ) : null}

      {data ? (
        <>
          <div className="wa-toolbar">
            <SearchBox label="Search organisations" placeholder="Search organisation, project or service" value={search} onChange={setSearch} />
            <Segments label="Show organisations" value={show} onChange={setShow}
              options={[{ id: "active", label: "Active", count: count("active") }, { id: "inactive", label: "Inactive", count: count("inactive") }, { id: "archived", label: "Archived", count: count("archived") }]} />
          </div>
          {listed.length ? (
            <div className="wa-panel">
              <table className="wa-table wa-organisations">
                <thead>
                  <tr>
                    <th scope="col">Organisation</th>
                    <th scope="col">Projects and services</th>
                    <th scope="col">Who can report</th>
                    <th scope="col">Status</th>
                    <th scope="col"><span className="wa-sr">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {listed.map((o) => {
                    const services = current(o);
                    return (
                      <tr key={o.id} className="wa-click" onClick={() => setOpenId(o.id)}>
                        <th scope="row">
                          <span className="wa-who">
                            <OrgMark id={o.id} name={o.name} />
                            <span>
                              <span className="wa-name">{o.name}</span>
                              <span className="wa-sub">{kindLabel(o)}</span>
                            </span>
                          </span>
                        </th>
                        <td data-label="Projects and services">
                          {services.length ? (
                            <>
                              <span className="wa-strong">{plural(services.length, "project or service", "projects and services")}</span>
                              <span className="wa-sub">
                                {services.slice(0, 2).map((s) => s.name).join(", ")}{services.length > 2 ? ` +${services.length - 2} more` : ""}
                              </span>
                            </>
                          ) : <span className="wa-tag wa-tag--inactive">None added yet</span>}
                        </td>
                        <td data-label="Who can report">{whoReports(o)}</td>
                        <td data-label="Status"><StatusTag status={o.status} /></td>
                        <td className="wa-end">
                          <button type="button" className="wa-button wa-button--small" aria-label={`Manage ${o.name}`}
                            onClick={(event) => { event.stopPropagation(); setOpenId(o.id); }}>Manage</button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="wa-empty">{term ? "No organisation matches that search here." : show === "active" ? "No active organisations." : `Nothing is ${show}.`}</p>
          )}
        </>
      ) : null}

      {creating ? (
        <Sheet title="Add a client" onClose={() => setCreating(false)}>
          <NameForm
            submitLabel="Add client"
            busy={busy}
            onCancel={() => setCreating(false)}
            onSubmit={async (values) => {
              const reply = await act("createClientOrganisation", values, `${values.name.trim()} added.`);
              if (reply.ok) {
                setCreating(false);
                setOpenId(reply.id ?? null);
              }
            }}
          />
        </Sheet>
      ) : null}
      {opened ? <OrganisationWindow key={opened.id} organisation={opened} busy={busy} act={act} onClose={() => setOpenId(null)} /> : null}
    </>
  );
}

/** One organisation: what it is, its projects and services, and whether it takes new work. */
function OrganisationWindow({ organisation, busy, act, onClose }: { organisation: AdminOrganisation; busy: boolean; act: Act; onClose: () => void }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [type, setType] = useState<ServiceType>("service");
  const [showArchived, setShowArchived] = useState(false);
  const archivedServices = organisation.services.filter((s) => s.status === "archived").length;
  const services = organisation.services.filter((s) => showArchived || s.status !== "archived");
  const isArchived = organisation.status === "archived";
  const setStatus = (status: Status, done: string) => act("setOrganisationStatus", { organisationId: organisation.id, status }, done);

  return (
    <Sheet
      size="large"
      title={organisation.name}
      mark={<OrgMark id={organisation.id} name={organisation.name} />}
      subtitle={<span className="wa-tags"><span className="wa-tag">{kindLabel(organisation)}</span><StatusTag status={organisation.status} /></span>}
      onClose={onClose}
      footer={editing ? undefined : (
        <>
          <div className="wa-actions">
            {organisation.isInternal ? null : isArchived ? (
              <button type="button" className="wa-button wa-button--small" disabled={busy} onClick={() => setStatus("inactive", "Restored as inactive.")}>Restore</button>
            ) : (
              <>
                {organisation.status === "active" ? (
                  <Confirm label="Deactivate" question="Stop new work for this client?" confirmLabel="Deactivate" disabled={busy}
                    onConfirm={() => setStatus("inactive", `${organisation.name} deactivated.`)} />
                ) : (
                  <button type="button" className="wa-button wa-button--small" disabled={busy} onClick={() => setStatus("active", `${organisation.name} activated.`)}>Activate</button>
                )}
                <Confirm label="Archive" question="Hide this client? Past work is kept." confirmLabel="Archive" disabled={busy}
                  onConfirm={() => setStatus("archived", `${organisation.name} archived.`)} />
              </>
            )}
          </div>
          <button type="button" className="wa-button" onClick={() => setEditing(true)} disabled={busy}>Edit details</button>
        </>
      )}
    >
      {editing ? (
        <NameForm
          initialName={organisation.name}
          initialDescription={organisation.description ?? ""}
          submitLabel="Save changes"
          busy={busy}
          hint="A new name also shows on past work. Use this to correct a name."
          onCancel={() => setEditing(false)}
          onSubmit={async (values) => {
            if ((await act("updateOrganisation", { organisationId: organisation.id, ...values }, "Organisation saved.")).ok) setEditing(false);
          }}
        />
      ) : (
        <>
          <div className="wa-section wa-about">
            {organisation.description ? <p>{organisation.description}</p> : null}
            <p className="wa-hint">
              {organisation.isInternal
                ? "Everyone can report internal work."
                : organisation.kind === "client"
                  ? `${plural(organisation.peopleWithAccess, "person", "people")} can report work for this client. Change this under Users.`
                  : "This employer is not offered when reporting work."}
            </p>
          </div>

          <div className="wa-section">
            <h3 className="wa-h3">Projects and services</h3>
            {isArchived ? (
              <p className="wa-hint">Restore this organisation to add to it.</p>
            ) : (
              <form
                className="wa-addline"
                onSubmit={async (event) => {
                  event.preventDefault();
                  const reply = await act("createService", { organisationId: organisation.id, name, serviceType: type }, `${name.trim()} added.`);
                  if (reply.ok) setName("");
                }}
              >
                <label className="wa-field">
                  Name
                  <input className="wa-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. IT Support" maxLength={80} />
                </label>
                <label className="wa-field">
                  Type
                  <select className="wa-input" value={type} onChange={(e) => setType(e.target.value as ServiceType)}>
                    <option value="service">Service</option>
                    <option value="project">Project</option>
                  </select>
                </label>
                <button type="submit" className="wa-button wa-button--primary" disabled={busy || name.trim().length < 2}>Add</button>
              </form>
            )}

            {services.length ? (
              <ul className="wa-rows">
                {services.map((s) => <ServiceRow key={s.id} service={s} busy={busy} act={act} />)}
              </ul>
            ) : (
              <p className="wa-empty">Nothing here yet. People need at least one project or service to report work for this organisation.</p>
            )}
            {archivedServices ? (
              <label className="wa-check wa-check--inline">
                <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
                Show {plural(archivedServices, "archived item")}
              </label>
            ) : null}
          </div>
        </>
      )}
    </Sheet>
  );
}

function ServiceRow({ service, busy, act }: { service: AdminOrganisation["services"][number]; busy: boolean; act: Act }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(service.name);
  const [type, setType] = useState<ServiceType>(service.serviceType);
  const setStatus = (status: Status, done: string) => act("setServiceStatus", { serviceId: service.id, status }, done);

  if (editing) {
    return (
      <li className="wa-row wa-row--editing">
        <form
          className="wa-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if ((await act("updateService", { serviceId: service.id, name, serviceType: type }, "Saved.")).ok) setEditing(false);
          }}
        >
          <div className="wa-addline">
            <label className="wa-field">
              Name
              <input className="wa-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus />
            </label>
            <label className="wa-field">
              Type
              <select className="wa-input" value={type} onChange={(e) => setType(e.target.value as ServiceType)}>
                <option value="service">Service</option>
                <option value="project">Project</option>
              </select>
            </label>
            <button type="submit" className="wa-button wa-button--primary" disabled={busy || name.trim().length < 2}>Save</button>
          </div>
          <p className="wa-hint">A new name also shows on past work. To replace this with something different, archive it and add a new one.</p>
          <div className="wa-actions">
            <button type="button" className="wa-button wa-button--small" onClick={() => { setEditing(false); setName(service.name); setType(service.serviceType); }}>Cancel</button>
          </div>
        </form>
      </li>
    );
  }

  return (
    <li className="wa-row" data-off={service.status !== "active" || undefined}>
      <div>
        <span className="wa-name">{service.name}</span>
      </div>
      <span className={`wa-type wa-type--${service.serviceType}`}>{TYPE_LABELS[service.serviceType]}</span>
      {service.status !== "active" ? <StatusTag status={service.status} /> : null}
      <div className="wa-actions wa-row__actions">
        {service.status === "archived" ? (
          <button type="button" className="wa-button wa-button--small" disabled={busy} onClick={() => setStatus("active", `${service.name} restored.`)}>Restore</button>
        ) : (
          <>
            <button type="button" className="wa-button wa-button--small wa-button--quiet" disabled={busy} onClick={() => setEditing(true)} aria-label={`Edit ${service.name}`}>Edit</button>
            <button type="button" className="wa-button wa-button--small wa-button--quiet" disabled={busy}
              onClick={() => service.status === "active" ? setStatus("inactive", `${service.name} deactivated.`) : setStatus("active", `${service.name} activated.`)}>
              {service.status === "active" ? "Deactivate" : "Activate"}
            </button>
            <Confirm label="Archive" quiet question="Past work is kept." confirmLabel="Archive" disabled={busy}
              onConfirm={() => setStatus("archived", `${service.name} archived.`)} />
          </>
        )}
      </div>
    </li>
  );
}
