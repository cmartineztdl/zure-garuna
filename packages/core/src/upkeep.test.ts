import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ConfigSchema } from "./config";
import { type CurateRule, curate } from "./curate";
import { Garuna } from "./engine";
import { createLLM, generateSituations, type LLM, modelFor } from "./extract";
import { addExamples, addTranslations, textMark } from "./learn";
import { triggerHit } from "./retrieve";
import { GIVEN_MAX_AGE_MS, givenTo, pruneGiven, recordGiven } from "./sessions";
import { computeStats, spread } from "./stats";
import { Store } from "./store";
import { FakeEmbedder, quoting, tempDir } from "./testing";

/** LLM double: lessons for extraction, one relation per OLD rule for the judge, a fixed text for amendments. */
class Scripted implements LLM {
  readonly name = "scripted";
  calls: { system: string; user: string }[] = [];
  constructor(
    private lessons: unknown[],
    private relations: string[] = [],
    private amended = "",
  ) {}
  async complete(system: string, user: string) {
    this.calls.push({ system, user });
    if (system.includes("decide when to show"))
      return JSON.stringify({ examples: (user.match(/^RULE \d+:/gm) ?? []).map(() => ["a generated example"]) });
    if (system.includes("compare a NEW rule"))
      return JSON.stringify({ relations: (user.match(/^OLD \d+:/gm) ?? []).map((_, i) => this.relations[i] ?? "unrelated") });
    if (system.includes("belongs with a rule already in memory")) return JSON.stringify({ text: this.amended });
    return JSON.stringify({ lessons: quoting(this.lessons, user) });
  }
}

function repo(remote?: string) {
  const root = tempDir();
  mkdirSync(join(root, ".git"));
  writeFileSync(join(root, ".git", "config"), remote ? `[remote "origin"]\n\turl = ${remote}\n` : "[core]\n");
  return root;
}

const config = (over: Record<string, unknown> = {}) =>
  ConfigSchema.parse({
    storePath: tempDir(),
    learn: { minUserMessages: 1, conflictThreshold: 0.5, reviewBroad: false },
    retrieval: { minScore: 0.2, smallPoolMinScore: 0.2, calMin: 1 },
    ...over,
  });
const open = (llm: LLM | null, cfg = config()) => Garuna.open({ config: cfg, embedder: new FakeEmbedder(), llm });
const turns = [
  { role: "user" as const, text: "open the pull request" },
  { role: "user" as const, text: "no, not like that" },
];

describe("what a rule is matched with", () => {
  test("triggers match whole words, phrases and wildcards, whatever the case or accents", () => {
    expect(triggerHit(["acli"], "run acli jira view")).toBe("acli");
    expect(triggerHit(["acli"], "the oracli tool")).toBeUndefined();
    expect(triggerHit(["Código Fuente"], "revisa el codigo  fuente")).toBe("Código Fuente");
    expect(triggerHit(["mcp__*slack*"], "mcp__claude_slack__send_message\n")).toBe("mcp__*slack*");
    expect(triggerHit(["ab", "*"], "ab anything")).toBeUndefined();
  });

  test("a `when` line is matched instead of the rule text", async () => {
    const g = open(null);
    const n = g.store.create({ body: "Show the draft and wait for a yes.", scope: "global" });
    expect((await g.explainNote("create a ticket in jira", n.meta.id))!.pass).toBe(false);
    await g.edit(n.meta.id, { when: "create or edit a ticket in jira" });
    expect(await g.inject({ prompt: "create a ticket in jira", cwd: repo(), agent: "t" })).toContain("Show the draft");
    // The rule text no longer brings it up: only `when` and the examples do.
    expect((await g.explainNote("show the draft and wait for a yes", n.meta.id))!.pass).toBe(false);
    // Duplicates and search still go by the rule text.
    expect((await g.search("show the draft and wait"))[0]!.note.id).toBe(n.meta.id);
  });

  test("a counter-example holds the rule back; a trigger brings it up whatever the score", async () => {
    const g = open(null);
    const cwd = repo();
    const n = g.store.create({ body: "Run the tests with bun test.", scope: "global" });
    await g.edit(n.meta.id, { not: ["run the tests in the browser with playwright"] });
    expect(await g.inject({ prompt: "run the tests with bun", cwd, agent: "t" })).toContain("bun test");
    const held = (await g.explainNote("run the tests in the browser with playwright", n.meta.id))!;
    expect(held).toMatchObject({ blocked: true, pass: false });

    await g.edit(n.meta.id, { triggers: ["playwright"] });
    expect((await g.explainNote("run the tests in the browser with playwright", n.meta.id))!).toMatchObject({
      trigger: "playwright",
      chosen: true,
    });
    expect(await g.inject({ prompt: "something about playwright and nothing else", cwd, agent: "t" })).toContain("bun test");
    // At action time the trigger is also looked for in the raw command and the tool name.
    const res = await g.injectAction({
      tool: "Bash",
      input: { command: "npx playwright test", description: "Check the page" },
      cwd,
      agent: "t",
    });
    expect(res.block).toContain("bun test");
  });

  test("a draft is scored without being saved, also for a note still in the inbox", async () => {
    const g = open(null);
    const n = g.store.create({ body: "Keep Slack messages short.", scope: "global", status: "inbox" });
    expect((await g.explainNote("tell the team we shipped", n.meta.id))!.pass).toBe(false);
    expect((await g.explainNote("tell the team we shipped", n.meta.id, { examples: ["tell the team we shipped"] }))!.pass).toBe(true);
    expect(g.store.get(n.meta.id)!.meta.examples).toBeUndefined();
  });

  test("edit records what changed and clears emptied fields", async () => {
    const g = open(null);
    const n = g.store.create({ body: "Use pnpm.", scope: "global", status: "inbox" });
    await g.edit(n.meta.id, { body: "Use bun.", examples: ["install the dependencies", " "], triggers: ["pnpm"] }, "dashboard");
    expect(g.store.get(n.meta.id)).toMatchObject({
      body: "Use bun.",
      meta: { examples: ["install the dependencies"], triggers: ["pnpm"] },
    });
    await g.edit(n.meta.id, { triggers: [], when: "" });
    expect(g.store.get(n.meta.id)!.meta.triggers).toBeUndefined();
    const edits = g.store.events().filter((e) => e.type === "edited");
    expect(edits[0]).toMatchObject({ changed: ["body", "examples", "triggers"], inbox: true, via: "dashboard" });
    expect(edits[1]).toMatchObject({ changed: ["triggers"] });
  });
});

