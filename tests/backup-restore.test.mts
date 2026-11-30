// Rehearses backup and restore on synthetic data in a temporary in-memory Postgres.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectSnapshot, compareSnapshot, restoreSnapshot } from "../scripts/safety/backup-core.mjs";
import { adapter, createDatabase, passed, verifySnapshot, writeMigrations } from "../scripts/safety/verify.mjs";
import { checkChecksums, destinationProblem, writeChecksums, REPOSITORY_ROOT } from "../scripts/safety/backup-files.mjs";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const LATEST: number = JSON.parse(readFileSync(join(REPOSITORY_ROOT, "drizzle", "meta", "_journal.json"), "utf8")).entries.at(-1).when;

// Includes the awkward cases: circular references, microseconds, Unicode, JSON, nulls.
const synthetic = (appliedUpTo: number) => `
  set session_replication_role = replica;
  insert into employees (id, full_name, job_title, department) values ('${id(1)}', 'Synthetic Person ünïcode "quoted"', 'Tester', '');
  insert into worktrack_memberships (id, employee_id, role, microsoft_tenant_id, microsoft_object_id) values ('${id(2)}', '${id(1)}', 'staff', 't', 'o');
  insert into teams (id, name, created_by_membership_id) values ('${id(3)}', 'Synthetic team', '${id(2)}');
  update worktrack_memberships set active_team_id = '${id(3)}';
  insert into tasks (id, employee_id, title) values ('${id(4)}', '${id(1)}', 'Synthetic task');
  insert into time_entries (id, employee_id, entry_type, task_id, description, start_at, end_at, duration_minutes, normal_minutes, overtime_minutes, work_location, work_type, created_at)
    values ('${id(5)}', '${id(1)}', 'work', '${id(4)}', E'line one\\nline two', '2026-01-05 09:00:00+01', '2026-01-05 10:00:00+01', 60, 60, 0, 'office', 'normal', '2026-01-05 10:00:00.123456+00');
  insert into audit_events (id, actor_membership_id, action, entity_type, entity_id, new_values) values ('${id(6)}', '${id(2)}', 'entry.create', 'time_entry', '${id(5)}', '{"nested": {"list": [1, null, "x"]}}');
  insert into drizzle.__drizzle_migrations (hash, created_at) values ('synthetic', ${appliedUpTo});
  set session_replication_role = origin;
`;

async function syntheticSnapshot() {
  const source = await createDatabase(join(REPOSITORY_ROOT, "drizzle"));
  await source.exec(synthetic(LATEST));
  const snapshot = await source.transaction((tx) => collectSnapshot(adapter(tx)));
  await source.close();
  return snapshot;
}

test("a snapshot restores exactly into an empty database", async () => {
  const snapshot = await syntheticSnapshot();
  const report = await verifySnapshot(snapshot, join(REPOSITORY_ROOT, "drizzle"));
  assert.ok(passed(report), JSON.stringify(report.differences));
  assert.equal(report.orphans, 0);
  assert.ok(report.foreignKeys > 50);
  assert.deepEqual(report.structure, { missing: [], extra: [] });
  assert.match(snapshot.tables["public.time_entries"][0], /10:00:00\.123456/);
});

test("changed, missing and orphaned records are detected", async () => {
  const snapshot = await syntheticSnapshot();
  const target = await createDatabase(join(REPOSITORY_ROOT, "drizzle"));
  try {
    await target.transaction((tx) => restoreSnapshot(adapter(tx), snapshot));
    await target.exec("update time_entries set duration_minutes = 61;");
    // Replica mode bypasses the delete protection, to simulate lost rows.
    await target.exec("set session_replication_role = replica; delete from audit_events; delete from tasks; set session_replication_role = origin;");
    const report = await target.transaction((tx) => compareSnapshot(adapter(tx), snapshot));
    const changed = report.differences.map((d) => d.table).sort();
    assert.deepEqual(changed, ["public.audit_events", "public.tasks", "public.time_entries"]);
    assert.ok(report.orphans > 0);
    assert.equal(passed(report), false);
  } finally {
    await target.close();
  }
});

test("restored sequences continue after the loaded rows", async () => {
  const snapshot = await syntheticSnapshot();
  const target = await createDatabase(join(REPOSITORY_ROOT, "drizzle"));
  try {
    await target.transaction((tx) => restoreSnapshot(adapter(tx), snapshot));
    await target.exec("insert into drizzle.__drizzle_migrations (hash, created_at) values ('next', 1)");
    const rows = (await target.query<{ n: number }>("select count(distinct id)::int n from drizzle.__drizzle_migrations")).rows;
    assert.equal(rows[0].n, 2);
  } finally {
    await target.close();
  }
});

test("a source that is behind the project's migrations is rebuilt only as far as it had got", async () => {
  // Production before the transition: migrations stop at 0018 while the project has later ones.
  const upTo = 1795400000000;
  const source = await createDatabase(join(REPOSITORY_ROOT, "drizzle"), { upTo });
  await source.exec(synthetic(upTo));
  const snapshot = await source.transaction((tx) => collectSnapshot(adapter(tx)));
  await source.close();
  assert.doesNotMatch(snapshot.tables["public.time_entries"][0], /record_source/);

  const report = await verifySnapshot(snapshot, join(REPOSITORY_ROOT, "drizzle"));
  assert.ok(passed(report), JSON.stringify(report.differences));
  assert.deepEqual(report.structure, { missing: [], extra: [] });

  const dir = mkdtempSync(join(tmpdir(), "worktrack-migrations-"));
  try {
    writeMigrations(snapshot, join(REPOSITORY_ROOT, "drizzle"), dir);
    const journal = JSON.parse(readFileSync(join(dir, "meta", "_journal.json"), "utf8"));
    assert.equal(journal.entries.at(-1).tag, "0018_task_cycles");
    assert.equal(readdirSync(dir).filter((f) => f.endsWith(".sql")).length, journal.entries.length);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("checksums detect any change to a backup folder", () => {
  const dir = mkdtempSync(join(tmpdir(), "worktrack-sums-"));
  try {
    mkdirSync(join(dir, "storage"));
    writeFileSync(join(dir, "storage", "a.bin"), "a");
    writeChecksums(dir);
    assert.deepEqual(checkChecksums(dir), { present: true, files: 1, mismatched: 0, unlisted: 0, absent: 0 });
    writeFileSync(join(dir, "storage", "a.bin"), "b");
    writeFileSync(join(dir, "extra"), "c");
    assert.deepEqual(checkChecksums(dir), { present: true, files: 2, mismatched: 1, unlisted: 1, absent: 0 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("backups cannot be written into the repository or a personal OneDrive", () => {
  assert.ok(destinationProblem(join(REPOSITORY_ROOT, "backups")));
  assert.ok(destinationProblem(join(tmpdir(), "OneDrive", "x"), { OneDriveConsumer: join(tmpdir(), "OneDrive") }));
  assert.equal(destinationProblem(join(tmpdir(), "elsewhere"), {}), null);
});
