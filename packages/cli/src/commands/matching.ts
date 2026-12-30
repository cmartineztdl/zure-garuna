import { rmSync } from "node:fs";
import { join } from "node:path";
import { contentStems, detectContext, Garuna, isDenied, loadConfig, scopesFor } from "@zure-garuna/core";
import { type Call, fail, out } from "../io";

export async function context({ cwd }: Call): Promise<void> {
  const ctx = detectContext(cwd);
  const cfg = loadConfig();
  out(
    `root      ${ctx.root}\nproject   ${ctx.project}\nlangs     ${ctx.langs.join(", ") || "-"}\nstacks    ${ctx.stacks.join(", ") || "-"}\nscopes    ${scopesFor(ctx).join(", ")}\ndenied    ${isDenied(cwd, cfg.privacy.denylist) ? "yes (no injection, no learning)" : "no"}`,
  );
}

export async function preview({ cwd, pos }: Call): Promise<void> {
  const prompt = pos.join(" ").trim() || fail("usage: garuna preview <prompt>");
  const g = Garuna.open({ llm: null });
  const block = await g.inject({ prompt, cwd, agent: "preview" });
  out(block || "(nothing would be injected)");
  g.close();
}

export async function why({ cwd, pos }: Call): Promise<void> {
  const prompt = pos.join(" ").trim() || fail("usage: garuna why <prompt>");
  const g = Garuna.open({ llm: null });
  const rows = await g.explain({ prompt, cwd });
  g.close();
  if (!rows.length) return out("(no rules apply in this directory)");
  const r = g.config.retrieval;
  const words = contentStems(prompt.slice(0, r.maxPromptChars)).size;
  out(`A rule is given when its total reaches ${rows[0]!.need}. Total = meaning + bonus.`);
  out("  meaning: how much closer the prompt is to the rule (or to one of its example prompts) than unrelated prompts are");
  out(
    `  bonus:   words in common, plus ${r.projectBoost} for a project rule${r.lexShort && words > r.lexShort ? `; this prompt is long (${words} content words), so common words count for less` : ""}`,
  );
  out("");
  for (const s of rows) {
    const verdict = s.chosen ? "GIVEN " : s.pass ? "passed" : s.blocked ? "held  " : s.cos < r.minScore ? "far   " : "no    ";
    out(
      `${verdict}  ${s.base.toFixed(1).padStart(5)} + ${s.bonus.toFixed(1)} = ${s.z.toFixed(1).padStart(4)}  ${s.id.slice(-6)}  ${s.body.replace(/\s+/g, " ").slice(0, 70)}`,
    );
    if (s.shared.length) out(`${" ".repeat(29)}in common: ${s.shared.map((w) => (w.length === 5 ? `${w}…` : w)).join(", ")}`);
    if (s.trigger) out(`${" ".repeat(29)}trigger: ${s.trigger} (given whatever the score)`);
    if (s.blocked) out(`${" ".repeat(29)}held back: the prompt is closer to one of its "not" examples`);
  }
  if (rows.some((s) => s.pass && !s.chosen))
    out(`\n"passed": reached the bar, but left out for scoring well below the best one or for being past the first ${r.topK}.`);
}

export async function reindex(): Promise<void> {
  const g = Garuna.open({ llm: null });
  g.close();
  const idx = join(g.config.storePath, "index.sqlite");
  for (const f of [idx, `${idx}-wal`, `${idx}-shm`]) rmSync(f, { force: true });
  const g2 = Garuna.open({ llm: null });
  const t = performance.now();
  const r = await g2.index.sync();
  out(`indexed ${r.added} notes in ${Math.round(performance.now() - t)} ms${r.errors.length ? `; ${r.errors.length} unreadable:` : ""}`);
  for (const e of r.errors) out(`  ${e.path}: ${e.error}`);
  g2.close();
}
