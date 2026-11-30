import { cache, Suspense, type CSSProperties } from "react";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { connection } from "next/server";
import { AuthShell } from "@/components/auth/AuthShell";
import { ProfileMenu } from "@/components/worklog/ProfileMenu";
import { getMembership } from "@/lib/auth/authorize";
import { ROLE_HOME, type WorkTrackRole } from "@/lib/auth/identity";
import { signInErrorMessage } from "@/lib/auth/sign-in-flow";
import { SignInPanel } from "./SignInPanel";

export const metadata: Metadata = { title: "Welcome" };

export const viewport: Viewport = { themeColor: "#0d0a22", colorScheme: "dark" };

type SearchParams = Promise<{ error?: string | string[] }>;

/** Staggers the page-load sequence. */
const delay = (ms: number) => ({ "--wt-delay": `${ms}ms` }) as CSSProperties;

const WORKSPACE: Record<WorkTrackRole, { role: string; open: string }> = {
  staff: { role: "Staff", open: "Open My Work Log" },
  hr: { role: "HR", open: "Open Team Board" },
  chairman: { role: "Chairman", open: "Open Team Board" },
};

/**
 * Who is signed in with working access, if anyone. Anything else, including a failed
 * lookup, gets the sign-in button, so the way in never depends on this.
 */
const signedInMember = cache(async () => {
  // Reading the session belongs to the request, never to the prerendered page.
  await connection();
  try {
    return await getMembership();
  } catch (error) {
    unstable_rethrow(error);
    console.error("[auth] could not check who is signed in", error);
    return null;
  }
});

/** The profile in the top corner. */
async function Account() {
  const member = await signedInMember();
  if (!member) return null;
  const jobTitle = member.employee?.jobTitle ?? "";
  return (
    <ProfileMenu
      name={member.employee?.fullName ?? member.user.name ?? "Your account"}
      role={jobTitle || WORKSPACE[member.role].role}
      avatarUrl={member.employee?.avatarUrl ?? undefined}
      jobTitle={jobTitle}
      editable={Boolean(member.employeeId) && member.role !== "chairman"}
      isAdministrator={member.isConfigAdmin}
    />
  );
}

/** The way in: into your workspace when signed in, otherwise sign-in. */
async function Entry({ searchParams }: { searchParams: SearchParams }) {
  const { error } = await searchParams;
  // A failed sign-in is always explained, with the button to try again.
  const member = error ? null : await signedInMember();
  if (member) {
    return (
      <div className="wt-auth__action">
        <Link href={ROLE_HOME[member.role]} className="wt-cta">
          {WORKSPACE[member.role].open}
        </Link>
      </div>
    );
  }
  return (
    <>
      <SignInPanel initialError={signInErrorMessage(error)} />
      {developmentSignIn()}
    </>
  );
}

/** Mock accounts for development. Production builds drop this entirely. */
function developmentSignIn() {
  if (process.env.NODE_ENV === "production") return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DevSignIn } = require("./dev/DevSignIn") as typeof import("./dev/DevSignIn");
  return <DevSignIn />;
}

export default function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <AuthShell
      account={
        <Suspense fallback={null}>
          <Account />
        </Suspense>
      }
    >
      <p className="wt-rise wt-auth__eyebrow" style={delay(150)}>
        Welcome to WorkTrack
      </p>
      <h1 className="wt-rise wt-auth__headline" style={delay(230)}>
        Make every workday count.
      </h1>
      <p className="wt-rise wt-auth__support" style={delay(340)}>
        Track your work. Stay aligned. Move forward.
      </p>
      <div className="wt-rise" style={{ ...delay(450), width: "100%" }}>
        {/* Empty until we know who this is, so a signed-in person never sees sign-in flash by. */}
        <Suspense fallback={<div className="wt-auth__action" style={{ minHeight: "3.5rem" }} />}>
          <Entry searchParams={searchParams} />
        </Suspense>
      </div>
    </AuthShell>
  );
}
