import { connection } from "next/server";
import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { AuthzError, getRequestMembership } from "@/lib/auth/authorize";
import { db } from "@/lib/db";
import { complaintMessageAttachments } from "@/lib/db/schema";
import {
  complaintStoragePath,
  getStorageConfig,
  sanitizeFileName,
  uploadAttachmentObject,
  validateAttachmentFile,
} from "@/lib/complaints/attachments";
import { listScope, requesterId, supportView } from "@/lib/complaints/access";
import { countUnread, createComplaintRecord, getComplaintRecords, newRequestProblem, supportActor } from "@/lib/complaints/server";
import { SUPPORT_LIMITS } from "@/lib/complaints/types";

/** Support requests. The table and path keep their earlier name, "complaints". */
export async function GET(request: Request) {
  await connection();
  try {
    const membership = await getRequestMembership(request);
    if (!membership) return NextResponse.json({ ok: false, message: "Authentication required." }, { status: 401 });

    const params = new URL(request.url).searchParams;
    const scope = listScope(membership, supportView(params.get("view")));
    if (!scope) return NextResponse.json({ ok: false, message: "You do not have access to these requests." }, { status: 403 });

    if (params.get("summary") === "1") {
      return NextResponse.json({
        ok: true,
        scope: scope.type,
        unread: await countUnread(scope),
        // Administrators are also told what is waiting in the inbox.
        ...(membership.isConfigAdmin ? { inboxUnread: await countUnread({ type: "management" }) } : {}),
      });
    }
    return NextResponse.json({ ok: true, complaints: await getComplaintRecords(scope), scope: scope.type });
  } catch (error) {
    if (error instanceof AuthzError) {
      return NextResponse.json({ ok: false, message: error.message }, { status: error.status });
    }
    return NextResponse.json({ ok: false, message: "Could not load requests." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const membership = await getRequestMembership(request);
    if (!membership) return NextResponse.json({ ok: false, message: "Authentication required." }, { status: 401 });
    const employeeId = requesterId(membership);
    if (!employeeId) {
      return NextResponse.json({ ok: false, message: "Support requests are sent from a staff workspace." }, { status: 403 });
    }

    const isMultipart = (request.headers.get("content-type") ?? "").includes("multipart/form-data");

    let subject = "";
    let description = "";
    let serviceId = "";
    let files: File[] = [];
    let attachmentIds: string[] = [];

    if (isMultipart) {
      const form = await request.formData();
      subject = String(form.get("subject") ?? "");
      description = String(form.get("description") ?? "");
      serviceId = String(form.get("serviceId") ?? "");
      files = form.getAll("files").filter((entry): entry is File => entry instanceof File);
    } else {
      const body = (await request.json().catch(() => ({}))) as {
        subject?: unknown;
        description?: unknown;
        serviceId?: unknown;
        attachmentIds?: unknown;
      } | null;
      subject = String(body?.subject ?? "");
      description = String(body?.description ?? "");
      serviceId = String(body?.serviceId ?? "");
      attachmentIds = Array.isArray(body?.attachmentIds) ? body.attachmentIds.map(String) : [];
    }

    const problem = newRequestProblem(subject, description);
    if (problem) return NextResponse.json({ ok: false, message: problem }, { status: 400 });

    // Fail before creating anything if attachments were requested but storage
    // is unavailable — a request with silently missing evidence is worse
    // than a clear "try again" error.
    const config = files.length ? getStorageConfig() : null;
    if (files.length && !config) {
      return NextResponse.json(
        { ok: false, message: "Attachment storage is not configured. Remove the files or contact an administrator." },
        { status: 503 }
      );
    }
    if (files.length > SUPPORT_LIMITS.files) {
      return NextResponse.json({ ok: false, message: `Attach up to ${SUPPORT_LIMITS.files} files.` }, { status: 400 });
    }

    // Every file is checked up front, so an unacceptable one is never dropped without saying so.
    const prepared: { bytes: ArrayBuffer; name: string; mimeType: string }[] = [];
    for (const file of files) {
      const bytes = await file.arrayBuffer();
      const check = validateAttachmentFile(file.name, file.type, bytes.byteLength);
      if (!check.ok || !check.mimeType) {
        return NextResponse.json({ ok: false, message: check.message ?? `${file.name} cannot be attached.` }, { status: 400 });
      }
      prepared.push({ bytes, name: file.name, mimeType: check.mimeType });
    }

    const result = await createComplaintRecord({
      employeeId,
      subject,
      description,
      serviceId,
      attachmentIds,
      actor: supportActor(membership, "staff"),
    });

    if (!result.ok) return NextResponse.json(result, { status: 400 });

    // Multipart submissions may carry files — store them against the opening
    // message so they appear with the request in the inbox.
    let uploadWarning: string | null = null;
    if (config) {
      let skipped = 0;
      for (const file of prepared) {
        const id = randomUUID();
        const storagePath = complaintStoragePath(result.complaintId, id, file.name);
        try {
          await uploadAttachmentObject(config, storagePath, file.bytes, file.mimeType);
        } catch {
          skipped += 1;
          continue;
        }
        await db.insert(complaintMessageAttachments).values({
          id,
          complaintId: result.complaintId,
          messageId: result.messageId,
          employeeId,
          fileName: sanitizeFileName(file.name),
          mimeType: file.mimeType,
          sizeBytes: file.bytes.byteLength,
          storagePath,
          uploadedByMembershipId: membership.membershipId,
        });
      }
      if (skipped) {
        uploadWarning = `${skipped} attachment${skipped === 1 ? "" : "s"} could not be uploaded. You can add ${skipped === 1 ? "it" : "them"} in a reply.`;
      }
    }

    return NextResponse.json({ ...result, ...(uploadWarning ? { warning: uploadWarning } : {}) });
  } catch (error) {
    if (error instanceof AuthzError) {
      return NextResponse.json({ ok: false, message: error.message }, { status: error.status });
    }
    return NextResponse.json({ ok: false, message: "Could not send your request." }, { status: 500 });
  }
}
