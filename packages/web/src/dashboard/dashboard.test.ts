// The dashboard against the real API, on a page that only exists in memory.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { ConfigSchema, Garuna, type Suggestion } from "@zure-garuna/core";
import { FakeEmbedder, tempDir } from "@zure-garuna/core/testing";
import { createHandler } from "../server";
import type { Note, WhyRow } from "../wire";

const ORIGIN = "http://127.0.0.1:47998";
const DRAFT = "One rule that says both.";
const TOKEN = "t0k-only-for-tests";
const HTML = readFileSync(new URL("../dashboard.html", import.meta.url), "utf8");
const real = { fetch, Request, Response };

let g: Garuna;
let handle: ReturnType<typeof createHandler>;

type Modules = [
  typeof import("./actions"),
  typeof import("./card"),
  typeof import("./page"),
  typeof import("./route"),
  typeof import("./state"),
  typeof import("./decisions"),
  typeof import("./diff"),
  typeof import("./match-panel"),
  typeof import("./layout"),
  typeof import("./topics"),
  typeof import("./camera"),
  typeof import("./api"),
];
let m: {
  actions: Modules[0];
  card: Modules[1];
  page: Modules[2];
  route: Modules[3];
  state: Modules[4];
  decisions: Modules[5];
  diff: Modules[6];
  match: Modules[7];
  layout: Modules[8];
  topics: Modules[9];
  camera: Modules[10];
  api: Modules[11];
};
let initial: Modules[4]["state"];

beforeAll(async () => {
  GlobalRegistrator.register({ url: `${ORIGIN}/` });
  // The handler reads the Host header, which a browser would set itself.
  globalThis.fetch = (async (path: string, init: RequestInit = {}) => {
    const headers = { ...(init.headers as Record<string, string>), host: "127.0.0.1:47998" };
    return handle(new real.Request(ORIGIN + path, { ...init, headers }));
  }) as typeof fetch;
  document.body.innerHTML = /<body[^>]*>([\s\S]*)<script /.exec(HTML)![1]!;
  open();
  // Loaded once there is a page: they read localStorage and look for its elements as they start.
  await import("./main");
  m = {
    actions: await import("./actions"),
    card: await import("./card"),
    page: await import("./page"),
    route: await import("./route"),
    state: await import("./state"),
    decisions: await import("./decisions"),
    diff: await import("./diff"),
    match: await import("./match-panel"),
    layout: await import("./layout"),
    topics: await import("./topics"),
    camera: await import("./camera"),
    api: await import("./api"),
  };
  initial = structuredClone(m.state.state);
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
  Object.assign(globalThis, real);
});

/** A new memory, and the server for it. The model writes the same draft whatever it is asked. */
function open() {
  const config = ConfigSchema.parse({ storePath: tempDir(), retrieval: { minScore: 0.2, smallPoolMinScore: 0.2, calMin: 1 } });
  g = Garuna.open({ config, embedder: new FakeEmbedder(), llm: { name: "fake", complete: async () => JSON.stringify({ text: DRAFT }) } });
  handle = createHandler(g, TOKEN, 47998);
}

beforeEach(async () => {
  open();
  history.replaceState(null, "", "/");
  Object.assign(m.state.state, structuredClone(initial));
  const { code } = await (await handle(request("/api/login-code", "POST"))).json();
  location.hash = `#login=${code}`;
  await m.api.login();
});

const request = (path: string, method: string) =>
  new real.Request(ORIGIN + path, { method, headers: { host: "127.0.0.1:47998", "x-garuna-token": TOKEN } });
const add = (body: string, more: Partial<Parameters<Garuna["store"]["create"]>[0]> = {}) =>
  g.store.create({ body, scope: "global", ...more });
const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector);
const $$ = <T extends HTMLElement = HTMLElement>(selector: string) => [...document.querySelectorAll<T>(selector)];
const button = (label: string, within: ParentNode = document) =>
  [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent!.startsWith(label))!;
