import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { TeamBoard } from "@/components/executive/TeamBoard";
import { requirePageAccess } from "@/lib/auth/authorize";

export const metadata: Metadata = {
  title: "Team Board",
  description: "Who has reported work on a day, on what, and for how long.",
};

async function ExecutiveContent() {
  await connection();
  await requirePageAccess(["hr", "chairman"]);
  return <TeamBoard />;
}

export default function ExecutivePage() {
  return (
    <Suspense fallback={<main className="grid min-h-dvh place-items-center bg-[#F7F7FC] text-[12px] text-[#737A96]">Loading board…</main>}>
      <ExecutiveContent />
    </Suspense>
  );
}