describe("feedback on proposals", () => {
  test("a rejection keeps its reason, and the extractor is shown it next time", async () => {
    const lesson = { text: "Restart Metro after every change.", scope: "global", confidence: 0.5 };
    const llm = new Scripted([lesson]);
    const g = open(llm);
    const root = repo();
    const id = ((await g.learn({ turns, cwd: root, agent: "a" })).lessons[0]!.outcome as { id: string }).id;
    expect(llm.calls[0]!.user).not.toContain("<turned-down>");
    await expect(g.reject(id, "nonsense")).rejects.toThrow("unknown reason");
    await g.reject(id, "one-off");
    expect(g.store.get(id)!.meta).toMatchObject({ status: "rejected", rejected_reason: "one-off" });

    await g.learn({ turns, cwd: root, agent: "a" });
    const user = llm.calls.filter((c) => c.user.includes("<transcript>")).at(-1)!.user;
    expect(user).toContain('- "Restart Metro after every change." (turned down: a one-off that will not come up again)');
    expect(computeStats(g.store).rejectedWhy).toEqual({ "one-off": 1 });
  });

  test("`covered` is not shown to the extractor, and feedbackExamples: 0 turns it off", async () => {
    const llm = new Scripted([]);
    const g = open(llm);
    const a = g.store.create({ body: "Always answer in Spanish.", scope: "global", status: "inbox" });
    await g.reject(a.meta.id, "covered");
    await g.learn({ turns, cwd: repo(), agent: "a" });
    expect(llm.calls[0]!.user).not.toContain("<turned-down>");

    const off = open(new Scripted([]), config({ learn: { minUserMessages: 1, feedbackExamples: 0 } }));
    await off.reject(off.store.create({ body: "Restart Metro.", scope: "global", status: "inbox" }).meta.id, "wrong");
    await off.learn({ turns, cwd: repo(), agent: "a" });
    expect((off as unknown as { llm: Scripted }).llm.calls[0]!.user).not.toContain("<turned-down>");
  });

  test("review outcomes are counted per extraction prompt", async () => {
    const g = open(
      new Scripted([
        { text: "Use bun test.", scope: "global", confidence: 0.9 },
        { text: "Deploy on Fridays only.", scope: "global", confidence: 0.4 },
      ]),
    );
    const res = await g.learn({ turns, cwd: repo(), agent: "a", session: "s1" });
    await g.reject((res.lessons[1]!.outcome as { id: string }).id, "wrong");
    g.store.create({ body: "By hand.", scope: "global" });
    expect(computeStats(g.store).review).toEqual([
      { prompt: g.store.list().notes[0]!.meta.source.prompt as string, kept: 1, rejected: 1, waiting: 0 },
    ]);
  });
});

