// Checks a backup without touching any server.
//   node scripts/safety/verify-backup.mjs <backup folder>
//   node scripts/safety/verify-backup.mjs <file.tar.gz.gpg>   (asks for the passphrase)
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { sha256 } from "./backup-core.mjs";
import { REPOSITORY_ROOT, checkChecksums, decryptArchive, loadSnapshot } from "./backup-files.mjs";
import { passed, verifySnapshot } from "./verify.mjs";

const input = process.argv[2];
if (!input) {
  console.error("Usage: verify-backup.mjs <backup folder or .gpg file>");
  process.exit(1);
}
if (!existsSync(input)) {
  console.error(`Nothing found at: ${resolve(input)}\nIn PowerShell your user folder is $env:USERPROFILE; in Git Bash it is $USERPROFILE.`);
  process.exit(1);
}

let folder = resolve(input);
let temporary = null;
const result = {};
try {
  if (statSync(folder).isFile()) {
    const recorded = existsSync(`${folder}.sha256`) ? readFileSync(`${folder}.sha256`, "utf8").slice(0, 64) : null;
    result.encryptedFileChecksum = recorded ? (recorded === sha256(readFileSync(folder)) ? "matches" : "DIFFERS") : "none recorded";
    temporary = mkdtempSync(join(tmpdir(), "worktrack-verify-"));
    await decryptArchive(folder, temporary);
    folder = join(temporary, readdirSync(temporary)[0]);
    result.decrypted = true;
  }
  result.checksums = checkChecksums(folder);

  const snapshot = loadSnapshot(folder);
  const bundled = join(folder, "schema-migrations");
  const report = await verifySnapshot(snapshot, existsSync(bundled) ? bundled : join(REPOSITORY_ROOT, "drizzle"));
  result.restore = {
    createdAt: snapshot.createdAt,
    tables: report.tables,
    rowsInBackup: report.rowsInBackup,
    rowsRestored: report.rowsRestored,
    tablesDiffering: report.differences,
    foreignKeys: report.foreignKeys,
    orphans: report.orphans,
    structure: report.structure ? { missing: report.structure.missing, extra: report.structure.extra } : "not recorded in this backup format",
  };

  const manifestPath = join(folder, "storage-manifest.json");
  if (existsSync(manifestPath)) {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const intact = manifest.filter((m) => {
      const file = join(folder, "storage", m.bucket, m.name);
      return existsSync(file) && sha256(readFileSync(file)) === m.sha256;
    });
    // Every attachment record must have its file.
    const saved = new Map(intact.map((m) => [m.name, m.bytes]));
    const records = ["public.time_entry_attachments", "public.complaint_message_attachments"]
      .flatMap((t) => (snapshot.tables[t] ?? []).map((r) => JSON.parse(r)));
    result.files = { listed: manifest.length, intact: intact.length, attachmentRecords: records.length,
      recordsWithoutFile: records.filter((r) => saved.get(r.storage_path) !== r.size_bytes).length };
  } else {
    result.files = "NOT INCLUDED in this backup";
  }

  const ok = passed(report)
    && result.encryptedFileChecksum !== "DIFFERS"
    && result.checksums.present && !result.checksums.mismatched && !result.checksums.absent
    && typeof result.files === "object" && result.files.listed === result.files.intact && !result.files.recordsWithoutFile;
  console.log(JSON.stringify(result, null, 2));
  console.log(ok ? "VERIFIED" : "NOT VERIFIED");
  process.exitCode = ok ? 0 : 1;
} finally {
  // Remove only the temporary decrypted copy created above.
  if (temporary) rmSync(temporary, { recursive: true, force: true });
}
