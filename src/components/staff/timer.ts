/**
 * The work timer. It only notes when someone pressed Start and Stop, to fill in the times of the
 * entry they are about to save; nothing is recorded until they save. Kept in this browser, so a
 * reload does not lose it.
 */
import { useSyncExternalStore } from "react";
import { dateKeyOf, formatTime } from "@/lib/worklog/time";

export interface Timer {
  startedAt: string;
  /** Set once stopped; the times then wait in the form until saved or replaced. */
  stoppedAt?: string;
}

const key = (employeeId: string) => `worktrack.timer.${employeeId}`;
const listeners = new Set<() => void>();
const parsed = new Map<string, { raw: string | null; timer: Timer | null }>();

function read(employeeId: string): Timer | null {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(key(employeeId));
  } catch {}
  const known = parsed.get(employeeId);
  if (known && known.raw === raw) return known.timer;
  let timer: Timer | null = null;
  try {
    const value = raw ? (JSON.parse(raw) as Timer) : null;
    if (value && !Number.isNaN(Date.parse(value.startedAt))) timer = value;
  } catch {}
  parsed.set(employeeId, { raw, timer });
  return timer;
}

function write(employeeId: string, timer: Timer | null) {
  try {
    if (timer) window.localStorage.setItem(key(employeeId), JSON.stringify(timer));
    else window.localStorage.removeItem(key(employeeId));
  } catch {}
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export const useTimer = (employeeId: string) => useSyncExternalStore(subscribe, () => read(employeeId), () => null);
export const startTimer = (employeeId: string) => write(employeeId, { startedAt: new Date().toISOString() });
export const clearTimer = (employeeId: string) => write(employeeId, null);

/** The start and end a timer's entry would have if it ended at the moment given. */
export const timerTimes = (startedAt: string, until: Date) => ({ start: formatTime(startedAt), end: formatTime(until.toISOString()) });

/** Stops a running timer. Returns why its time can't be used, or null when it can. */
export function stopTimer(employeeId: string): string | null {
  const timer = read(employeeId);
  if (!timer || timer.stoppedAt) return null;
  const stoppedAt = new Date().toISOString();
  if (dateKeyOf(timer.startedAt) !== dateKeyOf(stoppedAt)) {
    write(employeeId, null);
    return "The timer was started on an earlier day, so its time was not used. Set the exact time for each day instead.";
  }
  if (formatTime(timer.startedAt) === formatTime(stoppedAt)) {
    write(employeeId, null);
    return "The timer ran for less than a minute, so there is nothing to save.";
  }
  write(employeeId, { ...timer, stoppedAt });
  return null;
}
