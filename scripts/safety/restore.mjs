// Restores a backup into an EMPTY, marked development database and its storage bucket.
// Refuses production in every case.
//
//   node --env-file=.env.local scripts/safety/restore.mjs <backup folder> --confirm=<project ref> --real-data-approved
//
// --real-data-approved records that the owner has authorised copying real staff data there.
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { requireSafeTarget } from "./script-guard.mjs";
import { compareSnapshot, restoreSnapshot, sha256 } from "./backup-core.mjs";
import { REPOSITORY_ROOT, loadSnapshot, objectPath, storageEndpoint } from "./backup-files.mjs";
import { passed, writeMigrations } from "./verify.mjs";

const { target } = await requireSafeTarget({ operation: "restore a backup (replaces all data in the target)", level: "destructive" });
const folder = process.argv[2] ? resolve(process.argv[2]) : null;
if (!folder || folder.endsWith(".gpg") || !existsSync(folder)) {
  console.error("Usage: restore.mjs <decrypted backup folder> --confirm=<project ref> --real-data-approved");
  process.exit(1);
}
if (!process.argv.includes("--real-data-approved")) {
  console.error("Refused: this copies real staff data. Obtain approval, then add --real-data-approved.");
  process.exit(1);
}
const snapshot = loadSnapshot(folder);
const sql = postgres(process.env.DATABASE_URL, { ssl: target.kind === "local" ? false : "require", max: 1, max_pipeline: 1, onnotice: () => {} });
const adapt = (tx) => ({ query: (text, params = []) => tx.unsafe(text, params) });
let report;
try {
  for (const table of ["employees", "time_entries"]) {
    const [{ present }] = await sql.unsafe(`select to_regclass('public.${table}') is not null as present`);
    if (present && (await sql.unsafe(`select exists (select 1 from public.${table}) as any`))[0].any) {
      console.error(`Refused: public.${table} is not empty. Restore only into a new development database.`);
      process.exit(1);
    }
  }
  const bundled = join(folder, "schema-migrations");
  const trimmed = mkdtempSync(join(tmpdir(), "worktrack-migrations-"));
  try {
    writeMigrations(snapshot, existsSync(bundled) ? bundled : join(REPOSITORY_ROOT, "drizzle"), trimmed);
    await migrate(drizzle(sql), { migrationsFolder: trimmed });
  } finally {
    rmSync(trimmed, { recursive: true, force: true });
  }
  await sql.begin((tx) => restoreSnapshot(adapt(tx), snapshot));
  report = await sql.begin((tx) => compareSnapshot(adapt(tx), snapshot));
} finally {
  await sql.end({ timeout: 5 });
}

const manifestPath = join(folder, "storage-manifest.json");
const endpoint = storageEndpoint();
const files = { listed: 0, uploaded: 0, verified: 0 };
if (existsSync(manifestPath) && endpoint) {
  for (const item of JSON.parse(readFileSync(manifestPath, "utf8"))) {
    files.listed++;
    const url = `${endpoint.url}/object/${objectPath(item.bucket, item.name)}`;
    const body = readFileSync(join(folder, "storage", item.bucket, item.name));
    const sent = await fetch(url, { method: "POST", headers: { ...endpoint.headers, "x-upsert": "false", "Content-Type": "application/octet-stream" }, body });
    if (sent.ok) files.uploaded++;
    const back = await fetch(url, { headers: endpoint.headers });
    if (back.ok && sha256(Buffer.from(await back.arrayBuffer())) === item.sha256) files.verified++;
  }
}

console.log(JSON.stringify({
  rowsInBackup: report.rowsInBackup, rowsRestored: report.rowsRestored, tablesDiffering: report.differences,
  foreignKeys: report.foreignKeys, orphans: report.orphans,
  structure: report.structure && { missing: report.structure.missing.length, extra: report.structure.extra.length }, files,
}, null, 2));
const ok = passed(report) && files.listed === files.verified && (endpoint || !existsSync(manifestPath));
console.log(ok ? "RESTORE VERIFIED" : "RESTORE NOT VERIFIED");
// Let open connections close on their own; forcing an exit here can crash Node on Windows.
process.exitCode = ok ? 0 : 1;
