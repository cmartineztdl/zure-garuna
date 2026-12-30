// Fails when the tests cover less of the code, in total, than the floor below. Bun's own
// coverageThreshold applies to each file, which a few thin adapters can't meet.
// Raise the floor when coverage goes up. Run: bun run coverage
import { rmSync } from "node:fs";
import { join } from "node:path";

const FLOOR = { lines: 85, functions: 90 };

const root = join(import.meta.dir, "..");
const dir = join(root, "coverage");
rmSync(dir, { recursive: true, force: true });
const tests = Bun.spawnSync(["bun", "test", "--coverage", "--coverage-reporter=lcov", `--coverage-dir=${dir}`], {
  cwd: root,
  stdout: "inherit",
  stderr: "inherit",
});
if (tests.exitCode !== 0) process.exit(tests.exitCode);

const total = { LF: 0, LH: 0, FNF: 0, FNH: 0 };
let counted = false;
for (const line of (await Bun.file(join(dir, "lcov.info")).text()).split("\n")) {
  const [key = "", value = ""] = line.split(":");
  if (key === "SF") counted = !/\.test\.ts$|\/testing\.ts$/.test(value);
  else if (counted && key in total) total[key as keyof typeof total] += Number(value);
}
const got = { lines: (100 * total.LH) / total.LF, functions: (100 * total.FNH) / total.FNF };
let ok = true;
for (const k of ["lines", "functions"] as const) {
  console.log(`${k}: ${got[k].toFixed(1)}% covered (at least ${FLOOR[k]}%)`);
  if (!(got[k] >= FLOOR[k])) ok = false;
}
if (!ok) {
  console.error("Coverage went down: add tests for the new code.");
  process.exit(1);
}
