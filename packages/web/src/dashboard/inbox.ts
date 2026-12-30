import type { Suggestion } from "@zure-garuna/core";
import type { Note, TidyAnswer } from "../wire";
import { act, draftOne, refresh, render, runThen } from "./actions";
import { patch, post } from "./api";
import { noteCard } from "./card";
import { decisionParts } from "./decisions";
import { h, showError } from "./dom";
import { chooser } from "./focus";
import { noteById, state } from "./state";
import { ago, count, scopeLabel } from "./text";
import { inboxGroups, rival } from "./topics";

/**
 * Everything to decide, one element per decision. What is quickest to decide comes first (new
 * lessons, then changes to rules in use, then decisions about the collection), so a short visit
 * still clears something.
 */
export const inboxUnits = (): HTMLElement[] => [
  ...inboxGroups(state.notes, state.inbox.context).map((g) => (g.length > 1 ? topic(g) : h("div", { class: "unit single" }, card(g[0]!)))),
  ...(state.stats?.suggestions ?? []).flatMap((sg) => {
    const decision = decisionCard(sg);
    return decision ? [h("div", { class: "unit" }, decision)] : [];
  }),
];

const card = (n: Note) => noteCard(n, null, state.inbox.context[n.meta.id]);

/** Several lessons that one decision can cover. */
function topic(g: Note[]): HTMLElement {
  const rivals = g.every((a) => g.some((b) => a !== b && rival(a, b)));
  const replaced = new Set(rivals ? g.flatMap((n) => n.meta.supersedes) : []);
  const olds = [...replaced].map(noteById).filter((o) => o?.meta.status === "active") as Note[];
  const scope = olds.length === 1 ? olds[0]!.meta.scope : undefined;
  const at = scope ? `, ${scope === "global" ? "everywhere" : `only in ${scopeLabel(scope)}`},` : "";
  const box = h("div", { class: "merge" });
  const merge = draftOne(() => box, {
    ids: [...olds, ...g].map((n) => n.meta.id),
    fallback: g[0]!.body,
    waiting: "Writing one rule… this takes about 10 seconds.",
    says: rivals
      ? `Read it and change what you need. Saving puts this one rule in use${at} in place of the rule${olds.length === 1 ? "" : "s"} it changes, and moves the ${g.length} proposals to Retired. You can undo it there.`
      : `Read it and change what you need. Saving puts this one rule in use and moves the ${g.length} lessons to Retired, where you can undo it.`,
    save: "Save as one rule",
    scope,
  });
  const keepAll = () =>
    act(
      g.length === 2 ? "Keep both as separate rules" : `Keep all ${g.length} as separate rules`,
      () => post("/api/approve-together", { ids: g.map((n) => n.meta.id) }),
      "",
      "Use it when they are about different things. If they repeat the rule they change, you end with rules that overlap.",
    );
  box.append(
    h("button", { class: "btn", onclick: merge }, rivals ? "Write one rule from all of them" : `Write one rule from these ${g.length}`),
    ...(rivals ? [keepAll()] : []),
    h("span", { class: "muted" }, rivals ? "Or approve one below." : "For lessons that add to each other. Or decide on each one below."),
  );
  const about =
    "Each one rewrites the rule in use in its own way, so approving one puts the others away. If you want what several of them add, write one rule from all of them. If they are about different things, keep them as separate rules: the rule they change is retired.";
  return h(
    "div",
    { class: "unit topic" },
    h("h3", {}, rivals ? `${g.length} proposals to change the same rule` : `${g.length} lessons about the same thing`),
    rivals ? h("p", { class: "muted", style: "margin:0 0 10px;font-size:13px" }, about) : null,
    box,
    g.map(card),
  );
}