const activeBodies = () =>
  g.store
    .list()
    .notes.filter((n) => n.meta.status === "active")
    .map((n) => n.body);
/** Until what a click started has been answered and drawn. */
const settled = () => Bun.sleep(30);
async function show(tab: Modules[4]["state"]["tab"], view: "list" | "neurons" = "neurons") {
  Object.assign(m.state.state, { tab, view });
  await m.actions.refresh();
  await settled();
}
const note = (id: string, meta: Partial<Note["meta"]> = {}, body = id): Note => ({
  body,
  meta: {
    id,
    scope: "global",
    tags: [],
    confidence: 0.9,
    status: "inbox",
    supersedes: [],
    superseded_by: null,
    source: { agent: "x" },
    created: "",
    updated: "",
    ...meta,
  },
});

describe("signing in", () => {
  test("the code leaves the address bar and the token is kept for the next visit", () => {
    expect(location.hash).toBe("");
    expect(localStorage.getItem("garuna.token")).toBe(TOKEN);
  });
});

describe("what a note says is only ever text", () => {
  const evil = `<img src=x onerror="alert(1)"><script>alert(2)</script>`;
  test("in every view", async () => {
    add(evil, { tags: [evil] });
    add(evil + " waiting", { status: "inbox", reason: evil, evidence: { said: evil, why: evil } });
    add(evil + " gone", { status: "rejected" });
    g.store.log({ type: "learn-error", error: evil });
    for (const [tab, view] of [["active", "list"], ["active", "neurons"], ["inbox"], ["usage"], ["retired"], ["activity"]] as const) {
      await show(tab, view);
      expect($("#list")!.textContent).toContain("onerror");
      expect($$("#list img, #list script")).toEqual([]);
    }
  });
});

