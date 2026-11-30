"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { signIn } from "@/lib/auth/auth";
import { SIGN_IN_FLOW_COOKIES } from "@/lib/auth/cookies";
import { DEV_PROVIDER_ID } from "@/lib/auth/dev/accounts.mjs";
import { mockAuthEnabled } from "@/lib/env/environment.mjs";

/** Development only: signs in as one of the placeholder accounts. */
export async function signInAsDevAccount(formData: FormData): Promise<void> {
  if (!mockAuthEnabled()) throw new Error("Development sign-in is not available.");
  const store = await cookies();
  for (const name of SIGN_IN_FLOW_COOKIES) store.delete(name);
  await signIn(DEV_PROVIDER_ID, { account: String(formData.get("account")), redirectTo: "/auth/complete" });
  redirect("/login"); // unreachable — signIn redirects
}
