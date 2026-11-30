"use client";

import { useActionState, useEffect } from "react";
import { startSignIn, type SignInState } from "./actions";

export function SignInPanel({ initialError }: { initialError: string | null }) {
  const [state, action, pending] = useActionState<SignInState>(startSignIn, {
    error: initialError,
  });

  // Coming back from Microsoft with the browser's Back button can restore this
  // page from cache still showing "Connecting"; reload to make it usable.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  return (
    <form action={action} className="wt-auth__action">
      <button type="submit" className="wt-cta" disabled={pending} aria-busy={pending}>
        {pending ? (
          <>
            <span className="wt-spinner" aria-hidden="true" />
            Connecting to Microsoft…
          </>
        ) : (
          "Sign in to WorkTrack"
        )}
      </button>
      <span className="sr-only" role="status">
        {pending ? "Connecting to Microsoft" : ""}
      </span>
      {state.error && !pending ? (
        <p className="wt-alert" role="alert">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