describe("the inbox", () => {
  test("approving puts the lesson in use and takes it off the list", async () => {
    const n = add("Use pnpm here.", { status: "inbox" });
    await show("inbox");
    expect($(".proposal")!.textContent).toBe("New lesson");
    button("Approve").click();
    await settled();
    expect(g.store.get(n.meta.id)!.meta.status).toBe("active");
    expect($("#list")!.textContent).toContain("Nothing to decide");
  });

  test("rejecting asks why and keeps the reason", async () => {
    const n = add("Use pnpm here.", { status: "inbox" });
    await show("inbox");
    button("Reject").click();
    const wrong = $$(".hold .opt").find((b) => b.textContent!.toLowerCase().startsWith("not what the user meant"))!;
    wrong.click();
    await settled();
    expect(g.store.get(n.meta.id)!.meta).toMatchObject({ status: "rejected", rejected_reason: "wrong" });
  });

  test("editing can fix and approve in one step", async () => {
    const n = add("Use pnpm.", { status: "inbox", scope: "project:shop" });
    await show("inbox");
    button("Edit").click();
    $<HTMLTextAreaElement>(".editor textarea")!.textContent = "Use pnpm, never npm.";
    $(".editor input")!.setAttribute("value", "Tooling, node");
    button("Save and approve").click();
    await settled();
    const saved = g.store.get(n.meta.id)!;
    expect(saved.body).toBe("Use pnpm, never npm.");
    expect(saved.meta).toMatchObject({ status: "active", scope: "project:shop", tags: ["tooling", "node"] });
  });

  test("a lesson that waits for a reason says it", async () => {
    add("Use pnpm here.", { status: "inbox", reason: "The words were not found." });
    await show("inbox");
    expect($(".facts")!.textContent).toContain("The words were not found.");
  });

  test("a reworded rule is read as a change, and what it replaces is named", async () => {
    const old = add("Always run the tests before you commit.");
    add("Always run the unit tests before you commit.", { status: "inbox", supersedes: [old.meta.id], reason: "Clearer wording." });
    await show("inbox");
    expect($(".proposal")!.textContent).toBe("A clearer wording of a rule in use");
    expect($(".body ins")!.textContent).toBe("unit");
    expect($(".facts")!.textContent).toContain("Approve replaces the rule in use");
  });

  test("a merge lists what it replaces, and a wider scope is pointed out", async () => {
    const olds = [add("Use bun in shop.", { scope: "project:shop" }), add("Use bun in blog.", { scope: "project:blog" })];
    const supersedes = olds.map((o) => o.meta.id);
    const n = add("Use bun.", { status: "inbox", supersedes, reason: "The same rule in 2 projects.", source: { agent: "tidy" } });
    await g.edit(n.meta.id, { examples: ["install a package"], triggers: ["npm *"] });
    await show("inbox");
    const facts = $(".facts")!.textContent!;
    expect($(".proposal")!.textContent).toBe("One rule for every project in place of 2 project rules");
    expect($$(".facts li")).toHaveLength(2);
    for (const x of ["not only in shop, blog", "Proposed by upkeep", "“install a package”", "npm *"]) expect(facts).toContain(x);
  });

  test("a lesson close to others says which, and can be dropped as covered", async () => {
    const used = add("Run the unit tests before a commit.");
    const no = add("Run the unit tests before the commit.", { status: "rejected" });
    g.store.setStatus(no.meta.id, "rejected");
    const n = add("Run the unit tests before a commit!", { status: "inbox" });
    await show("inbox");
    const near = $$(".near").map((x) => x.textContent!);
    expect(near[0]).toContain(used.body);
    button("It's the same").click();
    await settled();
    expect(g.store.get(n.meta.id)!.meta).toMatchObject({ status: "rejected", rejected_reason: "covered" });
  });

  test("several are reviewed one by one, or all at once", async () => {
    for (const x of ["alpha one", "beta two", "gamma three"]) add(x, { status: "inbox" });
    await show("inbox");
    expect($(".reviewbar")!.textContent).toContain("1 of 3");
    expect($$(".unit")).toHaveLength(1);
    button("Skip").click();
    expect($(".reviewbar")!.textContent).toContain("2 of 3");
    button("Show all").click();
    expect($$(".unit")).toHaveLength(3);
  });

  test("a failed request is shown and gives the button back", async () => {
    add("Use pnpm here.", { status: "inbox" });
    await show("inbox");
    handle = async () => real.Response.json({ error: "the disk is full" }, { status: 500 });
    button("Approve").click();
    await settled();
    expect($("#error")!.textContent).toBe("the disk is full");
    expect(button("Approve").disabled).toBe(false);
  });
});

describe("memory", () => {
  test("the list groups rules by where they apply, and opens one", async () => {
    add("Be brief.");
    const n = add("Use bun.", { scope: "project:shop" });
    await show("active", "list");
    expect($$(".rules h3").map((x) => x.textContent)).toEqual(["Everywhere1", "shop1"]);
    $$(".rules .rule")[1]!.click();
    expect($(".focus .body")!.textContent).toBe("Use bun.");
    expect(location.pathname).toBe(`/list/${n.meta.id}`);
  });

  test("removing a rule moves it to Retired, where it can be restored", async () => {
    const n = add("Be brief.");
    await show("active", "list");
    button("Remove").click();
    await settled();
    expect(g.store.get(n.meta.id)!.meta.status).toBe("archived");
    await show("retired");
    button("Restore").click();
    await settled();
    expect(g.store.get(n.meta.id)!.meta.status).toBe("active");
  });

  test("the map has a neuron per rule, and is left alone while nothing changes", async () => {
    const a = add("Be brief.");
    add("Use bun.", { scope: "project:shop" });
    await show("active");
    expect($$(".neuron")).toHaveLength(2);
    expect($$(".lobe")).toHaveLength(2);
    const picture = $(".brain");
    await m.actions.refresh();
    expect($(".brain")).toBe(picture);
    $(`.neuron[data-id="${a.meta.id}"]`)!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(location.pathname).toBe(`/rule/${a.meta.id}`);
    expect($("aside .body")!.textContent).toBe("Be brief.");
  });
});