describe("a lesson that adds to a rule", () => {
  const old = "Show the Jira draft before writing.";
  const add = "Show the Jira draft before writing; answers to refinement questions are not approval.";

  test("is proposed as that rule with the addition, and approving it retires the old wording", async () => {
    const root = repo();
    const g = open(new Scripted([{ text: old, scope: "global", confidence: 0.9 }]));
    const first = (await g.learn({ turns, cwd: root, agent: "a", session: "s1" })).lessons[0]!.outcome as { id: string };
    expect(g.store.get(first.id)!.meta.examples).toEqual(["a generated example"]);

    const merged = "Show the Jira draft before writing and wait for a yes; answers to refinement questions are not approval.";
    const llm = new Scripted([{ text: add, scope: "global", confidence: 0.9 }], ["refines"], merged);
    const g2 = Garuna.open({ config: g.config, embedder: new FakeEmbedder(), llm });
    const out = (await g2.learn({ turns, cwd: root, agent: "a", session: "s2" })).lessons[0]!.outcome;
    expect(out).toMatchObject({ kind: "created", status: "inbox", supersedes: [first.id], amends: first.id });
    const note = g2.store.get((out as { id: string }).id)!;
    expect(note.body).toBe(merged);
    expect(note.meta.reason).toContain(`Adds to ${first.id.slice(-6)}`);
    // The situations are the same: the examples carry over and are not generated again.
    expect(note.meta.examples).toEqual(["a generated example"]);
    expect(llm.calls.some((c) => c.system.includes("decide when to show"))).toBe(false);
    expect(g2.store.get(first.id)!.meta.status).toBe("active");

    await g2.approve(note.meta.id);
    expect(g2.store.get(first.id)!.meta).toMatchObject({ status: "superseded", superseded_by: note.meta.id });
    expect(g2.store.list().notes.filter((n) => n.meta.status === "active")).toHaveLength(1);
  });

  test("is folded into a lesson that was still waiting in the inbox", async () => {
    const root = repo();
    const g = open(new Scripted([{ text: old, scope: "global", confidence: 0.5 }]));
    const first = (await g.learn({ turns, cwd: root, agent: "a", session: "s1" })).lessons[0]!.outcome as { id: string };
    const g2 = Garuna.open({
      config: g.config,
      embedder: new FakeEmbedder(),
      llm: new Scripted([{ text: add, scope: "global", confidence: 0.7 }], ["refines"], "Merged rule."),
    });
    const out = (await g2.learn({ turns, cwd: root, agent: "a", session: "s2" })).lessons[0]!.outcome;
    expect(out).toEqual({ kind: "amended", id: first.id });
    expect(g2.store.list().notes).toHaveLength(1);
    expect(g2.store.get(first.id)).toMatchObject({ body: "Merged rule.", meta: { confidence: 0.7 } });
  });

  test("becomes a note of its own when the model can't write one rule", async () => {
    const root = repo();
    const g = open(new Scripted([{ text: old, scope: "global", confidence: 0.9 }]));
    await g.learn({ turns, cwd: root, agent: "a" });
    const g2 = Garuna.open({
      config: g.config,
      embedder: new FakeEmbedder(),
      llm: new Scripted([{ text: add, scope: "global", confidence: 0.9 }], ["refines"], ""),
    });
    expect((await g2.learn({ turns, cwd: root, agent: "a" })).lessons[0]!.outcome).toMatchObject({
      kind: "created",
      status: "active",
      supersedes: [],
    });
  });
});

describe("the same rule in another project", () => {
  test("is proposed once for every project instead of being written again", async () => {
    const lesson = { text: "Never print the values in config/secrets.env.", scope: "project", confidence: 0.9 };
    const g = open(new Scripted([lesson]));
    const a = (await g.learn({ turns, cwd: repo("git@github.com:acme/one.git"), agent: "a" })).lessons[0]!.outcome as { id: string };
    expect(g.store.get(a.id)!.meta).toMatchObject({ scope: "project:acme/one", status: "active" });

    const res = await g.learn({ turns, cwd: repo("git@github.com:acme/two.git"), agent: "a" });
    const b = g.store.get((res.lessons[0]!.outcome as { id: string }).id)!;
    expect(b.meta).toMatchObject({ scope: "global", status: "inbox", supersedes: [a.id] });
    expect(b.meta.reason).toContain("acme/one");
    expect(g.store.get(a.id)!.meta.status).toBe("active");

    // Coming up a third time, in either project, it is the waiting proposal again.
    expect((await g.learn({ turns, cwd: repo("git@github.com:acme/two.git"), agent: "a" })).lessons[0]!.outcome).toMatchObject({
      kind: "duplicate",
      of: b.meta.id,
    });
    await g.approve(b.meta.id);
    expect(g.store.get(a.id)!.meta.status).toBe("superseded");
  });

  test("a different rule in another project is left alone", async () => {
    const g = open(new Scripted([{ text: "Never print the values in config/secrets.env.", scope: "project", confidence: 0.9 }]));
    await g.learn({ turns, cwd: repo("git@github.com:acme/one.git"), agent: "a" });
    const g2 = Garuna.open({
      config: g.config,
      embedder: new FakeEmbedder(),
      llm: new Scripted([{ text: "Use Conventional Commits in every message.", scope: "project", confidence: 0.9 }]),
    });
    const out = (await g2.learn({ turns, cwd: repo("git@github.com:acme/two.git"), agent: "a" })).lessons[0]!.outcome;
    expect(g2.store.get((out as { id: string }).id)!.meta).toMatchObject({ scope: "project:acme/two", status: "active", supersedes: [] });
  });
});

