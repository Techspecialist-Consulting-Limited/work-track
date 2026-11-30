"use server";

import { cookies } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";
import { signIn, signOut } from "@/lib/auth/auth";
import { SIGN_IN_FLOW_COOKIES } from "@/lib/auth/cookies";

export interface SignInState {
  error: string | null;
}

/**
 * The single sign-in. Takes no input: nobody chooses a role before (or by)
 * authenticating. Leftover invitation and workspace cookies are cleared so an
 * earlier flow on this browser cannot steer this one.
 */
export async function startSignIn(): Promise<SignInState> {
  const store = await cookies();
  for (const name of SIGN_IN_FLOW_COOKIES) store.delete(name);
  try {
    await signIn("microsoft-entra-id", { redirectTo: "/auth/complete" });
  } catch (error) {
    // A successful start is a redirect to Microsoft, thrown by Next.js.
    unstable_rethrow(error);
    console.error("[auth] sign-in could not start", error);
    return { error: "Couldn’t reach Microsoft sign-in. Check your connection and try again." };
  }
  redirect("/login"); // unreachable — signIn redirects
}

/** Ends the WorkTrack session and returns to the landing page. */
export async function signOutToLanding(): Promise<void> {
  await signOut({ redirectTo: "/login" });
}
