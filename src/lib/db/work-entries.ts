import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, gte, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { db } from "./index";
import { auditEvents, employees, taskSubtasks, timeEntries, timeEntryAttachments } from "./schema";
import type { Transaction } from "./employee-access";
import { reportingProblem } from "./reporting-options";
import type { ActionResult } from "./worklog-actions";
import type { WorkTrackMembership } from "@/lib/auth/authorize";
import { isUuid } from "@/lib/admin/rules";
import { WORKLOG_RULES } from "@/lib/worklog/config";
import { splitIntervalMinutes } from "@/lib/worklog/time";
import {
  resolveBreakEnd,
  validateBreakStart,
  validateEvidenceLink,
} from "@/lib/worklog/validation";
import { isWorkStatus, type WorkStatus } from "@/lib/worklog/work-status";
import { getZonedDateKey, zonedDateTimeToDate } from "@/lib/worktrack/schedule-config";

/**
 * Everything staff do to their own time records. Each change runs in one transaction holding a
 * per-person lock, so two submissions can never pass the same check at once; the database also
 * refuses identical new entries (migration 0024).
 */

export interface WorkEntryInput {
  organisationId?: string;
  serviceId?: string;
  description: string;
  startAt: string;
  endAt: string;
  workLocation: "office" | "home" | "unknown";
  /** Required for new work. Older records have none. */
  workStatus?: WorkStatus;
  evidenceLink?: string;
  isReportedOvertime?: boolean;
  /** Pending uploads made through /api/worklog/attachments. */
  attachmentIds?: string[];
}

type Entry = typeof timeEntries.$inferSelect;

const DUPLICATE = "You have already recorded this: the same project or service, time and description.";
const GONE = "This entry no longer exists.";

class Refused extends Error {}
const refuse = (message: string): never => {
  throw new Refused(message);
};