describe("the inbox by topic", () => {
  test("each waiting lesson knows the rules it sits next to", async () => {
    const g = open(null);
    const active = g.store.create({ body: "Only create drafts in shared Slack channels.", scope: "project:acme/one" });
    const gone = g.store.create({ body: "Restart Metro after each change in a worktree.", scope: "global", status: "inbox" });
    await g.reject(gone.meta.id, "one-off");
    const w1 = g.store.create({ body: "Only create drafts in shared Slack channels, never send.", scope: "global", status: "inbox" });
    const w2 = g.store.create({ body: "Restart Metro after each change in a worktree path.", scope: "global", status: "inbox" });
    const lone = g.store.create({ body: "Use Conventional Commits.", scope: "global", status: "inbox" });
    const ctx = await g.inboxContext(0.8);
    expect(ctx[w1.meta.id]!.active.map((x) => x.id)).toEqual([active.meta.id]);
    expect(ctx[w2.meta.id]!.rejected).toMatchObject({ id: gone.meta.id, reason: "one-off" });
    expect(ctx[lone.meta.id]).toEqual({ active: [], inbox: [] });
  });
});

describe("the cost of running it", () => {
  test("the spread over sessions: mean, median and percentiles", () => {
    expect(spread([10, 20, 30, 40, 1000])).toEqual({ min: 10, mean: 220, median: 30, p75: 40, p90: 616, p95: 808, max: 1000 });
    expect(spread([7])).toEqual({ min: 7, mean: 7, median: 7, p75: 7, p90: 7, p95: 7, max: 7 });
    expect(computeStats(open(null).store).perSession).toBeNull();
  });

  /** A provider that reports what each call used, as the real ones do. */
  class Metered extends Scripted {
    onUsage?: LLM["onUsage"];
    override async complete(system: string, user: string, purpose?: string) {
      const out = await super.complete(system, user);
      this.onUsage?.({
        model: purpose === "judge" ? "small-model" : "big-model",
        input: 1000,
        output: 100,
        cacheRead: 500,
        ...(purpose === "judge" ? {} : { cost: 0.002 }),
        purpose,
      });
      return out;
    }
  }

  test("every model call is logged with its tokens, and summed per model and per kind of call", async () => {
    const g = open(new Metered([{ text: "Use bun test.", scope: "global", confidence: 0.9 }]));
    const root = repo();
    await g.learn({ turns, cwd: root, agent: "a", session: "s1" });
    // A close but different lesson is judged against the first one.
    const g2 = Garuna.open({
      config: g.config,
      embedder: new FakeEmbedder(),
      llm: new Metered([{ text: "Use bun test for the unit tests, never jest.", scope: "global", confidence: 0.9 }], ["duplicate"]),
    });
    await g2.learn({ turns, cwd: root, agent: "a", session: "s2" });
    const calls = g.store.events().filter((e) => e.type === "llm");
    expect(calls.map((e) => e.purpose)).toEqual(["extract", "examples", "extract", "judge"]);
    expect(JSON.stringify(calls)).not.toContain("bun test"); // numbers only, never text

    const st = computeStats(g.store);
    expect(st.llm.find((m) => m.model === "big-model")).toMatchObject({ calls: 3, input: 3000, output: 300, cacheRead: 1500, cost: 0.006 });
    expect(st.llm.find((m) => m.model === "small-model")).toMatchObject({ calls: 1, cost: null });
    expect(st).toMatchObject({ llmUnpriced: 1, llmSince: calls[0]!.ts });
    expect(st.llmCost).toBeCloseTo(0.006);
    expect(st.llmByPurpose.map((p) => p.purpose).sort()).toEqual(["examples", "extract", "judge"]);

    // A model whose provider gives no cost is priced from the config: USD per million tokens.
    const priced = computeStats(g.store, 30, Date.now(), { "small-model": { input: 1, output: 10 } });
    expect(priced.llm.find((m) => m.model === "small-model")!.cost).toBeCloseTo((1500 * 1 + 100 * 10) / 1e6);
    expect(priced.llmUnpriced).toBe(0);
  });

  test("what each session was given is counted in tokens, also for injections logged before sizes were", async () => {
    const g = open(null);
    const cwd = repo();
    const n = g.store.create({ body: "Run the tests with bun test, never with jest.", scope: "global" });
    const block = await g.inject({ prompt: "run the tests with bun", cwd, agent: "claude-code", session: "s1" });
    g.store.log({ type: "injected", agent: "claude-code", session: "old", hits: [{ id: n.meta.id, score: 0.9 }] });
    const st = computeStats(g.store);
    const s1 = st.sessions.find((s) => s.session === "s1")!;
    expect(s1).toMatchObject({
      notes: 1,
      chars: block.length,
      words: block.split(/\s+/).length,
      tokens: Math.ceil(block.length / 4),
      agent: "claude-code",
    });
    // An older event has no sizes: they are worked out from the note, and come out the same.
    expect(st.sessions.find((s) => s.session === "old")).toMatchObject({ chars: s1.chars, words: s1.words });
    // Sized from the note: within a few characters of the real block.
    expect(Math.abs(st.sessions.find((s) => s.session === "old")!.tokens - s1.tokens)).toBeLessThanOrEqual(2);
    expect(st.perSession).toMatchObject({ chars: { median: s1.chars, max: s1.chars }, notes: { mean: 1 } });
    expect(st).toMatchObject({
      sessionCount: 2,
      injectedTokens: st.sessions.reduce((a, s) => a + s.tokens, 0),
      injectedChars: 2 * s1.chars,
      injectedWords: 2 * s1.words,
    });
  });
});

