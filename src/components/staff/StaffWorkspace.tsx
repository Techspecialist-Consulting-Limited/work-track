"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { DM_Sans } from "next/font/google";
import Link from "next/link";
import { CalendarDays, ChevronLeft, ChevronRight, CircleHelp, Clock3, Coffee, FileText, Inbox, Layers, List, Zap } from "lucide-react";
import { BrandLink } from "@/components/auth/BrandMark";
import { ask, notify } from "@/components/notify/store";
import { SupportPage, useSupportCounts } from "@/components/support/SupportCentre";
import { ProfileMenu } from "@/components/worklog/ProfileMenu";
import { dateKeyAfter } from "@/components/worklog/shared";
import {
  deleteWorkEntry,
  endBreak,
  getDatabaseSnapshot,
  getLoadState,
  getServerSnapshot,
  getSessionEmployeeId,
  getSessionIsConfigAdmin,
  reload,
  startBreak,
  subscribeToDatabase,
} from "@/lib/worklog/repository";
import { getDaySummary } from "@/lib/worklog/selectors";
import { dateKeyOf, formatDateLabel, formatMinutes } from "@/lib/worklog/time";
import { breakDeadline } from "@/lib/worklog/validation";
import type { WorkEntry } from "@/lib/worklog/types";
import { breakCountdown } from "@/lib/worklog/break-timer";
import { getZonedDateKey, WORKTRACK_SCHEDULE } from "@/lib/worktrack/schedule-config";
import { EntryTable } from "./EntryTable";
import { MyRecords } from "./MyRecords";
import { WorkForm } from "./WorkForm";
import "./staff.css";
import "./worklog.css";

const staffType = DM_Sans({ subsets: ["latin"], axes: ["opsz"], variable: "--font-staff", display: "swap" });

const PAGES = [
  { id: "log", label: "My Work Log", icon: FileText },
  { id: "records", label: "My Records", icon: CalendarDays },
  { id: "support", label: "Help & Support", icon: CircleHelp },
] as const;
type Page = (typeof PAGES)[number]["id"];

/** The page named after the # in the address, so Back and reload keep their place. */
const pageFromAddress = (): Page => PAGES.find((p) => `#${p.id}` === window.location.hash)?.id ?? "log";
const subscribeToAddress = (changed: () => void) => {
  window.addEventListener("hashchange", changed);
  window.addEventListener("popstate", changed);
  return () => {
    window.removeEventListener("hashchange", changed);
    window.removeEventListener("popstate", changed);
  };
};

