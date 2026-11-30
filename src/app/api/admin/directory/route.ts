import { connection } from "next/server";
import { NextResponse } from "next/server";
import { AuthzError, requireConfigAdmin } from "@/lib/auth/authorize";
import { loadAdminDirectory } from "@/lib/db/admin-directory";

/** Organisations, departments, people and invitations for the administration screens. */
export async function GET() {
  await connection();
  try {
    const admin = await requireConfigAdmin();
    const origin = process.env.AUTH_URL ?? process.env.NEXTAUTH_URL;
    return NextResponse.json(await loadAdminDirectory(admin.membershipId, origin), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    if (e instanceof AuthzError) return NextResponse.json({ message: e.message }, { status: e.status });
    console.error("[admin/directory]", e);
    return NextResponse.json({ message: "Something went wrong. Try again." }, { status: 500 });
  }
}
