// Verifies that local development is pointed at an approved, marked development environment.
// Runs automatically before `npm run dev`; also `npm run env:check`. Prints no configuration values.
import nextEnv from "@next/env";
import postgres from "postgres";
import { databaseTarget, isolationProblems } from "../../src/lib/env/environment.mjs";
import { readMarker } from "./marker.mjs";

// Load .env files exactly as `next dev` will.
nextEnv.loadEnvConfig(process.cwd(), true, { info: () => {}, error: console.error });

const problems = isolationProblems(process.env);
let marker = "not checked";

if (!problems.length) {
  const target = databaseTarget(process.env.DATABASE_URL);
  const sql = postgres(process.env.DATABASE_URL, { ssl: target.kind === "local" ? false : "require", max: 1, max_pipeline: 1, connect_timeout: 15 });
  try {
    marker = (await readMarker(sql)) ?? "missing";
  } catch {
    marker = "unreadable";
  } finally {
    await sql.end({ timeout: 5 }).catch(() => {});
  }
  if (marker !== "development") problems.push(`Development marker is ${marker}.`);
}

if ((process.env.WORKTRACK_EMAIL_ENABLED ?? "") === "true" && (process.env.WORKTRACK_EMAIL_MODE ?? "").trim().toLowerCase() !== "test") {
  console.warn("Note: invitation email stays off outside production unless WORKTRACK_EMAIL_MODE=test.");
}

if (problems.length) {
  console.error(`Environment check FAILED. Local development will not start.\n- ${problems.join("\n- ")}\nSee docs/DEVELOPMENT_SETUP_GUIDE.md.`);
  process.exit(1);
}
console.log("Environment check passed: verified development database and storage.");