describe("a rule is given once per session", () => {
  test("also after the server restarts or when a cold process answers, until the agent loses its context", async () => {
    const cfg = config();
    const cwd = repo();
    const a = open(null, cfg);
    const n = a.store.create({ body: "Run the tests with bun test, never with jest.", scope: "global" });
    const ask = (g: Garuna) => g.inject({ prompt: "run the tests with bun", cwd, agent: "claude-code", session: "s1", dedupe: true });
    expect(await ask(a)).toContain("bun test");
    expect(await ask(a)).toBe("");

    const b = open(null, cfg); // a new process on the same store
    expect(await ask(b)).toBe("");
    expect((await b.injectAction({ tool: "Bash", input: { command: "bun test" }, cwd, agent: "claude-code", session: "s1" })).block).toBe(
      "",
    );
    expect([...givenTo(b.store, "s1")]).toEqual([n.meta.id]);
    expect(await b.inject({ prompt: "run the tests with bun", cwd, agent: "claude-code", session: "s2", dedupe: true })).toContain(
      "bun test",
    );

    b.resetSession("s1", "compact");
    expect(b.store.events().at(-1)).toMatchObject({ type: "session-reset", session: "s1", why: "compact" });
    expect(await ask(a)).toContain("bun test"); // the first process sees the reset too
  });

  test("the record of a session not seen for a week is dropped, so the folder does not grow", () => {
    const g = open(null);
    const now = Date.now();
    recordGiven(g.store, "old", ["A"], now - GIVEN_MAX_AGE_MS - 1000);
    recordGiven(g.store, "recent", ["B"], now - 3600_000);
    expect(pruneGiven(g.store, now)).toBe(1);
    expect(givenTo(g.store, "old").size).toBe(0);
    expect([...givenTo(g.store, "recent")]).toEqual(["B"]);
    // Every session start prunes.
    recordGiven(g.store, "older", ["C"], now - 2 * GIVEN_MAX_AGE_MS);
    g.alwaysBlock(repo(), { agent: "claude-code", session: "new" });
    expect(g.store.listState("given-").map((e) => e.key)).toEqual(["given-recent"]);
  });
});

describe("the curator", () => {
  const rule = (id: string, body: string, over: Partial<CurateRule> = {}): CurateRule => ({
    id,
    scope: "global",
    body,
    always: false,
    given: 2,
    sessions: 2,
    corrected: 0,
    ageDays: 30,
    ...over,
  });
  const answers = (proposals: unknown[]): LLM => ({ name: "fixed", complete: async () => JSON.stringify({ proposals }) });
  const long =
    "When you install the dependencies, and this came up many times before, always use pnpm install with the --frozen-lockfile flag so the lockfile stays as it is.";

  test("keeps only proposals that hold up, the ones that save the most context first", async () => {
    const rules = [
      rule("A", "Never push to main; open a pull request."),
      rule("B", "Every change to main goes through a pull request."),
      rule("C", long, { given: 20 }),
      rule("D", "Use npm here.", { scope: "project:x/y" }),
      rule("E", "Stop the dev server when done.", { corrected: 2 }),
      rule("F", "Reply in Spanish.", { always: true }),
      rule("G", "Reply in English."),
    ];
    const got = await curate(
      answers([
        {
          kind: "merge",
          ids: ["R1", "R2"],
          text: "Never push to main: every change goes through a pull request.",
          why: "Two rules say the same.",
        },
        {
          kind: "shorten",
          ids: ["R3"],
          text: "Install dependencies with pnpm install --frozen-lockfile.",
          why: "Same rule in a third of the words.",
        },
        { kind: "merge", ids: ["R1", "R4"], text: "x", why: "a rule can be in one proposal only, and scopes differ" },
        { kind: "shorten", ids: ["R4"], text: "Use npm in this repository.", why: "not shorter" },
        { kind: "retire", ids: ["R5"], why: "the agent was corrected on it" },
        { kind: "merge", ids: ["R6", "R7"], text: "Reply.", why: "an always rule with one that is not" },
        { kind: "retire", ids: ["R99"], why: "no such rule" },
        { kind: "conflict", ids: ["R6", "R7"], why: "They ask for different languages." },
      ]),
      rules,
    );
    expect(got.map((p) => [p.kind, p.ids.join("+")])).toEqual([
      ["conflict", "F+G"],
      ["shorten", "C"],
      ["merge", "A+B"],
    ]);
    expect(got[1]!.saves).toBeGreaterThan(got[2]!.saves);
  });

  test("tidy turns what it proposes into inbox notes and suggestions, and does not propose it twice", async () => {
    const g = open(
      answers([
        { kind: "shorten", ids: ["R1"], text: "Install dependencies with pnpm install --frozen-lockfile.", why: "Same rule, shorter." },
        { kind: "retire", ids: ["R2"], why: "It was for a migration that is done." },
      ]),
    );
    const a = g.store.create({ body: long, scope: "global" });
    g.store.update(a.meta.id, (d) => void (d.meta.triggers = ["pnpm"]));
    const b = g.store.create({ body: "For the March migration rename the column legacy_id.", scope: "global" });
    const res = await g.tidy({ curate: true });
    expect(res.proposals).toMatchObject([{ kind: "shorten", replaces: [a.meta.id] }]);
    const note = g.store.get(res.proposals[0]!.id!)!;
    expect(note.meta).toMatchObject({ status: "inbox", supersedes: [a.meta.id], triggers: ["pnpm"], source: { agent: "tidy" } });
    expect(note.meta.reason).toContain("Same rule, shorter.");
    expect(res.suggestions).toMatchObject([{ kind: "retire", id: b.meta.id, detail: "It was for a migration that is done." }]);
    expect(g.store.get(a.meta.id)!.meta.status).toBe("active"); // nothing changes until it is approved

    const again = await g.tidy({ curate: true });
    expect(again.proposals).toHaveLength(0);
    // Automatic runs do it once every `everyDays`.
    const asked: string[] = [];
    const counting: LLM = {
      name: "c",
      complete: async (_s, _u, purpose) => {
        asked.push(purpose ?? "");
        return JSON.stringify({ proposals: [] });
      },
    };
    const g2 = Garuna.open({ config: g.config, embedder: new FakeEmbedder(), llm: counting });
    await g2.tidy();
    expect(asked).toEqual([]);
  });

  test("a kind of call can use another model of the same provider", () => {
    const cfg = ConfigSchema.parse({
      extractor: { provider: "claude-cli", model: "small", models: { curate: "large", tidy: "medium" } },
    }).extractor;
    if (cfg.provider === "none") throw new Error("unreachable");
    expect(["extract", "curate", "merge", "reconcile", undefined].map((p) => modelFor(cfg, p))).toEqual([
      "small",
      "large",
      "medium",
      "medium",
      "small",
    ]);
    expect(createLLM(cfg)!.name).toBe("claude-cli:small");
    // Left at its defaults, the curator gets a stronger model than the rest.
    const dflt = ConfigSchema.parse({}).extractor;
    if (dflt.provider === "none") throw new Error("unreachable");
    expect([modelFor(dflt, "extract"), modelFor(dflt, "curate")]).toEqual(["haiku", "sonnet"]);
  });
});

