import { Suspense } from "react";
import type { Viewport } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { db } from "@/lib/db";
import { invitations } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { hashInvitationToken, invitationStatus, INVITATION_ROLES } from "@/lib/worklog/invitations";
import { AuthPending, AuthStatus } from "@/components/auth/AuthShell";
import { InviteSignIn } from "./InviteSignIn";

export const metadata = { title: "Invitation" };

export const viewport: Viewport = { themeColor: "#0d0a22", colorScheme: "dark" };

async function loadInvite(token: string) {
  const hash = hashInvitationToken(token);
  return (await db.select().from(invitations).where(eq(invitations.tokenHash, hash)).limit(1))[0];
}

async function InviteContent({ token }: { token: string }) {
  await connection();
  const invite = token ? await loadInvite(token) : undefined;
  const status = invite ? invitationStatus(invite) : "invalid";
  const roleOk = invite && (INVITATION_ROLES as readonly string[]).includes(invite.role);

  if (!invite || status !== "pending" || !roleOk) {
    const message =
      status === "accepted"
        ? "This invitation has already been used. Sign in from the WorkTrack home page."
        : status === "revoked"
          ? "This invitation has been revoked. Ask your administrator for a new one."
          : status === "expired"
            ? "This invitation has expired. Ask your administrator for a new one."
            : "This invitation link is invalid.";
    return (
      <AuthStatus title="Invitation unavailable" body={message}>
        <p className="wt-auth__body">
          <Link href="/login" className="wt-ghost">
            Go to sign in
          </Link>
        </p>
      </AuthStatus>
    );
  }

  return <InviteSignIn token={token} role={invite.role as "staff" | "hr"} email={invite.email} />;
}

export default function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  return (
    <Suspense fallback={<AuthPending label="Checking invitation…" />}>
      <InviteParams params={params} />
    </Suspense>
  );
}

async function InviteParams({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <InviteContent token={token} />;
}
