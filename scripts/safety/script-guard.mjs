// Call before a script opens any connection that can write. Refuses unless the target is verified.
//
//   level "destructive"  development only, requires the development marker and --confirm=<project ref>
//   level "write"        verified development, or production with deliberate authorisation:
//                        --production --confirm=<project ref> and WORKTRACK_PRODUCTION_APPROVAL=<reference>
import postgres from "postgres";
import { databaseTarget, isolationProblems, isProductionTarget, runtimeMode } from "../../src/lib/env/environment.mjs";
import { readMarker } from "./marker.mjs";

function flag(argv, name) {
  const found = argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (!found) return undefined;
  return found.includes("=") ? found.slice(found.indexOf("=") + 1) : "";
}

function refuse(operation, reasons) {
  console.error(`Refused: ${operation}\n- ${reasons.join("\n- ")}\nNothing was changed. See docs/DEVELOPMENT_SETUP_GUIDE.md.`);
  process.exit(1);
}

/** Hosted databases require TLS; a database on this machine usually has none. */
export const sslFor = (connectionString) => (databaseTarget(connectionString).kind === "local" ? false : "require");

/** The word to pass to --confirm: the project reference, or "local". */
export function confirmationFor(target) {
  return target.kind === "supabase" ? target.ref : target.kind;
}

export async function requireSafeTarget({ operation, level, argv = process.argv.slice(2), env = process.env }) {
  if (level !== "write" && level !== "destructive") throw new Error(`Unknown guard level: ${level}`);
  const target = databaseTarget(env.DATABASE_URL);
  const wantsProduction = flag(argv, "production") !== undefined;

  if (level === "write" && wantsProduction) {
    const reasons = [];
    if (!isProductionTarget(target)) reasons.push("--production was given but DATABASE_URL is not the production project.");
    if (flag(argv, "confirm") !== confirmationFor(target)) reasons.push("--confirm=<project reference> does not match the target.");
    if (!env.WORKTRACK_PRODUCTION_APPROVAL?.trim()) reasons.push("WORKTRACK_PRODUCTION_APPROVAL must name the approval for this change.");
    if (reasons.length) refuse(operation, reasons);
    console.warn(`PRODUCTION write authorised (${env.WORKTRACK_PRODUCTION_APPROVAL.trim()}): ${operation}`);
    return { environment: "production", target };
  }

  // Scripts are never the deployed runtime, whatever the variables claim.
  const problems = isolationProblems(env);
  if (runtimeMode(env) === "production") problems.unshift("Scripts must run with WORKTRACK_ENV=development or test.");
  if (problems.length) refuse(operation, problems);

  if (level === "destructive") {
    if (flag(argv, "confirm") !== confirmationFor(target)) {
      refuse(operation, [`Destructive operation: add --confirm=${target.kind === "local" ? "local" : "<project reference>"} to name the target.`]);
    }
    const sql = postgres(env.DATABASE_URL, { ssl: target.kind === "local" ? false : "require", max: 1, max_pipeline: 1, connect_timeout: 15 });
    let marker;
    try {
      marker = await readMarker(sql);
    } catch {
      marker = null;
    } finally {
      await sql.end({ timeout: 5 }).catch(() => {});
    }
    if (marker !== "development") {
      refuse(operation, ["The database has no development marker. Run scripts/safety/mark-development.mjs on a development database."]);
    }
  }
  return { environment: "isolated", target };
}
