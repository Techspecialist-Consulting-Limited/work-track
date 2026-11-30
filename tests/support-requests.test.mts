// Help & Support: the real API routes on a temporary in-memory Postgres and local file storage.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "./support/server";
import { createStorageServer } from "../scripts/dev/storage-server.mjs";
import { listScope, requestMode } from "../src/lib/complaints/access";
import type { ComplaintRecord } from "../src/lib/complaints/types";
import type * as Requests from "../src/app/api/complaints/route";
import type * as OneRequest from "../src/app/api/complaints/[id]/route";
import type * as Uploads from "../src/app/api/complaints/attachments/route";
import type * as OneFile from "../src/app/api/complaints/attachments/[id]/route";

type Modules = { requests: typeof Requests; request: typeof OneRequest; uploads: typeof Uploads; file: typeof OneFile };
let api: Modules;
let server: Awaited<ReturnType<typeof startServer<Modules>>>;
let storage: ReturnType<typeof createStorageServer>;
const folder = mkdtempSync(join(tmpdir(), "worktrack-support-"));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ME = id(1), OTHER = id(2), HR = id(3), ADMIN = id(4), CLIENT = id(21), DEPARTMENT = id(31), OLD = id(61), OLD_MESSAGE = id(62), OLD_FILE = id(63);

/** The person signed in, and which workspace they are in. */
const as = (who: string, role: "staff" | "hr" | "chairman" = "staff") => {
  (globalThis as Record<string, unknown>).__worktrackSession = { user: { id: who, oid: who, tid: "t", role } };
};

type Reply = { ok: boolean; message?: string; complaints?: ComplaintRecord[]; complaint?: ComplaintRecord; complaintId?: string; reference?: string; unread?: number; inboxUnread?: number; attachment?: { id: string }; warning?: string };
const read = async (response: Response) => ({ status: response.status, ...((await response.json()) as Reply) });
const url = (path: string) => `http://localhost${path}`;
const list = async (query = "") => read(await api.requests.GET(new Request(url(`/api/complaints${query}`))));
const submit = async (body: unknown) =>
  read(await api.requests.POST(new Request(url("/api/complaints"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })));
const submitForm = async (fields: Record<string, string>, files: File[]) => {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  for (const file of files) form.append("files", file);
  return read(await api.requests.POST(new Request(url("/api/complaints"), { method: "POST", body: form })));
};
const params = (value: string) => ({ params: Promise.resolve({ id: value }) });
const open = async (complaint: string, query = "") => read(await api.request.GET(new Request(url(`/api/complaints/${complaint}${query}`)), params(complaint)));
const act = async (complaint: string, body: Record<string, unknown>, query = "") =>
  read(await api.request.POST(new Request(url(`/api/complaints/${complaint}${query}`), { method: "POST", body: JSON.stringify(body) }), params(complaint)));
const upload = async (complaint: string, name = "proof.txt", type = "text/plain") => {
  const form = new FormData();
  form.set("complaintId", complaint);
  form.set("file", new File(["made-up file"], name, { type }));
  return read(await api.uploads.POST(new Request(url("/api/complaints/attachments"), { method: "POST", body: form })));
};
const download = (file: string) => api.file.GET(new Request(url(`/api/complaints/attachments/${file}`)), params(file));

const rows = async <T = Record<string, unknown>,>(text: string) => (await server.database.query<T>(text)).rows;
const one = async <T = Record<string, unknown>,>(text: string) => (await rows<T>(text))[0];
const total = async (table: string) => Number((await one<{ n: number }>(`select count(*)::int n from ${table}`)).n);
const row = (complaint: string) => one<Record<string, unknown>>(`select * from complaints where id = '${complaint}'`);
const history = async () => JSON.stringify([
  await rows(`select * from complaints where id = '${OLD}'`),
  await rows(`select * from complaint_messages where complaint_id = '${OLD}' order by created_at, id`),
  await rows(`select * from complaint_status_history where complaint_id = '${OLD}' order by changed_at, id`),
  await rows(`select * from complaint_message_attachments where complaint_id = '${OLD}' order by id`),
]);
let before_history = "";
const granted = async () => [await total("employee_organisations"), await total("organisation_services"), await total("organisations"), await total("worktrack_memberships")];
let grants: number[] = [];

