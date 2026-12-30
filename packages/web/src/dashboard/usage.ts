import type { DayUsage, LLMTotals, NoteUsage, SessionUsage, Stats } from "@zure-garuna/core";
import type { Note } from "../wire";
import { refresh, render } from "./actions";
import { PURPOSE } from "./activity";
import { decisionsDue } from "./decisions";
import { flat, h, type Kid, mark, tip, where } from "./dom";
import { activeNotes, noteById, reasonText, state } from "./state";
import { col, num, table } from "./table";
import { ago, clip, compact, percent, usd } from "./text";

const PERIODS = [7, 30, 90];
/** How many rows a table shows until it is asked for all of them. */
const FEW = { broken: 6, rules: 10, sessions: 15 };

const tile = (value: Kid, label: string, title = "") =>
  h("div", { class: "tile", title }, h("div", { class: "num" }, value), h("div", { class: "lbl" }, label));
const tiles = (...kids: Kid[]) => h("div", { class: "tiles" }, kids);
const more = (label: string, fn: () => void, style = "margin-top:8px") => {
  const onclick = () => {
    fn();
    render();
  };
  return h("button", { class: "linkbtn", style, onclick }, label);
};
const strong = (value: Kid, style?: string) => h("b", { style }, value);

/** From a row of a table to the rule itself, with its history open. */
function open(id: string): void {
  Object.assign(state, { tab: "active", view: "list", sel: id, hits: null });
  state.open[id] = true;
  render();
}

export function renderUsage(list: HTMLElement): void {
  if (!state.stats) return;
  const us = state.stats.usage;
  const period = (days: number) => {
    const onclick = () => {
      state.days = days;
      refresh();
    };
    return h("button", { class: "btn", "aria-pressed": String(state.days === days), onclick }, `${days} days`);
  };
  list.replaceChildren(
    ...flat([
      h("div", { class: "filters" }, h("span", { class: "muted" }, "Period"), h("div", { class: "range" }, PERIODS.map(period))),
      learningCost(us),
      contextCost(us),
      notFollowed(us),
      howOften(us),
      perRule(us),
      learning(us),
    ]),
  );
}

/** The calls to the model that reads sessions and keeps memory tidy. */
function learningCost(us: Stats): Kid {
  const since = us.llmSince ? `, counted since ${new Date(us.llmSince).toLocaleDateString()}` : "";
  const title = h(
    "h2",
    {},
    "Cost of learning",
    h("small", {}, `last ${us.days} days; the calls to the model that reads your sessions and keeps memory tidy${since}`),
  );
  if (!us.llm.length)
    return [
      title,
      h(
        "p",
        { class: "muted" },
        us.llmSince
          ? "No model call in this period."
          : "Nothing recorded yet. Model calls are counted from this version on: the next session that is learned from will show here.",
      ),
    ];
  type Totals = Omit<LLMTotals, "model">;
  const read = (m: Totals) => m.input + m.cacheRead + m.cacheWrite;
  const sum = (f: (m: Totals) => number) => us.llm.reduce((total, m) => total + f(m), 0);
  const calls = sum((m) => m.calls);
  const columns = (first: string) => [
    col(first),
    num("Calls"),
    num("Tokens in", "Everything the model read, cached or not"),
    num("Tokens out"),
    num("Cost"),
  ];
  const row = (name: string, m: Totals) => ({
    cells: [name, m.calls, compact(read(m)), compact(m.output), strong(usd(m.cost))],
    hints: { 2: `${m.input} new · ${m.cacheWrite} written to cache · ${m.cacheRead} read from cache` },
  });
  const priced = us.llmUnpriced < calls;
  return [
    title,
    tiles(
      tile(
        usd(priced ? us.llmCost : null),
        "learning cost",
        us.llmUnpriced
          ? `${us.llmUnpriced} of ${calls} calls have no known cost: set "costs" in the config for their model`
          : "as reported by the provider, at list prices",
      ),
      tile(calls, "model calls"),
      tile(compact(sum(read)), "tokens in"),
      tile(compact(sum((m) => m.output)), "tokens out"),
      tile(
        us.llmRuns && priced ? usd(us.llmCost / us.llmRuns) : "–",
        "per learning run",
        "everything spent in the period, divided by the learning runs since calls are counted",
      ),
    ),
    table(
      columns("Model"),
      us.llm.map((m) => row(m.model, m)),
    ),
    table(
      columns("Used for"),
      us.llmByPurpose.map((p) => row(PURPOSE[p.purpose] ?? p.purpose, p)),
      "margin-top:14px",
    ),
  ];
}

