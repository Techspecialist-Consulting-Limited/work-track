import { getSubtaskById, getTaskById } from "@/lib/worklog/selectors";
import type { WorkEntry, WorkLogDatabase } from "@/lib/worklog/types";

/** What an entry was for, in words: the project or service, or what an older record held. */
export function describeEntry(db: WorkLogDatabase, entry: WorkEntry): { title: string; context: string; older: boolean } {
  if (entry.serviceName) {
    return {
      title: entry.serviceName,
      context: `${entry.organisationName ?? ""}${entry.isInternal ? " (in-house)" : ""}`,
      older: false,
    };
  }
  if (entry.taskId) {
    const task = getTaskById(db, entry.taskId);
    const subtask = entry.subtaskId ? getSubtaskById(db, entry.subtaskId) : undefined;
    return {
      title: task?.title ?? "Task",
      context: [entry.organisationName, subtask?.title].filter(Boolean).join(" · "),
      older: true,
    };
  }
  const category = db.clientCategories.find((row) => row.id === entry.clientCategoryId);
  const subcategory = db.clientSubcategories.find((row) => row.id === entry.clientSubcategoryId);
  const organisation = entry.organisationName
    ?? db.organisations.find((o) => o.id === category?.clientOrganisationId)?.name;
  return {
    title: subcategory?.name ?? category?.name ?? "Client work",
    context: [organisation, category?.name].filter(Boolean).join(" · "),
    older: true,
  };
}

/** The colour of an organisation's tag: violet for in-house, and one of three for each client. */
export function organisationTone(db: WorkLogDatabase, organisationId: string | undefined): "violet" | "green" | "amber" | "blue" {
  const organisation = db.organisations.find((o) => o.id === organisationId);
  const internal = organisation?.kind === "employer" || db.reporting?.some((o) => o.id === organisationId && o.isInternal);
  if (internal) return "violet";
  const clients = db.organisations.filter((o) => o.kind === "client").sort((a, b) => a.name.localeCompare(b.name));
  return (["green", "amber", "blue"] as const)[Math.max(0, clients.findIndex((o) => o.id === organisationId)) % 3];
}
