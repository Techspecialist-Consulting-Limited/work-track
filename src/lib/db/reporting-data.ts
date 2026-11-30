/**
 * Reads what management reporting is made from. Read only. Demo data and removed (voided)
 * records are left out; people who have left stay, with their genuine records. Each table is
 * read on its own, so attachments or history can never multiply a work record.
 */
import "server-only";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, ne, notInArray } from "drizzle-orm";
import { db } from "./index";
import {
  clientCategories,
  clientSubcategories,
  departments,
  employees,
  memberships,
  organisations,
  organisationServices,
  subtaskStatusHistory,
  taskProgressUpdates,
  tasks,
  taskStatusHistory,
  taskSubtasks,
  timeEntries,
  timeEntryAttachments,
} from "./schema";
import { demoIds } from "@/lib/reporting/demo-ids";
import type { ReportData, ReportNote, ReportRecord, ReportViewer } from "@/lib/reporting/types";
import { shiftDate } from "@/lib/reporting/analysis";
import { getZonedDateKey, zonedDateTimeToDate } from "@/lib/worktrack/schedule-config";
import { TASK_STATUS_LABELS } from "@/lib/worklog/config";

type Connection = typeof db;

const startOfDay = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return zonedDateTimeToDate(y, m, d, 0, 0);
};

/** Long id lists are read in slices, within the database's parameter limit. */
async function inSlices<T>(ids: string[], read: (slice: string[]) => Promise<T[]>): Promise<T[]> {
  const rows: T[] = [];
  for (let i = 0; i < ids.length; i += 5000) rows.push(...(await read(ids.slice(i, i + 5000))));
  return rows;
}

/** The name a person was given when the earlier application removed their account. */
const isAnonymised = (name: string, code: string | null) => name === "Deleted employee" || Boolean(code?.startsWith("deleted-"));
export const formerEmployeeName = (id: string) => `Former Employee — Reference ${id.replaceAll("-", "").slice(0, 6).toUpperCase()}`;

