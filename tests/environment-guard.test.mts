import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  PRODUCTION_PROJECT_SHA256,
  appAccessProblems,
  assertAppDataAccess,
  databaseTarget,
  isolationProblems,
  runtimeMode,
  sha256,
  storageTarget,
} from "../src/lib/env/environment.mjs";
import { emailConfig } from "../src/lib/email/config";

// Made-up project references. The real production project is never named or contacted here.
const PROD = "fakeproductionref";
const DEV = "fakedevelopmentref";
const asProduction = { productionHash: sha256(PROD) };
const pooler = (ref: string) => `postgresql://postgres.${ref}:pw@aws-0-region.pooler.supabase.com:6543/postgres`;
const api = (ref: string) => `https://${ref}.supabase.co`;
const dev = {
  NODE_ENV: "development",
  WORKTRACK_ENV: "development",
  WORKTRACK_DEV_PROJECT_REFS: DEV,
  DATABASE_URL: pooler(DEV),
  SUPABASE_URL: api(DEV),
};

test("the project is read from the pooler user or the direct host", () => {
  assert.deepEqual(databaseTarget(pooler(DEV)), { kind: "supabase", ref: DEV });
  assert.deepEqual(databaseTarget(`postgres://postgres:pw@db.${DEV}.supabase.co:5432/postgres`), { kind: "supabase", ref: DEV });
  assert.deepEqual(databaseTarget("postgres://postgres:pw@127.0.0.1:54322/postgres"), { kind: "local" });
  assert.deepEqual(storageTarget(`${api(DEV)}/rest/v1`), { kind: "supabase", ref: DEV });
});

test("targets that cannot be identified, or that redirect elsewhere, are unknown", () => {
  for (const url of [
    undefined, "", "not a url", "postgres://user:pw@db.example.com/postgres",
    "postgres://postgres:pw@aws-0-region.pooler.supabase.com:6543/postgres",
    `postgres://postgres:pw@localhost/postgres?host=db.${PROD}.supabase.co`,
    `${pooler(DEV)}?user=postgres.${PROD}`,
  ]) assert.equal(databaseTarget(url).kind, "unknown", String(url));
});

test("only an unlabelled or production-labelled production build counts as production", () => {
  assert.equal(runtimeMode({ NODE_ENV: "production" }), "production");
  assert.equal(runtimeMode({ NODE_ENV: "production", WORKTRACK_ENV: "production" }), "production");
  assert.equal(runtimeMode({ NODE_ENV: "production", VERCEL_ENV: "production" }), "production");
  assert.equal(runtimeMode({ NODE_ENV: "production", VERCEL_ENV: "preview" }), "isolated");
  assert.equal(runtimeMode({ NODE_ENV: "production", WORKTRACK_ENV: "preview" }), "isolated");
  assert.equal(runtimeMode({ NODE_ENV: "production", WORKTRACK_ENV: "producton" }), "isolated");
  assert.equal(runtimeMode({ NODE_ENV: "development", WORKTRACK_ENV: "production" }), "isolated");
  assert.equal(runtimeMode({ NODE_ENV: "test" }), "isolated");
  assert.equal(runtimeMode({}), "isolated");
});

test("the deployed production runtime keeps working with no new settings", () => {
  assert.deepEqual(appAccessProblems({ NODE_ENV: "production", DATABASE_URL: pooler(PROD) }, asProduction), []);
});

test("a verified development configuration is accepted", () => {
  assert.deepEqual(isolationProblems(dev, asProduction), []);
});

test("development, tests and previews are refused on production, whatever they declare", () => {
  const onProduction = { ...dev, DATABASE_URL: pooler(PROD), SUPABASE_URL: api(PROD), WORKTRACK_DEV_PROJECT_REFS: PROD };
  for (const env of [
    onProduction,
    { ...onProduction, WORKTRACK_ENV: "production" },
    { ...onProduction, WORKTRACK_ENV: "test", NODE_ENV: "test" },
    { ...onProduction, NODE_ENV: "production", VERCEL_ENV: "preview", WORKTRACK_ENV: "preview" },
    { NODE_ENV: "production", VERCEL_ENV: "preview", DATABASE_URL: pooler(PROD) },
  ]) {
    assert.ok(appAccessProblems(env, asProduction).length > 0);
    assert.throws(() => assertAppDataAccess(env, asProduction), /Refusing to use this database/);
  }
});

test("unlisted projects, mixed storage and missing declarations are refused", () => {
  assert.match(isolationProblems({ ...dev, WORKTRACK_DEV_PROJECT_REFS: "" }, asProduction).join(), /not listed/);
  assert.match(isolationProblems({ ...dev, SUPABASE_URL: api(PROD) }, asProduction).join(), /PRODUCTION/);
  assert.match(isolationProblems({ ...dev, SUPABASE_URL: api("anotherref") }, asProduction).join(), /different projects/);
  assert.match(isolationProblems({ ...dev, WORKTRACK_ENV: "" }, asProduction).join(), /WORKTRACK_ENV/);
});

