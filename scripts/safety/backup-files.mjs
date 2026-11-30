// Reading backup folders, checksums, stored files and encryption helpers.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { gunzipSync } from "node:zlib";
import { sha256 } from "./backup-core.mjs";

export const REPOSITORY_ROOT = resolve(import.meta.dirname, "..", "..");

export function isInside(child, parent) {
  const rel = relative(resolve(parent), resolve(child));
  return rel === "" || (!rel.startsWith("..") && !/^[a-z]:/i.test(rel));
}

/**
 * Backups hold real staff data: never inside the repository or a personal sync folder.
 * @param {string} destination
 * @param {Record<string, string | undefined>} [env]
 */
export function destinationProblem(destination, env = process.env) {
  if (isInside(destination, REPOSITORY_ROOT)) return "The destination is inside the source code repository.";
  if (env.OneDriveConsumer && isInside(destination, env.OneDriveConsumer)) return "The destination is inside a personal OneDrive folder.";
  return null;
}

const walk = (dir) => readdirSync(dir, { withFileTypes: true })
  .flatMap((entry) => (entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]));

export function listFiles(dir) {
  return walk(dir).map((f) => relative(dir, f).split(sep).join("/")).filter((f) => f !== "SHA256SUMS").sort();
}

export function writeChecksums(dir) {
  const lines = listFiles(dir).map((f) => `${sha256(readFileSync(join(dir, f)))}  ${f}`);
  writeFileSync(join(dir, "SHA256SUMS"), lines.join("\n") + "\n", { flag: "wx" });
  return lines.length;
}

export function checkChecksums(dir) {
  const path = join(dir, "SHA256SUMS");
  if (!existsSync(path)) return { present: false, files: 0, mismatched: 0, unlisted: 0, absent: 0 };
  const expected = new Map(readFileSync(path, "utf8").trim().split(/\r?\n/).map((l) => [l.slice(66), l.slice(0, 64)]));
  const files = listFiles(dir);
  return {
    present: true,
    files: files.length,
    mismatched: files.filter((f) => expected.has(f) && expected.get(f) !== sha256(readFileSync(join(dir, f)))).length,
    unlisted: files.filter((f) => !expected.has(f)).length,
    absent: [...expected.keys()].filter((f) => !files.includes(f)).length,
  };
}

/** Reads a backup folder made by backup.mjs, or an older backup-db.mjs file in a folder. */
export function loadSnapshot(dir) {
  const current = join(dir, "database.json.gz");
  if (existsSync(current)) return JSON.parse(gunzipSync(readFileSync(current)).toString("utf8"));
  const legacy = readdirSync(dir).filter((f) => /^worktrack-backup-.*\.json\.gz$/.test(f)).sort().at(-1);
  if (!legacy) throw new Error("No database backup found in that folder.");
  const payload = JSON.parse(gunzipSync(readFileSync(join(dir, legacy))).toString("utf8"));
  const tables = Object.fromEntries(Object.entries(payload.tables).map(([name, rows]) => [`public.${name}`, rows.map((r) => JSON.stringify(r))]));
  const migrations = join(dir, "drizzle-migrations-table.json");
  if (existsSync(migrations)) {
    tables["drizzle.__drizzle_migrations"] = JSON.parse(readFileSync(migrations, "utf8")).map((r) => JSON.stringify(r));
  }
  return { format: 1, createdAt: payload.createdAt, tables, inventory: null };
}

export function storageEndpoint(env = process.env) {
  const url = env.SUPABASE_URL?.trim().replace(/\/+$/, "").replace(/\/rest\/v1$/, "");
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return url && key ? { url: `${url}/storage/v1`, headers: { apikey: key, Authorization: `Bearer ${key}` } } : null;
}

export const objectPath = (bucket, name) => [bucket, ...name.split("/")].map(encodeURIComponent).join("/");

/** Downloads each object, checks its size and returns a hash manifest. Writes only when `root` is given. */
export async function downloadObjects(endpoint, objects, root) {
  const manifest = [];
  const failures = [];
  for (const object of objects) {
    const response = await fetch(`${endpoint.url}/object/${objectPath(object.bucket, object.name)}`, { headers: endpoint.headers });
    if (!response.ok) {
      failures.push(`download failed (${response.status})`);
      continue;
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (object.size !== null && bytes.length !== Number(object.size)) failures.push("size differs from storage metadata");
    if (root) {
      const target = resolve(root, object.bucket, object.name);
      if (!target.startsWith(resolve(root) + sep)) {
        failures.push("unsafe object name");
        continue;
      }
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, bytes);
    }
    manifest.push({ bucket: object.bucket, name: object.name, bytes: bytes.length, sha256: sha256(bytes) });
  }
  return { manifest, failures };
}

export function findGpg(env = process.env) {
  const candidates = [env.GPG_PATH, "gpg", "C:/Program Files/Git/usr/bin/gpg.exe", "C:/Program Files (x86)/GnuPG/bin/gpg.exe"];
  return candidates.filter(Boolean).find((c) => spawnSync(c, ["--version"], { stdio: "ignore" }).status === 0) ?? null;
}

const finished = (child) => new Promise((done, fail) => {
  child.on("error", fail);
  child.on("close", done);
});

/** Archives `folder` straight into gpg, so no unencrypted archive is ever written. */
export async function encryptFolder(folder, output, { recipient, gpg = findGpg(), env = process.env }) {
  if (!gpg) throw new Error("gpg was not found. Set GPG_PATH.");
  if (existsSync(output)) throw new Error("The encrypted file already exists.");
  const mode = recipient
    ? ["--batch", "--trust-model", "always", "--encrypt", "--recipient", recipient]
    : ["--symmetric", "--cipher-algo", "AES256", "--no-symkey-cache"];
  // Run tar inside the parent folder: GNU tar misreads Windows paths given as arguments.
  const tar = spawn("tar", ["-czf", "-", basename(resolve(folder))], { cwd: dirname(resolve(folder)), stdio: ["ignore", "pipe", "inherit"], env });
  const seal = spawn(gpg, [...mode, "--output", output.replace(/\\/g, "/")], { stdio: ["pipe", "inherit", "inherit"], env });
  tar.stdout.pipe(seal.stdin);
  const [tarCode, gpgCode] = await Promise.all([finished(tar), finished(seal)]);
  if (tarCode !== 0 || gpgCode !== 0) throw new Error(`Encryption failed (tar ${tarCode}, gpg ${gpgCode}).`);
  writeFileSync(`${output}.sha256`, `${sha256(readFileSync(output))}  ${output.split(/[\\/]/).at(-1)}\n`);
}

/** Decrypts into `destination` (gpg asks for the passphrase when needed). */
export async function decryptArchive(file, destination, { gpg = findGpg(), env = process.env } = {}) {
  if (!gpg) throw new Error("gpg was not found. Set GPG_PATH.");
  mkdirSync(destination, { recursive: true });
  const open = spawn(gpg, ["--no-symkey-cache", "--decrypt", file.replace(/\\/g, "/")], { stdio: ["inherit", "pipe", "inherit"], env });
  const untar = spawn("tar", ["-xzf", "-"], { cwd: destination, stdio: ["pipe", "inherit", "inherit"], env });
  open.stdout.pipe(untar.stdin);
  const [gpgCode, tarCode] = await Promise.all([finished(open), finished(untar)]);
  if (gpgCode !== 0 || tarCode !== 0) throw new Error(`Could not open the encrypted backup (gpg ${gpgCode}, tar ${tarCode}).`);
}
