"use client";

import { AuthStatus } from "@/components/auth/AuthShell";

/** Shown when finishing sign-in fails, for example if the database is unreachable. */
export default function SignInError({ retry }: { error: Error; retry: () => void }) {
  return (
    <AuthStatus
      title="We couldn’t finish signing you in"
      body="Something went wrong on our side. Try again, and tell your administrator if it keeps happening."
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          retry();
        }}
      >
        <button type="submit" className="wt-ghost">
          Try again
        </button>
      </form>
    </AuthStatus>
  );
}