test("problem messages never include configuration values", () => {
  const text = isolationProblems({ ...dev, DATABASE_URL: pooler(PROD), SUPABASE_URL: api(PROD) }, asProduction).join(" ");
  for (const secret of [PROD, DEV, "pw", "pooler"]) assert.ok(!new RegExp(`\\b${secret}\\b`).test(text), secret);
});

test("a fingerprint of the production project is committed", () => {
  assert.match(PRODUCTION_PROJECT_SHA256, /^[0-9a-f]{64}$/);
});

test("live email is only possible in the deployed production runtime", () => {
  const saved = { ...process.env };
  const mode = (vars: Record<string, string>) => {
    for (const k of ["NODE_ENV", "WORKTRACK_ENV", "VERCEL_ENV"]) delete (process.env as Record<string, string | undefined>)[k];
    Object.assign(process.env, { WORKTRACK_EMAIL_ENABLED: "true", WORKTRACK_EMAIL_MODE: "live" }, vars);
    return emailConfig().mode;
  };
  try {
    assert.equal(mode({ NODE_ENV: "production" }), "live");
    assert.equal(mode({ NODE_ENV: "development" }), "off");
    assert.equal(mode({ NODE_ENV: "test", WORKTRACK_ENV: "test" }), "off");
    assert.equal(mode({ NODE_ENV: "production", VERCEL_ENV: "preview" }), "off");
    assert.equal(mode({ NODE_ENV: "development", WORKTRACK_EMAIL_MODE: "lvie" }), "off");
    assert.equal(mode({ NODE_ENV: "development", WORKTRACK_EMAIL_MODE: "test" }), "test");
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});

/* Every writing script must refuse before connecting. The target below does not exist. */
const SCRIPTS: Array<[string, string[]]> = [
  ["scripts/reset-db.mjs", []],
  ["scripts/seed.mts", ["--import", "tsx"]],
  ["scripts/seed-demo-day.mjs", []],
  ["scripts/migrate.mjs", []],
  ["scripts/provision-member.mjs", []],
  ["scripts/create-employee.mjs", []],
  ["scripts/restore-missing.mjs", []],
  ["scripts/restore-recovered-day.mjs", []],
  ["scripts/safety/restore.mjs", []],
  ["scripts/safety/mark-development.mjs", []],
  ["scripts/transition/classify.mts", ["--import", "tsx"]],
  ["scripts/owner.mts", ["--import", "tsx"]],
];
const ARGUMENTS: Record<string, string[]> = {
  "scripts/provision-member.mjs": ["hr", "", "made-up-object-id", "made-up-tenant"],
  "scripts/create-employee.mjs": ["code", "Made Up", "Role"],
  "scripts/restore-missing.mjs": ["no-such-file.json.gz", "--apply"],
};

for (const [script, loader] of SCRIPTS) {
  test(`${script} refuses an unverified target`, () => {
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(DATABASE_URL|SUPABASE_|WORKTRACK_|ENTRA_)/.test(k)));
    const run = spawnSync(process.execPath, [...loader, script, ...(ARGUMENTS[script] ?? []), "--apply"], {
      encoding: "utf8",
      timeout: 60_000,
      // Looks like a real project but nothing is approved.
      env: { ...clean, DATABASE_URL: "postgres://postgres:pw@db.unapprovedfakeref.supabase.co:5432/postgres" } as unknown as NodeJS.ProcessEnv,
    });
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stderr, /Refused: /);
  });
}

test("destructive scripts require confirmation even on an approved development target", () => {
  const run = spawnSync(process.execPath, ["scripts/reset-db.mjs"], {
    encoding: "utf8",
    timeout: 60_000,
    env: { ...process.env, WORKTRACK_ENV: "test", WORKTRACK_DEV_PROJECT_REFS: DEV, SUPABASE_URL: "", DATABASE_URL: `postgres://postgres:pw@db.${DEV}.supabase.co:5432/postgres` },
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /--confirm/);
});

test("a correct confirmation is still refused when the development marker cannot be read", () => {
  const run = spawnSync(process.execPath, ["scripts/reset-db.mjs", `--confirm=${DEV}`], {
    encoding: "utf8",
    timeout: 60_000,
    env: { ...process.env, WORKTRACK_ENV: "test", WORKTRACK_DEV_PROJECT_REFS: DEV, SUPABASE_URL: "", DATABASE_URL: `postgres://postgres:pw@db.${DEV}.supabase.co:5432/postgres` },
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /development marker/);
});