const request = (subject = "A service is missing", description = "Please add the made-up service for my client.") => ({ subject, description });

before(async () => {
  storage = createStorageServer({ root: folder, key: "local-test-key" });
  await new Promise<void>((done) => storage.listen(0, "127.0.0.1", done));
  Object.assign(process.env, {
    WORKTRACK_ENV: "test", DATABASE_URL: "postgres://u:p@127.0.0.1:1/test",
    SUPABASE_URL: `http://127.0.0.1:${(storage.address() as AddressInfo).port}`, SUPABASE_SERVICE_ROLE_KEY: "local-test-key",
  });
  server = await startServer<Modules>("support-requests", `
    export * as requests from "./src/app/api/complaints/route";
    export * as request from "./src/app/api/complaints/[id]/route";
    export * as uploads from "./src/app/api/complaints/attachments/route";
    export * as file from "./src/app/api/complaints/attachments/[id]/route";`);
  api = server.modules;
  await server.database.exec(`
    insert into departments (id, name) values ('${DEPARTMENT}', 'Engineering');
    insert into organisations (id, name, kind) values ('${CLIENT}', 'Made-up Client', 'client');
    insert into employees (id, full_name, job_title, department, department_id) values
      ('${ME}', 'Made-up Staff', 'Developer', 'Old text', '${DEPARTMENT}'),
      ('${OTHER}', 'Made-up Colleague', 'Analyst', '', null),
      ('${HR}', 'Made-up HR Officer', 'Officer', 'People', null),
      ('${ADMIN}', 'Made-up Administrator', 'Head', '', null);
    update employees set work_arrangement = 'client_site', client_organisation_id = '${CLIENT}' where id = '${ME}';
    insert into worktrack_memberships (role, microsoft_tenant_id, microsoft_object_id, employee_id, is_config_admin) values
      ('staff', 't', 'me', '${ME}', false), ('staff', 't', 'other', '${OTHER}', false), ('hr', 't', 'hr', '${HR}', false),
      ('staff', 't', 'admin', '${ADMIN}', true), ('hr', 't', 'admin', '${ADMIN}', true),
      ('chairman', 't', 'chair', null, false), ('chairman', 't', 'chair-admin', null, true);

    -- A conversation as the earlier application stored it.
    insert into complaints (id, reference, employee_id, subject, description, status, submitted_at, last_message_at, unread_by_management, unread_by_staff, assigned_to_label)
      values ('${OLD}', 'WT-0007', '${ME}', 'Old complaint about a laptop', 'Made-up complaint recorded before the change.', 'resolved', '2026-01-05 09:00+01', '2026-01-06 10:00+01', false, true, 'HR desk');
    insert into complaint_messages (id, complaint_id, sender_type, sender_name, sender_role, body, created_at) values
      ('${OLD_MESSAGE}', '${OLD}', 'staff', 'Made-up Staff', 'Staff', 'Made-up complaint recorded before the change.', '2026-01-05 09:00+01'),
      (gen_random_uuid(), '${OLD}', 'management', 'Former HR', 'HR', 'We have received your complaint.', '2026-01-06 09:00+01'),
      (gen_random_uuid(), '${OLD}', 'system', 'WorkTrack', null, 'Status changed from In Progress to Resolved.', '2026-01-06 10:00+01');
    insert into complaint_status_history (complaint_id, to_status, changed_by_name, changed_by_role, changed_at) values ('${OLD}', 'resolved', 'Former HR', 'HR', '2026-01-06 10:00+01');
    insert into complaint_message_attachments (id, complaint_id, message_id, employee_id, file_name, mime_type, size_bytes, storage_path)
      values ('${OLD_FILE}', '${OLD}', '${OLD_MESSAGE}', '${ME}', 'old-photo.txt', 'text/plain', 3, 'complaints/${OLD}/old-photo.txt');
  `);
  await fetch(`${process.env.SUPABASE_URL}/storage/v1/object/worktrack-evidence/complaints/${OLD}/old-photo.txt`, {
    method: "POST", headers: { apikey: "local-test-key", "Content-Type": "text/plain" }, body: "old",
  });
  before_history = await history();
  grants = await granted();
});