/** A decision from upkeep (garuna tidy), shown in the inbox next to new lessons. null: it no longer applies. */
export function decisionCard(sg: Suggestion): HTMLElement | null {
  const parts = decisionParts(sg, state.notes);
  if (!parts) return null;
  const { note, other } = parts;
  const dismiss = () => post("/api/suggestions/dismiss", { id: sg.id, kind: sg.kind });
  if (other)
    return h(
      "div",
      { class: "card" },
      h("div", { class: "proposal" }, "Two rules disagree", h("small", {}, "choose how to end with one")),
      chooser(note, other, runThen(dismiss)),
    );
  const remove = async () => {
    await patch(`/api/notes/${sg.id}`, { status: "archived" });
    await dismiss();
  };
  const unused = sg.kind === "unused" || sg.kind === "retire";
  const title =
    sg.kind === "retire" ? "A rule the collection may not need" : unused ? "A rule nobody needed" : "A rule used in almost every session";
  return h(
    "div",
    { class: "card" },
    h("div", { class: "proposal" }, title),
    h("div", { class: "body" }, note.body),
    h("div", { class: "reason" }, sg.detail),
    h(
      "div",
      { class: "choose" },
      h(
        "button",
        { class: "opt", onclick: runThen(remove) },
        h("b", {}, unused ? "Remove it" : "Remove it from here"),
        h(
          "small",
          {},
          unused ? "It stops being used and stays in Retired." : "Do this after writing it in the file it names; it stays in Retired.",
        ),
      ),
      h("button", { class: "opt", onclick: runThen(dismiss) }, h("b", {}, "Keep using it"), h("small", {}, "Don't suggest this again.")),
    ),
  );
}

/** Lessons one at a time, with keys, or all of them on one page (`total` 0). */
export function reviewBar(total: number): HTMLElement {
  const show = (one: boolean) => () => {
    state.one = one;
    localStorage.setItem("garuna.inbox", one ? "one" : "all");
    render(true);
  };
  if (!total) return h("div", { class: "reviewbar" }, h("button", { class: "btn", onclick: show(true) }, "Review one by one"));
  return h(
    "div",
    { class: "reviewbar" },
    h("button", { class: "btn", onclick: () => step(-1) }, "Back"),
    h("span", {}, h("b", {}, `${state.at + 1} of ${total}`), " to decide"),
    h("button", { class: "btn", onclick: () => step(1) }, "Skip"),
    h("button", { class: "btn", onclick: show(false) }, "Show all"),
    h(
      "span",
      { class: "keys" },
      "Keys:",
      h("kbd", {}, "A"),
      " approve",
      h("kbd", {}, "E"),
      " edit",
      h("kbd", {}, "R"),
      " reject",
      h("kbd", {}, "J"),
      h("kbd", {}, "K"),
      " next, previous",
    ),
  );
}

export function step(by: 1 | -1): void {
  state.at = (state.at + by + state.units) % state.units;
  render(true);
}

/** When upkeep last ran, in words. */
export function lastRun(at: number | null, now = Date.now()): string {
  if (!at) return "never";
  const age = now - at;
  if (age < 90_000) return "just now";
  return age < 86_400_000 ? `${Math.max(1, Math.round(age / 3_600_000))} h ago` : ago(new Date(at).toISOString());
}

export function tidyResult(r: TidyAnswer): string {
  const found = r.suggestions + r.proposals;
  if (!found && !r.expired && !r.lapsed) return "Done: nothing to tidy.";
  const parts = [
    `${count(found, "thing")} to decide`,
    r.expired ? `${count(r.expired, "expired rule")} retired` : "",
    r.lapsed ? `${count(r.lapsed, "lesson")} nobody reviewed put away` : "",
  ];
  return `Done: ${parts.filter(Boolean).join(", ")}.`;
}

/** Upkeep runs by itself once a day after a session is learned from; this runs it now. */
export function tidyBar(): HTMLElement {
  const { auto, at } = state.stats?.tidy ?? { auto: false, at: null };
  const runs = auto ? "Runs by itself once a day after a session" : "Automatic runs are off (tidy.auto)";
  const msg = h(
    "span",
    {},
    state.tidyMsg || `Looks for rules that disagree, repeat each other, expired or are never used. ${runs}; last run ${lastRun(at)}.`,
  );
  const run = async (ev: { currentTarget: HTMLButtonElement }) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    btn.classList.add("loading");
    state.busy = true;
    msg.textContent = "Checking your rules… this can take a minute.";
    try {
      state.tidyMsg = tidyResult(await post<TidyAnswer>("/api/tidy"));
    } catch (e) {
      showError(e);
    } finally {
      state.busy = false;
      await refresh();
    }
  };
  return h("div", { class: "tidy" }, h("button", { class: "btn", onclick: run }, "Tidy up now"), msg);
}
