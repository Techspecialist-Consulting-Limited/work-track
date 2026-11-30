"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, Search } from "lucide-react";

export interface Option {
  id: string;
  label: string;
  /** A heading the option sits under, such as its organisation. */
  group?: string;
  note?: string;
}

/** Several choices from one list, with a search. Nothing chosen means everything. */
export function MultiSelect({ label, all, options, chosen, onChange }: {
  label: string;
  /** How the empty choice reads, for example "All employees". */
  all: string;
  options: Option[];
  chosen: string[];
  onChange: (chosen: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [place, setPlace] = useState<{ left: number; width: number }>({ left: 0, width: 272 });
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    search.current?.focus();
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  const term = query.trim().toLocaleLowerCase();
  const shown = options.filter((o) => !term || `${o.label} ${o.group ?? ""}`.toLocaleLowerCase().includes(term));
  const only = chosen.length === 1 ? options.find((o) => o.id === chosen[0]) : undefined;
  const summary = !chosen.length ? all : only ? [only.group, only.label].filter(Boolean).join(": ") : `${chosen.length} chosen`;
  /** The list is as wide as it needs, and moved inwards when it would leave the screen. */
  function show() {
    const field = root.current!.getBoundingClientRect();
    const screen = document.documentElement.clientWidth;
    const width = Math.min(Math.max(field.width, 272), screen - 24);
    const left = Math.max(12 - field.left, Math.min(0, screen - 12 - width - field.left));
    setPlace({ left, width });
    setQuery("");
    setOpen(true);
  }
  const toggle = (value: string) => onChange(chosen.includes(value) ? chosen.filter((c) => c !== value) : [...chosen, value]);

  return (
    <div
      className="ex-multi"
      ref={root}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
      onBlur={(event) => {
        if (open && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false);
      }}
    >
      <span id={`${id}-label`}>{label}</span>
      <button ref={trigger} type="button" className="ex-input ex-multi__trigger" aria-haspopup="dialog" aria-expanded={open}
        aria-labelledby={`${id}-label ${id}-value`} onClick={() => (open ? setOpen(false) : show())}>
        <span id={`${id}-value`}>{summary}</span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      {open ? (
        <div className="ex-multi__panel" role="dialog" aria-label={label} style={place}>
          <div className="ex-multi__search">
            <Search size={15} aria-hidden="true" />
            <input ref={search} type="text" value={query} onChange={(e) => setQuery(e.target.value)} aria-label={`Search ${label.toLowerCase()}`} placeholder="Search" />
          </div>
          <ul>
            {shown.map((option, index) => (
              <li key={option.id}>
                {option.group && option.group !== shown[index - 1]?.group ? <p>{option.group}</p> : null}
                <label>
                  <input type="checkbox" checked={chosen.includes(option.id)} onChange={() => toggle(option.id)} />
                  <span>{option.label}</span>
                  {option.note ? <small>{option.note}</small> : null}
                </label>
              </li>
            ))}
            {!shown.length ? <li className="ex-multi__none">Nothing matches.</li> : null}
          </ul>
          <div className="ex-multi__foot">
            <button type="button" className="ex-link" onClick={() => onChange([])} disabled={!chosen.length}>Clear</button>
            <button type="button" className="ex-button ex-button--small" onClick={() => { setOpen(false); trigger.current?.focus(); }}>Done</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
