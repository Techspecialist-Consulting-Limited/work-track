// Fails if a production build contains any part of the development mock sign-in.
// Run after `npm run build`:  node scripts/safety/check-build.mjs [build folder]
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const MARKERS = ["worktrack-dev-mock", "dev-tenant", "dev-executive", "Development accounts with made-up data"];
const build = resolve(process.argv[2] ?? ".next");
if (!existsSync(join(build, "BUILD_ID"))) {
  console.error(`No production build found in ${build}. Run npm run build first.`);
  process.exit(1);
}

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  // Links point at installed packages, not at code this build produced.
  if (entry.isSymbolicLink()) return [];
  if (!entry.isDirectory()) return [join(dir, entry.name)];
  // Development output and build caches are not deployed.
  return dir === build && ["dev", "cache"].includes(entry.name) ? [] : walk(join(dir, entry.name));
});

const files = walk(build);
const found = files.filter((file) => {
  const text = readFileSync(file, "latin1");
  return MARKERS.some((marker) => text.includes(marker));
});

if (found.length) {
  console.error(`FAILED: development sign-in found in ${found.length} production build file(s):\n${found.slice(0, 10).join("\n")}`);
  process.exit(1);
}
console.log(`Production build checked (${files.length} files): no development sign-in present.`);
