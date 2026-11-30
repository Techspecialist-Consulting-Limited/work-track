import "server-only";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { db } from "./index";
import { employeeOrganisations, organisations, organisationServices } from "./schema";
import type { Transaction } from "./employee-access";
import type { ReportingOrganisation } from "@/lib/worklog/types";

type Connection = typeof db | Transaction;

/** Organisations this person may report for now: TechSpecialist, and clients with open access. */
async function authorisedOrganisations(connection: Connection, employeeId: string) {
  const [rows, grants] = [
    await connection.select().from(organisations).orderBy(asc(organisations.name)),
    await connection
      .select({ organisationId: employeeOrganisations.organisationId })
      .from(employeeOrganisations)
      .where(and(eq(employeeOrganisations.employeeId, employeeId), isNull(employeeOrganisations.revokedAt))),
  ];
  const granted = new Set(grants.map((grant) => grant.organisationId));
  return {
    all: rows,
    mine: rows.filter((o) => o.isInternal || (o.kind === "client" && granted.has(o.id))),
  };
}

const available = (row: { isActive: boolean; archivedAt: Date | null }) => row.isActive && !row.archivedAt;

/** The choices shown by the Project / Service selector. Departments play no part. */
export async function reportingOptions(connection: Connection, employeeId: string): Promise<ReportingOrganisation[]> {
  const { mine } = await authorisedOrganisations(connection, employeeId);
  const open = mine.filter(available);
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

/** Why this person cannot report new work against the pair, or null when they can. */
export async function reportingProblem(
  connection: Connection,
  employeeId: string,
  organisationId: string,
  serviceId: string
): Promise<string | null> {
  const { all, mine } = await authorisedOrganisations(connection, employeeId);
  const organisation = all.find((o) => o.id === organisationId);
  const service = (await connection.select().from(organisationServices).where(eq(organisationServices.id, serviceId)).limit(1))[0];
  if (!organisation || !service) return "Choose a project or service.";
  if (service.organisationId !== organisation.id) return "That project or service does not belong to the organisation.";
  if (!mine.includes(organisation)) return `${organisation.name} is not one of your clients. Ask your administrator.`;
  if (!available(organisation) || !available(service)) return `${service.name} is not available for new work.`;
  return null;
}
