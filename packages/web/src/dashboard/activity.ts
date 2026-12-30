import type { StoreEvent } from "@zure-garuna/core";
import { render } from "./actions";
import { get } from "./api";
import { h, type Kid, mark, showError } from "./dom";
import { noteById, reasonText, state } from "./state";
import { clip, compact, count, usd } from "./text";

/** What each kind of model call is for. */
export const PURPOSE: Record<string, string> = {
  extract: "Reading sessions for lessons",
  judge: "Comparing a lesson with existing rules",
  examples: "Writing example prompts",
  amend: "Adding to an existing rule",
  translate: "Translating rules",
  curate: "Tidy: reviewing the whole collection",
  merge: "Tidy: merging rules",
  reword: "Tidy: rewording a rule",
  generalise: "Tidy: one rule for several projects",
  reconcile: "Writing one rule from two",
};

type Kind = "given" | "learning" | "changes";
/** What is not here changes a rule. */
const KIND: Record<string, Kind> = {
  injected: "given",
  llm: "learning",
  learned: "learning",
  duplicate: "learning",
  amended: "learning",
  unquoted: "learning",
  "learn-truncated": "learning",
  "learn-error": "learning",
  "examples-error": "learning",
  "translate-error": "learning",
  ineffective: "learning",
};
const NAME: Record<string, string> = {
  injected: "Rules given",
  llm: "Model call",
  learned: "Session read",
  duplicate: "Lesson already known",
  amended: "Lesson added to",
  unquoted: "Lesson not found in your words",
  created: "Rule written",
  status: "Status changed",
  superseded: "Rule replaced",
  edited: "Rule edited",
  translated: "Rule translated",
  ineffective: "Rule not followed",
  tidy: "Tidy up",
  "tidy-dropped": "Tidy up: proposal dropped",
  "tidy-error": "Tidy up failed",
  "session-reset": "Session started over",
  conflict: "Rules disagree",
  "learn-truncated": "Long session cut",
  "learn-error": "Learning failed",
  "examples-error": "Examples failed",
  "translate-error": "Translating failed",
};
const STATUS: Record<string, string> = {
  active: "in use",
  inbox: "waiting in the inbox",
  superseded: "replaced",
  rejected: "rejected",
  archived: "removed",
};
const FILTERS = [
  ["all", "Everything"],
  ["given", "Rules given"],
  ["learning", "Learning"],
  ["changes", "Changes to rules"],
] as const;

const str = (v: unknown) => (v == null ? "" : String(v));
const num = (v: unknown) => (typeof v === "number" ? v : 0);
const hitsOf = (e: StoreEvent) => (Array.isArray(e.hits) ? e.hits : []) as { id: string; score?: number }[];
/** The rule an event is about; its id when it is no longer there. */
const rule = (id: unknown) => clip(noteById(str(id))?.body ?? str(id), 160);
const about = (id: unknown, ...more: Kid[]): Kid => [h("div", {}, rule(id)), more.length ? h("div", { class: "muted" }, more) : null];