describe("usage and activity", () => {
  test("a rule given to an agent is counted, and its row opens it", async () => {
    const n = add("Use bun test.");
    const session = "s-1";
    g.store.log({ type: "injected", agent: "claude", session, hits: [{ id: n.meta.id, score: 0.9 }], chars: 13, words: 3 });
    await show("activity");
    expect($("#list")!.textContent).toContain("claude, for a prompt");
    await show("usage");
    expect($("#list")!.textContent).toContain("1 of 1rules in use were given");
    $("tr.clickable")!.click();
    await settled();
    expect(location.pathname).toBe(`/list/${n.meta.id}`);
    expect($(".history")!.textContent).toContain("match 0.900");
  });

  test("prompts that got no rule are hidden until asked for", async () => {
    g.store.log({ type: "injected", agent: "claude", hits: [] });
    await show("activity");
    expect($$(".event")).toHaveLength(0);
    $<HTMLInputElement>(".check input")!.click();
    await settled();
    expect($$(".event")).toHaveLength(1);
  });
});

describe("ending with one rule", () => {
  const suggest = (...items: Suggestion[]) => g.store.setState("suggestions", { items });
  const pair = () => [add("Run the tests before a commit."), add("Commit without waiting for tests.")] as const;

  test("two rules that disagree: keeping one retires the other", async () => {
    const [a, b] = pair();
    suggest({ id: a.meta.id, other: b.meta.id, kind: "conflict", detail: "they disagree" });
    await show("inbox");
    expect($("#nav .due")!.textContent).toBe("1");
    button("Keep rule 2").click();
    await settled();
    expect(activeBodies()).toEqual([b.body]);
    expect(g.store.get(a.meta.id)!.meta.status).toBe("archived");
  });

  test("the model's draft is only saved when the user says so, and can be undone", async () => {
    const [a, b] = pair();
    suggest({ id: a.meta.id, other: b.meta.id, kind: "conflict", detail: "they disagree" });
    await show("inbox");
    button("Propose one rule").click();
    await settled();
    expect($<HTMLTextAreaElement>(".choose textarea")!.value).toBe(DRAFT);
    expect(g.store.list().notes).toHaveLength(2);
    button("Save as the one rule").click();
    await settled();
    expect(activeBodies()).toEqual([DRAFT]);
    await show("retired");
    expect($("#list")!.textContent).toContain("It replaced these 2 rules");
    button("Undo").click();
    await settled();
    expect(activeBodies().sort()).toEqual([a.body, b.body].sort());
  });

  test("a suggestion can be followed or dismissed", async () => {
    const [a, b] = pair();
    suggest({ id: a.meta.id, kind: "unused", detail: "never given" }, { id: b.meta.id, kind: "retire", detail: "one-off" });
    m.state.state.one = false;
    await show("inbox");
    button("Remove it").click();
    await settled();
    button("Keep using it").click();
    await settled();
    expect(activeBodies()).toEqual([b.body]);
    expect($("#list")!.textContent).toContain("Nothing to decide");
  });

  test("proposals for the same rule are decided together", async () => {
    const old = add("Test your code.");
    for (const x of ["Test your code with bun.", "Cover new branches with a test."]) add(x, { status: "inbox", supersedes: [old.meta.id] });
    await show("inbox");
    expect($(".topic h3")!.textContent).toBe("2 proposals to change the same rule");
    button("Write one rule from all of them").click();
    await settled();
    button("Save as one rule").click();
    await settled();
    expect(activeBodies()).toEqual([DRAFT]);
  });

  test("a linked rule is one click away", async () => {
    const [a, b] = [add("Run the unit tests before a commit."), add("Run the unit tests before a push.")];
    await show("active", "list");
    m.actions.select(a.meta.id);
    button("Make these one rule").click();
    expect($(".tree .proposal")!.textContent).toContain("End with one rule");
    button("Cancel", $(".tree")!).click();
    $(".tree .click")!.click();
    expect(m.state.state.sel).toBe(b.meta.id);
  });
});