after(async () => {
  await new Promise((done) => storage.close(done));
  rmSync(folder, { recursive: true, force: true });
});

test("access follows the workspace and administrator permission", () => {
  const staff = { role: "staff" as const, employeeId: "a", isConfigAdmin: false };
  const adminStaff = { ...staff, isConfigAdmin: true };
  const chair = { role: "chairman" as const, employeeId: null, isConfigAdmin: false };
  assert.deepEqual(listScope(staff), { type: "staff", employeeId: "a" });
  assert.equal(listScope(staff, "inbox"), null);
  assert.deepEqual(listScope(adminStaff), { type: "staff", employeeId: "a" }, "an administrator's own screen shows their own requests");
  assert.deepEqual(listScope(adminStaff, "inbox"), { type: "management" });
  assert.equal(listScope(chair), null);
  assert.deepEqual(listScope({ ...chair, isConfigAdmin: true }), { type: "management" });
  assert.equal(listScope({ ...chair, isConfigAdmin: true }, "mine"), null);
  assert.equal(requestMode(staff, "a"), "staff");
  assert.equal(requestMode(staff, "b"), null);
  assert.equal(requestMode(staff, "a", "inbox"), null);
  assert.equal(requestMode(adminStaff, "a"), "staff");
  assert.equal(requestMode(adminStaff, "a", "inbox"), "management");
  assert.equal(requestMode(adminStaff, "b"), "management");
  assert.equal(requestMode(adminStaff, "b", "mine"), null);
});

let mine = "";

test("a person sends a request, and administrators receive it", async () => {
  as("me");
  const sent = await submit(request());
  assert.equal(sent.status, 200, sent.message);
  assert.equal(sent.reference, "WT-0008", "references carry on from the existing ones");
  mine = sent.complaintId!;
  const saved = await row(mine);
  assert.deepEqual([saved.status, saved.unread_by_management, saved.unread_by_staff, saved.employee_id], ["new", true, false, ME]);

  as("admin", "hr");
  const inbox = await list("?view=inbox");
  const found = inbox.complaints!.find((c) => c.id === mine)!;
  assert.deepEqual(found.employee, { id: ME, name: "Made-up Staff", employeeCode: ME.slice(0, 8).toUpperCase(), department: "Engineering", jobTitle: "Developer", active: true },
    "no in-house or client-site label");
  assert.equal((await list("?view=inbox&summary=1")).unread, 1);
});

test("empty or invalid submissions are refused and nothing is stored", async () => {
  as("me");
  const count = await total("complaints");
  for (const [body, message] of [
    [{}, /subject/i], [request("  "), /subject/i], [request("Valid subject", "   short  "), /at least 10/], [request("x".repeat(201)), /under 200/],
    [request("Valid subject", "y".repeat(5001)), /under 5000/], [null, /subject/i],
  ] as const) {
    const reply = await submit(body);
    assert.equal(reply.status, 400);
    assert.match(reply.message!, message);
  }
  const wrong = await submitForm(request(), [new File(["x"], "program.exe", { type: "application/x-msdownload" })]);
  assert.equal(wrong.status, 400, "an unacceptable file is not silently dropped");
  const many = await submitForm(request(), Array.from({ length: 11 }, (_, i) => new File(["x"], `${i}.txt`, { type: "text/plain" })));
  assert.match(many.message!, /up to 10/);
  assert.equal(await total("complaints"), count);
});

