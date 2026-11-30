// The protected owner account.
//   node --env-file=<env> --import tsx scripts/owner.mts assign  --employee-code=<code> --authorisation=<reference> [--if-none]
//   node --env-file=<env> --import tsx scripts/owner.mts recover --employee-code=<code> --authorisation=<reference> --reason=<text>
// An account without an employee profile is named with --membership=<id> instead of a code.
// Production additionally needs --production --confirm=<ref> and WORKTRACK_PRODUCTION_APPROVAL.
// Recovery procedure: docs/BACKUP_AND_RECOVERY_PLAN.md.
import postgres from "postgres";
import { requireSafeTarget, sslFor } from "./safety/script-guard.mjs";
import { assignOwner, recoverOwner } from "./owner-core.mjs";

const option = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

async function main() {
  const command = process.argv[2];
  await requireSafeTarget({ operation: "assign or recover the owner account", level: "write" });
  if (command !== "assign" && command !== "recover") throw new Error("Usage: owner.mts <assign|recover> --employee-code=<code> --authorisation=<reference>");
  const client = postgres(process.env.DATABASE_URL!, { ssl: sslFor(process.env.DATABASE_URL!), max: 1, max_pipeline: 1, onnotice: () => {} });
  try {
    await client.begin(async (tx) => {
      const db = { query: (text: string, params: unknown[] = []) => tx.unsafe(text, params as never[]).then((rows) => [...rows]) };
      if (process.argv.includes("--if-none") && (await db.query("select 1 from worktrack_owner")).length) {
        console.log("An owner is already assigned.");
        return;
      }
      const input = { employeeCode: option("employee-code"), membershipId: option("membership"), authorisation: option("authorisation"), reason: option("reason") };
      await (command === "assign" ? assignOwner(db, input) : recoverOwner(db, input));
      console.log(command === "assign" ? "Owner assigned and recorded." : "Ownership recovered and recorded.");
    });
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