describe("deciding on a proposed lesson", () => {
  test("a lesson keeps what the user said and what happened, redacted, and never injects it", async () => {
    const root = repo();
    const lesson = {
      text: "Run unit tests with bun test, never with jest.",
      scope: "global",
      confidence: 0.9,
      said: "no, we use bun test here, token ghp_abcdefghijklmnopqrstuvwxyz0123456789",
      why: "The agent ran jest; the user said this repo only uses bun test.",
    };
    const g = open(new Scripted([lesson]));
    const out = (await g.learn({ turns: [...turns, { role: "user", text: lesson.said }], cwd: root, agent: "a", session: "s1" }))
      .lessons[0]!.outcome as { id: string };
    const ev = g.store.get(out.id)!.meta.evidence!;
    expect(ev.why).toBe(lesson.why);
    expect(ev.said).toContain("we use bun test here");
    expect(ev.said).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    const given = await g.inject({ prompt: "run the unit tests with jest", cwd: root, agent: "t" });
    expect(given).toContain("bun test");
    expect(given).not.toContain("The agent ran jest");
  });

  test("approving one of two proposals for the same rule puts the other away", async () => {
    const g = open(null);
    const old = g.store.create({ body: "Restart the server after a change.", scope: "global" });
    const a = g.store.create({
      body: "Restart the server after a change and check it answers.",
      scope: "global",
      status: "inbox",
      supersedes: [old.meta.id],
    });
    const b = g.store.create({
      body: "Restart the server after a change; the page needs no restart.",
      scope: "global",
      status: "inbox",
      supersedes: [old.meta.id],
    });
    const plain = g.store.create({ body: "Write commit messages in English.", scope: "global", status: "inbox" });
    await g.approve(a.meta.id);
    expect(g.store.get(old.meta.id)!.meta.status).toBe("superseded");
    expect(g.store.get(b.meta.id)!.meta.status).toBe("archived");
    expect(g.store.get(plain.meta.id)!.meta.status).toBe("inbox");
  });

  test("a weak lesson nobody reviewed is archived; a sure one, a repeated one and a proposal stay", async () => {
    const g = open(null);
    const rule = g.store.create({ body: "Use tabs in Makefiles.", scope: "global" });
    const weak = g.store.create({ body: "Explain each change by its ticket.", scope: "global", status: "inbox", confidence: 0.5 });
    const sure = g.store.create({ body: "Never touch Jira labels unasked.", scope: "global", status: "inbox", confidence: 0.9 });
    const again = g.store.create({ body: "Draft Slack messages, never send them.", scope: "global", status: "inbox", confidence: 0.5 });
    g.store.update(again.meta.id, (d) => void (d.meta.seen = 2));
    const proposal = g.store.create({
      body: "Use tabs in every Makefile.",
      scope: "global",
      status: "inbox",
      confidence: 0.5,
      supersedes: [rule.meta.id],
    });
    const { tidy } = await import("./tidy");
    const deps = { store: g.store, index: g.index, embedder: g.embedder, llm: null };
    expect((await tidy(deps, g.config, { now: Date.now() + 13 * 86_400_000 })).lapsed).toEqual([]);
    expect((await tidy(deps, g.config, { now: Date.now() + 15 * 86_400_000 })).lapsed).toEqual([weak.meta.id]);
    expect(g.store.get(weak.meta.id)!.meta.status).toBe("archived");
    for (const n of [sure, again, proposal]) expect(g.store.get(n.meta.id)!.meta.status).toBe("inbox");
  });

  test("a rule written in place of others must be shorter than them and at most three sentences", async () => {
    const { worthProposing } = await import("./tidy");
    const a = "Never force-push to main.",
      b = "Never rewrite history on main.";
    expect(worthProposing("merge", "Never force-push or rewrite history on main.", [a, b])).toBe(true);
    expect(worthProposing("merge", "Never force-push to main. Also never rewrite the history on main at all.", [a, b])).toBe(false);
    expect(
      worthProposing("merge", "One. Two. Three. Four.", [
        "A long rule that says one and two things.",
        "A long rule that says three and four things.",
      ]),
    ).toBe(false);
    expect(
      worthProposing(
        "generalise",
        "Never force-push to main or to any shared branch, and commit only through the commit skill with the co-author line.",
        [a, a, a],
      ),
    ).toBe(false);
    expect(worthProposing("generalise", "Never force-push to main.", [a, a, a])).toBe(true);
  });
});