test("attachments are stored with the request and opened only by those allowed", async () => {
  as("me");
  const sent = await submitForm(request("With a screenshot"), [new File(["made-up file"], "screen.txt", { type: "text/plain" })]);
  assert.equal(sent.status, 200, sent.message);
  const attachment = (await open(sent.complaintId!)).complaint!.messages[0].attachments[0];
  assert.equal(attachment.fileName, "screen.txt");
  const own = await download(attachment.id);
  assert.equal(own.status, 302);
  assert.equal(await (await fetch(own.headers.get("location")!)).text(), "made-up file");
  as("admin", "hr");
  assert.equal((await download(attachment.id)).status, 302);
  for (const [who, role] of [["other", "staff"], ["hr", "hr"], ["chair", "chairman"]] as const) {
    as(who, role);
    assert.equal((await download(attachment.id)).status, 404, `${who} may not open it`);
  }
});

test("simultaneous requests each get their own reference", async () => {
  as("other");
  const results = await Promise.all([1, 2, 3, 4, 5].map((n) => submit(request(`Request ${n}`))));
  assert.deepEqual(results.map((r) => r.status), [200, 200, 200, 200, 200]);
  assert.equal(new Set(results.map((r) => r.reference)).size, 5);
});

test("HR with a staff profile can use it; someone without one cannot", async () => {
  as("hr", "hr");
  const sent = await submit(request("Cannot record my work"));
  assert.equal(sent.status, 200, sent.message);
  assert.deepEqual((await list("?view=mine")).complaints!.map((c) => c.id), [sent.complaintId]);
  assert.equal((await one<{ sender_role: string }>(`select sender_role from complaint_messages where complaint_id = '${sent.complaintId}'`)).sender_role, "Staff");
  assert.equal((await list("?view=inbox")).status, 403);
  as("chair", "chairman");
  assert.equal((await submit(request())).status, 403);
  assert.equal((await list()).status, 403);
  as("chair-admin", "chairman");
  assert.equal((await submit(request())).status, 403);
  assert.ok((await list()).complaints!.length > 1, "an administrator without a staff profile sees the inbox");
});

test("an administrator in the staff workspace sees only their own requests there", async () => {
  as("admin", "staff");
  assert.deepEqual((await list("?view=mine")).complaints, []);
  const summary = await list("?summary=1&view=mine");
  assert.equal(summary.unread, 0);
  assert.ok(summary.inboxUnread! >= 2, "and is still told about the inbox");
  const own = await submit(request("My own access"));
  assert.deepEqual((await list("?view=mine")).complaints!.map((c) => c.id), [own.complaintId]);
  assert.ok((await list("?view=inbox")).complaints!.length > 1);
  assert.equal((await act(mine, { type: "reply", body: "From my own screen" }, "?view=mine")).status, 404, "someone else's request is not theirs there");
  as("me");
  assert.equal((await list("?summary=1&view=mine")).inboxUnread, undefined);
});

test("nobody can reach another person's request, or the administrator's controls", async () => {
  const before = JSON.stringify(await row(mine));
  const messages = await total("complaint_messages");
  for (const [who, role] of [["other", "staff"], ["hr", "hr"], ["chair", "chairman"]] as const) {
    as(who, role);
    for (const query of ["", "?view=mine", "?view=inbox"]) {
      assert.equal((await open(mine, query)).status, 404);
      for (const type of ["reply", "setStatus", "markRead", "reopen", "withdraw"]) {
        assert.equal((await act(mine, { type, body: "intrusion", toStatus: "resolved", resolutionBody: "no", reason: "intrusion" }, query)).status, 404);
      }
    }
    assert.equal((await upload(mine)).status, 404);
    assert.ok(!(await list("?view=mine")).complaints?.some((c) => c.id === mine));
  }
  as("me");
  assert.equal((await act(mine, { type: "setStatus", toStatus: "resolved", resolutionBody: "Resolving my own" })).status, 403);
  assert.equal((await list("?view=inbox")).status, 403);
  assert.equal((await open("not-an-id")).status, 404);
  as("nobody");
  assert.equal((await list()).status, 401);
  assert.equal(JSON.stringify(await row(mine)), before);
  assert.equal(await total("complaint_messages"), messages);
});

