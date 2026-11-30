import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Analytics } from "@/components/executive/Analytics";
import { requirePageAccess } from "@/lib/auth/authorize";

export const metadata: Metadata = {
  title: "Analytics & Reports",
  description: "Filter, compare and export reported work.",
};

async function ReportsContent() {
  await connection();
  await requirePageAccess(["hr", "chairman"]);
  return <Analytics />;
}

export default function ReportsPage() {
  return (
    <Suspense fallback={<main className="grid min-h-dvh place-items-center bg-[#F7F7FC] text-[12px] text-[#737A96]">Loading Analytics &amp; Reports…</main>}>
      <ReportsContent />
    </Suspense>
  );
}