describe("when a rule comes up", () => {
  test("a prompt is tried against what is written, and saved as an example", async () => {
    const n = add("Write tickets in English.");
    await show("active", "list");
    const [situation] = $$<HTMLInputElement>(".match input");
    situation!.value = "Writing to Jira";
    situation!.dispatchEvent(new Event("input"));
    expect($(".when")!.textContent).toContain("Not saved yet");
    $<HTMLInputElement>(".try input")!.value = "open a bug for the login page";
    button("Test").click();
    await settled();
    expect($(".verdict")!.textContent).toStartWith("Would not be added");
    button("It should").click();
    await settled();
    button("Save", $(".try")!).click();
    await settled();
    expect(g.store.get(n.meta.id)!.meta).toMatchObject({ when: "Writing to Jira", examples: ["open a bug for the login page"] });
  });
});

describe("the fixed parts of the page", () => {
  const press = (key: string) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));

  test("reviewing with the keyboard", async () => {
    for (const x of ["alpha one", "beta two"]) add(x, { status: "inbox" });
    await show("inbox");
    const first = $(".unit .body")!.textContent!;
    press("j");
    expect($(".unit .body")!.textContent).not.toBe(first);
    press("k");
    press("r");
    expect($(".hold")).not.toBeNull();
    press("j"); // not while a decision is half made
    expect($(".hold")).not.toBeNull();
    press("Escape");
    expect($(".hold")).toBeNull();
    press("a");
    await settled();
    expect(activeBodies()).toEqual([first]);
  });

  test("a rule can be added by hand", async () => {
    await show("active");
    $("#addToggle")!.click();
    $<HTMLTextAreaElement>("#addBody")!.value = "Be brief.";
    $<HTMLInputElement>("#addTags")!.value = "style, tone";
    $("#addForm")!.dispatchEvent(new Event("submit", { cancelable: true }));
    await settled();
    expect(g.store.list().notes[0]).toMatchObject({ body: "Be brief.", meta: { status: "active", tags: ["style", "tone"] } });
    expect($$(".neuron")).toHaveLength(1);
  });

  test("searching shows what matches, and home clears it", async () => {
    add("Use bun for scripts.");
    add("Reply in Spanish.");
    await show("active", "list");
    const q = $<HTMLInputElement>("#q")!;
    q.value = "scripts with bun";
    q.dispatchEvent(new Event("input"));
    await Bun.sleep(300);
    expect($(".rules h3")!.textContent).toContain("matching");
    expect($(".rules .txt")!.textContent).toBe("Use bun for scripts.");
    $("#home")!.click();
    expect([q.value, location.pathname]).toEqual(["", "/"]);
    expect($$(".neuron")).toHaveLength(2);
  });

  test("the sections and the panel behind the i", async () => {
    await show("active");
    $$("#nav a")[2]!.click();
    expect(location.pathname).toBe("/usage");
    expect($(".toolbar")!.hidden).toBe(true);
    $("#infoBtn")!.click();
    expect($("#info")!.hidden).toBe(false);
    expect($("#info")!.textContent).toContain(g.config.storePath);
    press("Escape");
    expect($("#info")!.hidden).toBe(true);
  });

  test("a rule given while the map is open lights its neuron", async () => {
    const n = add("Use bun.");
    await show("active");
    m.state.state.pulseAt = Date.now() - 1000;
    g.store.log({ type: "injected", agent: "claude", via: "action", hits: [{ id: n.meta.id }] });
    await (await import("./neurons")).pulse();
    expect($(".neuron")!.classList.contains("firing")).toBe(true);
    expect($(".feed")!.textContent).toBe("Given just now to claude, before an actionUse bun.");
  });
});