test("a conversation: reply, ask for more, answer, resolve, reopen", async () => {
  as("admin", "hr");
  assert.equal((await act(mine, { type: "reply", body: "Which client is it for?" }, "?view=inbox")).status, 200);
  assert.deepEqual([(await row(mine)).status, (await row(mine)).unread_by_staff], ["in_progress", true]);
  assert.equal((await one<{ sender_role: string }>(`select sender_role from complaint_messages where complaint_id = '${mine}' and sender_type = 'management'`)).sender_role, "Administrator");

  as("me");
  assert.equal((await list("?summary=1&view=mine")).unread, 2, "this reply, and the unread old one");
  assert.equal((await open(mine, "?view=mine")).complaint!.status, "in_progress");
  assert.equal((await row(mine)).unread_by_staff, false);

  as("admin", "hr");
  await act(mine, { type: "reply", body: "Please confirm the project name.", requestInfo: true }, "?view=inbox");
  assert.equal((await row(mine)).status, "awaiting_staff");

  as("me");
  assert.match((await act(mine, { type: "reply", body: "  " })).message!, /Write a message/);
  assert.match((await act(mine, { type: "reply", body: "z".repeat(5001) })).message!, /under 5000/);
  assert.equal((await act(mine, { type: "reply", body: "It is for Sample Client A.", requestInfo: true })).status, 200);
  assert.deepEqual([(await row(mine)).status, (await row(mine)).unread_by_management], ["in_progress", true]);

  as("admin", "hr");
  assert.match((await act(mine, { type: "setStatus", toStatus: "resolved" }, "?view=inbox")).message!, /how it was resolved/);
  assert.equal((await act(mine, { type: "setStatus", toStatus: "deleted" }, "?view=inbox")).status, 400);
  assert.equal((await act(mine, { type: "setStatus", toStatus: "resolved", resolutionBody: "Added the service." }, "?view=inbox")).status, 200);
  const resolved = await row(mine);
  assert.deepEqual([resolved.status, resolved.unread_by_staff, Boolean(resolved.resolved_at)], ["resolved", true, true]);

  as("me");
  assert.equal((await act(mine, { type: "reopen", reason: "no" })).status, 400);
  assert.equal((await act(mine, { type: "reopen", reason: "It still does not appear." })).status, 200);
  assert.deepEqual([(await row(mine)).status, (await row(mine)).unread_by_management], ["reopened", true]);
  assert.equal((await act(mine, { type: "reopen", reason: "Once more please" })).status, 409);
  const thread = (await open(mine)).complaint!;
  assert.ok(thread.messages.some((m) => m.meta?.type === "resolution" && m.body === "Added the service."));
  // Each message is followed, not preceded, by the status change it caused.
  const order = thread.messages.map((m) => (m.senderType === "system" ? `> ${m.meta?.toStatus}` : m.body));
  assert.deepEqual(order.slice(1, 5), ["Which client is it for?", "> in_progress", "Please confirm the project name.", "> awaiting_staff"]);
  assert.deepEqual(thread.statusHistory.map((h) => h.toStatus), ["new", "in_progress", "awaiting_staff", "in_progress", "resolved", "reopened"]);

  as("admin", "hr");
  await act(mine, { type: "setStatus", toStatus: "resolved", resolutionBody: "Fixed now." }, "?view=inbox");
  assert.equal((await act(mine, { type: "setStatus", toStatus: "reopened" }, "?view=inbox")).status, 200);
});