/** What an event says, in words, by type. */
const DETAIL: Record<string, (e: StoreEvent) => Kid> = {
  injected: (e) => {
    const how =
      e.via === "action" ? `, before ${str(e.tool) || "an action"}` : e.via === "session" ? ", at session start" : ", for a prompt";
    const hits = hitsOf(e);
    return h(
      "div",
      {},
      `${str(e.agent)}${how}${e.project ? ` in ${str(e.project)}` : ""}`,
      hits.length
        ? h(
            "ul",
            {},
            hits.map((x) => h("li", { title: e.via === "session" || x.score == null ? "" : `match ${x.score.toFixed(3)}` }, rule(x.id))),
          )
        : h("div", { class: "muted" }, "No rule was close enough."),
    );
  },
  llm: (e) => {
    const read = num(e.input) + num(e.cacheRead) + num(e.cacheWrite);
    const cost = typeof e.cost === "number" ? `, ${usd(e.cost)}` : "";
    const purpose = str(e.purpose);
    return `${PURPOSE[purpose] ?? (purpose || "A call")} with ${str(e.model)}: ${compact(read)} tokens in, ${compact(num(e.output))} out${cost}`;
  },
  learned: (e) =>
    `${str(e.agent)} session read by ${str(e.extractor)}: ${count(num(e.created), "new lesson")}, ${num(e.duplicates)} already known`,
  tidy: (e) =>
    `${num(e.expired)} expired, ${num(e.suggestions)} suggestions, ${num(e.proposals)} proposals${e.lapsed ? `, ${num(e.lapsed)} unreviewed lessons put away` : ""}`,
  status: (e) => {
    const why = e.why ? `: ${reasonText(str(e.why))}` : e.reason ? ` (${str(e.reason)})` : "";
    return about(e.id, `Now ${STATUS[str(e.status)] ?? str(e.status)}${why}`);
  },
  superseded: (e) => about(e.id, `Replaced by: ${rule(e.by)}`),
  edited: (e) =>
    about(e.id, `Changed: ${(e.changed as string[] | undefined)?.join(", ") || "text"}${e.via ? `, from the ${str(e.via)}` : ""}`),
  duplicate: (e) => about(e.of, ...(e.rejected ? ["You turned it down before, so it stays out."] : [])),
  conflict: (e) => about(e.id, `Disagrees with: ${((e.with as string[] | undefined) ?? []).map(rule).join(" / ")}`),
  "session-reset": (e) => `After ${e.why === "compact" ? "compaction" : str(e.why) || "a reset"}, the session gets its rules again.`,
};

export function eventDetail(e: StoreEvent): Kid {
  const detail = Object.hasOwn(DETAIL, e.type) ? DETAIL[e.type] : undefined;
  if (detail) return detail(e);
  return e.error ? str(e.error) : e.id || e.of ? rule(e.id || e.of) : "";
}

export const eventKind = (e: StoreEvent): Kind => KIND[e.type] ?? "changes";
const eventName = (e: StoreEvent) => (e.type === "created" && e.status === "inbox" ? "Lesson proposed" : (NAME[e.type] ?? e.type));
const foundNothing = (e: StoreEvent) => e.type === "injected" && !hitsOf(e).length;

export async function renderActivity(list: HTMLElement): Promise<void> {
  try {
    const { events } = await get<{ events: StoreEvent[] }>("/api/events?limit=1500");
    if (state.tab === "activity") list.replaceChildren(...activity(events));
  } catch (e) {
    showError(e);
  }
}

function activity(events: StoreEvent[]): HTMLElement[] {
  if (!events.length)
    return [h("div", { class: "empty" }, mark(), "Nothing has happened yet. Activity shows up after your first session with an agent.")];
  const { filter, empty } = state.activity;
  const shown = events.filter((e) => (filter === "all" || eventKind(e) === filter) && (empty || !foundNothing(e))).slice(0, 300);
  const out = [filters(events.filter(foundNothing).length)];
  let day = "";
  for (const e of shown) {
    const at = new Date(str(e.ts));
    const label = at.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
    if (label !== day) out.push(h("h2", {}, at.toDateString() === new Date().toDateString() ? "Today" : label));
    day = label;
    const time = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    out.push(
      h(
        "div",
        { class: "event" },
        h("time", { datetime: e.ts, title: at.toLocaleString() }, time),
        h("span", { class: "type" }, eventName(e)),
        h("div", {}, eventDetail(e)),
      ),
    );
  }
  if (!shown.length) out.push(h("div", { class: "empty" }, "Nothing of this kind yet."));
  return out;
}

function filters(empty: number): HTMLElement {
  const set = (change: Partial<typeof state.activity>) => {
    Object.assign(state.activity, change);
    render();
  };
  const { filter, empty: showEmpty } = state.activity;
  return h(
    "div",
    { class: "filters" },
    h(
      "div",
      { class: "seg", role: "group", "aria-label": "Kind of activity" },
      FILTERS.map(([id, label]) =>
        h("button", { class: "btn", "aria-pressed": String(filter === id), onclick: () => set({ filter: id }) }, label),
      ),
    ),
    empty && (filter === "all" || filter === "given")
      ? h(
          "label",
          { class: "check" },
          h("input", { type: "checkbox", checked: showEmpty, onchange: (ev) => set({ empty: ev.currentTarget.checked }) }),
          `Show the ${empty} prompts that got no rule`,
        )
      : null,
  );
}
