import { computeStats, Garuna, noteHistory, usageByNote } from "@zure-garuna/core";
import { type Call, fmtNote, out, resolveId } from "../io";

export async function usage({ pos, o }: Call): Promise<void> {
  const g = Garuna.open({ llm: null });
  if (pos[0]) {
    const id = resolveId(g, pos[0]);
    const h = noteHistory(g.store, id);
    out(fmtNote(g.store.get(id)!));
    if (!h.length) return out("\nNever injected.");
    out(`\nInjected ${h.length} times${h.length === 200 ? " (latest 200)" : ""}:`);
    for (const e of h.slice(0, 30))
      out(
        `  ${e.ts.slice(0, 16).replace("T", " ")}  ${e.agent.padEnd(12)} ${e.via.padEnd(8)}${e.score !== undefined ? e.score.toFixed(3) : ""}`,
      );
    return;
  }
  const usage = usageByNote(g.store);
  const notes = g.store
    .list()
    .notes.filter((n) => n.meta.status === "active")
    .sort((a, b) => (usage[b.meta.id]?.total ?? 0) - (usage[a.meta.id]?.total ?? 0));
  if (o.json)
    return out(
      JSON.stringify(
        notes.map((n) => ({ id: n.meta.id, body: n.body, ...(usage[n.meta.id] ?? { total: 0 }) })),
        null,
        2,
      ),
    );
  if (!notes.length) return out("No active notes.");
  out("   all    30d     7d  last        note");
  for (const n of notes) {
    const u = usage[n.meta.id];
    out(
      `${String(u?.total ?? 0).padStart(6)} ${String(u?.d30 ?? 0).padStart(6)} ${String(u?.d7 ?? 0).padStart(6)}  ${(u?.last.slice(0, 10) ?? "never").padEnd(10)}  ${n.meta.id.slice(-6)}  ${n.body.replace(/\s+/g, " ").slice(0, 70)}`,
    );
  }
}

export async function stats({ o }: Call): Promise<void> {
  const g = Garuna.open({ llm: null });
  const st = computeStats(g.store, Number(o.days ?? 30), Date.now(), g.config.costs);
  if (o.json) return out(JSON.stringify(st, null, 2));
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "–");
  out(`Last ${st.days} days`);
  out(
    `  prompts         ${st.prompts} (${
      Object.entries(st.byAgent)
        .map(([a, n]) => `${a} ${n}`)
        .join(", ") || "none"
    })`,
  );
  out(`  with memory     ${st.promptsWithHits} (${pct(st.promptsWithHits, st.prompts)}), ${st.avgHits.toFixed(2)} notes per prompt`);
  out(`  learning        ${st.learnRuns} runs, ${st.created} created, ${st.duplicates} duplicates, ${st.learnErrors} errors`);
  out(`  review          ${st.approved} approved, ${st.rejected} rejected, ${st.byStatus.inbox ?? 0} waiting`);
  if (Object.keys(st.rejectedWhy).length)
    out(
      `  turned down     ${Object.entries(st.rejectedWhy)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => `${v} ${k}`)
        .join(", ")}`,
    );
  if (st.conflicts) out(`  conflicts       ${st.conflicts} (project rules contradicting broader ones)`);
  out(
    `  notes           ${
      Object.entries(st.byStatus)
        .map(([k, v]) => `${v} ${k}`)
        .join(", ") || "none"
    }`,
  );
  const k = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
  out(`\nCost of running it`);
  out(
    `  injected        ${k(st.injectedChars)} characters, ${k(st.injectedWords)} words, ~${k(st.injectedTokens)} tokens (characters / 4) into ${st.sessionCount} sessions`,
  );
  if (st.perSession) {
    out(`  per session     ${"".padEnd(14)}${["mean", "median", "p75", "p90", "p95", "max"].map((c) => c.padStart(8)).join("")}`);
    for (const [label, d] of [
      ["characters", st.perSession.chars],
      ["words", st.perSession.words],
      ["tokens (est.)", st.perSession.tokens],
      ["rules given", st.perSession.notes],
    ] as const)
      out(`                  ${label.padEnd(14)}${[d.mean, d.median, d.p75, d.p90, d.p95, d.max].map((n) => k(n).padStart(8)).join("")}`);
  }
  if (!st.llm.length) out(`  learning        no model call recorded ${st.llmSince ? "in this window" : "yet (recorded from now on)"}`);
  for (const m of st.llm)
    out(
      `  ${m.model.padEnd(24)} ${String(m.calls).padStart(4)} calls · in ${k(m.input + m.cacheRead + m.cacheWrite)} · out ${k(m.output)} · ${m.cost === null ? "cost unknown (set `costs` in the config)" : `$${m.cost.toFixed(4)}`}`,
    );
  if (st.llm.length)
    out(
      `  by kind         ${st.llmByPurpose.map((p) => `${p.purpose} ${p.calls}${p.cost === null ? "" : ` ($${p.cost.toFixed(4)})`}`).join(", ")}`,
    );
  if (st.review.length) {
    out("\nReviewed lessons by extraction prompt (whole memory)");
    for (const r of st.review)
      out(
        `  v${r.prompt.padEnd(4)} kept ${String(r.kept).padStart(3)} · rejected ${String(r.rejected).padStart(3)} (${pct(r.rejected, r.kept + r.rejected)}) · waiting ${r.waiting}`,
      );
  }
  if (st.topNotes.length) {
    out("\nMost injected");
    for (const n of st.topNotes.slice(0, 5)) out(`  ${String(n.count).padStart(4)}  ${n.id.slice(-6)}  ${n.body}`);
  }
  if (st.ineffective.length) {
    out("\nCorrected again while injected (rule may not be working)");
    for (const n of st.ineffective) out(`  ${String(n.count).padStart(4)}  ${n.id.slice(-6)}  ${n.body}`);
  }
  if (st.neverInjected.length) {
    out(`\nNever injected (active for over a week): ${st.neverInjected.length}`);
    for (const n of st.neverInjected.slice(0, 5)) out(`        ${n.id.slice(-6)}  ${n.body}`);
  }
}
