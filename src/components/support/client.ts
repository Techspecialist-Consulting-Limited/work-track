import type { SupportView } from "@/lib/complaints/access";
import type { ComplaintAttachment, ComplaintRecord } from "@/lib/complaints/types";
import { dateKeyOf, formatDateLabel, formatTime } from "@/lib/worklog/time";
import { getZonedDateKey } from "@/lib/worktrack/schedule-config";

export interface SupportReply {
  ok: boolean;
  message?: string;
  warning?: string;
  complaints?: ComplaintRecord[];
  complaintId?: string;
  reference?: string;
  attachment?: ComplaintAttachment;
  unread?: number;
  inboxUnread?: number;
}

/** A support request to the server. Never throws: a failure comes back as a readable message. */
export async function supportFetch(path: string, init?: RequestInit): Promise<SupportReply> {
  try {
    const response = await fetch(path, { cache: "no-store", ...init });
    const data = (await response.json().catch(() => null)) as SupportReply | null;
    if (!data) return { ok: false, message: "The server did not answer. Try again." };
    return response.ok ? data : { ...data, ok: false };
  } catch {
    return { ok: false, message: "Could not reach the server. Check your connection and try again." };
  }
}

export const listRequests = (view: SupportView) => supportFetch(`/api/complaints?view=${view}`);

export const requestAction = (view: SupportView, id: string, body: Record<string, unknown>) =>
  supportFetch(`/api/complaints/${id}?view=${view}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

/** Tells other parts of the page that unread counts may have changed. */
export const SUPPORT_CHANGED = "worktrack:support-changed";

export function formatWhen(iso: string, now = new Date()): string {
  const key = dateKeyOf(iso);
  return key === getZonedDateKey(now) ? `Today, ${formatTime(iso)}` : `${formatDateLabel(key)}, ${formatTime(iso)}`;
}
