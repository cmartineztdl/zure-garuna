// Curator eval: what the curator proposes for a collection of rules (merge / shorten / retire /
// conflict), with the configured provider. Run: bun run eval:curate [--runs N] [--model M] [--record].
// --model overrides the model for this call only (as `extractor.models.curate` would).
// This calls a real model (cost!). Fixtures are synthetic.
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { CURATE_CASES } from "./fixtures/curate";
import { CURATE_SYSTEM, type CurateProposal, type CurateRule, createLLM, curate, type LLMUsage, loadConfig, modelFor } from "./internals";

const arg = (name: string) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
const runs = Number(arg("--runs") ?? 3);
const cfg = loadConfig().extractor;
if (cfg.provider === "none") throw new Error("no extractor configured");
if (arg("--model")) cfg.models = { ...cfg.models, curate: arg("--model")! };
const llm = createLLM(cfg)!;
const used: LLMUsage[] = [];
llm.onUsage = (u) => used.push(u);

const same = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();
let wanted = 0,
  found = 0,
  wrong = 0,
  damaged = 0,
  proposed = 0,
  quiet = 0,
  quietOk = 0;
const notes: string[] = [];
for (const c of CURATE_CASES.filter((c) => !arg("--only") || c.name.includes(arg("--only")!))) {
  const rules: CurateRule[] = c.rules.map((r) => ({
    id: r.key,
    scope: r.scope ?? "global",
    body: r.body,
    always: r.always ?? false,
    given: r.given ?? 0,
    sessions: r.sessions ?? 0,
    corrected: r.corrected ?? 0,
    ageDays: r.ageDays ?? 30,
  }));
  for (let i = 0; i < runs; i++) {
    let got: CurateProposal[] = [];
    try {
      got = await curate(llm, rules, {
        max: 5,
        dropped: (raw) => notes.push(`- run ${i + 1}, "${c.name}": dropped as not holding up — ${JSON.stringify(raw).slice(0, 400)}`),
      });
    } catch (e) {
      notes.push(`- ERROR in "${c.name}": ${(e as Error).message.slice(0, 120)}`);
    }
    proposed += got.length;
    const matched = new Set<CurateProposal>();
    for (const want of c.expect) {
      wanted++;
      const hit = got.find((p) => want.accept.some((a) => a.kind === p.kind && same(a.keys, p.ids)));
      if (!hit) {
        notes.push(`- run ${i + 1}, "${c.name}": missed ${want.accept.map((a) => `${a.kind} ${a.keys.join("+")}`).join(" or ")}`);
        continue;
      }
      matched.add(hit);
      found++;
      const lost = hit.text ? (want.must ?? []).filter((m) => !m.test(hit.text!)) : [];
      if (lost.length) {
        damaged++;
        notes.push(`- run ${i + 1}, "${c.name}": ${hit.kind} lost ${lost.map(String).join(", ")} — "${hit.text}"`);
      }
    }
    const extra = got.filter((p) => !matched.has(p));
    wrong += extra.length;
    for (const p of extra) notes.push(`- run ${i + 1}, "${c.name}": unwanted ${p.kind} ${p.ids.join("+")} — ${p.why}`);
    if (!c.expect.length) {
      quiet++;
      if (!got.length) quietOk++;
    }
  }
}
const sum = (f: (u: LLMUsage) => number) => used.reduce((a, u) => a + f(u), 0);
const cost = used.some((u) => typeof u.cost === "number") ? `$${sum((u) => u.cost ?? 0).toFixed(4)}` : "unknown";
const report = [
  `\n## Curator — ${new Date().toISOString().slice(0, 10)} — ${cfg.provider}:${modelFor(cfg, "curate")} (${Bun.hash(CURATE_SYSTEM).toString(16)})`,
  "",
  `${CURATE_CASES.length} collections × ${runs} runs.`,
  "",
  "| | |",
  "|---|---|",
  `| Wanted changes found (recall) | ${(found / Math.max(1, wanted)).toFixed(2)} (${found}/${wanted}) |`,
  `| Proposals that were wanted (precision) | ${(found / Math.max(1, proposed)).toFixed(2)} (${found}/${proposed}) |`,
  `| Unwanted proposals | ${wrong} |`,
  `| Rewrites that lost a requirement | ${damaged} of ${found} |`,
  `| Collections with nothing to do left alone | ${quietOk}/${quiet} |`,
  `| Cost | ${cost} for ${used.length} calls (${sum((u) => u.input + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0))} tokens in, ${sum((u) => u.output)} out) |`,
  "",
  ...(notes.length ? ["Details:", ...notes] : ["No misses."]),
].join("\n");
console.log(report);
if (process.argv.includes("--record")) appendFileSync(join(import.meta.dir, "RESULTS.md"), report + "\n");
