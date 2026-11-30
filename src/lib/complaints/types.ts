export type ComplaintStatus =
  | "new"
  | "in_progress"
  | "awaiting_staff"
  | "resolved"
  | "reopened";

export type ComplaintSenderType = "staff" | "management" | "system";

export interface ComplaintAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  /** Prototype-only preview URL or placeholder marker; production must use signed private storage URLs. */
  previewUrl?: string;
  kind: "image" | "document";
}

export interface ComplaintMessage {
  id: string;
  complaintId: string;
  senderType: ComplaintSenderType;
  senderName: string;
  senderRole?: string;
  body: string;
  createdAt: string;
  attachments: ComplaintAttachment[];
  /** For system messages such as status changes. */
  meta?: {
    type?: "status_change" | "resolution";
    fromStatus?: ComplaintStatus;
    toStatus?: ComplaintStatus;
  };
}

export interface ComplaintStatusHistoryEntry {
  id: string;
  complaintId: string;
  fromStatus: ComplaintStatus | null;
  toStatus: ComplaintStatus;
  changedAt: string;
  changedByName: string;
  changedByRole: string;
  note?: string;
}

export interface ComplaintEmployee {
  id: string;
  name: string;
  employeeCode: string;
  department: string;
  jobTitle: string;
  active: boolean;
}

export interface ComplaintRecord {
  id: string;
  reference: string;
  employee: ComplaintEmployee;
  subject: string;
  description: string;
  /** The project or service the person said the request is about. */
  relatedService?: { name: string; organisationName: string };
  submittedAt: string;
  lastMessageAt: string;
  status: ComplaintStatus;
  unreadByManagement: boolean;
  unreadByStaff: boolean;
  assignedTo?: string;
  messages: ComplaintMessage[];
  statusHistory: ComplaintStatusHistoryEntry[];
}

export const COMPLAINT_STATUSES: ComplaintStatus[] = ["new", "in_progress", "awaiting_staff", "resolved", "reopened"];

/** One stored status, worded for whoever is reading it. */
export const REQUESTER_STATUS_LABELS: Record<ComplaintStatus, string> = {
  new: "Open",
  in_progress: "Open",
  awaiting_staff: "Reply needed",
  resolved: "Resolved",
  reopened: "Open",
};

export const INBOX_STATUS_LABELS: Record<ComplaintStatus, string> = {
  new: "New",
  in_progress: "In progress",
  awaiting_staff: "Waiting for employee",
  resolved: "Resolved",
  reopened: "Reopened",
};

export const SUPPORT_LIMITS = { subjectMin: 3, subjectMax: 200, descriptionMin: 10, messageMax: 5000, files: 10 } as const;