/** What is put into each session's context. */
function contextCost(us: Stats): Kid {
  const per = us.perSession;
  const spreads = per && [
    { label: "Characters", d: per.chars },
    { label: "Words", d: per.words },
    { label: "Tokens (est.)", d: per.tokens },
    { label: "Rules given", d: per.notes },
  ];
  const session = (x: SessionUsage) => ({
    cells: [
      h("span", { class: "score" }, x.session.slice(0, 8)),
      x.agent,
      x.project || "–",
      x.notes,
      x.chars.toLocaleString(),
      x.words.toLocaleString(),
      strong("~" + compact(x.tokens)),
      new Date(x.last).toLocaleString([], { dateStyle: "short", timeStyle: "short" }),
    ],
    hints: { 0: x.session },
  });
  return [
    h(
      "h2",
      {},
      "Cost in your agents' context",
      h(
        "small",
        {},
        `last ${us.days} days; the rules given to sessions. Characters and words are counted; tokens are estimated as characters / 4`,
      ),
    ),
    tiles(
      tile("~" + compact(us.injectedTokens), "tokens given (estimated)"),
      tile(compact(us.injectedWords), "words"),
      tile(compact(us.injectedChars), "characters"),
      tile(us.sessionCount, "sessions that got a rule"),
    ),
    per && spreads
      ? [
          h(
            "h3",
            { style: "margin:18px 0 6px;font-size:13px" },
            "Per session",
            h(
              "small",
              { class: "muted", style: "font-weight:400" },
              ` across the ${us.sessionCount} sessions that got a rule. The median is the typical session; the mean is pulled up by a few long ones`,
            ),
          ),
          tiles(
            tile("~" + compact(per.tokens.median), "tokens, median", "half of the sessions got this or less"),
            tile("~" + compact(per.tokens.mean), "tokens, mean"),
            tile("~" + compact(per.tokens.p90), "tokens, 90th percentile", "9 of 10 sessions got this or less"),
            tile("~" + compact(per.tokens.max), "tokens, most in one session"),
          ),
          table(
            [col("Per session"), ...["Min", "Mean", "Median", "p75", "p90", "p95", "Max"].map((x) => num(x))],
            spreads.map(({ label, d }) => {
              const [min, mean, median, ...rest] = [d.min, d.mean, d.median, d.p75, d.p90, d.p95, d.max].map((n) => n.toLocaleString());
              return { cells: [label, min, mean, strong(median), ...rest] };
            }),
          ),
        ]
      : null,
    h(
      "p",
      { class: "muted" },
      "These tokens are read by your agent's own model as part of each request, so their price is that model's input price. Matching runs on this machine and costs nothing.",
    ),
    us.sessions.length
      ? table(
          [
            col("Session"),
            col("Agent"),
            col("Project"),
            num("Rules given"),
            num("Characters"),
            num("Words"),
            num("Tokens (est.)", "Estimated: characters / 4"),
            num("Last"),
          ],
          us.sessions.slice(0, state.allSessions ? 100 : FEW.sessions).map(session),
        )
      : null,
    us.sessions.length > FEW.sessions && !state.allSessions
      ? more(`Show ${Math.min(100, us.sessions.length) - FEW.sessions} more sessions`, () => (state.allSessions = true), "")
      : null,
  ];
}

function notFollowed(us: Stats): Kid {
  const broken = us.ineffective
    .flatMap(({ id, count }) => {
      const note = noteById(id);
      return note?.meta.status === "active" ? [{ note, count }] : [];
    })
    .sort((a, b) => b.count - a.count);
  if (!broken.length) return null;
  return [
    h(
      "h2",
      {},
      "Rules the agent did not follow",
      h("small", {}, "it was corrected again in a session where it had the rule. After two, Tidy up proposes a clearer wording"),
    ),
    table(
      [col("Rule"), col("Applies"), num("Corrected again"), num("Given")],
      (state.allBroken ? broken : broken.slice(0, FEW.broken)).map(({ note, count }) => ({
        cells: [
          clip(note.body, 110),
          where(note.meta.scope),
          strong(`${count}×`, "color:var(--warn)"),
          `${us.perNote[note.meta.id]?.total ?? 0}×`,
        ],
        title: "Open this rule to reword it",
        open: () => open(note.meta.id),
      })),
    ),
    broken.length > FEW.broken
      ? more(
          state.allBroken ? `Show only the ${FEW.broken} corrected most` : `Show all ${broken.length}`,
          () => (state.allBroken = !state.allBroken),
        )
      : null,
  ];
}

function howOften(us: Stats): Kid {
  const active = activeNotes();
  const given = active.filter((n) => us.perNote[n.meta.id]?.d30).length;
  const agents = Object.entries(us.byAgent).map(([agent, count]) => `${agent} ${count}`);
  return [
    h("h2", {}, "How often rules are given", h("small", {}, `last ${us.days} days`)),
    tiles(
      tile(us.prompts, "prompts seen", agents.join(", ")),
      tile(percent(us.promptsWithHits, us.prompts), `of them got a rule (${us.promptsWithHits})`),
      tile(us.actionsWithHits, "actions that got a rule", "shell commands and MCP calls the agent was about to run"),
      tile(us.injections, "rules given in all", "for a prompt, before an action and at session start"),
      tile(`${given} of ${active.length}`, "rules in use were given"),
    ),
    h("p", { class: "muted", style: "margin:14px 0 6px" }, "Rules given per day"),
    dailyChart(us.daily),
  ];
}

