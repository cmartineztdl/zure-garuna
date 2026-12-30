import { readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { AGENT as CLAUDE_AGENT, listClaudeSessions } from "@zure-garuna/adapter-claude";
import { failSession, finishSession, Garuna, isDenied, readClaudeTranscript, type Turn, tidyDue } from "@zure-garuna/core";
import { type Call, fail, out, readStdin } from "../io";

/** Run detached by the hooks when a session ends, pauses or is about to be compacted. */
export async function learn({ cwd, o }: Call): Promise<void> {
  if (!o.agent || !o.session) fail("--agent and --session are required");
  if (o.delay) await Bun.sleep(Number(o.delay));
  const g = Garuna.open();
  const lockKey = `lock-${o.agent}-${o.session}`;
  if (!g.store.claim(lockKey, 10 * 60_000)) return out("skipped: already learning from this session");
  try {
    let turns: Turn[];
    if (o.transcript) turns = readClaudeTranscript(o.transcript);
    else if (o["turns-file"]) {
      turns = JSON.parse(readFileSync(o["turns-file"], "utf8"));
      rmSync(o["turns-file"], { force: true });
    } else turns = JSON.parse(await readStdin());
    const res = await g.learnSession({ turns, cwd, agent: o.agent!, session: o.session! });
    if (!o.keep) finishSession(g.store, o.agent!, o.session!);
    if (res.skipped) out(`skipped: ${res.skipped}`);
    for (const { lesson, outcome } of res.lessons)
      out(
        outcome.kind === "created"
          ? `${outcome.status.padEnd(9)} ${outcome.id}  ${lesson.text}`
          : outcome.kind === "amended"
            ? `amended   ${outcome.id}  ${lesson.text}`
            : `duplicate ${outcome.of}  ${lesson.text}`,
      );
    // Upkeep rides along with learning, at most once a day; its failure is not a learn failure.
    if (g.config.tidy.auto && tidyDue(g.store) && g.store.claim("lock-tidy", 30 * 60_000))
      await g
        .tidy()
        .catch((e) => g.store.log({ type: "tidy-error", error: (e as Error).message }))
        .finally(() => g.store.deleteState("lock-tidy"));
  } catch (e) {
    g.store.log({ type: "learn-error", agent: o.agent, session: o.session, error: (e as Error).message });
    failSession(g.store, o.agent!, o.session!);
    throw e;
  } finally {
    g.store.deleteState(lockKey);
    g.close();
  }
}

export async function history({ o }: Call): Promise<void> {
  const g = Garuna.open();
  const days = Number(o.days ?? 30);
  const limit = Number(o.limit ?? 20);
  // Sessions still in use (touched in the last 30 minutes) are left to the normal hooks.
  // Sessions in temporary directories are test runs and scratch work, not how the user works.
  const temp = (d: string) => ["/tmp/", "/private/tmp/", "/var/folders/", "/private/var/folders/"].some((t) => d.startsWith(t));
  const all = listClaudeSessions({ sinceMs: Date.now() - days * 86_400_000 }).filter(
    (s) => s.cwd && !temp(`${s.cwd}/`) && Date.now() - s.mtimeMs > 30 * 60_000,
  );
  const todo = all.filter((s) => !g.learnedFrom(CLAUDE_AGENT, s.session) && !isDenied(s.cwd, g.config.privacy.denylist));
  out(
    `${all.length} Claude Code sessions in the last ${days} days; ${all.length - todo.length} already learned from or in excluded directories.`,
  );
  const batch = todo.slice(0, limit);
  if (!batch.length) return out("Nothing to do.");
  if (o["dry-run"]) {
    for (const s of batch) out(`  ${new Date(s.mtimeMs).toISOString().slice(0, 10)}  ${s.session.slice(0, 8)}  ${s.cwd}`);
    return out(
      `\nWould read ${batch.length} sessions${todo.length > batch.length ? ` (of ${todo.length}; raise --limit for more)` : ""}. Each one calls the extractor (${g.config.extractor.provider}).`,
    );
  }
  let created = 0;
  for (const [i, s] of batch.entries()) {
    const label = `[${i + 1}/${batch.length}] ${new Date(s.mtimeMs).toISOString().slice(0, 10)} ${s.cwd.replace(homedir(), "~")}`;
    try {
      // review: lessons from old sessions always wait in the inbox.
      const res = await g.learnSession({
        turns: readClaudeTranscript(s.transcript),
        cwd: s.cwd,
        agent: CLAUDE_AGENT,
        session: s.session,
        review: true,
      });
      const made = res.lessons.filter((l) => l.outcome.kind === "created");
      created += made.length;
      out(`${label}: ${res.skipped ?? `${made.length} new, ${res.lessons.length - made.length} already known`}`);
      for (const l of made) out(`      ${l.lesson.text}`);
    } catch (e) {
      g.store.log({ type: "learn-error", agent: CLAUDE_AGENT, session: s.session, error: (e as Error).message });
      out(`${label}: failed (${(e as Error).message.slice(0, 120)})`);
    }
  }
  g.close();
  return out(
    `\n${created} lessons waiting for review: garuna inbox · garuna ui${todo.length > batch.length ? `\n${todo.length - batch.length} more sessions left; run it again.` : ""}`,
  );
}

export async function examples(): Promise<void> {
  const g = Garuna.open();
  const missing = () => g.store.list().notes.filter((n) => ["active", "inbox"].includes(n.meta.status) && !n.meta.examples?.length).length;
  const before = missing();
  if (!before) out("Every active and inbox note has example prompts.");
  else {
    out(`${before} notes without example prompts; asking the extractor…`);
    const n = await g.backfillExamples();
    out(`added examples to ${n} notes${missing() ? ` (${missing()} still missing: see the log)` : ""}`);
  }
  if (g.config.learn.alsoIn.length) {
    out(`Keeping each rule's text in ${g.config.learn.alsoIn.join(", ")} too, to find it from prompts in that language…`);
    out(`translated ${await g.backfillTranslations()} notes`);
  }
  g.close();
}

export async function tidy({ o }: Call): Promise<void> {
  const g = Garuna.open();
  const res = await g.tidy({ dryRun: o["dry-run"], curate: !o["dry-run"] });
  const body = (id: string) => g.store.get(id)?.body.replace(/\s+/g, " ").slice(0, 90) ?? id;
  if (res.expired.length)
    out(`Archived ${res.expired.length} expired:\n${res.expired.map((id) => `  ${id.slice(-6)}  ${body(id)}`).join("\n")}`);
  if (res.lapsed.length)
    out(
      `Archived ${res.lapsed.length} lesson${res.lapsed.length === 1 ? "" : "s"} nobody reviewed in ${g.config.tidy.inboxDays} days (they can be learned again):\n${res.lapsed.map((id) => `  ${id.slice(-6)}  ${body(id)}`).join("\n")}`,
    );
  if (res.suggestions.length) {
    out("Suggestions (nothing was changed):");
    for (const s of res.suggestions) out(`  ${s.kind.padEnd(8)} ${s.id.slice(-6)}  ${body(s.id)}\n           ${s.detail}`);
  }
  if (res.proposals.length) {
    out(o["dry-run"] || !res.proposals[0]!.id ? "Would propose:" : "Proposed (waiting in the inbox):");
    for (const p of res.proposals) out(`  ${p.kind.padEnd(10)} ${p.reason}${p.text ? `\n             → ${p.text}` : ""}`);
  }
  if (!res.expired.length && !res.lapsed.length && !res.suggestions.length && !res.proposals.length) out("Nothing to tidy.");
  g.close();
}

export async function translate({ o }: Call): Promise<void> {
  const g = Garuna.open();
  const res = await g.translate({ dryRun: o["dry-run"], language: o.to });
  if (!res.changed.length) out(`Every active and inbox note is already in ${res.language}.`);
  else {
    out(`${o["dry-run"] ? "Would rewrite" : "Rewrote"} ${res.changed.length} notes in ${res.language}:`);
    for (const c of res.changed)
      out(`  ${c.id.slice(-6)}  ${c.from.replace(/\s+/g, " ").slice(0, 100)}\n       → ${c.to.replace(/\s+/g, " ").slice(0, 100)}`);
  }
  g.close();
}
