/**
 * Decides whether this process may talk to a given database and storage project.
 *
 * Rule: only the deployed production runtime may use production. Everything else
 * (local development, tests, scripts, preview deployments) must positively
 * declare itself and name an approved non-production target.
 *
 * Pure functions with no framework imports, shared by the app and the scripts.
 */
import { createHash } from "node:crypto";

/** SHA-256 of the production Supabase project reference. */
export const PRODUCTION_PROJECT_SHA256 = "9dee98e170de93a35fab3c958489cc46b693411c7f527ffb787cfdc374857b92";

export const ISOLATED_ENVIRONMENTS = Object.freeze(["development", "test", "preview"]);

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** Query parameters that could redirect a connection away from the URL's own host or user. */
const REDIRECTING_PARAMS = ["host", "hostname", "port", "user", "username", "database", "db", "options"];

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

/** @typedef {{ kind: "supabase" | "local" | "unknown", ref?: string }} Target */
/** @typedef {Record<string, string | undefined>} Env */
/** @typedef {{ productionHash?: string }} Options */

function parseUrl(value) {
  try {
    return new URL(String(value ?? "").trim());
  } catch {
    return null;
  }
}

/** @returns {Target} */
export function databaseTarget(connectionString) {
  const url = parseUrl(connectionString);
  if (!url || !/^postgres(ql)?:$/.test(url.protocol)) return { kind: "unknown" };
  if (REDIRECTING_PARAMS.some((name) => url.searchParams.has(name))) return { kind: "unknown" };
  const host = url.hostname.toLowerCase();
  if (LOCAL_HOSTS.has(host)) return { kind: "local" };
  // Direct connection: db.<ref>.supabase.co
  const direct = /^db\.([a-z0-9]+)\.supabase\.co$/.exec(host);
  if (direct) return { kind: "supabase", ref: direct[1] };
  // Pooler: the host is shared; the project is named in the user, postgres.<ref>
  if (host.endsWith(".pooler.supabase.com")) {
    const ref = /^[^.]+\.([a-z0-9]+)$/.exec(decodeURIComponent(url.username))?.[1];
    if (ref) return { kind: "supabase", ref };
  }
  return { kind: "unknown" };
}

/** @returns {Target} */
export function storageTarget(supabaseUrl) {
  const url = parseUrl(supabaseUrl);
  if (!url || !/^https?:$/.test(url.protocol)) return { kind: "unknown" };
  const host = url.hostname.toLowerCase();
  if (LOCAL_HOSTS.has(host)) return { kind: "local" };
  const match = /^([a-z0-9]+)\.supabase\.co$/.exec(host);
  return match ? { kind: "supabase", ref: match[1] } : { kind: "unknown" };
}

export function isProductionTarget(target, productionHash = PRODUCTION_PROJECT_SHA256) {
  return target.kind === "supabase" && sha256(target.ref ?? "") === productionHash;
}

/** @param {Env} env */
function declaredEnvironment(env) {
  return (env.WORKTRACK_ENV ?? "").trim().toLowerCase();
}

/**
 * "production" only for a production build that is neither a preview deployment
 * nor declared as something else. An unset WORKTRACK_ENV keeps the deployed
 * application working unchanged; any other value is treated as isolated.
 * @param {Env} [env]
 * @returns {"production" | "isolated"}
 */
export function runtimeMode(env = process.env) {
  const declared = declaredEnvironment(env);
  const hostedPreview = env.VERCEL_ENV === "preview" || env.VERCEL_ENV === "development";
  if (env.NODE_ENV === "production" && !hostedPreview && (declared === "" || declared === "production")) {
    return "production";
  }
  return "isolated";
}

/** @param {Env} env */
function approvedRefs(env) {
  return (env.WORKTRACK_DEV_PROJECT_REFS ?? "").split(",").map((ref) => ref.trim()).filter(Boolean);
}

/**
 * Why this configuration is not a verified non-production target. An empty list
 * means it is. Messages never contain configuration values.
 * @param {Env} [env]
 * @param {Options} [options]
 * @returns {string[]}
 */
export function isolationProblems(env = process.env, { productionHash = PRODUCTION_PROJECT_SHA256 } = {}) {
  const problems = [];
  if (!ISOLATED_ENVIRONMENTS.includes(declaredEnvironment(env))) {
    problems.push("WORKTRACK_ENV must be set to development, test or preview.");
  }

  const database = databaseTarget(env.DATABASE_URL);
  if (database.kind === "unknown") {
    problems.push("DATABASE_URL is missing or its Supabase project cannot be identified.");
  } else if (isProductionTarget(database, productionHash)) {
    problems.push("DATABASE_URL points at the PRODUCTION project.");
  } else if (database.kind === "supabase" && !approvedRefs(env).includes(database.ref ?? "")) {
    problems.push("The database project is not listed in WORKTRACK_DEV_PROJECT_REFS.");
  }

  if (env.SUPABASE_URL?.trim()) {
    const storage = storageTarget(env.SUPABASE_URL);
    if (storage.kind === "unknown") {
      problems.push("SUPABASE_URL does not identify a Supabase project.");
    } else if (isProductionTarget(storage, productionHash)) {
      problems.push("SUPABASE_URL points at the PRODUCTION project.");
    } else if (storage.kind !== database.kind || (storage.kind === "supabase" && storage.ref !== database.ref)) {
      problems.push("SUPABASE_URL and DATABASE_URL point at different projects.");
    }
  }
  return problems;
}

/**
 * Problems that stop the running app from using data. Empty in the deployed production runtime.
 * @param {Env} [env]
 * @param {Options} [options]
 */
export function appAccessProblems(env = process.env, options) {
  return runtimeMode(env) === "production" ? [] : isolationProblems(env, options);
}

/**
 * @param {Env} [env]
 * @param {Options} [options]
 */
export function assertAppDataAccess(env = process.env, options) {
  const problems = appAccessProblems(env, options);
  if (problems.length) {
    throw new Error(
      `Refusing to use this database outside production:\n- ${problems.join("\n- ")}\n` +
        "See docs/DEVELOPMENT_SETUP_GUIDE.md."
    );
  }
}

/**
 * Mock sign-in exists only when every condition holds: not a production build,
 * declared development or test, explicitly switched on, and a verified database
 * on this machine. It can therefore never be enabled against a hosted database.
 * @param {Env} [env]
 * @param {Options} [options]
 */
export function mockAuthEnabled(env = process.env, options) {
  return (
    env.NODE_ENV !== "production" &&
    ["development", "test"].includes(declaredEnvironment(env)) &&
    env.WORKTRACK_MOCK_AUTH === "true" &&
    databaseTarget(env.DATABASE_URL).kind === "local" &&
    isolationProblems(env, options).length === 0
  );
}