/** One work-reporting screen for everyone, on every screen size. */
export function StaffWorkspace() {
  const db = useSyncExternalStore(subscribeToDatabase, getDatabaseSnapshot, getServerSnapshot);
  const loadState = useSyncExternalStore(subscribeToDatabase, getLoadState, () => "loading" as const);
  const employeeId = getSessionEmployeeId() ?? "";
  const employee = db.employees.find((e) => e.id === employeeId);

  const [now, setNow] = useState(() => new Date());
  const [chosenDate, setChosenDate] = useState<string | null>(null);
  const [editing, setEditing] = useState<WorkEntry | null>(null);
  const page = useSyncExternalStore(subscribeToAddress, pageFromAddress, (): Page => "log");
  const support = useSupportCounts();
  const showPage = useCallback((next: Page) => {
    if (pageFromAddress() !== next) {
      window.history.pushState(null, "", next === "log" ? window.location.pathname : `#${next}`);
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    }
    window.scrollTo(0, 0);
  }, []);
  const showSupport = useCallback(() => showPage("support"), [showPage]);
  const [busy, setBusy] = useState(false);
  const formArea = useRef<HTMLDivElement>(null);

  const todayKey = getZonedDateKey(now);
  const dateKey = chosenDate ?? todayKey;
  const summary = getDaySummary(db, employeeId, dateKey, now);
  const activeBreak = db.breaks.find((b) => b.employeeId === employeeId && b.endAt === null) ?? null;
  const loading = loadState !== "ready";

  useEffect(() => {
    const tick = window.setInterval(() => setNow(new Date()), 30_000);
    // Coming back to the page picks up what an administrator has changed.
    const refresh = () => {
      if (document.visibilityState === "visible") void reload();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(tick);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  useEffect(() => {
    if (loadState !== "failed") return;
    void ask({ title: "Your work log did not load", message: "Check your connection and try again.", confirm: "Try again", tone: "error" })
      .then((again) => { if (again) void reload(); });
  }, [loadState]);

  // A forgotten break closes at the end of the day or when its allowance runs out.
  useEffect(() => {
    if (!activeBreak) return;
    const check = async () => {
      if (Date.now() < breakDeadline(db.breaks, activeBreak).getTime()) return;
      const reply = await endBreak(activeBreak.id);
      if (reply.ok) notify("Break ended automatically: your allowance or the working day finished.", "info", "Break ended");
    };
    void check();
    const timer = window.setInterval(() => void check(), 30_000);
    return () => window.clearInterval(timer);
  }, [activeBreak, db.breaks]);

  const changeDate = (value: string) => {
    setChosenDate(value === todayKey ? null : value);
    setEditing(null);
  };

  function edit(entry: WorkEntry) {
    showPage("log");
    setChosenDate(dateKeyOf(entry.startAt) === todayKey ? null : dateKeyOf(entry.startAt));
    setEditing(entry);
    window.setTimeout(() => {
      const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      formArea.current?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "start" });
      formArea.current?.querySelector<HTMLElement>("textarea")?.focus({ preventScroll: true });
    }, 0);
  }

  async function run(action: () => Promise<{ ok: boolean; message?: string }>, done: string) {
    setBusy(true);
    const reply = await action();
    setBusy(false);
    if (reply.ok) notify(reply.message ?? done);
    else notify(reply.message ?? "That could not be saved.", "error");
  }

  const takeBreak = () => run(startBreak, "Break started.");

  const isToday = dateKey === todayKey;
  const count = summary.entries.length;
  const figures = [
    { label: "Time covered", value: formatMinutes(summary.coveredMinutes), tone: "violet", icon: Clock3 },
    { label: "Activity time", value: formatMinutes(summary.workMinutes), tone: "blue", icon: Layers },
    { label: "Break", value: formatMinutes(summary.breakMinutes), tone: "amber", icon: Coffee },
    { label: "Overtime", value: formatMinutes(summary.overtimeMinutes), tone: "coral", icon: Zap },
    { label: "Work entries", value: String(count), tone: "green", icon: List },
  ];

  return (
    <div className={`ws ${staffType.variable}`}>
      <header className="wl-bar">
        <BrandLink className="wl-brand" size={28} />
        <nav className="wl-nav" aria-label="Staff">
          {PAGES.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" className="wl-tab" aria-current={page === id ? "page" : undefined} onClick={() => showPage(id)}>
              <Icon size={18} aria-hidden="true" /> {label}
              {id === "support" && support.unread ? (
                <span className="wl-count">{support.unread}<span className="ws-sr"> unread {support.unread === 1 ? "reply" : "replies"}</span></span>
              ) : null}
            </button>
          ))}
          {/* Administrators only: the inbox holding everyone's requests. */}
          {!loading && getSessionIsConfigAdmin() ? (
            <Link href="/admin/support" className="wl-tab">
              <Inbox size={18} aria-hidden="true" /> Support inbox
              {support.inboxUnread ? <span className="wl-count">{support.inboxUnread}<span className="ws-sr"> unread</span></span> : null}
            </Link>
          ) : null}
        </nav>
        <div className="wl-account">
          <ProfileMenu
            name={employee?.name ?? "Your account"}
            role={employee ? [employee.role, employee.department].filter(Boolean).join(" · ") : "Staff"}
            avatarUrl={employee?.avatarUrl}
            jobTitle={employee?.role}
            editable
            large
          />
        </div>
      </header>

      {/* All three stay in place when hidden, so unfinished work and requests are kept. */}
      <main className="wl-main" hidden={page !== "log"}>
        <div className="wl-head">
          <div>
            <h1>My Work Log</h1>
            <p>
              {formatDateLabel(dateKey)}
              {!isToday ? <span className="wl-tag wl-tag--overtime" role="status">Past date</span> : null}
            </p>
          </div>
          <div className="wl-datenav">
            <button type="button" className="ws-icon wl-step" aria-label="Previous day" onClick={() => changeDate(dateKeyAfter(dateKey, -1))}>
              <ChevronLeft size={22} aria-hidden="true" />
            </button>
            <input className="ws-input" type="date" aria-label="Work date" value={dateKey} max={todayKey}
              onChange={(event) => event.target.value && event.target.value <= todayKey && changeDate(event.target.value)} />
            <button type="button" className="ws-icon wl-step" aria-label="Next day" disabled={isToday} onClick={() => changeDate(dateKeyAfter(dateKey, 1))}>
              <ChevronRight size={22} aria-hidden="true" />
            </button>
            <button type="button" className="wl-today" aria-pressed={isToday} onClick={() => changeDate(todayKey)}>Today</button>
            {activeBreak ? (
              <OnBreak startAt={activeBreak.startAt} busy={busy} onEnd={() => void run(() => endBreak(activeBreak.id), "Break ended.")} />
            ) : (
              <button type="button" className="wl-button wl-button--break" disabled={busy || loading || !isToday} onClick={() => void takeBreak()}>
                <Coffee size={17} aria-hidden="true" /> Take break
              </button>
            )}
          </div>
        </div>

        <dl className="wl-figures" aria-label="This day">
          {figures.map(({ label, value, tone, icon: Icon }) => (
            <div key={label} className="wl-figure" data-tone={tone}>
              <span aria-hidden="true"><Icon size={26} /></span>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <div className="wl-columns">
          <div ref={formArea} className="wl-column">
            <WorkForm
              key={editing?.id ?? "new"}
              db={db}
              employeeId={employeeId}
              dateKey={dateKey}
              now={now}
              loading={loading}
              editing={editing}
              onDone={(message) => { setEditing(null); notify(message); }}
              onCancel={() => setEditing(null)}
            />
          </div>
          <section className="wl-panel wl-column" aria-labelledby="day-heading">
            <div className="wl-panel__head">
              <span aria-hidden="true"><Layers size={22} /></span>
              <h2 id="day-heading">{isToday ? "Today’s Entries" : "Entries"}</h2>
              {!loading ? (
                <p>
                  {summary.overlapMinutes ? <span>{formatMinutes(summary.overlapMinutes)} overlap, counted once</span> : null}
                  {count} {count === 1 ? "entry" : "entries"}
                </p>
              ) : null}
            </div>
            <div className="wl-panel__body" tabIndex={0} role="region" aria-label="Entries for this day">
              {summary.classificationConflicts ? (
                <p className="ws-warning">Overlapping entries on this day record the same time as both normal and overtime. Check them if that was not intended.</p>
              ) : null}
              {loading ? (
                <p className="wl-empty" role="status">Loading your work…</p>
              ) : (
                <EntryTable db={db} entries={summary.entries} breaks={summary.breaks}
                  empty={isToday ? "Nothing recorded yet today. Choose a project or service to begin." : "Nothing was recorded on this day."}
                  onEdit={edit} onDelete={(entry) => void run(() => deleteWorkEntry(entry.id), "Entry deleted.")} />
              )}
            </div>
          </section>
        </div>
      </main>

      <main className="wl-main" hidden={page !== "records"}>
        <MyRecords db={db} employeeId={employeeId} todayKey={todayKey} loading={loading} onEdit={edit}
          onDelete={(entry) => void run(() => deleteWorkEntry(entry.id), "Entry deleted.")} />
      </main>

      <main className="wl-main" hidden={page !== "support"}>
        <SupportPage active={page === "support"} onOpen={showSupport} options={db.reporting ?? []} />
      </main>
    </div>
  );
}

/** The running break, where the Take break button was: time left, and the way to end it. */
function OnBreak({ startAt, busy, onEnd }: { startAt: string; busy: boolean; onEnd: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, []);
  const { exceeded, overSeconds, remainingSeconds } = breakCountdown(startAt, now, WORKTRACK_SCHEDULE.breakAllowanceMinutes);
  const seconds = exceeded ? overSeconds : remainingSeconds;
  const clock = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  return (
    <div className="wl-break" data-over={exceeded || undefined}>
      <Coffee size={17} aria-hidden="true" />
      <span role="status" aria-label={exceeded ? "Break time exceeded" : "On break"}>
        On break <strong>{clock}</strong> {exceeded ? "over" : "left"}
      </span>
      <button type="button" className="wl-button" disabled={busy} onClick={onEnd}>End break</button>
    </div>
  );
}
