// Snapshot, restore and comparison logic shared by the backup, verify and restore tools.
// `db` is anything with query(text, params) -> rows, already inside a transaction where noted.
import { createHash } from "node:crypto";

/**
 * @typedef {{ format: number, createdAt: string, tables: Record<string, string[]>, inventory: string[] | null }} Snapshot
 * @typedef {{ query: (text: string, params?: any[]) => Promise<any[]> }} Db
 */

const SCHEMA_LIST = "('public','drizzle')";
const ident = (qualified) => qualified.split(".").map((part) => `"${part.replace(/"/g, '""')}"`).join(".");
export const sha256 = (value) => createHash("sha256").update(value).digest("hex");

export async function listTables(db) {
  const rows = await db.query(`select table_schema || '.' || table_name as name from information_schema.tables
    where table_schema in ${SCHEMA_LIST} and table_type = 'BASE TABLE' order by 1`);
  return rows.map((r) => r.name);
}

/** Definitions used to confirm a rebuilt database has the same structure. */
export async function schemaInventory(db) {
  const queries = [
    `select 'column ' || table_schema || '.' || table_name || '.' || column_name || ' ' || udt_name || ' nullable=' || is_nullable as d
       from information_schema.columns where table_schema in ${SCHEMA_LIST}`,
    `select 'constraint ' || n.nspname || '.' || c.relname || ' ' || con.conname || ' ' || pg_get_constraintdef(con.oid) as d
       from pg_constraint con join pg_class c on c.oid = con.conrelid join pg_namespace n on n.oid = c.relnamespace
       where n.nspname in ${SCHEMA_LIST} and con.contype <> 'n'`,
    `select 'index ' || indexdef as d from pg_indexes where schemaname in ${SCHEMA_LIST}`,
    `select 'trigger ' || pg_get_triggerdef(t.oid) as d from pg_trigger t join pg_class c on c.oid = t.tgrelid
       join pg_namespace n on n.oid = c.relnamespace where not t.tgisinternal and n.nspname in ${SCHEMA_LIST}`,
  ];
  const out = [];
  for (const q of queries) out.push(...(await db.query(q)).map((r) => r.d));
  return out.sort();
}

/**
 * Every row of every table as Postgres JSON text, preserving full precision. Call inside one transaction.
 * @param {Db} db
 * @returns {Promise<Snapshot>}
 */
export async function collectSnapshot(db) {
  await db.query("set local time zone 'UTC'");
  /** @type {Record<string, string[]>} */
  const tables = {};
  for (const name of await listTables(db)) {
    const rows = await db.query(`select to_jsonb(t)::text as r from ${ident(name)} t order by 1`);
    tables[name] = rows.map((row) => row.r);
  }
  return { format: 2, createdAt: new Date().toISOString(), tables, inventory: await schemaInventory(db) };
}

export function summarise(snapshot) {
  return Object.fromEntries(
    Object.entries(snapshot.tables).map(([name, rows]) => [name, { rows: rows.length, sha256: sha256(rows.join("\n")) }])
  );
}

/**
 * Loads a snapshot into an EMPTY, already-migrated database. The caller must have
 * verified the target: this clears every table first. Call inside one transaction.
 * @param {Db} db
 * @param {Snapshot} snapshot
 */
