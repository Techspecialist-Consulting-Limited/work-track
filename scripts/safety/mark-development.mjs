// Marks a NEW development database as safe for destructive scripts.
// Usage: node --env-file=.env.local scripts/safety/mark-development.mjs --confirm=<project ref>
//   --allow-non-empty   mark a development database that already holds work records
import postgres from "postgres";
import { confirmationFor, requireSafeTarget } from "./script-guard.mjs";
import { writeDevelopmentMarker } from "./marker.mjs";

const { target } = await requireSafeTarget({ operation: "mark database as development", level: "write", argv: [] });
if (!process.argv.includes(`--confirm=${confirmationFor(target)}`)) {
  console.error("Refused: add --confirm=<project reference> (from the development project's dashboard).");
  process.exit(1);
}

const sql = postgres(process.env.DATABASE_URL, { ssl: target.kind === "local" ? false : "require", max: 1, max_pipeline: 1, onnotice: () => {} });
try {
  const [{ present }] = await sql`select to_regclass('public.time_entries') is not null as present`;
  if (present && !process.argv.includes("--allow-non-empty")) {
    const [{ n }] = await sql`select count(*)::int n from public.time_entries`;
    if (n > 0) {
      console.error(`Refused: this database already holds ${n} time records. Check the destination, then add --allow-non-empty.`);
      process.exit(1);
    }
  }
  await writeDevelopmentMarker(sql);
  console.log("Development marker written.");
} finally {
  await sql.end();
}
