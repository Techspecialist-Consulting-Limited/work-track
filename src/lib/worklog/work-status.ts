/** The status staff give each piece of work they record. Older records have none, and none is filled in. */
export const WORK_STATUSES = ["done", "in_progress", "pending", "blocked"] as const;

export type WorkStatus = (typeof WORK_STATUSES)[number];

export const WORK_STATUS_LABELS: Record<WorkStatus, string> = {
  done: "Done",
  in_progress: "In progress",
  pending: "Pending",
  blocked: "Blocked",
};

/** Shown for work that has no recorded status. A status is never worked out from anything else. */
export const STATUS_NOT_RECORDED = "Not recorded";

export const workStatusLabel = (status: WorkStatus | null | undefined) => (status ? WORK_STATUS_LABELS[status] : STATUS_NOT_RECORDED);

export const isWorkStatus = (value: unknown): value is WorkStatus => WORK_STATUSES.includes(value as WorkStatus);
