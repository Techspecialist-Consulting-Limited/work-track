/**
 * Management reporting. One shape of data feeds the Team Board, the employee day, Analytics
 * and every export, so they cannot disagree.
 */
import type { BreakEntry, WorkLocation } from "@/lib/worklog/types";

/** 'app' is the unified staff form; the others are older records, 'legacy_rebuilt' ones incomplete. */
export type RecordOrigin = "app" | "legacy" | "legacy_rebuilt";

export interface ReportPerson {
  id: string;
  /** For an anonymised account, a stable "Former Employee" reference; the identity is not rebuilt. */
  name: string;
  jobTitle: string;
  avatarUrl: string | null;
  active: boolean;
  anonymised: boolean;
  /** Can record work now, so is counted when asking who has reported. */
  eligible: boolean;
}

export interface ReportOrganisation {
  id: string;
  name: string;
  isInternal: boolean;
  /** Inactive or archived: kept for history. */
  retired: boolean;
}

export interface ReportService {
  id: string;
  organisationId: string;
  name: string;
  type: "project" | "service";
  retired: boolean;
}

export interface ReportDepartment {
  id: string;
  name: string;
}

export interface ReportAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

/** What an older record was recorded against. Never a configured project or service. */
export interface EarlierDetail {
  label: string | null;
  taskId: string | null;
  task: string | null;
  subtask: string | null;
  category: string | null;
  subcategory: string | null;
  /** The task's status today, not on the day of the work. */
  taskStatus: string | null;
}

export interface ReportRecord {
  id: string;
  employeeId: string;
  /** The Lagos date the work started. */
  date: string;
  startAt: string;
  endAt: string;
  createdAt: string;
  updatedAt: string;
  revisionCount: number;
  durationMinutes: number;
  normalMinutes: number;
  overtimeMinutes: number;
  reportedOvertime: boolean;
  origin: RecordOrigin;
  organisationId: string | null;
  serviceId: string | null;
  /** The department recorded on the entry. The person's department today is never used instead. */
  departmentId: string | null;
  description: string;
  location: WorkLocation;
  /** The status recorded on the entry, if any. */
  workStatus?: import("@/lib/worklog/work-status").WorkStatus | null;
  evidenceLink: string | null;
  attachments: ReportAttachment[];
  earlier: EarlierDetail | null;
}

export type ReportBreak = BreakEntry & { date: string };

/** A progress note or status change recorded against an older task. */
export interface ReportNote {
  id: string;
  employeeId: string;
  taskId: string;
  task: string;
  date: string;
  at: string;
  kind: "progress" | "status";
  text: string;
  /** The task has no recorded time, so the note appears on no work record. */
  unlinked: boolean;
}

export interface ReportViewer {
  name: string;
  jobTitle: string;
  avatarUrl: string | null;
  employeeId: string | null;
  role: "hr" | "chairman";
  isAdministrator: boolean;
}

export interface ReportData {
  from: string;
  to: string;
  today: string;
  generatedAt: string;
  viewer: ReportViewer;
  people: ReportPerson[];
  organisations: ReportOrganisation[];
  services: ReportService[];
  departments: ReportDepartment[];
  records: ReportRecord[];
  breaks: ReportBreak[];
  notes: ReportNote[];
}
