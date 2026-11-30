// Drops and recreates the public schema. Run scripts/migrate.mjs afterwards.
// DESTRUCTIVE — development databases only, never production.
// Usage: node --env-file=.env.local scripts/reset-db.mjs --confirm=<project ref>
import postgres from "postgres";
import { requireSafeTarget, sslFor } from "./safety/script-guard.mjs";

await requireSafeTarget({ operation: "reset database (drops the public schema)", level: "destructive" });

const client = postgres(process.env.DATABASE_URL, { ssl: sslFor(process.env.DATABASE_URL), max: 1, onnotice: () => {} });
await client`DROP SCHEMA public CASCADE`;
// The migrator's record must go too, or it believes every table still exists.
await client`DROP SCHEMA IF EXISTS drizzle CASCADE`;
await client`CREATE SCHEMA public`;
await client`GRANT ALL ON SCHEMA public TO postgres`;
await client`GRANT ALL ON SCHEMA public TO public`;
console.log("Schema reset.");
await client.end();
