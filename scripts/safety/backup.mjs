// Full backup: database (one consistent read-only snapshot), stored files, schema and
// configuration inventory, checksums, a test restore, then encryption. Never writes to the source.
//
//   node --env-file=<env file> scripts/safety/backup.mjs --production --recipient=<gpg key> --out=<folder>
//
//   --production        required to read the production project
//   --out=<folder>      destination outside the repository
//   --recipient=<key>   encrypt to this public key; the unencrypted copy is removed
//   --allow-plaintext   keep an unencrypted folder (only if encryption follows immediately)
//   --verify-only       restore-test the live data in memory and write nothing
import { mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { gzipSync } from "node:zlib";
import postgres from "postgres";
import { databaseTarget, isProductionTarget, storageTarget } from "../../src/lib/env/environment.mjs";
import { collectSnapshot, summarise } from "./backup-core.mjs";
import { REPOSITORY_ROOT, destinationProblem, downloadObjects, encryptFolder, findGpg, storageEndpoint, writeChecksums } from "./backup-files.mjs";
import { passed, verifySnapshot, writeMigrations } from "./verify.mjs";

const option = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const has = (name) => process.argv.includes(`--${name}`);
const stop = (message) => {
  console.error(`Backup stopped: ${message}`);
  process.exit(1);
};

const verifyOnly = has("verify-only");
const recipient = option("recipient");
const out = option("out");
const target = databaseTarget(process.env.DATABASE_URL);
if (target.kind === "unknown") stop("DATABASE_URL is missing or unrecognised.");
if (isProductionTarget(target) && !has("production")) stop("this reads real staff data from production. Add --production to confirm.");
const endpoint = storageEndpoint();
if (endpoint) {
  const storage = storageTarget(process.env.SUPABASE_URL);
  if (storage.kind !== target.kind || (storage.kind === "supabase" && storage.ref !== target.ref)) stop("storage and database are different projects.");
}
if (!verifyOnly) {
  if (!out) stop("add --out=<folder outside the repository>.");
  const problem = destinationProblem(out);
  if (problem) stop(problem);
  if (!recipient && !has("allow-plaintext")) stop("add --recipient=<gpg key>, or --allow-plaintext if you will encrypt it immediately.");
  if (recipient) {
    const gpg = findGpg();
    if (!gpg) stop("gpg was not found. Set GPG_PATH.");
    if (spawnSync(gpg, ["--list-keys", recipient], { stdio: "ignore" }).status !== 0) stop("that encryption key is not in the gpg keyring.");
  }
}

const sql = postgres(process.env.DATABASE_URL, { ssl: target.kind === "local" ? false : "require", max: 1, max_pipeline: 1, connect_timeout: 20 });
let snapshot, objects, server;
try {
  await sql.begin("isolation level repeatable read read only", async (tx) => {
    const db = { query: (text, params = []) => tx.unsafe(text, params) };
    snapshot = await collectSnapshot(db);
    const [{ present }] = await db.query("select to_regclass('storage.objects') is not null as present");
    objects = present
      ? await db.query("select bucket_id as bucket, name, metadata->>'size' as size from storage.objects order by 1, 2")
      : [];
    server = {
      version: (await db.query("show server_version"))[0].server_version,
      extensions: (await db.query("select extname from pg_extension order by 1")).map((r) => r.extname),
      buckets: present ? await db.query("select id, public from storage.buckets order by 1") : [],
    };
  });
} finally {
  await sql.end({ timeout: 5 });
}

const stamp = snapshot.createdAt.replace(/[:.]/g, "-");
const folder = verifyOnly ? null : resolve(out, `worktrack-${stamp}`);
if (folder) mkdirSync(folder, { recursive: true });

const problems = [];
let files = { manifest: [], failures: [] };
if (objects.length && !endpoint) problems.push("Stored files were NOT backed up: storage credentials are missing.");
else if (endpoint) files = await downloadObjects(endpoint, objects, folder ? join(folder, "storage") : null);
problems.push(...files.failures.map((f) => `Stored file: ${f}`));

const report = await verifySnapshot(snapshot, join(REPOSITORY_ROOT, "drizzle"));
if (!passed(report)) problems.push("The test restore did not match the source.");

const summary = {
  createdAt: snapshot.createdAt,
  tables: Object.keys(snapshot.tables).length,
  rows: report.rowsInBackup,
  storedFiles: { listed: objects.length, saved: files.manifest.length },
  testRestore: {
    rowsRestored: report.rowsRestored,
    tablesDiffering: report.differences.map((d) => d.table),
    foreignKeys: report.foreignKeys,
    orphans: report.orphans,
    structureMissing: report.structure.missing.length,
    structureExtra: report.structure.extra.length,
  },
};

if (folder) {
  writeFileSync(join(folder, "database.json.gz"), gzipSync(Buffer.from(JSON.stringify(snapshot))));
  writeFileSync(join(folder, "summary.json"), JSON.stringify({ ...summary, checksums: summarise(snapshot), structure: report.structure }, null, 2));
  writeFileSync(join(folder, "storage-manifest.json"), JSON.stringify(files.manifest, null, 2));
  // Variable NAMES only; values belong in a password manager.
  writeFileSync(join(folder, "configuration.json"), JSON.stringify({
    ...server,
    environmentVariableNames: Object.keys(process.env).filter((k) => /^(DATABASE_URL|BACKUP_|ENTRA_|AUTH_|SUPABASE_|GRAPH_|WORKTRACK_|NEXTAUTH_)/.test(k)).sort(),
  }, null, 2));
  writeMigrations(snapshot, join(REPOSITORY_ROOT, "drizzle"), join(folder, "schema-migrations"));

  // A native PostgreSQL dump as well, when pg_dump and a session connection are available.
  const dumpUrl = process.env.BACKUP_DATABASE_URL;
  const pgDump = process.env.PG_DUMP || "pg_dump";
  if (!dumpUrl || spawnSync(pgDump, ["--version"], { stdio: "ignore" }).status !== 0) {
    summary.nativeDump = "skipped (needs pg_dump 17 or later and BACKUP_DATABASE_URL)";
  } else {
    const dumpTarget = databaseTarget(dumpUrl);
    if (dumpTarget.kind !== target.kind || dumpTarget.ref !== target.ref) {
      problems.push("BACKUP_DATABASE_URL points at a different project; native dump skipped.");
    } else {
      const url = new URL(dumpUrl);
      const result = spawnSync(pgDump, ["--format=custom", "--no-owner", "--no-privileges", "--schema=public", "--schema=drizzle", `--file=${join(folder, "database.dump")}`], {
        // Credentials go through the environment, never the command line.
        env: { ...process.env, PGHOST: url.hostname, PGPORT: url.port || "5432", PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: url.pathname.slice(1) || "postgres", PGSSLMODE: target.kind === "local" ? "prefer" : "require" },
        stdio: ["ignore", "inherit", "inherit"],
      });
      if (result.status !== 0) problems.push("pg_dump failed.");
      summary.nativeDump = result.status === 0 ? `saved (${statSync(join(folder, "database.dump")).size} bytes)` : "failed";
    }
  }

  writeChecksums(folder);
  if (recipient) {
    const encrypted = `${folder}.tar.gz.gpg`;
    await encryptFolder(folder, encrypted, { recipient });
    // Remove only the unencrypted folder this run created, and only after encryption succeeded.
    rmSync(folder, { recursive: true });
    summary.output = encrypted;
  } else {
    summary.output = folder;
    summary.warning = "NOT ENCRYPTED. Encrypt it before copying it anywhere.";
  }
}

console.log(JSON.stringify(summary, null, 2));
if (problems.length) {
  console.error(`Completed with problems:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log(verifyOnly ? "Test restore of the live data passed. Nothing was written." : "Backup completed and test restore passed.");