export async function loadReportData(
  options: { from: string; to: string; employeeId?: string; viewer: ReportViewer; now?: Date },
  conn: Connection = db
): Promise<ReportData> {
  const now = options.now ?? new Date();
  const demo = demoIds();
  const demoEntry = new Set([...demo.entries, ...demo.breaks]);
  const demoTask = new Set(demo.tasks);
  const demoPerson = new Set(demo.employees);
  const employeeRows = await conn.select().from(employees);

  const timeRows = (
    await conn
      .select()
      .from(timeEntries)
      .where(and(
        isNull(timeEntries.voidedAt),
        ne(timeEntries.recordSource, "demo"),
        gte(timeEntries.startAt, startOfDay(options.from)),
        lt(timeEntries.startAt, startOfDay(shiftDate(options.to, 1))),
        options.employeeId ? eq(timeEntries.employeeId, options.employeeId) : undefined
      ))
      .orderBy(asc(timeEntries.startAt), asc(timeEntries.id))
  ).filter((row) => !demoEntry.has(row.id));

  const membershipRows = await conn
    .select({ employeeId: memberships.employeeId, role: memberships.role, isActive: memberships.isActive })
    .from(memberships);
  const organisationRows = await conn.select().from(organisations).orderBy(asc(organisations.name));
  const serviceRows = await conn.select().from(organisationServices).orderBy(asc(organisationServices.name));
  const departmentRows = await conn.select().from(departments).orderBy(asc(departments.name));
  const taskRows = (await conn.select().from(tasks)).filter((task) => !demoTask.has(task.id));
  const subtaskRows = await conn.select().from(taskSubtasks);
  const categoryRows = await conn.select().from(clientCategories);
  const subcategoryRows = await conn.select().from(clientSubcategories);

  // Who has ever recorded genuine work, whatever the period: they can be chosen in a report.
  const workers = await conn
    .selectDistinct({ id: timeEntries.employeeId })
    .from(timeEntries)
    .where(and(ne(timeEntries.recordSource, "demo"), isNull(timeEntries.voidedAt), notInArray(timeEntries.id, [...demoEntry])));
  const hasRecords = new Set(workers.map((row) => row.id));

  // Tasks with no recorded time: their notes appear on no work record.
  const timed = new Set(
    (await conn
      .selectDistinct({ id: timeEntries.taskId })
      .from(timeEntries)
      .where(and(isNotNull(timeEntries.taskId), isNull(timeEntries.voidedAt), ne(timeEntries.recordSource, "demo"))))
      .map((row) => row.id)
  );

  const entryRows = timeRows.filter((row) => row.entryType === "work" && row.endAt && row.durationMinutes != null);
  const attachmentRows = await inSlices(entryRows.map((r) => r.id), (slice) =>
    conn
      .select({ id: timeEntryAttachments.id, entryId: timeEntryAttachments.entryId, fileName: timeEntryAttachments.fileName, mimeType: timeEntryAttachments.mimeType, sizeBytes: timeEntryAttachments.sizeBytes })
      .from(timeEntryAttachments)
      .where(inArray(timeEntryAttachments.entryId, slice))
      .orderBy(asc(timeEntryAttachments.createdAt), asc(timeEntryAttachments.id)));
  const files = new Map<string, ReportRecord["attachments"]>();
  for (const { entryId, ...file } of attachmentRows) files.set(entryId!, [...(files.get(entryId!) ?? []), file]);

  const taskById = new Map(taskRows.map((t) => [t.id, t]));
  const subtaskById = new Map(subtaskRows.map((s) => [s.id, s]));
  const categoryById = new Map(categoryRows.map((c) => [c.id, c]));
  const subcategoryById = new Map(subcategoryRows.map((s) => [s.id, s]));

  const records: ReportRecord[] = entryRows.map((row) => {
    const task = row.taskId ? taskById.get(row.taskId) : undefined;
    const subtask = row.subtaskId ? subtaskById.get(row.subtaskId) : undefined;
    const category = row.clientCategoryId ? categoryById.get(row.clientCategoryId) : undefined;
    const subcategory = row.clientSubcategoryId ? subcategoryById.get(row.clientSubcategoryId) : undefined;
    const origin = row.recordSource === "app" ? "app" : row.recordSource === "legacy_rebuilt" ? "legacy_rebuilt" : "legacy";
    return {
      id: row.id,
      employeeId: row.employeeId,
      date: getZonedDateKey(row.startAt),
      startAt: row.startAt.toISOString(),
      endAt: row.endAt!.toISOString(),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      revisionCount: row.revisionCount,
      durationMinutes: row.durationMinutes!,
      normalMinutes: row.normalMinutes ?? row.durationMinutes!,
      overtimeMinutes: row.overtimeMinutes ?? 0,
      reportedOvertime: row.isReportedOvertime,
      origin,
      // The organisation recorded on the entry; before classification, the client its category belongs to.
      organisationId: row.organisationId ?? category?.clientOrganisationId ?? null,
      serviceId: row.serviceId,
      departmentId: row.departmentId,
      description: row.description ?? "",
      location: row.workLocation ?? "unknown",
      workStatus: row.workStatus,
      evidenceLink: row.evidenceLink,
      attachments: files.get(row.id) ?? [],
      earlier: origin === "app" ? null : {
        label: row.legacyLabel ?? task?.title ?? ([category?.name, subcategory?.name].filter(Boolean).join(" / ") || null),
        taskId: row.taskId,
        task: task?.title ?? null,
        subtask: subtask?.title ?? null,
        category: category?.name ?? null,
        subcategory: subcategory?.name ?? null,
        taskStatus: task ? TASK_STATUS_LABELS[task.currentStatus] : null,
      },
    };
  });

  const breaks = timeRows
    .filter((row) => row.entryType === "break")
    .map((row) => ({
      id: row.id,
      employeeId: row.employeeId,
      date: getZonedDateKey(row.startAt),
      startAt: row.startAt.toISOString(),
      endAt: row.endAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    }));

  /* Notes on older tasks: all of them for a task shown here, and unlinked ones dated in the period. */
  const wantedTasks = taskRows.filter((t) => !options.employeeId || t.employeeId === options.employeeId);
  const shownTasks = new Set(records.map((r) => r.earlier?.taskId).filter(Boolean));
  const noteTasks = wantedTasks.filter((t) => shownTasks.has(t.id) || !timed.has(t.id)).map((t) => t.id);
  const progress = await inSlices(noteTasks, (slice) => conn.select().from(taskProgressUpdates).where(inArray(taskProgressUpdates.taskId, slice)));
  const changes = await inSlices(noteTasks, (slice) => conn.select().from(taskStatusHistory).where(inArray(taskStatusHistory.taskId, slice)));
  const stepIds = subtaskRows.filter((s) => noteTasks.includes(s.taskId)).map((s) => s.id);
  const steps = await inSlices(stepIds, (slice) => conn.select().from(subtaskStatusHistory).where(inArray(subtaskStatusHistory.subtaskId, slice)));
  const demoNote = new Set([...demo.progressUpdates, ...demo.taskHistory, ...demo.subtaskHistory]);
  const notes: ReportNote[] = [];
  const note = (id: string, taskId: string, at: Date, kind: ReportNote["kind"], text: string) => {
    if (demoNote.has(id)) return;
    const task = taskById.get(taskId)!;
    const unlinked = !timed.has(taskId);
    const date = getZonedDateKey(at);
    if (unlinked && (date < options.from || date > options.to)) return;
    notes.push({ id, employeeId: task.employeeId, taskId, task: task.title, date, at: at.toISOString(), kind, text, unlinked });
  };
  for (const row of progress) note(row.id, row.taskId, row.createdAt, "progress", row.body);
  for (const row of changes) note(row.id, row.taskId, row.changedAt, "status", [TASK_STATUS_LABELS[row.newStatus], row.changeNote].filter(Boolean).join(": "));
  for (const row of steps) {
    const step = subtaskById.get(row.subtaskId)!;
    note(row.id, step.taskId, row.changedAt, "status", [`${step.title}: ${TASK_STATUS_LABELS[row.newStatus]}`, row.changeNote].filter(Boolean).join(". "));
  }
  notes.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));

  const reporting = new Set(membershipRows.filter((m) => m.isActive && (m.role === "staff" || m.role === "hr")).map((m) => m.employeeId));
  const noted = new Set(notes.map((n) => n.employeeId));
  const departmentName = new Map(departmentRows.map((d) => [d.id, d.name]));
  const people = employeeRows
    .map((row) => {
      const anonymised = isAnonymised(row.fullName, row.employeeCode);
      const eligible = row.isActive && reporting.has(row.id) && !demoPerson.has(row.id);
      return {
        id: row.id,
        name: anonymised ? formerEmployeeName(row.id) : row.fullName,
        jobTitle: anonymised ? "" : row.jobTitle,
        avatarUrl: anonymised ? null : row.avatarUrl,
        active: row.isActive,
        anonymised,
        eligible,
      };
    })
    // Current staff, and anyone with genuine work or notes. A demo profile appears only if it holds real work.
    .filter((person) => person.eligible || hasRecords.has(person.id) || noted.has(person.id))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

  const usedDepartments = new Set(records.map((r) => r.departmentId));
  return {
    from: options.from,
    to: options.to,
    today: getZonedDateKey(now),
    generatedAt: now.toISOString(),
    viewer: options.viewer,
    people,
    organisations: organisationRows.map((o) => ({ id: o.id, name: o.name, isInternal: o.isInternal, retired: !o.isActive || Boolean(o.archivedAt) })),
    services: serviceRows.map((s) => ({ id: s.id, organisationId: s.organisationId, name: s.name, type: s.serviceType, retired: !s.isActive || Boolean(s.archivedAt) })),
    departments: departmentRows.filter((d) => d.isActive || usedDepartments.has(d.id)).map((d) => ({ id: d.id, name: departmentName.get(d.id)! })),
    records,
    breaks,
    notes,
  };
}
