// Encrypts an existing backup folder. The original folder is left in place.
//   node scripts/safety/encrypt.mjs <folder>                     asks for a passphrase
//   node scripts/safety/encrypt.mjs <folder> --recipient=<key>   encrypts to a public key
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { checkChecksums, destinationProblem, encryptFolder, writeChecksums } from "./backup-files.mjs";

const folder = process.argv[2] ? resolve(process.argv[2]) : null;
const recipient = process.argv.find((a) => a.startsWith("--recipient="))?.slice("--recipient=".length);
if (!folder) {
  console.error("Usage: encrypt.mjs <backup folder> [--recipient=<gpg key>]");
  process.exit(1);
}
if (!existsSync(folder) || !statSync(folder).isDirectory()) {
  console.error(`No backup folder at: ${folder}\nIn PowerShell your user folder is $env:USERPROFILE; in Git Bash it is $USERPROFILE.`);
  process.exit(1);
}
const output = `${folder}.tar.gz.gpg`;
const problem = destinationProblem(output);
if (problem) {
  console.error(`Stopped: ${problem}`);
  process.exit(1);
}
if (!checkChecksums(folder).present) writeChecksums(folder);
const sums = checkChecksums(folder);
if (sums.mismatched || sums.absent) {
  console.error("Stopped: the folder no longer matches its SHA256SUMS.", sums);
  process.exit(1);
}
await encryptFolder(folder, output, { recipient });
console.log(`Encrypted: ${output}
Now confirm it opens:  node scripts/safety/verify-backup.mjs "${output}"
The unencrypted folder was NOT removed.`);
