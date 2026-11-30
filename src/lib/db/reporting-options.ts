import "server-only";
import { asc, eq } from "drizzle-orm";
import type { db } from "./index";
import { organisations, organisationServices } from "./schema";
import type { Transaction } from "./employee-access";
import type { ReportingOrganisation } from "@/lib/worklog/types";

type Connection = typeof db | Transaction;

/**
 * Organisations work can be reported for: TechSpecialist and every client. Everyone with a staff
 * record is offered the same ones (owner, 30 November 2026). Earlier per-person client access is
 * kept in the database and no longer limits reporting.
 */
async function reportable(connection: Connection) {
  const all = await connection.select().from(organisations).orderBy(asc(organisations.name));
  return { all, open: all.filter((o) => o.isInternal || o.kind === "client") };
}

const available = (row: { isActive: boolean; archivedAt: Date | null }) => row.isActive && !row.archivedAt;

/** The choices shown by the Project / Service selector. Departments play no part. */
export async function reportingOptions(connection: Connection): Promise<ReportingOrganisation[]> {
  const open = (await reportable(connection)).open.filter(available);
  const services = await connection.select().from(organisationServices).orderBy(asc(organisationServices.name));
  return open
    .map((o) => ({
      id: o.id,
      name: o.name,
      isInternal: o.isInternal,
      services: services
        .filter((s) => s.organisationId === o.id && available(s))
        .map((s) => ({ id: s.id, name: s.name, serviceType: s.serviceType })),
    }))
    .sort((a, b) => Number(b.isInternal) - Number(a.isInternal) || a.name.localeCompare(b.name));
}

/** Why new work cannot be reported against the pair, or null when it can. */
export async function reportingProblem(
  connection: Connection,
  organisationId: string,
  serviceId: string
): Promise<string | null> {
  const { all, open } = await reportable(connection);
  const organisation = all.find((o) => o.id === organisationId);
  const service = (await connection.select().from(organisationServices).where(eq(organisationServices.id, serviceId)).limit(1))[0];
  if (!organisation || !service) return "Choose a project or service.";
  if (service.organisationId !== organisation.id) return "That project or service does not belong to the organisation.";
  if (!open.includes(organisation)) return `${organisation.name} is not offered for new work.`;
  if (!available(organisation) || !available(service)) return `${service.name} is not available for new work.`;
  return null;
}
