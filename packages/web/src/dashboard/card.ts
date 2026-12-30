import type { History, InboxContext, Note } from "../wire";
import { act, cancel, runThen } from "./actions";
import { get, patch, post } from "./api";
import { diffNodes } from "./diff";
import { flat, h, type Kid, showError, where } from "./dom";
import { matchPanel } from "./match-panel";
import { facts, neighbours, proposalTitle } from "./review";
import { isRetired, noteById, reasonText, state, usageOf } from "./state";
import { ago, commas, scopeChoice, scopeKind } from "./text";

const VIA: Record<string, string> = { prompt: "prompt", action: "action", session: "session start" };

/** `key`: the letter that presses the button while lessons are reviewed one by one. */
function keyed(btn: HTMLButtonElement, key: string): HTMLButtonElement {
  btn.dataset.key = key;
  btn.append(h("kbd", {}, key.toUpperCase()));
  return btn;
}

/** A rule with everything that can be done to it. `ctx`: what a waiting lesson sits next to. */
export function noteCard(n: Note, score?: number | null, ctx?: InboxContext[string]): HTMLElement {
  const { id, status } = n.meta;
  const review = status === "inbox";
  // A proposal that replaces rules in use: what it replaces is looked up once, for the whole card.
  const replaced = review ? (n.meta.supersedes.map(noteById).filter(Boolean) as Note[]) : [];
  // One rule reworded: the change is read in place instead of comparing two paragraphs.
  const marked = replaced.length === 1 ? diffNodes(replaced[0]!.body, n.body) : null;
  const body = h("div", { class: "body" }, marked || n.body);
  const below = h("div");
  const actions = h("div", { class: "actions" });
  actions.append(...buttons(n, { body, below, actions }));
  const history = usageHistory(id);

  return h(
    "div",
    { class: `card k-${scopeKind(n.meta.scope)}` },
    review ? h("div", { class: "proposal" }, proposalTitle(n, replaced.length)) : null,
    body,
    Object.entries(n.meta.translations ?? {})
      .filter(([, t]) => t.text)
      .map(([language, t]) =>
        h(
          "div",
          {
            class: "also",
            title: "Used to find the rule when you write in this language. The agent is always given the text above.",
          },
          h("span", {}, language),
          t.text,
        ),
      ),
    review ? facts(n, replaced, !!marked) : null,
    h(
      "div",
      { class: "row" },
      where(n.meta.scope),
      review ? null : labels(n),
      n.meta.expires ? h("span", { class: "tag", title: "Archived automatically after this day" }, `until ${n.meta.expires}`) : null,
      status === "active" || usageOf(id) ? used(id, history.toggle) : null,
      review ? null : origin(n),
      score != null ? h("span", { class: "score" }, `match ${score.toFixed(3)}`) : null,
      h(
        "span",
        {
          class: "score",
          title: `${id} · confidence ${n.meta.confidence.toFixed(2)}${n.meta.tags.length ? ` · ${n.meta.tags.join(", ")}` : ""}`,
        },
        id.slice(-6),
      ),
      actions,
    ),
    review && ctx ? neighbours(n, ctx, () => act("It's the same: drop this lesson", () => reject(id, "covered"))) : null,
    below,
    matchPanel(n),
    status === "active" ? earlierVersions(n) : null,
    history.el,
  );
}

const reject = (id: string, reason?: string) => post(`/api/notes/${id}/reject`, reason ? { reason } : {});
const approve = (id: string) => post(`/api/notes/${id}/approve`);
const setStatus = (id: string, status: "active" | "archived") => patch(`/api/notes/${id}`, { status });

interface Parts {
  body: HTMLElement;
  below: HTMLElement;
  actions: HTMLElement;
}

function buttons(n: Note, parts: Parts): HTMLElement[] {
  const { id, status } = n.meta;
  const edit = () => h("button", { class: "btn", onclick: () => openEditor(n, parts) }, "Edit");
  if (status === "inbox")
    return [
      keyed(
        act("Approve", () => approve(id), "primary"),
        "a",
      ),
      keyed(edit(), "e"),
      keyed(h("button", { class: "btn danger", onclick: () => askWhy(id, parts.below) }, "Reject"), "r"),
    ];
  if (status === "active")
    return [
      edit(),
      act("Remove", () => setStatus(id, "archived"), "danger", "Stop using this rule. It moves to Retired and can be restored."),
    ];
  const out: HTMLElement[] = [];
  // A replaced rule is only restored by undoing its replacement, or it would sit next to the rule that contains it.
  const replaced = status === "superseded" && noteById(n.meta.superseded_by)?.meta.status === "active";
  if (isRetired(n) && !replaced) out.push(act("Restore", () => setStatus(id, "active")));
  if (status === "archived")
    out.push(act("Never learn again", () => reject(id), "", "Keep it retired even if the same lesson comes up in a later session."));
  return out;
}

