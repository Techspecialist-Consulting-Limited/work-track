import { connection } from "next/server";
import { NextResponse } from "next/server";
import { AuthzError, getRequestMembership, type WorkTrackMembership } from "@/lib/auth/authorize";
import { requestMode, supportView, type SupportView } from "@/lib/complaints/access";
import {
  addComplaintReply,
  getComplaintById,
  getComplaintRecords,
  markComplaintRead,
  setComplaintStatus,
  supportActor,
  withdrawComplaint,
} from "@/lib/complaints/server";
import type { ComplaintStatus } from "@/lib/complaints/types";

type Params = { params: Promise<{ id: string }> };

/** The request and the side this person acts on. A request they may not see is "not found". */
async function ensureAccess(membership: WorkTrackMembership, complaintId: string, view: SupportView | undefined) {
  const row = await getComplaintById(complaintId);
  const mode = row ? requestMode(membership, row.employeeId, view) : null;
  if (!row || !mode) return { ok: false as const, status: 404, message: "Request not found." };
  return { ok: true as const, row, mode };
}

const viewOf = (request: Request) => supportView(new URL(request.url).searchParams.get("view"));

export async function GET(request: Request, { params }: Params) {
  await connection();
  try {
    const membership = await getRequestMembership(request);
    if (!membership) return NextResponse.json({ ok: false, message: "Authentication required." }, { status: 401 });
    const { id } = await params;
    const access = await ensureAccess(membership, id, viewOf(request));
    if (!access.ok) return NextResponse.json({ ok: false, message: access.message }, { status: access.status });

    await markComplaintRead(id, access.mode);

    const scope = access.mode === "management"
      ? { type: "management" as const }
      : { type: "staff" as const, employeeId: access.row.employeeId };
    const [complaint] = await getComplaintRecords(scope, id);
    if (!complaint) return NextResponse.json({ ok: false, message: "Request not found." }, { status: 404 });
    return NextResponse.json({ ok: true, complaint });
  } catch (error) {
    if (error instanceof AuthzError) {
      return NextResponse.json({ ok: false, message: error.message }, { status: error.status });
    }
    return NextResponse.json({ ok: false, message: "Could not load the request." }, { status: 500 });
  }
}

export async function POST(request: Request, { params }: Params) {
  await connection();
  try {
    const membership = await getRequestMembership(request);
    if (!membership) return NextResponse.json({ ok: false, message: "Authentication required." }, { status: 401 });
    const { id } = await params;
    const access = await ensureAccess(membership, id, viewOf(request));
    if (!access.ok) return NextResponse.json({ ok: false, message: access.message }, { status: access.status });

    const body = ((await request.json().catch(() => null)) ?? {}) as {
      type?: "reply" | "setStatus" | "markRead" | "reopen" | "withdraw";
      body?: string;
      attachmentIds?: string[];
      requestInfo?: boolean;
      toStatus?: ComplaintStatus;
      note?: string;
      resolutionBody?: string;
      reason?: string;
    };
    const attachmentIds = Array.isArray(body.attachmentIds) ? body.attachmentIds.map(String) : [];
    const actor = supportActor(membership, access.mode);

    if (body.type === "markRead") {
      await markComplaintRead(id, access.mode);
      return NextResponse.json({ ok: true });
    }

    if (body.type === "reply") {
      const result = await addComplaintReply({
        complaintId: id,
        actor,
        senderType: access.mode,
        body: String(body.body ?? ""),
        attachmentIds,
        requestInfo: access.mode === "management" ? Boolean(body.requestInfo) : false,
      });
      if (!result.ok) return NextResponse.json(result, { status: 400 });
      return NextResponse.json(result);
    }

    if (body.type === "setStatus") {
      if (access.mode !== "management") {
        return NextResponse.json({ ok: false, message: "Only an administrator can change a request’s status." }, { status: 403 });
      }
      const result = await setComplaintStatus({
        complaintId: id,
        actor,
        toStatus: body.toStatus as ComplaintStatus,
        note: body.note === undefined ? undefined : String(body.note),
        resolutionBody: body.resolutionBody === undefined ? undefined : String(body.resolutionBody),
      });
      if (!result.ok) return NextResponse.json(result, { status: 400 });
      return NextResponse.json(result);
    }

    if (body.type === "reopen") {
      if (access.mode !== "staff") {
        return NextResponse.json({ ok: false, message: "Only the person who sent this request can reopen it here." }, { status: 403 });
      }
      if (access.row.status !== "resolved") {
        return NextResponse.json({ ok: false, message: "Only a resolved request can be reopened." }, { status: 409 });
      }
      const reason = String(body.reason ?? "").trim();
      if (reason.length < 5) {
        return NextResponse.json({ ok: false, message: "Say what still needs attention." }, { status: 400 });
      }
      const reply = await addComplaintReply({
        complaintId: id,
        actor,
        senderType: "staff",
        body: `Reopening this request: ${reason}`,
        attachmentIds,
      });
      if (!reply.ok) return NextResponse.json(reply, { status: 400 });
      const result = await setComplaintStatus({
        complaintId: id,
        actor,
        toStatus: "reopened",
        note: reason,
        actorSide: "staff",
      });
      if (!result.ok) return NextResponse.json(result, { status: 400 });
      return NextResponse.json({ ok: true });
    }

    if (body.type === "withdraw") {
      if (access.mode !== "staff") {
        return NextResponse.json({ ok: false, message: "Only the person who sent this request can withdraw it." }, { status: 403 });
      }
      const result = await withdrawComplaint({ complaintId: id, actor });
      if (!result.ok) return NextResponse.json(result, { status: 400 });
      return NextResponse.json(result);
    }

    return NextResponse.json({ ok: false, message: "Unknown action." }, { status: 400 });
  } catch (error) {
    if (error instanceof AuthzError) {
      return NextResponse.json({ ok: false, message: error.message }, { status: error.status });
    }
    return NextResponse.json({ ok: false, message: "That could not be saved." }, { status: 500 });
  }
}
