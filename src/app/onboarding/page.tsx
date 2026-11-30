import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { AuthPending, AuthStatus } from "@/components/auth/AuthShell";
import { auth } from "@/lib/auth/auth";
import { hasPendingEmployeeInvitation, identityAccessState } from "@/lib/auth/authorize";
import { OnboardingForm } from "./OnboardingForm";

export const metadata: Metadata = { title: "Set up your account" };

export const viewport: Viewport = { themeColor: "#0d0a22", colorScheme: "dark" };

async function OnboardingContent() {
  await connection();
  const session = await auth();
  const user = session?.user;
  const oid = (user as { oid?: string } | undefined)?.oid;
  const tid = (user as { tid?: string } | undefined)?.tid;
  if (!oid || !tid) redirect("/login");

  const access = await identityAccessState({ oid, tid });
  if (access === "active") redirect("/");
  if (access === "deactivated") {
    return (
      <AuthStatus
        title="Account deactivated"
        body="Your WorkTrack account was deactivated. Ask an administrator to reactivate it before signing in again."
      />
    );
  }
  // Invited people finish setup through their link, not self-service.
  if (await hasPendingEmployeeInvitation(user?.email)) redirect("/auth/complete");

  return (
    <AuthStatus
      title="Set up your account"
      body="Confirm your details to start recording your work. An administrator assigns your department and any client access."
    >
      <OnboardingForm initialName={user?.name ?? ""} />
    </AuthStatus>
  );
}

export default function OnboardingPage() {
  return (
    <Suspense fallback={<AuthPending label="Loading…" />}>
      <OnboardingContent />
    </Suspense>
  );
}
