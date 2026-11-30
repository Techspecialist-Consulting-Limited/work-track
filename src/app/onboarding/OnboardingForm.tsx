"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { completeStaffOnboardingAction } from "./actions";

/**
 * First-time setup. Everyone starts the same way; an administrator assigns the
 * department and any client access afterwards.
 */
export function OnboardingForm({ initialName }: { initialName: string }) {
  const router = useRouter();
  const [jobTitle, setJobTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <form
      className="wt-form"
      onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        startTransition(async () => {
          const result = await completeStaffOnboardingAction({ jobTitle });
          if (result.ok) {
            router.replace("/");
            router.refresh();
          } else {
            setError(result.message);
          }
        });
      }}
    >
      {error ? <p className="wt-alert" role="alert">{error}</p> : null}
      {initialName ? (
        <label>
          Name
          <input value={initialName} readOnly />
        </label>
      ) : null}
      <label>
        Job title (optional)
        <input
          value={jobTitle}
          onChange={(event) => setJobTitle(event.target.value)}
          maxLength={80}
          placeholder="e.g. Support Engineer"
          autoComplete="organization-title"
        />
      </label>
      <button type="submit" className="wt-cta" disabled={pending}>
        {pending ? <span className="wt-spinner" aria-hidden="true" /> : null}
        {pending ? "Setting up…" : "Finish setup"}
      </button>
    </form>
  );
}
