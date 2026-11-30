// Run every test file in its own Node process. Run: npm test (or node test/run.js)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
let failed = 0;
for (const f of fs.readdirSync(here).filter((f) => f.endsWith(".test.js")).sort()) {
  console.log(`\n# ${f}`);
  const r = spawnSync(process.execPath, [path.join(here, f)], { stdio: "inherit" });
  if (r.status !== 0) failed++;
}
console.log(failed ? `\n${failed} test file(s) failed.` : "\nAll test files passed.");
process.exitCode = failed ? 1 : 0;