test("reply files belong to their sender until sent, then to the conversation", async () => {
  as("admin", "hr");
  const theirs = await upload(mine, "answer.txt");
  assert.equal(theirs.status, 200, theirs.message);
  as("me");
  assert.equal((await download(theirs.attachment!.id)).status, 404, "an unsent file is private to its uploader");
  assert.match((await act(mine, { type: "reply", body: "", attachmentIds: [theirs.attachment!.id] })).message!, /Write a message/, "and can't be sent by someone else");
  assert.match((await upload(mine, "program.exe", "application/x-msdownload")).message!, /./);
  const own = await upload(mine, "mine.txt");
  assert.equal((await act(mine, { type: "reply", body: "", attachmentIds: [own.attachment!.id, "not-an-id"] })).status, 200);
  assert.equal((await download(own.attachment!.id)).status, 302);
  as("admin", "hr");
  assert.equal((await act(mine, { type: "reply", body: "Here it is.", attachmentIds: [theirs.attachment!.id] }, "?view=inbox")).status, 200);
  as("me");
  assert.equal((await download(theirs.attachment!.id)).status, 302);
});

test("a withdrawn request leaves both lists and is kept", async () => {
  as("hr", "hr");
  const sent = await submit(request("Sent by mistake"));
  assert.equal((await act(sent.complaintId!, { type: "withdraw" })).status, 200);
  assert.ok(!(await list("?view=mine")).complaints!.some((c) => c.id === sent.complaintId));
  as("admin", "hr");
  assert.ok(!(await list("?view=inbox")).complaints!.some((c) => c.id === sent.complaintId));
  assert.equal((await act(sent.complaintId!, { type: "withdraw" }, "?view=inbox")).status, 404);
  assert.ok((await row(sent.complaintId!)).withdrawn_at);
  assert.equal(await total(`complaint_messages where complaint_id = '${sent.complaintId}'`), 2);
});

test("existing conversations and files are exactly as they were, and still open", async () => {
  assert.equal(await history(), before_history);
  as("me");
  const old = (await list("?view=mine")).complaints!.find((c) => c.id === OLD)!;
  assert.deepEqual([old.reference, old.subject, old.status], ["WT-0007", "Old complaint about a laptop", "resolved"]);
  assert.deepEqual(old.messages.map((m) => m.body), [
    "Made-up complaint recorded before the change.", "We have received your complaint.", "Status changed from In Progress to Resolved.",
  ]);
  const link = await download(OLD_FILE);
  assert.equal(await (await fetch(link.headers.get("location")!)).text(), "old");
});

test("asking for help changes no access, service or account", async () => {
  assert.deepEqual(await granted(), grants);
});

// Last, because it adds a service and client access.
test("a request can name a project or service the person may report against", async () => {
  await server.database.exec(`
    insert into organisation_services (id, organisation_id, name, service_type, created_by_membership_id) values
      ('${id(41)}', '${CLIENT}', 'Made-up Rollout', 'project', (select id from worktrack_memberships where microsoft_object_id = 'hr'));
    insert into employee_organisations (employee_id, organisation_id, granted_by_membership_id) values
      ('${ME}', '${CLIENT}', (select id from worktrack_memberships where microsoft_object_id = 'hr'));`);
  const before = await granted();
  as("me");
  const sent = await submit({ ...request("About the rollout"), serviceId: id(41) });
  assert.equal(sent.status, 200, sent.message);
  assert.equal((await row(sent.complaintId!)).service_id, id(41));
  const shown = (await list("?view=mine")).complaints!.find((r) => r.id === sent.complaintId)!;
  assert.deepEqual(shown.relatedService, { name: "Made-up Rollout", organisationName: "Made-up Client" });
  as("other");
  assert.equal((await submit({ ...request(), serviceId: id(41) })).status, 200, "every staff member may name any client's service");
  const count = await total("complaints");
  for (const serviceId of ["nonsense", id(999)]) assert.equal((await submit({ ...request(), serviceId })).status, 400);
  assert.equal(await total("complaints"), count);
  as("me");
  const plain = await submit({ ...request(), serviceId: "" });
  assert.equal((await row(plain.complaintId!)).service_id, null);
  assert.deepEqual(await granted(), before, "naming a service grants nothing");
});
