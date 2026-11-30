// Restores a snapshot into a temporary in-memory Postgres and compares the result.
// Nothing is written to disk or sent anywhere.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { compareSnapshot, restoreSnapshot } from "./backup-core.mjs";

export const adapter = (client) => ({ query: async (text, params) => (await client.query(text, params)).rows });

const readJournal = (migrationsDir) => JSON.parse(readFileSync(join(migrationsDir, "meta", "_journal.json"), "utf8"));

/**
 * The newest migration the snapshot's source had applied. A source can be behind the project
 * (production before a transition), and must be rebuilt only as far as it had got.
 */
export function appliedUpTo(snapshot) {
  const applied = (snapshot.tables["drizzle.__drizzle_migrations"] ?? []).map((row) => Number(JSON.parse(row).created_at));
  return applied.length ? Math.max(...applied) : Infinity;
}

/** Copies only the migrations the snapshot's source had applied, with a matching journal. */
export function writeMigrations(snapshot, sourceDir, targetDir) {
  const journal = readJournal(sourceDir);
  const upTo = appliedUpTo(snapshot);
  const entries = journal.entries.filter((entry) => entry.when <= upTo);
  mkdirSync(join(targetDir, "meta"), { recursive: true });
  for (const entry of entries) copyFileSync(join(sourceDir, `${entry.tag}.sql`), join(targetDir, `${entry.tag}.sql`));
  writeFileSync(join(targetDir, "meta", "_journal.json"), JSON.stringify({ ...journal, entries }, null, 2));
}

/**
 * @param {string} migrationsDir
 * @param {{ upTo?: number }} [options] apply only migrations up to this journal time
 */
export async function createDatabase(migrationsDir, { upTo = Infinity } = {}) {
  const database = new PGlite({ extensions: { btree_gist, pgcrypto } });
  for (const entry of readJournal(migrationsDir).entries.filter((e) => e.when <= upTo)) {
    await database.exec(readFileSync(join(migrationsDir, `${entry.tag}.sql`), "utf8"));
  }
  // The same bookkeeping table the Drizzle migrator creates.
  await database.exec(`create schema if not exists drizzle;
    create table if not exists drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint)`);
  return database;
}

export async function verifySnapshot(snapshot, migrationsDir) {
  const database = await createDatabase(migrationsDir, { upTo: appliedUpTo(snapshot) });
  try {
    await database.transaction((tx) => restoreSnapshot(adapter(tx), snapshot));
    return await database.transaction((tx) => compareSnapshot(adapter(tx), snapshot));
  } finally {
    await database.close();
  }
}

/** Structure differences are reported but only data and relationship faults fail verification. */
export function passed(report) {
  return report.differences.length === 0 && report.orphans === 0 && report.rowsInBackup === report.rowsRestored;
}
