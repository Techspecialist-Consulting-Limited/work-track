// Classifies records that existed before the unified form. Dry run unless --apply.
//   node --env-file=.env.local --import tsx scripts/transition/classify.mts [--apply] [--report=<file outside the project>]
// Production additionally needs --production --confirm=<ref> and WORKTRACK_PRODUCTION_APPROVAL.
import { writeFileSync } from "node:fs";
import postgres from "postgres";
import { requireSafeTarget, sslFor } from "../safety/script-guard.mjs";
import { destinationProblem } from "../safety/backup-files.mjs";
import { classify, reviewList } from "./classify-core.mjs";
import { demoRecordIds } from "./demo-ids";

const option = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const apply = process.argv.includes("--apply");

async function main() {
  // The dry run also writes (then rolls back), so it needs the same verification.
  await requireSafeTarget({ operation: "classify existing work records", level: "write" });
  const report = option("report");
  if (report) {
    const problem = destinationProblem(report);
    if (problem) throw new Error(problem);
  }
  const client = postgres(process.env.DATABASE_URL!, { ssl: sslFor(process.env.DATABASE_URL!), max: 1, max_pipeline: 1, onnotice: () => {} });
  const rollback = new Error("dry run");
  try {
    const demo = demoRecordIds();
    let outcome: Awaited<ReturnType<typeof classify>> | undefined;
    let items: Awaited<ReturnType<typeof reviewList>> = [];
    try {
      await client.begin(async (tx) => {
        const db = { query: (text: string, params: unknown[] = []) => tx.unsafe(text, params as never[]).then((rows) => [...rows]) };
        outcome = await classify(db, { demoIds: [...demo.entries, ...demo.breaks], internalOrganisationId: option("internal-organisation") });
        items = await reviewList(db);
        if (!apply) throw rollback;
      });
    } catch (error) {
      if (error !== rollback) throw error;
    }
    const counts = items.reduce<Record<string, number>>((all, item) => ({ ...all, [item.issue]: (all[item.issue] ?? 0) + 1 }), {});
    console.log(JSON.stringify({ ...outcome, review: counts }, null, 2));
    // Record ids only: no names or descriptions.
    if (report) writeFileSync(report, ["issue,entity,id", ...items.map((i) => `${i.issue},${i.entity},${i.id}`)].join("\n") + "\n", { flag: "wx" });
    console.log(apply ? "Committed." : "Dry run: rolled back, nothing changed. Add --apply to commit.");
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
