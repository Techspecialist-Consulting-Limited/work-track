import "server-only";
import { eq } from "drizzle-orm";
import { db } from "./index";
import { employeeOrganisations, organisations } from "./schema";

export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** TechSpecialist itself: the marked organisation, or the only employer before it is marked. */
export async function internalEmployerId(tx: Transaction): Promise<string | null> {
  const employers = await tx
    .select({ id: organisations.id, isInternal: organisations.isInternal, isActive: organisations.isActive })
    .from(organisations)
    .where(eq(organisations.kind, "employer"));
  const internal = employers.find((row) => row.isInternal);
  if (internal) return internal.id;
  const active = employers.filter((row) => row.isActive);
  return active.length === 1 ? active[0].id : null;
}

/** Adds client access. An existing grant is left as it is. */
export async function grantClientAccess(
  tx: Transaction,
  employeeId: string,
  organisationId: string,
  grantedByMembershipId: string | null
): Promise<boolean> {
  const added = await tx
    .insert(employeeOrganisations)
    .values({ employeeId, organisationId, grantedByMembershipId })
    .onConflictDoNothing()
    .returning({ id: employeeOrganisations.id });
  return added.length > 0;
}
