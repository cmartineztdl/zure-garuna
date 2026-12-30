import type { Hit, Note } from "../wire";
import { select } from "./actions";
import { h, mark } from "./dom";
import { focusPane } from "./focus";
import { activeNotes, linksOf, notesById, state, usageOf } from "./state";
import { scopeKind, scopeLabel } from "./text";

export const noRules = () =>
  h(
    "div",
    { class: "empty" },
    mark(),
    "No rules in use yet. Correct your agent during a session and the lesson will show up in the inbox, or write one with Add rule.",
  );

/** The rules in use, what a search left of them, in the chosen order. */
export function sortedRules(notes: Note[], hits: Hit[] | null, sort: string): Note[] {
  const known = notesById(notes);
  if (hits) return hits.flatMap((x) => known[x.id] ?? []);
  const total = (n: Note) => usageOf(n.meta.id)?.total ?? 0;
  const linked = (n: Note) => linksOf(n.meta.id).filter((l) => known[l.id]).length;
  if (sort === "most") return notes.toSorted((a, b) => total(b) - total(a));
  if (sort === "least") return notes.toSorted((a, b) => total(a) - total(b));
  if (sort === "linked") return notes.toSorted((a, b) => linked(b) - linked(a));
  return notes;
}

/** Memory as a readable list: every rule on the left, grouped by where it applies; the chosen rule on the right. */
export function renderMemory(list: HTMLElement): void {
  const notes = activeNotes();
  if (!notes.length) {
    list.replaceChildren(noRules());
    return;
  }
  const known = notesById(notes);
  const links = (id: string) => linksOf(id).filter((l) => known[l.id]);
  const shown = sortedRules(notes, state.hits, state.sort);
  const sel = shown.find((n) => n.meta.id === state.sel) ?? shown[0];
  state.sel = sel?.meta.id ?? null;

  const row = (n: Note) => {
    const { id, kind } = n.meta;
    const linked = links(id).length;
    const given = usageOf(id)?.total;
    return h(
      "button",
      { class: "rule" + (state.sel === id ? " sel" : ""), "aria-current": String(state.sel === id), onclick: () => select(id) },
      h("span", { class: "txt" }, n.body),
      h(
        "span",
        { class: "meta" },
        linked ? `${linked} linked` : "no links",
        ", ",
        given ? `given ${given}×` : "not given yet",
        kind === "discovery" ? " · found by the agent" : "",
      ),
    );
  };
  const scopes = [...new Set(shown.map((n) => n.meta.scope))].sort((a, b) =>
    a === "global" ? -1 : b === "global" ? 1 : a.localeCompare(b),
  );
  const group = (sc: string) => {
    const rules = shown.filter((n) => n.meta.scope === sc);
    return [
      h("h3", { title: sc }, h("i", { class: `dot k-${scopeKind(sc)}` }), scopeLabel(sc), h("small", {}, rules.length)),
      rules.map(row),
    ];
  };
  const left = h("div", { class: "rules" }, state.hits ? [h("h3", {}, `${shown.length} matching`), shown.map(row)] : scopes.map(group));
  list.replaceChildren(h("div", { class: "memory" }, left, sel ? focusPane(sel, links(sel.meta.id), select) : h("div")));
  left.querySelector(".rule.sel")?.scrollIntoView({ block: "nearest" });
}
