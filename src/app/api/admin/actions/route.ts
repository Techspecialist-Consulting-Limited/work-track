import { randomUUID } from "node:crypto";
import { connection } from "next/server";
import { NextResponse } from "next/server";
import { AuthzError, requireConfigAdmin, type WorkTrackMembership } from "@/lib/auth/authorize";
import { runAdminAction } from "@/lib/db/admin-actions";
import {
  createEmployeeInvitationAction,
  resendEmployeeInvitationAction,
  retryInvitationEmailAction,
  revokeEmployeeInvitationAction,
  type ActionResult,
} from "@/lib/db/worklog-actions";

type Payload = Record<string, unknown>;

/** Invitations keep their existing server actions; they check permission themselves. */
const INVITATIONS: Record<string, (membership: WorkTrackMembership, payload: Payload) => Promise<ActionResult>> = {
  createInvitation: (membership, p) =>
    createEmployeeInvitationAction(membership, {
      id: randomUUID(),
      email: String(p.email ?? ""),
      role: String(p.role ?? ""),
      departmentId: typeof p.departmentId === "string" ? p.departmentId : null,
      clientOrganisationIds: Array.isArray(p.clientOrganisationIds) ? p.clientOrganisationIds.map(String) : [],
    }),
  resendInvitation: (membership, p) => resendEmployeeInvitationAction(membership, { invitationId: String(p.invitationId) }),
  retryInvitationEmail: (membership, p) => retryInvitationEmailAction(membership, { invitationId: String(p.invitationId) }),
  revokeInvitation: (membership, p) => revokeEmployeeInvitationAction(membership, { invitationId: String(p.invitationId) }),
};

export async function POST(request: Request) {
  await connection();
  try {
    const membership = await requireConfigAdmin();
    // Only a same-origin script can send JSON with the session cookie.
    if (!request.headers.get("content-type")?.startsWith("application/json")) {
      return NextResponse.json({ ok: false, message: "Unsupported request." }, { status: 415 });
    }
    const body = (await request.json()) as { action?: unknown; payload?: unknown };
    const action = String(body.action ?? "");
    const payload = body.payload && typeof body.payload === "object" ? (body.payload as Payload) : {};
    const result = Object.hasOwn(INVITATIONS, action)
      ? await INVITATIONS[action](membership, payload)
      : await runAdminAction(membership, action, payload);
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof AuthzError) return NextResponse.json({ ok: false, message: e.message }, { status: e.status });
    console.error("[admin/actions]", e);
    return NextResponse.json({ ok: false, message: "Something went wrong. Try again." }, { status: 500 });
  }
}
