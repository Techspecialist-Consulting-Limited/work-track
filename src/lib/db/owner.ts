import "server-only";
import { eq } from "drizzle-orm";
import { memberships, worktrackOwner } from "./schema";
import type { db } from "./index";
import type { Transaction } from "./employee-access";

/** The owner is a Microsoft identity: every membership of it is protected. */
export interface OwnerIdentity {
  membershipId: string;
  tenantId: string;
  objectId: string;
}

export async function ownerIdentity(connection: typeof db | Transaction): Promise<OwnerIdentity | null> {
  const row = (
    await connection
      .select({ membershipId: memberships.id, tenantId: memberships.microsoftTenantId, objectId: memberships.microsoftObjectId })
      .from(worktrackOwner)
      .innerJoin(memberships, eq(worktrackOwner.membershipId, memberships.id))
      .limit(1)
  )[0];
  return row ?? null;
}

export const isIdentity = (owner: OwnerIdentity | null, identity: { tenantId: string; objectId: string }) =>
  Boolean(owner) && owner!.tenantId === identity.tenantId && owner!.objectId === identity.objectId;