describe("when a rule comes up", () => {
  const llm = (answer: unknown): LLM => ({ name: "scripted", complete: async () => JSON.stringify(answer) });

  test("the model's commands are kept only when they are commands", async () => {
    const out = await generateSituations(
      llm({
        rules: [
          { rule: 1, examples: ["Commit and push what we have"], triggers: ["git commit", "Git Commit", "commit", "git push"] },
          { rule: 2, examples: ["Explain this function"], triggers: [] },
        ],
      }),
      ["Split the work into several commits.", "Reply in the user's language."],
    );
    expect(out[0]).toEqual({ examples: ["Commit and push what we have"], triggers: ["git commit", "git push"] });
    expect(out[1]).toEqual({ examples: ["Explain this function"] });
  });

  test("answers are matched to rules by their number, not by their place", async () => {
    const out = await generateSituations(
      llm({
        rules: [
          { rule: 3, examples: ["third"] },
          { rule: 1, examples: ["first"] },
        ],
      }),
      ["a rule", "b rule", "c rule"],
    );
    expect(out.map((o) => o.examples)).toEqual([["first"], [], ["third"]]);
  });

  test("an answer in the older shape still gives examples", async () => {
    expect(await generateSituations(llm({ examples: [["Run the tests"]] }), ["Use bun test."])).toEqual([{ examples: ["Run the tests"] }]);
  });

  test("learning stores them without replacing what the user wrote", async () => {
    const store = new Store(tempDir());
    const fresh = store.create({ body: "Split the work into several commits.", scope: "global" });
    const mine = store.create({ body: "Open pull requests as drafts.", scope: "global" });
    store.update(mine.meta.id, (d) => void (d.meta.triggers = ["glab mr create"]));
    const answer = {
      rules: [
        { rule: 1, examples: ["Commit and push"], triggers: ["git commit"] },
        { rule: 2, examples: ["Open the PR"], triggers: ["gh pr create"] },
      ],
    };
    await addExamples({ store, llm: llm(answer) }, { examples: { enabled: true, languages: [], backfillPerRun: 0 } }, [
      fresh.meta.id,
      mine.meta.id,
    ]);
    expect(store.get(fresh.meta.id)!.meta).toMatchObject({ examples: ["Commit and push"], triggers: ["git commit"] });
    expect(store.get(mine.meta.id)!.meta).toMatchObject({ examples: ["Open the PR"], triggers: ["glab mr create"] });
  });
});