async function changeOwnTime(
  membership: WorkTrackMembership,
  change: (tx: Transaction, employeeId: string) => Promise<Omit<Extract<ActionResult, { ok: true }>, "ok"> | void>
): Promise<ActionResult> {
  const employeeId = membership.employeeId;
  if (membership.role === "chairman" || !employeeId) return { ok: false, message: "Only people with a staff record can record work." };
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`worktrack:time:${employeeId}`}))`);
      return { ok: true as const, ...(await change(tx, employeeId)) };
    });
  } catch (error) {
    if (error instanceof Refused) {
      return { ok: false, message: error.message };
    }
    const cause = (error as { code?: string; cause?: { code?: string; message?: string } });
    const code = cause.code ?? cause.cause?.code;
    if (code === "23505") return { ok: false, message: DUPLICATE };
    if (code === "23P01") return { ok: false, message: "This time overlaps another break." };
    throw error;
  }
}

async function record(tx: Transaction, membership: WorkTrackMembership, action: string, entityId: string, oldValues: unknown, newValues: unknown, entityType = "time_entry") {
  const plain = (value: unknown) => (value == null ? null : JSON.parse(JSON.stringify(value)));
  await tx.insert(auditEvents).values({
    actorMembershipId: membership.membershipId, action, entityType, entityId, oldValues: plain(oldValues), newValues: plain(newValues),
  });
}

/** The fields of an entry worth keeping in the audit history. */
const snapshot = (e: Partial<Entry>) => ({
  organisationId: e.organisationId, serviceId: e.serviceId, taskId: e.taskId, subtaskId: e.subtaskId,
  clientCategoryId: e.clientCategoryId, clientSubcategoryId: e.clientSubcategoryId, description: e.description,
  startAt: e.startAt, endAt: e.endAt, workLocation: e.workLocation, workStatus: e.workStatus, evidenceLink: e.evidenceLink,
  normalMinutes: e.normalMinutes, overtimeMinutes: e.overtimeMinutes, isReportedOvertime: e.isReportedOvertime,
});

const minutesBetween = (start: Date, end: Date) => Math.round((end.getTime() - start.getTime()) / 60_000);

/** Normal and overtime time under the unchanged schedule policy. */
function hoursFor(start: Date, end: Date, reportedOvertime: boolean) {
  const duration = minutesBetween(start, end);
  const split = reportedOvertime
    ? { normalMinutes: 0, overtimeMinutes: duration }
    : splitIntervalMinutes(start.toISOString(), end.toISOString());
  return {
    durationMinutes: duration,
    ...split,
    workType: split.overtimeMinutes >= duration ? ("overtime" as const) : ("normal" as const),
  };
}

function checkedTimes(input: WorkEntryInput): { start: Date; end: Date } {
  const start = new Date(input.startAt);
  const end = new Date(input.endAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) refuse("Enter a valid start and end time.");
  if (end <= start) refuse("The end must be after the start.");
  if (getZonedDateKey(start) !== getZonedDateKey(new Date(end.getTime() - 1))) refuse("Start and end must be on the same day.");
  if (getZonedDateKey(start) > getZonedDateKey(new Date())) refuse("You can't record work for a future date.");
  return { start, end };
}

function checkedDescription(value: unknown, mayBeBlank: boolean, previousLength = 0): string {
  const description = typeof value === "string" ? value.trim() : "";
  if (!description && !mayBeBlank) refuse("Describe the work you did.");
  const limit = Math.max(WORKLOG_RULES.descriptionMaxLength, previousLength);
  if (description.length > limit) refuse(`Keep the description under ${limit} characters.`);
  return description;
}

function checkedLocation(value: unknown, previous?: Entry["workLocation"]): "office" | "home" | "unknown" {
  if (value === "office" || value === "home") return value;
  // An old record whose place was never known may stay that way.
  if (value === "unknown" && previous === "unknown") return value;
  return refuse("Choose Office or Home.");
}

function checkedStatus(value: unknown): WorkStatus {
  return isWorkStatus(value) ? value : refuse("Choose a work status.");
}

function checkedLink(value: unknown, previous?: string | null): string | null {
  const link = typeof value === "string" ? value.trim() : "";
  if (!link) return null;
  if (link === previous) return link;
  const result = validateEvidenceLink(link);
  if (!result.ok) refuse(result.message);
  return link.slice(0, 2000);
}

/** The same comparison the database index makes: letter case and spacing do not matter. */
const normalised = (value: unknown) => sql`lower(btrim(regexp_replace(coalesce(${value}, ''), '\\s+', ' ', 'g')))`;

async function assertNotRecorded(
  tx: Transaction,
  employeeId: string,
  entry: { start: Date; end: Date; description: string } & Pick<Partial<Entry>, "organisationId" | "serviceId" | "taskId" | "subtaskId" | "clientCategoryId" | "clientSubcategoryId">,
  ignoreId?: string
) {
  const same = (column: Parameters<typeof eq>[0], value: string | null | undefined) => (value ? eq(column, value) : isNull(column));
  const found = await tx
    .select({ id: timeEntries.id })
    .from(timeEntries)
    .where(and(
      eq(timeEntries.employeeId, employeeId), eq(timeEntries.entryType, "work"), isNull(timeEntries.voidedAt),
      ne(timeEntries.recordSource, "demo"),
      same(timeEntries.organisationId, entry.organisationId), same(timeEntries.serviceId, entry.serviceId),
      same(timeEntries.taskId, entry.taskId), same(timeEntries.subtaskId, entry.subtaskId),
      same(timeEntries.clientCategoryId, entry.clientCategoryId), same(timeEntries.clientSubcategoryId, entry.clientSubcategoryId),
      eq(timeEntries.startAt, entry.start), eq(timeEntries.endAt, entry.end),
      sql`${normalised(timeEntries.description)} = ${normalised(entry.description)}`,
      ignoreId ? ne(timeEntries.id, ignoreId) : undefined,
    ))
    .limit(1);
  if (found.length) refuse(DUPLICATE);
}

async function linkAttachments(tx: Transaction, employeeId: string, entryId: string, attachmentIds?: string[]) {
  const ids = (attachmentIds ?? []).filter(isUuid).slice(0, 20);
  if (!ids.length) return;
  // Only this person's uploads that are not yet attached to anything.
  await tx
    .update(timeEntryAttachments)
    .set({ entryId, updatedAt: new Date() })
    .where(and(inArray(timeEntryAttachments.id, ids), eq(timeEntryAttachments.employeeId, employeeId), isNull(timeEntryAttachments.entryId)));
}

const departmentOf = async (tx: Transaction, employeeId: string) =>
  (await tx.select({ departmentId: employees.departmentId }).from(employees).where(eq(employees.id, employeeId)).limit(1))[0]?.departmentId ?? null;

async function ownWork(tx: Transaction, employeeId: string, entryId: string): Promise<Entry> {
  const row = isUuid(entryId)
    ? (await tx.select().from(timeEntries).where(and(
        eq(timeEntries.id, entryId), eq(timeEntries.employeeId, employeeId), eq(timeEntries.entryType, "work"),
        isNull(timeEntries.voidedAt), ne(timeEntries.recordSource, "demo"),
      )).limit(1))[0]
    : undefined;
  return row ?? refuse(GONE);
}

/* ---------------- work entries ---------------- */

export function addWorkEntryAction(membership: WorkTrackMembership, input: WorkEntryInput & { id: string }): Promise<ActionResult> {
  return changeOwnTime(membership, async (tx, employeeId) => {
    const { organisationId, serviceId } = input;
    if (!isUuid(organisationId) || !isUuid(serviceId)) refuse("Choose a project or service.");
    const description = checkedDescription(input.description, false);
    const { start, end } = checkedTimes(input);
    const workLocation = checkedLocation(input.workLocation);
    const workStatus = checkedStatus(input.workStatus);
    const evidenceLink = checkedLink(input.evidenceLink);
    const problem = await reportingProblem(tx, employeeId, organisationId!, serviceId!);
    if (problem) refuse(problem);
    await assertNotRecorded(tx, employeeId, { organisationId, serviceId, start, end, description });

    const id = isUuid(input.id) ? input.id : randomUUID();
    const values = {
      id, employeeId, entryType: "work" as const, recordSource: "app" as const,
      organisationId, serviceId, departmentId: await departmentOf(tx, employeeId), description,
      startAt: start, endAt: end, ...hoursFor(start, end, input.isReportedOvertime === true),
      workLocation, workStatus, evidenceLink, isReportedOvertime: input.isReportedOvertime === true,
      createdByMembershipId: membership.membershipId,
    };
    await tx.insert(timeEntries).values(values);
    await linkAttachments(tx, employeeId, id, input.attachmentIds);
    await record(tx, membership, "entry.create", id, null, { employeeId, ...snapshot(values) });
  });
}

/**
 * Corrects an entry. Entries from the unified form may move to another available project or
 * service. Older entries keep their original classification and are never converted.
 */
export function editWorkEntryAction(membership: WorkTrackMembership, entryId: string, input: WorkEntryInput): Promise<ActionResult> {
  return changeOwnTime(membership, async (tx, employeeId) => {
    const existing = await ownWork(tx, employeeId, entryId);
    const isUnified = existing.recordSource === "app";
    const previousText = (existing.description ?? "").trim();
    // An old record that never had a description is not made to invent one.
    const description = checkedDescription(input.description, !isUnified && !previousText, previousText.length);
    const { start, end } = checkedTimes(input);
    const moved = start.getTime() !== existing.startAt.getTime() || end.getTime() !== existing.endAt?.getTime();
    const reportedOvertime = input.isReportedOvertime === true;
    const workLocation = checkedLocation(input.workLocation, existing.workLocation);
    const evidenceLink = checkedLink(input.evidenceLink, existing.evidenceLink);
    // Older records have no status. A newer entry keeps its own unless another is chosen.
    const workStatus = isUnified && input.workStatus !== undefined ? checkedStatus(input.workStatus) : existing.workStatus;

    let classification: Pick<Entry, "organisationId" | "serviceId"> = { organisationId: existing.organisationId, serviceId: existing.serviceId };
    if (isUnified) {
      const organisationId = input.organisationId ?? existing.organisationId!;
      const serviceId = input.serviceId ?? existing.serviceId!;
      if (!isUuid(organisationId) || !isUuid(serviceId)) refuse("Choose a project or service.");
      const changed = serviceId !== existing.serviceId || organisationId !== existing.organisationId;
      const problem = await reportingProblem(tx, employeeId, organisationId, serviceId);
      if (problem && changed) refuse(problem);
      // Correcting past work is allowed; adding time to something no longer available is not.
      if (problem && (moved || reportedOvertime !== existing.isReportedOvertime)) {
        refuse("This project or service is no longer available, so the date and time can't change.");
      }
      classification = { organisationId, serviceId };
    } else if (existing.subtaskId && getZonedDateKey(start) !== getZonedDateKey(existing.startAt)) {
      const subtask = (await tx.select().from(taskSubtasks).where(eq(taskSubtasks.id, existing.subtaskId)).limit(1))[0];
      if (subtask?.workDate) refuse("This older entry belongs to a dated subtask, so its date can't change.");
    }

    const identityChanged = moved
      || description.replace(/\s+/g, " ").toLowerCase() !== previousText.replace(/\s+/g, " ").toLowerCase()
      || classification.serviceId !== existing.serviceId || classification.organisationId !== existing.organisationId;
    // Existing duplicates can still be corrected; a change may not create a new one.
    if (identityChanged) {
      await assertNotRecorded(tx, employeeId, {
        ...classification, taskId: existing.taskId, subtaskId: existing.subtaskId,
        clientCategoryId: existing.clientCategoryId, clientSubcategoryId: existing.clientSubcategoryId, start, end, description,
      }, existing.id);
    }

    const values = {
      ...(isUnified ? classification : {}),
      description,
      startAt: start,
      endAt: end,
      // Stored hours are recalculated only when the time itself was changed.
      ...(moved || reportedOvertime !== existing.isReportedOvertime ? hoursFor(start, end, reportedOvertime) : {}),
      isReportedOvertime: reportedOvertime,
      workLocation,
      workStatus,
      evidenceLink,
      revisionCount: existing.revisionCount + 1,
      updatedByMembershipId: membership.membershipId,
      updatedAt: new Date(),
    };
    await tx.update(timeEntries).set(values).where(eq(timeEntries.id, existing.id));
    await linkAttachments(tx, employeeId, existing.id, input.attachmentIds);
    await record(tx, membership, "entry.update", existing.id, snapshot(existing), snapshot({ ...existing, ...values }));
  });
}

/** Staff remove their own work entry. It is kept, marked as removed. */
export function voidWorkEntryAction(membership: WorkTrackMembership, entryId: string): Promise<ActionResult> {
  return changeOwnTime(membership, async (tx, employeeId) => {
    const entry = await ownWork(tx, employeeId, entryId);
    await tx.update(timeEntries).set({ voidedAt: new Date(), voidReason: "Deleted by staff", updatedAt: new Date() }).where(eq(timeEntries.id, entry.id));
    await record(tx, membership, "entry.void", entry.id, null, { startAt: entry.startAt, endAt: entry.endAt });
  });
}

/* ---------------- breaks ---------------- */

const asBreak = (employeeId: string) => (row: Entry) => ({
  id: row.id, employeeId, startAt: row.startAt.toISOString(), endAt: row.endAt ? row.endAt.toISOString() : null, createdAt: row.createdAt.toISOString(),
});

/** Starts a break now. It only counts the minutes; recorded work is left as it is. */
export function startBreakAction(
  membership: WorkTrackMembership,
  input: { id: string },
  now: Date = new Date()
): Promise<ActionResult> {
  return changeOwnTime(membership, async (tx, employeeId) => {
    const [y, m, d] = getZonedDateKey(now).split("-").map(Number);
    const dayStart = zonedDateTimeToDate(y, m, d, 0, 0);
    const dayEnd = zonedDateTimeToDate(y, m, d + 1, 0, 0);
    const recent = await tx.select().from(timeEntries).where(and(
      eq(timeEntries.employeeId, employeeId), eq(timeEntries.entryType, "break"), isNull(timeEntries.voidedAt),
      or(and(gte(timeEntries.startAt, dayStart), lte(timeEntries.startAt, dayEnd)), isNull(timeEntries.endAt)),
    ));
    const check = validateBreakStart(recent.map(asBreak(employeeId)), employeeId, now);
    if (!check.ok) refuse(check.message);

    const id = isUuid(input.id) ? input.id : randomUUID();
    await tx.insert(timeEntries).values({ id, employeeId, entryType: "break", startAt: now, endAt: null, durationMinutes: null,
      createdByMembershipId: membership.membershipId });
    await record(tx, membership, "break.start", id, null, { employeeId });
  });
}

export function endBreakAction(membership: WorkTrackMembership, breakId: string): Promise<ActionResult> {
  return changeOwnTime(membership, async (tx, employeeId) => {
    const running = isUuid(breakId)
      ? (await tx.select().from(timeEntries).where(and(eq(timeEntries.id, breakId), eq(timeEntries.employeeId, employeeId),
          eq(timeEntries.entryType, "break"), isNull(timeEntries.endAt), isNull(timeEntries.voidedAt))).limit(1))[0]
      : undefined;
    if (!running) refuse("No running break found.");
    const sameDay = await tx.select().from(timeEntries).where(and(eq(timeEntries.employeeId, employeeId), eq(timeEntries.entryType, "break"),
      isNull(timeEntries.voidedAt), gte(timeEntries.startAt, new Date(running!.startAt.getTime() - 86_400_000))));
    const end = resolveBreakEnd(sameDay.map(asBreak(employeeId)), asBreak(employeeId)(running!), new Date());
    await tx.update(timeEntries).set({ endAt: end, durationMinutes: minutesBetween(running!.startAt, end),
      updatedByMembershipId: membership.membershipId, updatedAt: end }).where(eq(timeEntries.id, breakId));
    await record(tx, membership, "break.end", breakId, null, { endAt: end });
  });
}
