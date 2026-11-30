import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { AuthPending, AuthStatus } from "@/components/auth/AuthShell";
import { SubmitButton } from "@/components/auth/SubmitButton";
import { signOutToLanding } from "@/app/login/actions";
import { auth } from "@/lib/auth/auth";
import { completeSignIn } from "@/lib/auth/complete-sign-in";
import { INVITE_TOKEN_COOKIE, WORKSPACE_ROLE_COOKIE } from "@/lib/auth/cookies";
import { ROLE_HOME, type WorkTrackRole } from "@/lib/auth/identity";
import { signInErrorMessage } from "@/lib/auth/sign-in-flow";
import { chooseWorkspace } from "./actions";

export const metadata: Metadata = { title: "Signing in" };

export const viewport: Viewport = { themeColor: "#0d0a22", colorScheme: "dark" };

const WORKSPACES: Record<WorkTrackRole, { title: string; description: string }> = {
  staff: { title: "Staff", description: "Log your tasks, work entries, breaks and overtime." },
  hr: { title: "HR / Head of Operations", description: "Team board, records, reports and exports." },
  chairman: { title: "Chairman", description: "Organisation-wide board and reports." },
};

async function CompleteContent({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  await connection();
  const { error } = await searchParams;

  if (error) {
    return <Blocked title="Sign-in didn’t finish" body={signInErrorMessage(error)!} />;
  }

  const session = await auth();
  if (!session?.user) redirect("/login");

  const { oid, tid, role } = session.user as { oid?: string; tid?: string; role?: string };
  if (!oid || !tid) {
    return (
      <Blocked
        title="We couldn’t verify your account"
        body="Microsoft didn’t return your account details. Sign in again with your work account."
      />
    );
  }

  const store = await cookies();
  const outcome = await completeSignIn({
    identity: { oid, tid, email: session.user.email, name: session.user.name },
    inviteToken: store.get(INVITE_TOKEN_COOKIE)?.value,
    preferences: [store.get(WORKSPACE_ROLE_COOKIE)?.value, role],
  });

  switch (outcome.kind) {
    case "enter":
      redirect(ROLE_HOME[outcome.role]);
    case "onboarding":
      redirect("/onboarding");
    case "choose-workspace":
      return <WorkspaceChooser roles={outcome.roles} />;
    case "open-invitation":
      return (
        <Blocked
          title="Open your invitation to finish"
          body="An invitation is waiting for this email address. Open the link in your invitation email, or ask your administrator to send it again."
        />
      );
    case "deactivated":
      return (
        <Blocked
          title="Account deactivated"
          body="Your WorkTrack account was deactivated. Ask an administrator to reactivate it before signing in again."
        />
      );
    case "invitation-failed":
      return <Blocked title="Invitation could not be accepted" body={outcome.message} />;
  }
}

/** A dead end with one way out: end the session and start over. */
function Blocked({ title, body }: { title: string; body: string }) {
  return (
    <AuthStatus title={title} body={body}>
      <form action={signOutToLanding}>
        <SubmitButton className="wt-ghost" pendingLabel="Signing out…">
          Back to sign in
        </SubmitButton>
      </form>
    </AuthStatus>
  );
}

/** Shown only after sign-in, and only to people who hold more than one role. */
function WorkspaceChooser({ roles }: { roles: WorkTrackRole[] }) {
  return (
    <AuthStatus
      title="Choose a workspace"
      body="Your account has more than one role. Sign out and back in to switch."
    >
      <ul className="wt-auth__choices">
        {roles.map((role) => (
          <li key={role}>
            <form action={chooseWorkspace}>
              <input type="hidden" name="role" value={role} />
              <SubmitButton className="wt-ghost wt-choice" pendingLabel="Opening…">
                {WORKSPACES[role].title}
                <small>{WORKSPACES[role].description}</small>
              </SubmitButton>
            </form>
          </li>
        ))}
      </ul>
    </AuthStatus>
  );
}

export default function AuthCompletePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  return (
    <Suspense fallback={<AuthPending label="Signing you in…" />}>
      <CompleteContent searchParams={searchParams} />
    </Suspense>
  );
}