function openEditor(n: Note, { body, actions }: Parts): void {
  const { id } = n.meta;
  const ta = h("textarea", { "aria-label": "Rule" }, n.body);
  // Where it applies can change too: a project rule that holds everywhere is promoted here.
  const scopes = [...new Set(["global", ...(state.stats?.scopes ?? []), n.meta.scope])];
  const scope = h(
    "select",
    { "aria-label": "Where the rule applies" },
    scopes.map((sc) => h("option", { value: sc, selected: sc === n.meta.scope }, scopeChoice(sc))),
  );
  const tags = h("input", { type: "text", value: n.meta.tags.join(", "), placeholder: "tags, comma separated", "aria-label": "Tags" });
  const about = 'Short topic words. The tag "always" loads the rule at the start of every session instead of matching it to prompts.';
  body.replaceWith(h("div", { class: "editor" }, ta, h("label", {}, "Applies to", scope), h("label", { title: about }, "Tags", tags)));
  ta.focus();
  const save = () => patch(`/api/notes/${id}`, { body: ta.value, scope: scope.value, tags: commas(tags.value.toLowerCase()) });
  // A lesson that is almost right is fixed and approved in one step, not approved and then looked for.
  const both = async () => {
    await save();
    await approve(id);
  };
  const review = n.meta.status === "inbox";
  actions.replaceChildren(
    ...flat([review ? act("Save and approve", both, "primary") : null, act("Save", save, review ? "" : "primary"), cancel()]),
  );
}

/** Why not: one click, kept with the note and shown to the model that proposes lessons. */
function askWhy(id: string, below: HTMLElement): void {
  const option = (key: string, label: string, reason?: string, hint?: string) =>
    h(
      "button",
      { class: "opt", "data-key": key, onclick: runThen(() => reject(id, reason)) },
      h("b", {}, label, h("kbd", {}, key)),
      hint ? h("small", {}, hint) : null,
    );
  below.replaceChildren(
    h(
      "div",
      { class: "choose hold" },
      h(
        "div",
        { class: "muted" },
        "Why not? The reason stays with the lesson and is shown to the model that proposes lessons, so this kind stops coming.",
      ),
      Object.entries(state.inbox.reasons).map(([reason, text], i) =>
        option(String(i + 1), text.charAt(0).toUpperCase() + text.slice(1), reason),
      ),
      option("0", "No reason", undefined, "It is still never learned again."),
      h("button", { class: "opt", onclick: () => below.replaceChildren() }, h("b", {}, "Cancel")),
    ),
  );
}

const PILL: Record<string, string> = { rejected: "Not used, and not learned again", archived: "Not used; can be learned again" };

function labels(n: Note): Kid {
  const { status, kind, rejected_reason: reason } = n.meta;
  return [
    status === "active"
      ? null
      : h("span", { class: "pill " + status, title: PILL[status] ?? "" }, status === "superseded" ? "replaced" : status),
    kind === "discovery"
      ? h("span", { class: "pill kind", title: "Something the agent found out the hard way, not something you said" }, "discovery")
      : null,
    status === "rejected" && reason ? h("span", { class: "tag", title: "Why it was turned down" }, reasonText(reason)) : null,
  ];
}

function origin(n: Note): Kid {
  const { source, tags, confidence } = n.meta;
  return [
    tags.map((t) => h("span", { class: "tag" }, t)),
    h("span", { title: "extractor confidence" }, `conf ${confidence.toFixed(2)}`),
    h("span", {}, [source.agent, source.project, source.date].filter(Boolean).join(" · ")),
  ];
}

function used(id: string, toggle: () => void): Kid {
  const u = usageOf(id);
  if (!u) return h("span", { class: "used" }, "never given ");
  return h(
    "span",
    { class: "used", title: `prompt ${u.prompt} · action ${u.action} · session start ${u.session} · ${u.sessions} sessions` },
    "given ",
    h("b", {}, `${u.total}×`),
    `, last ${ago(u.last)} `,
    h("button", { class: "linkbtn", onclick: toggle }, "history"),
  );
}

/** Every time the rule was given, loaded when it is opened. */
function usageHistory(id: string): { el: HTMLElement; toggle: () => void } {
  const el = h("div", { class: "history" });
  const show = () => {
    el.hidden = !state.open[id];
    if (!el.hidden) load().catch(showError);
  };
  const load = async () => {
    const { history: rows } = await get<{ history: History }>(`/api/notes/${id}/usage`);
    const row = (r: History[number]) =>
      h(
        "tr",
        {},
        h("td", {}, new Date(r.ts).toLocaleString()),
        h("td", {}, r.agent),
        h("td", {}, VIA[r.via] || r.via),
        h("td", { class: "n" }, r.score != null && r.via !== "session" ? `match ${r.score.toFixed(3)}` : ""),
      );
    el.replaceChildren(
      ...flat([
        rows.length ? h("table", {}, h("tbody", {}, rows.slice(0, 50).map(row))) : "Never given to an agent yet.",
        rows.length > 50 ? h("div", {}, `…and ${rows.length - 50} earlier`) : null,
      ]),
    );
  };
  show();
  return {
    el,
    toggle: () => {
      state.open[id] = !state.open[id];
      show();
    },
  };
}

/** How the rule got here: the wordings it replaced, newest first. */
function earlierVersions(n: Note): Kid {
  const earlier: Note[] = [];
  const walk = (x: Note) => {
    for (const o of x.meta.supersedes.map(noteById)) {
      if (o?.meta.status !== "superseded" || earlier.includes(o) || earlier.length >= 30) continue;
      earlier.push(o);
      walk(o);
    }
  };
  walk(n);
  if (!earlier.length) return null;
  const version = (o: Note) =>
    h("li", {}, h("span", { class: "score" }, `${o.meta.source.date || o.meta.created.slice(0, 10)} · ${o.meta.scope} · `), o.body);
  return h("details", { class: "versions" }, h("summary", {}, `Earlier versions (${earlier.length})`), h("ul", {}, earlier.map(version)));
}