/** One series (rules given per day), so one colour and no legend; the table below is the same data. */
function dailyChart(daily: DayUsage[]): Kid {
  if (!daily.length) return null;
  const max = Math.max(1, ...daily.map((d) => d.injections));
  const about = (d: DayUsage) => {
    const day = new Date(d.date + "T12:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });
    return `${day}: ${d.injections} rules given, ${d.withHits} of ${d.prompts} prompts got one`;
  };
  return h(
    "div",
    { class: "chart" },
    h("div", { class: "ymax" }, max),
    h(
      "div",
      { class: "plot", role: "img", "aria-label": `Rules given per day over the last ${daily.length} days, at most ${max} in a day` },
      daily.map((d) =>
        h(
          "div",
          { class: "col", onmousemove: (ev) => tip(ev, about(d)), onmouseleave: () => tip(null, "") },
          h("div", { class: "bar", style: `height:${(d.injections / max) * 100}%` }),
        ),
      ),
    ),
    h(
      "div",
      { class: "axis" },
      h("span", {}, daily[0]!.date),
      h("span", {}, daily[Math.floor(daily.length / 2)]!.date),
      h("span", {}, "today"),
    ),
    h(
      "details",
      { class: "tbl" },
      h("summary", {}, "Show as table"),
      table(
        [col("Day"), num("Prompts"), num("Got a rule"), num("Rules given")],
        daily
          .filter((d) => d.prompts || d.injections)
          .toReversed()
          .map((d) => ({ cells: [d.date, d.prompts, d.withHits, d.injections] })),
      ),
    ),
  );
}

function perRule(us: Stats): Kid {
  const title = h("h2", {}, "Per rule", h("small", {}, "whole history; click a row to open the rule"));
  const rows = activeNotes()
    .map((note) => ({ note, u: us.perNote[note.meta.id] as NoteUsage | undefined }))
    .sort((a, b) => (b.u?.total ?? 0) - (a.u?.total ?? 0) || (a.note.meta.id < b.note.meta.id ? 1 : -1));
  if (!rows.length)
    return [title, h("div", { class: "empty" }, mark(), "No rules in use yet. They appear here once a lesson is approved.")];
  const row = ({ note, u }: { note: Note; u?: NoteUsage }) => ({
    cells: [
      clip(note.body, 110),
      where(note.meta.scope),
      u?.d7 ?? 0,
      u?.d30 ?? 0,
      strong(u?.total ?? 0),
      u?.sessions ?? 0,
      u ? ago(u.last) : "never",
    ],
    title: u
      ? `Open this rule and its history. Given ${u.prompt}× for a prompt, ${u.action}× before an action, ${u.session}× at session start`
      : "Open this rule",
    open: () => open(note.meta.id),
  });
  return [
    title,
    table(
      [col("Rule"), col("Applies"), num("7 days"), num("30 days"), num("Ever"), num("Sessions"), num("Last given")],
      (state.allRules ? rows : rows.slice(0, FEW.rules)).map(row),
    ),
    rows.length > FEW.rules
      ? more(
          state.allRules ? `Show only the ${FEW.rules} given most` : `Show all ${rows.length} rules`,
          () => (state.allRules = !state.allRules),
        )
      : null,
  ];
}

function learning(us: Stats): Kid {
  const reasons = Object.entries(us.rejectedWhy).sort(([, a], [, b]) => b - a);
  return [
    h("h2", {}, "Learning", h("small", {}, `last ${us.days} days`)),
    tiles(
      tile(us.learnRuns, "sessions read", us.learnErrors ? `${us.learnErrors} errors` : ""),
      tile(us.created, "lessons proposed"),
      tile(us.duplicates, "already known"),
      tile(`${us.approved} / ${us.rejected}`, "approved / rejected"),
      tile(decisionsDue(), "decisions waiting"),
    ),
    us.review.length
      ? [
          h(
            "h2",
            {},
            "Review by extraction prompt",
            h("small", {}, "whole memory; the share you turn down is what a prompt change should lower"),
          ),
          table(
            [col("Prompt"), num("Kept"), num("Turned down"), num("Share turned down"), num("Waiting")],
            us.review.map((r) => ({
              cells: [
                r.prompt === "–" ? "unknown" : `v${r.prompt}`,
                r.kept,
                r.rejected,
                percent(r.rejected, r.kept + r.rejected),
                r.waiting,
              ],
            })),
          ),
        ]
      : null,
    reasons.length ? [h("h2", {}, "Why lessons were turned down"), tiles(reasons.map(([why, n]) => tile(n, reasonText(why))))] : null,
  ];
}