describe("what learning costs", () => {
  test("calls are added up by model and by what they were for", async () => {
    const call = { type: "llm", input: 1000, output: 200, cacheRead: 500 };
    g.store.log({ ...call, model: "big", purpose: "extract", cost: 0.02 });
    g.store.log({ ...call, model: "big", purpose: "judge", cost: 0.005 });
    g.store.log({ ...call, model: "local", purpose: "judge" });
    await show("usage");
    const text = $("#list")!.textContent!;
    expect(text).toContain("3model calls");
    expect(text).toContain("Reading sessions for lessons");
    expect(text).toContain("$0.03");
    await show("activity");
    expect($("#list")!.textContent).toContain("Comparing a lesson with existing rules with local: 1.5k tokens in, 200 out");
  });
});

describe("long lists and old versions", () => {
  test("usage shows the ten rules given most, and all of them on request", async () => {
    const notes = Array.from({ length: 12 }, (_, i) => add(`Rule number ${i}`));
    const hits = [{ id: notes[7]!.meta.id }];
    for (const session of ["s1", "s2"]) {
      g.store.log({ type: "injected", agent: "claude", session, hits, chars: 10, words: 3 });
      g.store.log({ type: "ineffective", id: notes[7]!.meta.id, agent: "claude", session });
    }
    await show("usage");
    const rows = () => $$("tr.clickable").map((r) => r.firstChild!.textContent);
    // First the rule that was not followed, then the ranking.
    expect(rows().slice(0, 2)).toEqual(["Rule number 7", "Rule number 7"]);
    expect(rows()).toHaveLength(11);
    button("Show all 12 rules").click();
    expect(rows()).toHaveLength(13);
    button("90 days").click();
    await settled();
    expect(location.search).toBe("?days=90");
  });

  test("the list can be ordered by use", async () => {
    add("Alpha.");
    const b = add("Beta.");
    g.store.log({ type: "injected", agent: "claude", hits: [{ id: b.meta.id }] });
    await show("active", "list");
    const sort = $<HTMLSelectElement>("#sort")!;
    const order = (value: string) => {
      sort.value = value;
      sort.dispatchEvent(new Event("change"));
      return $$(".rules .txt").map((x) => x.textContent);
    };
    expect(order("most")).toEqual(["Beta.", "Alpha."]);
    expect(order("least")).toEqual(["Alpha.", "Beta."]);
    expect(order("linked")).toHaveLength(2);
  });

  test("a rule tells the wordings it had and when it was given", async () => {
    const old = add("Test it.");
    const n = add("Test it with bun.", { status: "inbox", supersedes: [old.meta.id] });
    await g.approve(n.meta.id);
    g.store.log({ type: "injected", agent: "claude", via: "session", hits: [{ id: n.meta.id }] });
    await show("active", "list");
    expect($(".versions")!.textContent).toContain("Test it.");
    button("history").click();
    await settled();
    expect($(".history")!.textContent).toContain("session start");
    button("history").click();
    expect($(".history")!.hidden).toBe(true);
  });
});

describe("upkeep", () => {
  test("running it says what it found", async () => {
    add("Old news.", { expires: "2020-01-01" });
    await show("inbox");
    expect($(".tidy")!.textContent).toContain("last run never");
    button("Tidy up now").click();
    await Bun.sleep(100);
    expect($(".tidy")!.textContent).toContain("1 expired rule retired");
  });

  test("when it last ran, in words", async () => {
    const { lastRun, tidyResult } = await import("./inbox");
    const now = Date.now();
    expect([null, now - 1000, now - 3 * 3_600_000, now - 3 * 86_400_000].map((at) => lastRun(at, now))).toEqual([
      "never",
      "just now",
      "3 h ago",
      "3 days ago",
    ]);
    expect(tidyResult({ expired: 0, lapsed: 0, suggestions: 0, proposals: 0 })).toBe("Done: nothing to tidy.");
    expect(tidyResult({ expired: 0, lapsed: 2, suggestions: 1, proposals: 0 })).toBe(
      "Done: 1 thing to decide, 2 lessons nobody reviewed put away.",
    );
  });
});

