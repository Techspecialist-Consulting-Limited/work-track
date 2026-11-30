/**
 * The browser's copy of the work log. It is loaded from the server and replaced by the
 * server's answer after every change; the server decides what is allowed.
 */
import type { WorkLocation, WorkLogDatabase } from "./types";

type Listener = () => void;

const EMPTY_DB: WorkLogDatabase = {
  version: 2,
  employees: [],
  organisations: [],
  clientCategories: [],
  clientSubcategories: [],
  teams: [],
  employeeTeams: [],
  projects: [],
  categories: [],
  tasks: [],
  subtasks: [],
  taskCycles: [],
  progressUpdates: [],
  entries: [],
  breaks: [],
  attachments: [],
  statusHistory: [],
};

export type LoadState = "loading" | "ready" | "failed";

const listeners = new Set<Listener>();
let cache: WorkLogDatabase | null = null;
let loadState: LoadState = "loading";
let sessionEmployeeId: string | null = null;
let sessionUser: { name: string | null; email: string | null } | null = null;
let sessionRole: string | null = null;
let sessionIsConfigAdmin = false;
let loadPromise: Promise<void> | null = null;

interface StateResponse {
  db?: WorkLogDatabase;
  employeeId?: string | null;
  role?: string;
  isConfigAdmin?: boolean;
  user?: { name: string | null; email: string | null } | null;
}

export interface ActionReply {
  ok: boolean;
  message?: string;
}

function isDatabase(value: unknown): value is WorkLogDatabase {
  if (!value || typeof value !== "object") return false;
  const db = value as Partial<WorkLogDatabase>;
  return db.version === 2 && Array.isArray(db.employees) && Array.isArray(db.entries) && Array.isArray(db.breaks);
}

const notify = () => listeners.forEach((listener) => listener());

function emit(db: WorkLogDatabase) {
  cache = db;
  loadState = "ready";
  notify();
}

type Scope = "me" | "team";

/** Whose records the stored copy holds, once it has been loaded. */
let loadedScope: Scope | null = null;

function currentScope(): Scope {
  if (typeof window === "undefined") return "me";
  return window.location.pathname.startsWith("/executive") ? "team" : "me";
}

async function fetchState(): Promise<void> {
  const scope = currentScope();
  const res = await fetch(`/api/worklog/state?scope=${scope}`, { credentials: "same-origin", cache: "no-store" });
  if (!res.ok) throw new Error("Failed to load work log.");
  const data = (await res.json()) as StateResponse;
  if (!data.db || !isDatabase(data.db)) throw new Error("Invalid work log response.");
  sessionEmployeeId = data.employeeId ?? null;
  sessionUser = data.user ?? null;
  sessionRole = data.role ?? null;
  sessionIsConfigAdmin = Boolean(data.isConfigAdmin);
  loadedScope = scope;
  emit(data.db);
}

/** Reads the server's copy again, for example to pick up an administrator's changes. */
export function reload(): Promise<void> {
  loadPromise ??= fetchState()
    .catch(() => {
      if (!cache) {
        loadState = "failed";
        notify();
      }
    })
    .finally(() => {
      loadPromise = null;
    });
  return loadPromise;
}

export function subscribeToDatabase(listener: Listener): () => void {
  listeners.add(listener);
  if (!cache) void reload();
  return () => listeners.delete(listener);
}

export const getServerSnapshot = (): WorkLogDatabase => EMPTY_DB;

export function getDatabaseSnapshot(): WorkLogDatabase {
  if (typeof window !== "undefined" && !cache && loadState === "loading") void reload();
  return cache ?? EMPTY_DB;
}

export const getLoadState = (): LoadState => loadState;
export const getSessionEmployeeId = (): string | null => sessionEmployeeId;
export const getSessionUser = () => sessionUser;
export const getSessionRole = (): string | null => sessionRole;
export const getSessionIsConfigAdmin = (): boolean => sessionIsConfigAdmin;

async function send(action: string, payload: Record<string, unknown>): Promise<ActionReply> {
  const scope = currentScope();
  try {
    const res = await fetch("/api/worklog/action", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, payload, scope }),
    });
    const data = (await res.json()) as StateResponse & ActionReply;
    // The reply refreshes a copy already loaded for this scope. It carries no session details,
    // so it never stands in for the first load (a profile saved from the home page, say).
    if (data.db && isDatabase(data.db) && scope === loadedScope) emit(data.db);
    if (!res.ok || data.ok === false) {
      return { ok: false, message: data.message ?? "Could not save. Try again." };
    }
    return { ok: true, message: data.message };
  } catch {
    return { ok: false, message: "Could not reach the server. Check your connection and try again." };
  }
}

function newId(): string {
  // randomUUID is unavailable on plain-HTTP phone testing; the server then assigns the id.
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : "";
}

export interface EntryInput {
  /** Both are set for work recorded with the unified form; older entries keep their own classification. */
  organisationId?: string;
  serviceId?: string;
  description: string;
  startAt: string;
  endAt: string;
  workLocation: WorkLocation;
  workStatus?: import("./work-status").WorkStatus;
  evidenceLink?: string;
  isReportedOvertime?: boolean;
  /** Pending attachment ids from POST /api/worklog/attachments. */
  attachmentIds?: string[];
}

export const addWorkEntry = (input: EntryInput) => send("addEntry", { id: newId(), input });
export const editWorkEntry = (entryId: string, input: EntryInput) => send("editEntry", { entryId, input });
export const deleteWorkEntry = (entryId: string) => send("voidEntry", { entryId });
export const startBreak = () => send("startBreak", { id: newId() });
export const endBreak = (breakId: string) => send("endBreak", { breakId });

/** Saves the staff member's own profile (name/photo/job title). */
export const saveProfile = (input: { fullName?: string; avatarUrl?: string | null; jobTitle?: string }) => send("updateProfile", input);

/** Administrators: invite the chairman by email. */
export const inviteChairman = (email: string) => send("inviteChairman", { email });