describe("rules found from prompts in another language", () => {
  const translator = (answers: (string | null)[]): LLM => ({ name: "scripted", complete: async () => JSON.stringify({ texts: answers }) });

  test("the translated text is matched and never given to the agent", async () => {
    const config = ConfigSchema.parse({ storePath: tempDir(), retrieval: { minScore: 0.2, smallPoolMinScore: 0.2, calMin: 1 } });
    const g = Garuna.open({ config, embedder: new FakeEmbedder(), llm: null });
    const n = g.store.create({ body: "Run the suite with bun test, never jest.", scope: "global" });
    expect(await g.inject({ prompt: "ejecuta las pruebas unitarias", cwd: tempDir(), agent: "claude-code" })).toBe("");
    g.store.update(
      n.meta.id,
      (d) => void (d.meta.translations = { Spanish: { text: "Ejecuta las pruebas con bun test, nunca con jest." } }),
    );
    const block = await g.inject({ prompt: "ejecuta las pruebas unitarias", cwd: tempDir(), agent: "claude-code" });
    expect(block).toContain("Run the suite with bun test");
    expect(block).not.toContain("Ejecuta");
  });

  test("learning keeps a translation per language and renews it when the text changes", async () => {
    const store = new Store(tempDir());
    const a = store.create({ body: "Use bun test.", scope: "global" });
    const b = store.create({ body: "Usa pnpm.", scope: "global" });
    expect(await addTranslations({ store, llm: translator(["Usa bun test.", null]) }, ["Spanish"], [a.meta.id, b.meta.id], 0)).toBe(1);
    expect(store.get(a.meta.id)!.meta.translations).toEqual({ Spanish: { text: "Usa bun test.", of: textMark("Use bun test.") } });
    expect(store.get(b.meta.id)!.meta.translations).toEqual({ Spanish: { of: textMark("Usa pnpm.") } });
    const idle: LLM = {
      name: "idle",
      complete: async () => {
        throw new Error("not needed");
      },
    };
    expect(await addTranslations({ store, llm: idle }, ["Spanish"], [a.meta.id, b.meta.id], 10)).toBe(0);
    expect(store.events().some((e) => e.type === "translate-error")).toBe(false);
    store.update(a.meta.id, (d) => void (d.body = "Use bun test, never jest."));
    expect(await addTranslations({ store, llm: translator(["Usa bun test, nunca jest."]) }, ["Spanish"], [], 10)).toBe(1);
    expect(store.get(a.meta.id)!.meta.translations!.Spanish!.text).toBe("Usa bun test, nunca jest.");
  });
});

describe("several lessons about the same thing", () => {
  test("one rule written from them takes their place and keeps what they were matched with", async () => {
    const g = Garuna.open({ config: ConfigSchema.parse({ storePath: tempDir() }), embedder: new FakeEmbedder(), llm: null });
    const a = g.store.create({ body: "Split work into small commits.", scope: "global", status: "inbox" });
    const b = g.store.create({ body: "Commit each group as it is finished.", scope: "global", status: "inbox" });
    g.store.update(a.meta.id, (d) => {
      d.meta.examples = ["Commit and push"];
      d.meta.triggers = ["git commit"];
    });
    g.store.update(b.meta.id, (d) => void (d.meta.examples = ["Save this to git"]));
    const one = await g.combine([a.meta.id, b.meta.id], { text: "Split work into small commits and commit each group as it is finished." });
    expect(one.meta).toMatchObject({ status: "active", examples: ["Commit and push", "Save this to git"], triggers: ["git commit"] });
    expect(g.store.get(a.meta.id)!.meta).toMatchObject({ status: "superseded", superseded_by: one.meta.id });
    expect(g.store.get(b.meta.id)!.meta.status).toBe("superseded");
  });

  test("proposals about different things can all be kept: the rule they change is retired once", async () => {
    const g = Garuna.open({ config: ConfigSchema.parse({ storePath: tempDir() }), embedder: new FakeEmbedder(), llm: null });
    const old = g.store.create({ body: "Post drafts only, in the channel's format.", scope: "global" });
    const a = g.store.create({ body: "Post drafts only.", scope: "global", status: "inbox", supersedes: [old.meta.id] });
    const b = g.store.create({ body: "Use the channel's format.", scope: "global", status: "inbox", supersedes: [old.meta.id] });
    await g.approveTogether([a.meta.id, b.meta.id]);
    expect(g.store.get(a.meta.id)!.meta.status).toBe("active");
    expect(g.store.get(b.meta.id)!.meta.status).toBe("active");
    expect(g.store.get(old.meta.id)!.meta).toMatchObject({ status: "superseded", superseded_by: a.meta.id });
  });

  test("proposals to change one rule become one rule in its place, where that rule applied", async () => {
    const g = Garuna.open({ config: ConfigSchema.parse({ storePath: tempDir() }), embedder: new FakeEmbedder(), llm: null });
    const old = g.store.create({ body: "Post drafts only.", scope: "project:acme/shop" });
    const a = g.store.create({
      body: "Post drafts only, never to shared channels.",
      scope: "global",
      status: "inbox",
      supersedes: [old.meta.id],
    });
    const b = g.store.create({
      body: "Post drafts only, in the channel's format.",
      scope: "project:acme/shop",
      status: "inbox",
      supersedes: [old.meta.id],
    });
    const one = await g.combine([old.meta.id, a.meta.id, b.meta.id], {
      text: "Post drafts only, in the channel's format, never to shared channels.",
      scope: old.meta.scope,
    });
    expect(one.meta).toMatchObject({ status: "active", scope: "project:acme/shop" });
    for (const n of [old, a, b]) expect(g.store.get(n.meta.id)!.meta).toMatchObject({ status: "superseded", superseded_by: one.meta.id });
  });
});