describe("activity in words", () => {
  test("each kind of event says what happened to which rule", async () => {
    const [a, b] = [add("Rule A."), add("Rule B.")];
    await show("active");
    const { eventDetail, eventKind } = await import("./activity");
    const { flat } = await import("./dom");
    const says = (type: string, more: object = {}) =>
      flat(eventDetail({ type, id: a.meta.id, ...more }))
        .map((x) => (typeof x === "string" ? x : x.textContent))
        .join(" ");
    expect(says("status", { status: "rejected", why: "wrong" })).toBe("Rule A. Now rejected: not what the user meant");
    expect(says("superseded", { by: b.meta.id })).toBe("Rule A. Replaced by: Rule B.");
    expect(says("conflict", { with: [b.meta.id] })).toBe("Rule A. Disagrees with: Rule B.");
    expect(says("edited", { changed: ["tags"], via: "dashboard" })).toBe("Rule A. Changed: tags, from the dashboard");
    expect(says("duplicate", { of: b.meta.id, rejected: true })).toContain("so it stays out");
    expect(says("learned", { agent: "claude", extractor: "m", created: 1, duplicates: 2 })).toContain("1 new lesson, 2 already known");
    expect(says("session-reset", { why: "compact" })).toContain("After compaction");
    expect(says("tidy", { expired: 1 })).toStartWith("1 expired, 0 suggestions");
    // Types added later, or named like something every object has, still show the rule.
    expect(says("constructor")).toBe("Rule A.");
    expect([eventKind({ type: "llm" }), eventKind({ type: "whatever" })]).toEqual(["learning", "changes"]);
  });
});

describe("addresses", () => {
  test("every page's address leads back to it", () => {
    const { state } = m.state;
    for (const path of ["/", "/rule/01A", "/list", "/list/01A", "/inbox", "/usage", "/usage?days=7", "/retired", "/activity"]) {
      history.replaceState(null, "", path);
      m.route.applyRoute();
      expect(m.route.routePath()).toBe(path);
    }
    history.replaceState(null, "", "/usage?days=12");
    m.route.applyRoute();
    expect(state.days).toBe(30);
  });
});

describe("grouping what waits", () => {
  const ids = (groups: Note[][]) => groups.map((g) => g.map((n) => n.meta.id));
  const near = (id: string) => ({ active: [], inbox: [{ id, score: 0.95 }] });

  test("lessons that say nearly the same are one decision, also through a third", () => {
    const groups = m.topics.inboxGroups([note("a"), note("b"), note("c"), note("d")], { a: near("b"), b: near("c") });
    expect(ids(groups).map((x) => x.sort())).toEqual([["d"], ["a", "b", "c"]]);
  });

  test("proposals for the same rule are alternatives; for different rules they are not", () => {
    const [a, b, c] = [note("a", { supersedes: ["x"] }), note("b", { supersedes: ["x", "y"] }), note("c", { supersedes: ["z"] })];
    // Close in wording, but what they replace decides.
    const groups = m.topics.inboxGroups([a, b, c], { a: near("c") });
    expect(ids(groups)).toContainEqual(["a", "b"]);
    expect(ids(groups)).toContainEqual(["c"]);
  });

  test("the surest come first and what looks like a rejected lesson goes last", () => {
    const notes = [
      note("declined", { confidence: 1 }),
      note("unsure", { confidence: 0.5 }),
      note("sure", { confidence: 0.95 }),
      note("used", { status: "active" }),
    ];
    const context = { declined: { active: [], inbox: [], rejected: { id: "r", score: 0.95 } } };
    expect(ids(m.topics.inboxGroups(notes, context)).flat()).toEqual(["sure", "unsure", "declined"]);
  });

  test("a decision that no longer applies is not shown", () => {
    const notes = [note("01AAAAAA", { status: "active" }), note("01BBBBBB", { status: "active" }), note("gone", { status: "archived" })];
    const of = (sg: Partial<Suggestion>) => m.decisions.decisionParts({ id: "01AAAAAA", kind: "unused", detail: "", ...sg }, notes);
    expect(of({})?.note).toBe(notes[0]!);
    expect(of({ id: "gone" })).toBeNull();
    expect(of({ kind: "conflict", other: "01BBBBBB" })?.other).toBe(notes[1]!);
    expect(of({ kind: "conflict", detail: "not the same as BBBBBB" })?.other).toBe(notes[1]!);
    expect(of({ kind: "conflict", other: "gone" })).toBeNull();
  });
});

