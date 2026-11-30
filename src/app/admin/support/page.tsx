import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { AdminShell } from "@/components/admin/AdminShell";
import { SupportInbox } from "@/components/support/SupportInbox";
import { getMembership } from "@/lib/auth/authorize";

export const metadata: Metadata = {
  title: "Help & Support",
  description: "Review and respond to staff requests.",
};

async function SupportContent() {
  await connection();
  const membership = await getMembership();
  if (!membership) redirect("/auth/complete");
  if (!membership.isConfigAdmin) {
    redirect(membership.role === "staff" ? "/" : "/executive");
  }

  return (
    <AdminShell section="support" membership={membership}>
      <SupportInbox />
    </AdminShell>
  );
}

export default function AdminSupportPage() {
  return (
    <Suspense
      fallback={
        <main className="grid min-h-dvh place-items-center bg-white text-[13px] text-[#4E536D]">
          Loading Help &amp; Support…
        </main>
      }
    >
      <SupportContent />
    </Suspense>
  );
}
