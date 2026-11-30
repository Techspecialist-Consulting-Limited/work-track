// Applies pending Drizzle migrations. Safe to re-run (tracks applied migrations).
// Usage: node --env-file=.env.local scripts/migrate.mjs
// Production needs --production --confirm=<project ref> and WORKTRACK_PRODUCTION_APPROVAL.
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { requireSafeTarget, sslFor } from "./safety/script-guard.mjs";

await requireSafeTarget({ operation: "apply database migrations", level: "write" });

const client = postgres(process.env.DATABASE_URL, {
  ssl: sslFor(process.env.DATABASE_URL),
  max: 1,
  // The Supabase transaction pooler hangs on pipelined statements.
  max_pipeline: 1,
  // "Already exists" notices are routine when re-running.
  onnotice: () => {},
});
const db = drizzle(client);

await migrate(db, { migrationsFolder: "./drizzle" });
console.log("Migrations applied.");
await client.end();
