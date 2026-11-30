"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth/auth";
import { listMembershipsForIdentity } from "@/lib/auth/authorize";
import { flowCookieOptions, WORKSPACE_ROLE_COOKIE, WORKSPACE_ROLE_MAX_AGE } from "@/lib/auth/cookies";
import { ROLE_HOME } from "@/lib/auth/identity";

/**
 * Opens one of the workspaces the signed-in person already holds. The submitted
 * role is checked against their active memberships; it can select, never grant.
 */
export async function chooseWorkspace(formData: FormData): Promise<void> {
  const session = await auth();
  const oid = (session?.user as { oid?: string } | undefined)?.oid;
  const tid = (session?.user as { tid?: string } | undefined)?.tid;
  if (!oid || !tid) redirect("/login");

  const requested = formData.get("role");
  const held = await listMembershipsForIdentity({ tid, oid });
  const membership = held.find((m) => m.role === requested);
  if (!membership) redirect("/auth/complete");

  (await cookies()).set(
    WORKSPACE_ROLE_COOKIE,
    membership.role,
    flowCookieOptions(WORKSPACE_ROLE_MAX_AGE)
  );
  redirect(ROLE_HOME[membership.role]);
}
