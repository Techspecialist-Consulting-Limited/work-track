// The fixed ids that scripts/seed.mts gives everything it creates. Used to recognise demo
// data that reached a real database, so it is never reported as work. Nothing is deleted.
// Must stay in step with that script.
import { createHash } from "node:crypto";
import { buildSeedDatabase, SEED_EMPLOYEES } from "../worklog/seed";

function uuid(seed: string): string {
  const h = createHash("sha256").update(`worktrack-seed:${seed}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export interface DemoIds {
  employees: string[];
  tasks: string[];
  subtasks: string[];
  progressUpdates: string[];
  taskHistory: string[];
  subtaskHistory: string[];
  entries: string[];
  breaks: string[];
}

let cached: DemoIds | null = null;

export function demoIds(): DemoIds {
  if (cached) return cached;
  const data = buildSeedDatabase();
  cached = {
    employees: SEED_EMPLOYEES.map((e) => uuid(`emp:${e.id}`)),
    tasks: data.tasks.map((t) => uuid(`task:${t.id}`)),
    subtasks: data.subtasks.map((s) => uuid(`subtask:${s.id}`)),
    progressUpdates: data.progressUpdates.map((p) => uuid(`progress:${p.id}`)),
    taskHistory: data.statusHistory.filter((h) => !h.subtaskId).map((h) => uuid(`task-history:${h.id}`)),
    subtaskHistory: data.statusHistory.filter((h) => h.subtaskId).map((h) => uuid(`subtask-history:${h.id}`)),
    entries: data.entries.map((e) => uuid(`entry:${e.id}`)),
    breaks: data.breaks.map((b) => uuid(`break:${b.id}`)),
  };
  return cached;
}
