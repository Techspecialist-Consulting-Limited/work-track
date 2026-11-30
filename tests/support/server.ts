// Runs real server modules against a temporary in-memory Postgres. Only the framework edges
// (Next.js, the Auth.js session) and the database connection are replaced.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { drizzle } from "drizzle-orm/pglite";
import { REPOSITORY_ROOT } from "../../scripts/safety/backup-files.mjs";
import { createDatabase } from "../../scripts/safety/verify.mjs";
import * as schema from "../../src/lib/db/schema";

const STUBS: Record<string, string> = {
  "server-only": "",
  "next/headers": "export const cookies = async () => ({ get: () => undefined, set() {}, delete() {} });",
  "next/navigation": "export const redirect = (to) => { throw new Error(`redirect:${to}`); }; export const unstable_rethrow = () => {};",
  "next/server": "export const connection = async () => {}; export const after = () => {};" +
    " export const NextResponse = { json: (body, init) => Response.json(body, init), redirect: (to, status) => new Response(null, { status, headers: { location: String(to) } }) };",
  auth: "export const auth = async () => globalThis.__worktrackSession ?? null; export const signIn = async () => {}; export const signOut = async () => {};",
};

export async function startServer<Modules>(name: string, exportsSource: string) {
  const folder = join(REPOSITORY_ROOT, "node_modules", ".cache", "worktrack-tests");
  mkdirSync(folder, { recursive: true });
  const outfile = join(folder, `${name}.mjs`);
  await build({
    stdin: { contents: exportsSource, resolveDir: REPOSITORY_ROOT, loader: "ts" },
    bundle: true,
    platform: "node",
    format: "esm",
    outfile,
    packages: "external",
    tsconfig: join(REPOSITORY_ROOT, "tsconfig.json"),
    logLevel: "error",
    plugins: [{
      name: "edges",
      setup(b) {
        b.onResolve({ filter: /^(server-only|next\/(headers|navigation|server))$/ }, (a) => ({ path: a.path, namespace: "edge" }));
        b.onResolve({ filter: /^(\.\/auth|@\/lib\/auth\/auth)$/ }, () => ({ path: "auth", namespace: "edge" }));
        b.onLoad({ filter: /.*/, namespace: "edge" }, (a) => ({ contents: STUBS[a.path], loader: "js" }));
        b.onLoad({ filter: /[\\/]lib[\\/]db[\\/]index\.ts$/ }, () => ({
          loader: "js",
          contents: "export const db = new Proxy({}, { get: (_, p) => { const v = globalThis.__worktrackDb[p]; return typeof v === 'function' ? v.bind(globalThis.__worktrackDb) : v; } });",
        }));
      },
    }],
  });
  const database = await createDatabase(join(REPOSITORY_ROOT, "drizzle"));
  const orm = drizzle(database, { schema });
  (globalThis as Record<string, unknown>).__worktrackDb = orm;
  const modules = (await import(pathToFileURL(outfile).href)) as Modules;
  return { database, orm, modules };
}
