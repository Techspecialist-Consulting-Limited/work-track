"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Building2, CirclePlus, Home, MapPin, Pencil, Play, RotateCcw, Square } from "lucide-react";
import { WORKLOG_RULES } from "@/lib/worklog/config";
import { dateKeyOf, formatMinutes, formatTime } from "@/lib/worklog/time";
import { addWorkEntry, editWorkEntry, type EntryInput } from "@/lib/worklog/repository";
import type { WorkEntry, WorkLocation, WorkLogDatabase } from "@/lib/worklog/types";
import { WORK_STATUSES, WORK_STATUS_LABELS, type WorkStatus } from "@/lib/worklog/work-status";
import { EvidenceAttachments, isEvidenceImage, type EvidenceItem } from "@/components/worklog/EvidenceAttachments";
import { HELP_EVENT, type HelpDetail } from "@/components/support/SupportCentre";
import { SubmitCard } from "@/components/notify/SubmitCard";
import { notify } from "@/components/notify/store";
import {
  findOverlappingWorkEntriesForTimeInput,
  isValidTimeValue,
  makeWorkSlots,
  slotEndInstant,
  timeToMinutes,
  toLagosIso,
  type WorkSlot,
} from "@/components/worklog/shared";
import { ProjectServiceSelect, type Choice } from "./ProjectServiceSelect";
import { describeEntry } from "./labels";
import { clearTimer, startTimer, stopTimer, timerTimes, useTimer } from "./timer";

interface Props {
  db: WorkLogDatabase;
  employeeId: string;
  dateKey: string;
  now: Date;
  loading: boolean;
  /** The entry being corrected, or null for new work. */
  editing: WorkEntry | null;
  onDone: (message: string) => void;
  onCancel: () => void;
}

/** Asks the support page to open, ready for a missing project or service. */
function askForHelp(organisation?: string) {
  window.dispatchEvent(new CustomEvent<HelpDetail>(HELP_EVENT, { detail: { organisation } }));
}

const nextSlot = (slots: WorkSlot[], dateKey: string, now: Date) =>
  slots.find((s) => s.current && !s.recorded) ??
  slots.find((s) => !s.recorded && slotEndInstant(dateKey, s) > now.getTime()) ??
  slots.find((s) => !s.recorded) ??
  null;

/** "09–10" for a whole hour, otherwise the full times. */
const shortSlot = (slot: WorkSlot) =>
  slot.start.endsWith(":00") && slot.end.endsWith(":00") ? `${slot.start.slice(0, 2)}–${slot.end.slice(0, 2)}` : `${slot.start}–${slot.end}`;

