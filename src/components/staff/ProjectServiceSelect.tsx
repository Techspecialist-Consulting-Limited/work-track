"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { organisationTagName } from "@/lib/reporting/contributions";
import type { ReportingOrganisation } from "@/lib/worklog/types";

export interface Choice {
  organisationId: string;
  serviceId: string;
}

export interface ChosenLabel {
  service: string;
  organisation: string;
  isInternal: boolean;
}

interface Props {
  options: ReportingOrganisation[];
  /** Recently used pairs, newest first. Ones no longer available are ignored. */
  recent: Choice[];
  value: Choice | null;
  /** How to show the value, including when it is no longer one of the options. */
  chosen: ChosenLabel | null;
  loading: boolean;
  invalid?: boolean;
  describedBy?: string;
  onChange: (choice: Choice) => void;
  /** The client the person last looked at or chose from. */
  onBrowse: (organisationId: string) => void;
}

const RECENT = "recent";
type Organisation = ReportingOrganisation;
type Service = Organisation["services"][number];

/**
 * One field for what the work was for. The clients are down the left; choosing one shows its
 * projects and services, and choosing one of those records both. Searching looks across all.
 */
export function ProjectServiceSelect({ options, recent, value, chosen, loading, invalid, describedBy, onChange, onBrowse }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [at, setAt] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const labelId = useId();
  const panelId = useId();

  const term = query.trim().toLocaleLowerCase();
  const recentChoices = useMemo(
    () =>
      recent
        .flatMap((choice) => {
          const organisation = options.find((o) => o.id === choice.organisationId);
          const service = organisation?.services.find((s) => s.id === choice.serviceId);
          return organisation && service ? [{ organisation, service }] : [];
        })
        .slice(0, 5),
    [recent, options]
  );
  const current = options.find((o) => o.id === at);

  /** What the right-hand list holds: a client's work, recent work, or everything that matches. */
  const groups: { heading: string; items: { organisation: Organisation; service: Service }[] }[] = term
    ? options
        .map((organisation) => ({
          heading: organisationTagName(organisation.name),
          items: organisation.services
            .filter((s) => `${organisation.name} ${s.name}`.toLocaleLowerCase().includes(term))
            .map((service) => ({ organisation, service })),
        }))
        .filter((group) => group.items.length)
    : at === RECENT
      ? [{ heading: "", items: recentChoices }]
      : current
        ? [{ heading: "", items: current.services.map((service) => ({ organisation: current, service })) }]
        : [];

  function show() {
    setAt(value?.organisationId ?? (recentChoices.length ? RECENT : (options[0]?.id ?? "")));
    setQuery("");
    setOpen(true);
  }
  function close(returnFocus = true) {
    setOpen(false);
    if (returnFocus) trigger.current?.focus();
  }
  function look(id: string) {
    setAt(id);
    if (id !== RECENT) onBrowse(id);
  }
  function choose(choice: Choice) {
    onBrowse(choice.organisationId);
    onChange(choice);
    close();
  }

  useEffect(() => {
    if (!open) return;
    search.current?.focus();
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  const column = (name: "client" | "service") => [...(root.current?.querySelectorAll<HTMLElement>(`[data-col="${name}"]`) ?? [])];

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    const target = event.target as HTMLElement;
    const go = (element: HTMLElement | undefined) => {
      if (!element) return;
      event.preventDefault();
      element.focus();
    };
    if (target === search.current) {
      if (event.key === "ArrowDown") go(term ? column("service")[0] : (column("client").find((c) => c.ariaPressed === "true") ?? column("client")[0]));
      return;
    }
    const kind = target.dataset.col as "client" | "service" | undefined;
    if (!kind) return;
    const rows = column(kind);
    const index = rows.indexOf(target);
    if (event.key === "ArrowDown") return go(rows[index + 1]);
    if (event.key === "ArrowUp") return go(rows[index - 1] ?? search.current ?? undefined);
    if (event.key === "Home") return go(rows[0]);
    if (event.key === "End") return go(rows[rows.length - 1]);
    if (event.key === "ArrowRight" && kind === "client") return go(column("service")[0]);
    if (event.key === "ArrowLeft" && kind === "service") return go(column("client").find((c) => c.ariaPressed === "true"));
  }

  const clients = [
    ...(recentChoices.length ? [{ id: RECENT, name: "Recent" }] : []),
    ...options.map((o) => ({ id: o.id, name: organisationTagName(o.name) })),
  ];

  return (
    <div
      className="ws-select"
      ref={root}
      onBlur={(event) => {
        // Tabbing out closes the list.
        if (open && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false);
      }}
    >
      <span className="wl-label" id={labelId}>Project / Service <span className="wl-req" aria-hidden="true">*</span></span>
      <button
        ref={trigger}
        type="button"
        className="ws-select__trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-labelledby={`${labelId} ${panelId}-value`}
        aria-describedby={describedBy}
        data-invalid={invalid || undefined}
        onClick={() => (open ? close() : show())}
      >
        <span id={`${panelId}-value`}>
          {chosen ? (
            <>
              <small>{organisationTagName(chosen.organisation)}</small>
              <strong>{chosen.service}</strong>
            </>
          ) : (
            <span className="ws-select__placeholder">Select project or service</span>
          )}
        </span>
        <ChevronDown size={18} aria-hidden="true" />
      </button>

      {open ? (
        <>
          <div className="ws-select__shade" aria-hidden="true" onClick={() => close()} />
          <div className="ws-select__panel" id={panelId} role="dialog" aria-label="Select project or service" onKeyDown={onKeyDown}>
            <div className="ws-select__search">
              <Search size={16} aria-hidden="true" />
              <input
                ref={search}
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search"
                aria-label="Search clients, projects or services"
                autoComplete="off"
              />
              <button type="button" className="ws-icon" aria-label="Close the list" onClick={() => close()}>
                <X size={16} aria-hidden="true" />
              </button>
            </div>

            {loading ? (
              <p className="ws-select__empty" role="status">Loading your projects and services…</p>
            ) : !options.length ? (
              <p className="ws-select__empty">No projects or services are set up for you yet.</p>
            ) : (
              <div className="ws-select__columns" data-searching={Boolean(term) || undefined}>
                {!term ? (
                  <div className="ws-select__clients" role="group" aria-label="Clients">
                    {clients.map((client) => (
                      <button key={client.id} type="button" data-col="client" className="ws-client" aria-pressed={at === client.id}
                        onFocus={() => look(client.id)} onClick={() => look(client.id)}>
                        {client.name}
                      </button>
                    ))}
                  </div>
                ) : null}
                <div className="ws-select__services" role="group" aria-label="Projects and services">
                  {groups.map((group) => (
                    <div key={group.heading || at}>
                      {group.heading ? <p className="ws-select__heading">{group.heading}</p> : null}
                      {group.items.map(({ organisation, service }) => {
                        const selected = value?.serviceId === service.id;
                        return (
                          <button key={service.id} type="button" data-col="service" className="ws-option" aria-current={selected || undefined}
                            onClick={() => choose({ organisationId: organisation.id, serviceId: service.id })}>
                            <span>
                              {service.name}
                              {at === RECENT && !term ? <small>{organisationTagName(organisation.name)}</small> : null}
                            </span>
                            {service.serviceType === "project" ? <em>Project</em> : null}
                            {selected ? <Check size={16} aria-hidden="true" /> : null}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                  {term && !groups.length ? <p className="ws-select__empty" role="status">Nothing matches “{query.trim()}”.</p> : null}
                  {!term && current && !current.services.length ? <p className="ws-select__empty">No projects or services yet.</p> : null}
                </div>
              </div>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}