describe("reading a change", () => {
  test("neighbouring changes are one, and nothing is lost", () => {
    const from = "Always run the unit tests with bun before you commit any change";
    const to = "Always run the unit tests with vitest and coverage before you commit any change";
    const runs = m.diff.diffWords(from, to)!;
    expect(runs).toHaveLength(3);
    expect(runs[1]).toEqual({ del: ["bun"], ins: ["vitest", "and", "coverage"] });
    const side = (key: "del" | "ins") => runs.flatMap((r) => ("same" in r ? r.same : r[key])).join(" ");
    expect(side("del")).toBe(from);
    expect(side("ins")).toBe(to);
  });

  test("two different texts are not shown as a change", () => {
    expect(m.diff.diffWords("Use tabs in Go.", "Never deploy on a Friday afternoon.")).toBeNull();
  });
});

describe("trying a prompt", () => {
  const row: WhyRow = {
    cos: 0.8,
    base: 2,
    bonus: 0,
    shared: [],
    total: 2,
    need: 3,
    pass: false,
    chosen: false,
    far: false,
    blocked: false,
  };
  test("says what decided", () => {
    const says = (x: Partial<WhyRow>) => Object.values(m.match.explain({ ...row, ...x })).join("");
    expect(says({})).toBe("Would not be added. Scores 2.0 of the 3 needed: meaning 2.0.");
    expect(says({ chosen: true, bonus: 1, shared: ["commi", "test"], total: 3 })).toContain("1.0 for words in common (commi…, test)");
    expect(says({ trigger: "jira", chosen: true })).toBe('Would be added: the prompt contains "jira".');
    expect(says({ blocked: true })).toContain('"not for"');
    expect(says({ pass: true })).toContain("another rule fits better");
  });
});

describe("the map", () => {
  const notes = Array.from({ length: 60 }, (_, i) =>
    note(`n${i}`, { status: "active", scope: ["global", "project:a", "project:b", "lang:go"][i % 4]! }),
  );
  const count = (id: string) => Number(id.slice(1)) % 5;

  test("no two neurons overlap, no two regions touch, and all of it is in view", () => {
    const { regions, pos, box } = m.layout.neuronLayout(notes, count);
    const dots = Object.values(pos);
    expect(dots).toHaveLength(60);
    // The largest neuron has a radius of 15.
    dots.forEach((a, i) => {
      for (const b of dots.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(30);
      expect(a.x > box[0] && a.y > box[1] && a.x < box[0] + box[2] && a.y < box[1] + box[3]).toBe(true);
    });
    regions.forEach((A, i) => {
      for (const B of regions.slice(i + 1)) expect(Math.hypot(A.x - B.x, A.y - B.y)).toBeGreaterThan(A.r + B.r);
    });
    expect(regions[0]).toMatchObject({ scope: "global", x: 0, y: 0 });
  });

  test("the same rules give the same picture, in any order", () => {
    expect(m.layout.neuronLayout(notes.toReversed(), count).pos).toEqual(m.layout.neuronLayout(notes, count).pos);
  });

  test("zooming keeps the point under the pointer, within limits", () => {
    const whole: [number, number, number, number] = [0, 0, 800, 400];
    const at = { x: 200, y: 100 };
    const [x, y, w, height] = m.camera.zoomed(whole, whole, 0.5, at);
    expect([(at.x - x) / w, (at.y - y) / height]).toEqual([0.25, 0.25]);
    expect(m.camera.zoomed(whole, whole, 0.0001)[2]).toBe(100);
    expect(m.camera.zoomed(whole, whole, 1000)[2]).toBeCloseTo(1120);
  });
});
