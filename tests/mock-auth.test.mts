import { test } from "node:test";
import assert from "node:assert/strict";
import { mockAuthEnabled, sha256 } from "../src/lib/env/environment.mjs";
import { DEV_ACCOUNTS, DEV_PROVIDER_ID, DEV_TENANT_ID } from "../src/lib/auth/dev/accounts.mjs";
import { devIdentity, devProviders } from "../src/lib/auth/dev/provider";

const local = {
  NODE_ENV: "development",
  WORKTRACK_ENV: "development",
  WORKTRACK_MOCK_AUTH: "true",
  DATABASE_URL: "postgresql://worktrack:pw@127.0.0.1:54329/worktrack_dev",
  SUPABASE_URL: "http://127.0.0.1:54321",
};
const hosted = {
  DATABASE_URL: "postgresql://postgres.fakedevref:pw@aws-0-region.pooler.supabase.com:6543/postgres",
  SUPABASE_URL: "https://fakedevref.supabase.co",
  WORKTRACK_DEV_PROJECT_REFS: "fakedevref",
};

test("mock sign-in is available only to a switched-on local development setup", () => {
  assert.equal(mockAuthEnabled(local), true);
  assert.equal(mockAuthEnabled({ ...local, NODE_ENV: "test", WORKTRACK_ENV: "test" }), true);
});

test("mock sign-in is unavailable when any condition fails", () => {
  const refused: Array<[string, Record<string, string | undefined>]> = [
    ["production build", { ...local, NODE_ENV: "production" }],
    ["production build labelled development", { ...local, NODE_ENV: "production", WORKTRACK_ENV: "development" }],
    ["preview label", { ...local, WORKTRACK_ENV: "preview" }],
    ["production label", { ...local, WORKTRACK_ENV: "production" }],
    ["no label", { ...local, WORKTRACK_ENV: undefined }],
    ["switch missing", { ...local, WORKTRACK_MOCK_AUTH: undefined }],
    ["switch not exactly true", { ...local, WORKTRACK_MOCK_AUTH: "1" }],
    ["hosted database, even if approved", { ...local, ...hosted }],
    ["remote storage", { ...local, SUPABASE_URL: "https://fakedevref.supabase.co" }],
    ["no database", { ...local, DATABASE_URL: undefined }],
  ];
  for (const [label, env] of refused) assert.equal(mockAuthEnabled(env), false, label);
});

test("a production database is refused even if it were somehow local-labelled", () => {
  const env = { ...local, ...hosted };
  assert.equal(mockAuthEnabled(env, { productionHash: sha256("fakedevref") }), false);
});

function withEnv(vars: Record<string, string | undefined>, run: () => void) {
  const saved = { ...process.env };
  const apply = (values: Record<string, string | undefined>) => {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  try {
    apply({ VERCEL_ENV: undefined, WORKTRACK_DEV_PROJECT_REFS: undefined, ...vars });
    run();
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
}

test("only the two placeholder accounts exist, under the development tenant", () => {
  withEnv(local, () => {
    assert.deepEqual(Object.keys(DEV_ACCOUNTS), ["staff", "executive"]);
    assert.equal(devIdentity("staff")?.tid, DEV_TENANT_ID);
    assert.equal(devIdentity("executive")?.id, DEV_ACCOUNTS.executive.oid);
    for (const other of ["admin", "__proto__", "toString", "", undefined, 3]) assert.equal(devIdentity(other), null, String(other));
    assert.equal(devProviders().length, 1);
    assert.equal((devProviders()[0] as unknown as { options: { id: string } }).options.id, DEV_PROVIDER_ID);
  });
});

test("a production runtime offers no mock provider and no identity", () => {
  withEnv({ ...local, NODE_ENV: "production" }, () => {
    assert.deepEqual(devProviders(), []);
    assert.equal(devIdentity("executive"), null);
  });
});
