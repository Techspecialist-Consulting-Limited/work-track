import { statusesOf } from "@/lib/reporting/labels";
import type { ReportRecord } from "@/lib/reporting/types";
import { workStatusLabel } from "@/lib/worklog/work-status";

/** Each different status recorded on these entries, as its own tag. */
export function WorkStatus({ rows }: { rows: Pick<ReportRecord, "workStatus">[] }) {
  if (!rows.length) return null;
  return <span className="ex-statuses">
    {statusesOf(rows).map((status) =>
      <span key={status ?? "none"} className="ex-report-status" data-status={status ?? undefined}>{workStatusLabel(status)}</span>)}
  </span>;
}