export function WorkForm({ db, employeeId, dateKey: selectedDate, now, loading, editing, onDone, onCancel }: Props) {
  // The form is rebuilt for each entry being edited (see the key in the workspace).
  const [choice, setChoice] = useState<Choice | null>(
    editing?.serviceId && editing.organisationId ? { organisationId: editing.organisationId, serviceId: editing.serviceId } : null
  );
  const [description, setDescription] = useState(editing?.description ?? "");
  const [location, setLocation] = useState<WorkLocation>(editing?.workLocation ?? "office");
  // A chosen time belongs to the date it was chosen on.
  const [picked, setPicked] = useState<{ date: string; start: string; end: string } | null>(
    editing ? { date: dateKeyOf(editing.startAt), start: formatTime(editing.startAt), end: formatTime(editing.endAt) } : null
  );
  /** The "Other" button was pressed: any start and end can be typed. */
  const [other, setOther] = useState(false);
  // Nothing is chosen for the person: each entry's status is theirs to say.
  const [status, setStatus] = useState<WorkStatus | null>(editing?.workStatus ?? null);
  // A correction may also move an entry to another past date.
  const [movedTo, setMovedTo] = useState<string | null>(null);
  const dateKey = editing ? (movedTo ?? dateKeyOf(editing.startAt)) : selectedDate;
  const [overtime, setOvertime] = useState(editing?.isReportedOvertime ?? false);
  const [link, setLink] = useState(editing?.evidenceLink ?? "");
  const [showLink, setShowLink] = useState(Boolean(editing?.evidenceLink));
  const [files, setFiles] = useState<EvidenceItem[]>(() =>
    db.attachments
      .filter((row) => editing && row.entryId === editing.id)
      .map((row) => ({ key: row.id, id: row.id, fileName: row.fileName, mimeType: row.mimeType, sizeBytes: row.sizeBytes, status: "ready" as const, linked: true }))
  );
  const [errors, setErrors] = useState<{ choice?: string; description?: string; time?: string; status?: string }>({});
  /** The last step is showing: attachments, then save. */
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  /** The organisation last looked through in the list, to name in a request for help. */
  const browsed = useRef<string | undefined>(undefined);
  const id = useId();

  const options = db.reporting ?? [];
  const unified = !editing || editing.recordSource === "app";
  const mine = useMemo(() => db.entries.filter((e) => e.employeeId === employeeId), [db.entries, employeeId]);
  const slots = useMemo(() => makeWorkSlots(dateKey, mine, now), [dateKey, mine, now]);
  const suggested = nextSlot(slots, dateKey, now);
  // Until the person chooses, the next unrecorded hour is offered. A correction keeps its own times.
  const offered = suggested ? { start: suggested.start, end: suggested.end } : { start: "09:00", end: "10:00" };

  const today = dateKeyOf(now.toISOString());
  const timer = useTimer(employeeId);
  const timing = !editing && dateKey === today;
  const running = Boolean(timing && timer && !timer.stoppedAt);
  const timed = timing && timer?.stoppedAt && dateKeyOf(timer.startedAt) === dateKey
    ? { start: formatTime(timer.startedAt), end: formatTime(timer.stoppedAt) }
    : null;
  const chosenTime = picked && (editing || picked.date === dateKey) ? { start: picked.start, end: picked.end } : null;
  const time = chosenTime ?? timed ?? offered;
  /** While the timer runs and nothing else is chosen, the entry is the timer's. */
  const followsTimer = running && !chosenTime;
  const matching = slots.find((s) => s.start === time.start && s.end === time.end);
  // Times that are not one of the hours, such as the timer's, show in the boxes under "Other".
  const exact = !followsTimer && (other || !matching);

  const setTimes = (next: { start: string; end: string }) => {
    setPicked({ date: dateKey, ...next });
    // Choosing a time replaces what a stopped timer had filled in.
    if (timed) clearTimer(employeeId);
    setErrors((e) => ({ ...e, time: undefined }));
  };
  /** Once someone starts filling in the entry, the offered time stops moving. */
  const holdTime = () => {
    if (timer) return;
    setPicked((current) => (current?.date === dateKey ? current : { date: dateKey, ...offered }));
  };
  // The overlap check is the same however the time was set; a running timer is checked up to now.
  const entryTime = followsTimer ? timerTimes(timer!.startedAt, now) : time;
  const overlaps = findOverlappingWorkEntriesForTimeInput(mine, employeeId, dateKey, entryTime.start, entryTime.end, editing?.id);
  const recent = useMemo(
    () =>
      [...mine]
        .filter((e) => e.serviceId && e.organisationId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .reduce<Choice[]>((list, e) => (list.some((c) => c.serviceId === e.serviceId) ? list : [...list, { organisationId: e.organisationId!, serviceId: e.serviceId! }]), []),
    [mine]
  );

  const organisation = options.find((o) => o.id === choice?.organisationId);
  const service = organisation?.services.find((s) => s.id === choice?.serviceId);
  const kept = editing && choice?.serviceId === editing.serviceId;
  /** An entry whose service has since been withdrawn: its words can change, its time cannot. */
  const withdrawn = Boolean(unified && kept && !service && !loading);
  const chosen = service
    ? { service: service.name, organisation: organisation!.name, isInternal: organisation!.isInternal }
    : kept && editing?.serviceName
      ? { service: editing.serviceName, organisation: editing.organisationName ?? "", isInternal: Boolean(editing.isInternal) }
      : null;
  const older = editing && !unified ? describeEntry(db, editing) : null;

  // Uploads that never became part of a saved entry are removed when the form goes away.
  const pending = useRef<EvidenceItem[]>([]);
  useEffect(() => {
    pending.current = files;
  }, [files]);
  useEffect(
    () => () => {
      for (const item of pending.current) {
        if (item.id && !item.linked) void fetch(`/api/worklog/attachments/${item.id}`, { method: "DELETE", keepalive: true }).catch(() => {});
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
    },
    []
  );

  async function upload(added: File[]) {
    for (const file of added) {
      const key = `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`;
      const item: EvidenceItem = {
        key, id: null, fileName: file.name, mimeType: file.type || "application/octet-stream", sizeBytes: file.size, status: "uploading",
        previewUrl: isEvidenceImage({ fileName: file.name, mimeType: file.type }) ? URL.createObjectURL(file) : undefined,
      };
      setFiles((list) => [...list, item]);
      const update = (change: Partial<EvidenceItem>) => setFiles((list) => list.map((row) => (row.key === key ? { ...row, ...change } : row)));
      try {
        const body = new FormData();
        body.append("file", file);
        const response = await fetch("/api/worklog/attachments", { method: "POST", body });
        const data = (await response.json().catch(() => null)) as { ok?: boolean; message?: string; attachment?: { id: string } } | null;
        if (data?.ok && data.attachment) update({ id: data.attachment.id, status: "ready" });
        else update({ status: "error", error: data?.message ?? "Upload failed." });
      } catch {
        update({ status: "error", error: "Upload failed. Check your connection." });
      }
    }
  }

  async function remove(key: string) {
    const item = files.find((row) => row.key === key);
    if (!item) return;
    if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    setFiles((list) => list.filter((row) => row.key !== key));
    if (item.id) await fetch(`/api/worklog/attachments/${item.id}`, { method: "DELETE" }).catch(() => {});
  }

  function reset() {
    setChoice(null);
    setDescription("");
    setPicked(null);
    setOther(false);
    setStatus(null);
    setOvertime(false);
    setLink("");
    setShowLink(false);
    setFiles([]);
    pending.current = [];
    setErrors({});
    setReviewing(false);
  }

  /** Empties the form, removing files uploaded for it that were never saved. */
  function clear() {
    for (const item of files) {
      if (item.id && !item.linked) void fetch(`/api/worklog/attachments/${item.id}`, { method: "DELETE" }).catch(() => {});
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    }
    reset();
    setLocation("office");
    if (timed) clearTimer(employeeId);
  }

  function toggleTimer() {
    if (running) {
      const problem = stopTimer(employeeId);
      if (problem) notify(problem, "warning", "Timer stopped");
      setPicked(null);
    } else {
      setPicked(null);
      setOther(false);
      startTimer(employeeId);
    }
  }

  /** Checks the form, then asks about attachments before anything is saved. */
  function review() {
    const found: typeof errors = {};
    if (unified && !choice) found.choice = "Choose a project or service.";
    // An older record that never had a description is not required to gain one.
    if (!description.trim() && (unified || Boolean(editing?.description.trim()))) found.description = "Describe the work you did.";
    if (!followsTimer) {
      if (!isValidTimeValue(time.start) || !isValidTimeValue(time.end)) found.time = "Enter a start and end time.";
      else if (timeToMinutes(time.end) <= timeToMinutes(time.start)) found.time = "The end must be after the start.";
    }
    // An entry saved before it had a status, such as a copied one, is not forced to gain one.
    if (unified && !status && !(editing && !editing.workStatus)) found.status = "Choose a work status.";
    setErrors(found);
    if (Object.keys(found).length) {
      window.requestAnimationFrame(() => form.current?.querySelector<HTMLElement>("[data-invalid]")?.focus());
      return;
    }
    // Saving while the timer runs stops it, and uses its time.
    if (followsTimer) {
      const problem = stopTimer(employeeId);
      if (problem) return notify(problem, "warning", "Timer stopped");
    }
    setReviewing(true);
  }

  async function save() {
    if (lock.current) return;
    // An untouched time keeps its exact stored value.
    const unchanged = editing && time.start === formatTime(editing.startAt) && time.end === formatTime(editing.endAt) && dateKey === dateKeyOf(editing.startAt);
    const input: EntryInput = {
      ...(unified && choice ? choice : {}),
      description,
      startAt: unchanged ? editing.startAt : toLagosIso(dateKey, time.start),
      endAt: unchanged ? editing.endAt : toLagosIso(dateKey, time.end),
      workLocation: location,
      workStatus: unified ? (status ?? undefined) : undefined,
      evidenceLink: link.trim() || undefined,
      isReportedOvertime: overtime,
      attachmentIds: files.filter((f) => f.id && !f.linked && f.status === "ready").map((f) => f.id!),
    };
    lock.current = true;
    setSaving(true);
    const reply = editing ? await editWorkEntry(editing.id, input) : await addWorkEntry(input);
    lock.current = false;
    setSaving(false);
    if (!reply.ok) {
      setReviewing(false);
      return notify(reply.message ?? "That could not be saved.", "error");
    }
    if (timed) clearTimer(employeeId);
    reset();
    onDone(editing ? "Entry updated." : "Work saved.");
  }

  const minutes = isValidTimeValue(time.start) && isValidTimeValue(time.end) ? timeToMinutes(time.end) - timeToMinutes(time.start) : 0;
  const length = minutes > 0 ? formatMinutes(minutes) : "—";
  const PlaceIcon = location === "office" ? Building2 : location === "home" ? Home : MapPin;
  const required = <span className="wl-req" aria-hidden="true">*</span>;
  const attachments = files.length + (link.trim() ? 1 : 0);

  return (
    <form
      ref={form}
      className="wl-panel wl-form"
      aria-labelledby={`${id}-title`}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        review();
      }}
    >
      <div className="wl-panel__head">
        <span aria-hidden="true"><Pencil size={20} /></span>
        <h2 id={`${id}-title`}>{editing ? "Edit Entry" : "Record Work"}</h2>
      </div>

      <div className="wl-panel__body">
        {older ? (
          <div className="ws-readonly">
            <span className="wl-label">Recorded as</span>
            <strong>{older.title}</strong>
            {older.context ? <small>{older.context}</small> : null}
            <small>An older record keeps its original classification.</small>
          </div>
        ) : (
          <div className="wl-work">
            <ProjectServiceSelect
              options={options}
              recent={recent}
              value={choice}
              chosen={chosen}
              loading={loading}
              invalid={Boolean(errors.choice)}
              describedBy={errors.choice ? `${id}-choice` : undefined}
              onBrowse={(organisationId) => (browsed.current = organisationId)}
              onChange={(next) => {
                setChoice(next);
                holdTime();
                setErrors((e) => ({ ...e, choice: undefined }));
              }}
            />
            <p className="wl-help">
              Can’t find it?{" "}
              <button type="button" className="ws-link"
                onClick={() => askForHelp(options.find((o) => o.id === (browsed.current ?? choice?.organisationId))?.name)}>
                Help &amp; Support
              </button>
            </p>
            {errors.choice ? <p id={`${id}-choice`} className="ws-error">{errors.choice}</p> : null}
            {withdrawn ? <p className="ws-warning">This is no longer available for new work. You can correct the description, but not the date or time.</p> : null}
          </div>
        )}

        <div className="wl-describe">
          <label className="wl-label" htmlFor={`${id}-description`}>Description of work done {unified ? required : null}</label>
          <textarea
            id={`${id}-description`}
            className="ws-input wl-textarea"
            value={description}
            maxLength={Math.max(WORKLOG_RULES.descriptionMaxLength, editing?.description.length ?? 0)}
            placeholder="Describe what you worked on and the outcome."
            required={unified}
            aria-invalid={Boolean(errors.description) || undefined}
            data-invalid={errors.description ? true : undefined}
            aria-describedby={errors.description ? `${id}-description-error` : undefined}
            onChange={(event) => {
              setDescription(event.target.value);
              holdTime();
              if (errors.description) setErrors((e) => ({ ...e, description: undefined }));
            }}
          />
          <div className="wl-counter">
            {errors.description ? <p id={`${id}-description-error`} className="ws-error">{errors.description}</p> : <span />}
            <span>{description.length.toLocaleString("en-GB")}/{WORKLOG_RULES.descriptionMaxLength.toLocaleString("en-GB")}</span>
          </div>
        </div>

        <fieldset className="wl-timing" disabled={withdrawn}>
          <legend className="ws-sr">Time</legend>
          <div className="wl-timing__head">
            <span className="wl-label" aria-hidden="true">Time {required}</span>
            <label className="wl-check">
              <input type="checkbox" checked={overtime} onChange={(e) => setOvertime(e.target.checked)} />
              <span>Overtime<span className="ws-sr">: count all of this as overtime</span></span>
            </label>
            {timing ? (
              <button type="button" className="wl-timer" data-running={running || undefined} onClick={toggleTimer}>
                {running ? <Square size={14} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
                {running ? <>Stop timer <Elapsed since={timer!.startedAt} /></> : "Start timer"}
              </button>
            ) : null}
          </div>
          <div className="wl-slots" role="group" aria-label="Hourly time slots">
            {slots.map((slot) => {
              const selected = !followsTimer && !exact && slot.start === time.start && slot.end === time.end;
              return (
                <button key={slot.key} type="button" className="wl-slot" aria-pressed={selected}
                  data-recorded={slot.recorded || undefined}
                  aria-label={`${slot.start}–${slot.end}${slot.recorded ? " (has work)" : ""}`}
                  title={slot.recorded ? "Already has work recorded" : undefined}
                  onClick={() => { setOther(false); setTimes({ start: slot.start, end: slot.end }); setOvertime(false); }}>
                  {shortSlot(slot)}
                </button>
              );
            })}
            <button type="button" className="wl-slot" aria-pressed={exact} aria-label="Other time"
              onClick={() => { setOther(true); setTimes({ start: time.start, end: time.end }); }}>
              Other
            </button>
          </div>
          {exact ? (
            <div className="wl-exact">
              {editing ? (
                <label>Date<input className="ws-input" type="date" value={dateKey} max={today} onChange={(e) => e.target.value && setMovedTo(e.target.value)} /></label>
              ) : null}
              <label>Start<input className="ws-input" type="time" required value={time.start} data-invalid={errors.time ? true : undefined}
                onChange={(e) => { setOther(true); setTimes({ ...time, start: e.target.value }); }} /></label>
              <label>End<input className="ws-input" type="time" required value={time.end} onChange={(e) => { setOther(true); setTimes({ ...time, end: e.target.value }); }} /></label>
            </div>
          ) : editing ? (
            <label className="wl-exact">Date<input className="ws-input" type="date" value={dateKey} max={today} onChange={(e) => e.target.value && setMovedTo(e.target.value)} /></label>
          ) : null}
          {errors.time ? <p className="ws-error" role="alert">{errors.time}</p> : null}
          {overlaps.length ? (
            <p className="wl-overlap" role="status">
              Overlaps {overlaps.length === 1 ? `${describeEntry(db, overlaps[0]).title} (${formatTime(overlaps[0].startAt)}–${formatTime(overlaps[0].endAt)})` : `${overlaps.length} entries`}.
              You can still save.
            </p>
          ) : null}
        </fieldset>

        <div className="wl-pair">
          {unified ? (
            <div>
              <label className="wl-label" htmlFor={`${id}-status`}>Work status {required}</label>
              <select id={`${id}-status`} className="ws-input wl-status-select" data-status={status ?? undefined} required value={status ?? ""}
                aria-invalid={Boolean(errors.status) || undefined} data-invalid={errors.status ? true : undefined}
                aria-describedby={errors.status ? `${id}-status-error` : undefined}
                onChange={(e) => { setStatus((e.target.value || null) as WorkStatus | null); setErrors((x) => ({ ...x, status: undefined })); }}>
                <option value="" disabled={Boolean(editing?.workStatus)}>Select status</option>
                {WORK_STATUSES.map((value) => <option key={value} value={value}>{WORK_STATUS_LABELS[value]}</option>)}
              </select>
              {errors.status ? <p id={`${id}-status-error`} className="ws-error" role="alert">{errors.status}</p> : null}
            </div>
          ) : null}
          <div>
            <label className="wl-label" htmlFor={`${id}-location`}>Location {required}</label>
            <span className="wl-place">
              <PlaceIcon size={18} aria-hidden="true" />
              <select id={`${id}-location`} className="ws-input" value={location} onChange={(e) => setLocation(e.target.value as WorkLocation)}>
                <option value="office">Office</option>
                <option value="home">Home</option>
                {editing?.workLocation === "unknown" ? <option value="unknown">Not recorded</option> : null}
              </select>
            </span>
          </div>
        </div>
      </div>

      <div className="wl-actions">
        <button type="submit" className="wl-button wl-button--primary">
          <CirclePlus size={20} aria-hidden="true" />
          {editing ? "Save Changes" : "Save Work Entry"}
        </button>
        {editing ? (
          <button type="button" className="wl-button" onClick={onCancel}>Cancel</button>
        ) : (
          <button type="button" className="wl-button" onClick={clear} disabled={saving}>
            <RotateCcw size={17} aria-hidden="true" /> Clear
          </button>
        )}
      </div>

      {reviewing ? (
        <SubmitCard
          title={attachments ? "Ready to save?" : "Add an attachment?"}
          summary={<>{older?.title ?? chosen?.service}, {time.start} – {time.end} ({length}){status ? `, ${WORK_STATUS_LABELS[status]}` : ""}.</>}
          confirm={attachments ? "Save entry" : "Save without attachment"}
          busy={saving}
          waiting={files.some((f) => f.status === "uploading")}
          onBack={() => setReviewing(false)}
          onConfirm={() => void save()}
        >
          <EvidenceAttachments items={files} onFiles={(added) => void upload(added)} onRemove={(key) => void remove(key)}
            onInvalid={(message) => notify(message, "error")} onAddLink={() => setShowLink(!showLink)} linkActive={showLink} />
          {showLink ? (
            <input className="ws-input" type="url" aria-label="Evidence link" placeholder="https://" value={link} onChange={(e) => setLink(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />
          ) : null}
        </SubmitCard>
      ) : null}
    </form>
  );
}

/** Hours, minutes and seconds since the timer started. */
function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, []);
  const total = Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  return <span className="wl-timer__clock">{two(Math.floor(total / 3600))}:{two(Math.floor(total / 60) % 60)}:{two(total % 60)}</span>;
}
