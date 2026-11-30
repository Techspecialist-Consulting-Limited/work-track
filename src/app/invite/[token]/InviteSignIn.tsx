import { AuthStatus } from "@/components/auth/AuthShell";
import { SubmitButton } from "@/components/auth/SubmitButton";
import { beginInvitationSignIn } from "../actions";

export function InviteSignIn({
  token,
  role,
  email,
}: {
  token: string;
  role: "staff" | "hr";
  email: string;
}) {
  const roleLabel = role === "hr" ? "HR / management" : "staff";

  return (
    <AuthStatus
      title="You’re invited to WorkTrack"
      body={
        <>
          This invitation is for <strong>{email}</strong> with <strong>{roleLabel}</strong> access.
          Use that Microsoft account and you’ll go straight to your workspace. The link works once
          and expires 14 days after it was created.
        </>
      }
    >
      <form action={beginInvitationSignIn.bind(null, token)}>
        <SubmitButton className="wt-cta" pendingLabel="Connecting to Microsoft…">
          Sign in to WorkTrack
        </SubmitButton>
      </form>
    </AuthStatus>
  );
}
