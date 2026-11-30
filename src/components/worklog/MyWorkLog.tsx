"use client";

import { useSyncExternalStore } from "react";
import { StaffWorkspace } from "@/components/staff/StaffWorkspace";
import { ViewportDebug } from "./ViewportDebug";

const never = () => () => {};

export function MyWorkLog() {
  // Times and dates are drawn in the browser only, so the first server render stays neutral.
  const mounted = useSyncExternalStore(never, () => true, () => false);
  if (!mounted) {
    return <div className="grid min-h-dvh place-items-center text-sm text-[#555A78]">Loading your work log…</div>;
  }
  return (
    <>
      <StaffWorkspace />
      <ViewportDebug />
    </>
  );
}
