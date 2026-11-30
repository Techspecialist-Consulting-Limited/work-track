// Rehearses the transition on a backup folder. Connects to nothing: everything happens in a
// temporary in-memory Postgres that disappears when the script ends.
//   node --import tsx scripts/transition/rehearse.mts <backup folder> [--report=<file outside the project>]
// Real backups hold staff data: only run with the owner's approval. Output holds counts only;
// the report file adds record ids.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { sha256 } from "../safety/backup-core.mjs";
import { REPOSITORY_ROOT, checkChecksums, destinationProblem, loadSnapshot } from "../safety/backup-files.mjs";
import { rehearse } from "./rehearse-core.mjs";
import { demoRecordIds } from "./demo-ids";

const ATTACHMENT_TABLES = ["public.time_entry_attachments", "public.complaint_message_attachments"];

async function main() {
  const folder = process.argv[2] && !process.argv[2].startsWith("--") ? resolve(process.argv[2]) : null;
  if (!folder || !existsSync(folder)) throw new Error("Usage: rehearse.mts <backup folder> [--report=<file>]");
  const report = process.argv.find((a) => a.startsWith("--report="))?.slice("--report=".length);
  if (report) {
    const problem = destinationProblem(report);
    if (problem) throw new Error(problem);
  }

  const checksums = checkChecksums(folder);
  if (!checksums.present || checksums.mismatched || checksums.absent) throw new Error("The backup folder does not match its checksums.");
  const snapshot = loadSnapshot(folder);
  const demo = demoRecordIds();
  const result = await rehearse(snapshot, { migrationsDir: join(REPOSITORY_ROOT, "drizzle"), demoIds: [...demo.entries, ...demo.breaks] });

  // Every attachment record must still have its file, byte for byte.
  const manifest: { bucket: string; name: string; bytes: number; sha256: string }[] = JSON.parse(readFileSync(join(folder, "storage-manifest.json"), "utf8"));
  const records = ATTACHMENT_TABLES.flatMap((t) => (snapshot.tables[t] ?? []).map((row: string) => JSON.parse(row)));
  const intact = records.filter((record: { storage_path: string; size_bytes: number }) => {
    const item = manifest.find((m) => m.name === record.storage_path);
    if (!item || item.bytes !== record.size_bytes) return false;
    const file = join(folder, "storage", item.bucket, item.name);
    return existsSync(file) && sha256(readFileSync(file)) === item.sha256;
  }).length;
  const files = { storedFiles: manifest.length, attachmentRecords: records.length, recordsWithIntactFile: intact };
  const passed = result.passed && intact === records.length;

  const tally = <T,>(items: T[], key: (item: T) => string) =>
    items.reduce<Record<string, number>>((all, item) => ({ ...all, [key(item)]: (all[key(item)] ?? 0) + 1 }), {});
  const review = result.review as { issue: string }[];
  console.log(JSON.stringify({
    ...result,
    passed,
    files,
    review: tally(review, (item) => item.issue),
    inconsistencies: Object.fromEntries(Object.entries(result.inconsistencies as Record<string, unknown[]>).map(([name, rows]) => [name, rows.length])),
  }, null, 2));
  if (report) writeFileSync(report, JSON.stringify({ ...result, passed, files }, null, 2), { flag: "wx" });
  console.log(passed ? "REHEARSAL PASSED" : "REHEARSAL FAILED");
  process.exitCode = passed ? 0 : 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