export async function restoreSnapshot(db, snapshot) {
  await db.query("set local time zone 'UTC'");
  await db.query("create schema if not exists drizzle");
  await db.query("create table if not exists drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint)");
  const existing = await listTables(db);
  const missing = Object.keys(snapshot.tables).filter((name) => !existing.includes(name));
  if (missing.length) throw new Error(`Target schema is missing tables: ${missing.join(", ")}`);

  // Tables reference each other in cycles and the constraints are not deferrable, so
  // foreign key triggers are suspended while loading. compareSnapshot checks them afterwards.
  await db.query("set local session_replication_role = replica");
  await db.query(`truncate ${existing.map(ident).join(", ")}`);
  for (const [name, rows] of Object.entries(snapshot.tables)) {
    if (!rows.length) continue;
    const [schema, table] = name.split(".");
    const columns = (await db.query(
      "select column_name from information_schema.columns where table_schema = $1 and table_name = $2 and is_generated = 'NEVER' order by ordinal_position",
      [schema, table]
    )).map((r) => r.column_name);
    const unknown = Object.keys(JSON.parse(rows[0])).filter((key) => !columns.includes(key));
    if (unknown.length) throw new Error(`${name}: backup has columns the target lacks: ${unknown.join(", ")}`);
    const present = Object.keys(JSON.parse(rows[0]));
    const list = columns.filter((c) => present.includes(c)).map((c) => `"${c}"`).join(", ");
    for (let i = 0; i < rows.length; i += 500) {
      await db.query(
        `insert into ${ident(name)} (${list}) overriding system value
         select ${list} from jsonb_populate_recordset(null::${ident(name)}, $1::text::jsonb)`,
        [`[${rows.slice(i, i + 500).join(",")}]`]
      );
    }
  }
  const serials = await db.query(`select table_schema s, table_name t, column_name c from information_schema.columns
    where table_schema in ${SCHEMA_LIST} and column_default like 'nextval(%'`);
  for (const { s, t, c } of serials) {
    await db.query(`select setval(pg_get_serial_sequence('${s}.${t}', '${c}'),
      coalesce((select max("${c}") from "${s}"."${t}"), 1), exists (select 1 from "${s}"."${t}"))`);
  }
  await db.query("set local session_replication_role = origin");
}

// Older backups (scripts/backup-db.mjs) stored values through JavaScript, which keeps
// milliseconds and writes dates and large numbers differently. Compare those by value.
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2}))?$/;
function loose(value) {
  if (Array.isArray(value)) return value.map(loose);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((k) => [k, loose(value[k])]));
  if (typeof value === "number") return String(value);
  if (typeof value === "string" && TIMESTAMP.test(value)) return new Date(value).toISOString();
  return value;
}
const looseRows = (rows) => rows.map((r) => JSON.stringify(loose(JSON.parse(r)))).sort();

export async function countOrphans(db) {
  const keys = await db.query(`
    select c.conrelid::regclass::text child, c.confrelid::regclass::text parent,
      (select string_agg(a.attname, ',' order by k.i) from unnest(c.conkey) with ordinality k(n, i)
         join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n) child_columns,
      (select string_agg(a.attname, ',' order by k.i) from unnest(c.confkey) with ordinality k(n, i)
         join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.n) parent_columns
    from pg_constraint c join pg_namespace n on n.oid = c.connamespace where c.contype = 'f' and n.nspname = 'public'`);
  let orphans = 0;
  for (const key of keys) {
    const child = key.child_columns.split(",");
    const parent = key.parent_columns.split(",");
    const [{ n }] = await db.query(`select count(*)::int n from ${key.child} x
      where ${child.map((c) => `x."${c}" is not null`).join(" and ")}
        and not exists (select 1 from ${key.parent} p where ${child.map((c, i) => `p."${parent[i]}" = x."${c}"`).join(" and ")})`);
    orphans += n;
  }
  return { foreignKeys: keys.length, orphans };
}

/**
 * Compares a restored database with the snapshot it came from. Call inside one transaction.
 * @param {Db} db
 * @param {Snapshot} snapshot
 */
export async function compareSnapshot(db, snapshot) {
  await db.query("set local time zone 'UTC'");
  const restored = await collectSnapshot(db);
  const differences = [];
  for (const [name, rows] of Object.entries(snapshot.tables)) {
    const got = restored.tables[name] ?? [];
    const same = snapshot.format === 2
      ? got.length === rows.length && sha256(got.join("\n")) === sha256(rows.join("\n"))
      : JSON.stringify(looseRows(got)) === JSON.stringify(looseRows(rows));
    if (!same) differences.push({ table: name, backup: rows.length, restored: got.length });
  }
  const rowsIn = (s) => Object.values(s.tables).reduce((n, rows) => n + rows.length, 0);
  const structure = snapshot.inventory
    ? {
        missing: snapshot.inventory.filter((d) => !restored.inventory.includes(d)),
        extra: restored.inventory.filter((d) => !snapshot.inventory.includes(d)),
      }
    : null;
  return {
    tables: Object.keys(snapshot.tables).length,
    rowsInBackup: rowsIn(snapshot),
    rowsRestored: Object.keys(snapshot.tables).reduce((n, name) => n + (restored.tables[name]?.length ?? 0), 0),
    differences,
    ...(await countOrphans(db)),
    structure,
  };
}
