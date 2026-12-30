import type { Note } from "../wire";
import { act } from "./actions";
import { post } from "./api";
import { noteCard } from "./card";
import { flat, h, type Kid, mark, where } from "./dom";
import { isRetired, noteById, state } from "./state";
import { ago, scopeKind } from "./text";

/** Everything no longer in use, in one place, each with the reason and the one action that makes sense. */
export function renderRetired(list: HTMLElement): void {
  // Replaced rules are shown under the rule that took their place, and come back together.
  const groups = new Map<Note, Note[]>();
  const loose: Note[] = [];
  for (const n of state.notes.filter(isRetired)) {
    const by = n.meta.status === "superseded" ? noteById(n.meta.superseded_by) : undefined;
    if (by?.meta.status === "active") groups.set(by, [...(groups.get(by) ?? []), n]);
    else loose.push(n);
  }
  const replacement = ([by, olds]: [Note, Note[]]) =>
    h(
      "div",
      { class: `card k-${scopeKind(by.meta.scope)}` },
      h("div", { class: "body" }, by.body),
      h(
        "div",
        { class: "reason" },
        `It replaced ${olds.length === 1 ? "this rule" : `these ${olds.length} rules`} ${ago(olds[0]!.meta.updated)}:`,
        h(
          "ul",
          {},
          olds.map((o) => h("li", {}, o.body)),
        ),
      ),
      h(
        "div",
        { class: "row" },
        where(by.meta.scope),
        h(
          "div",
          { class: "actions" },
          act("Undo", () => post(`/api/notes/${by.meta.id}/undo`), "", "Bring the replaced rules back and retire the newer one"),
        ),
      ),
    );
  const section = (title: string, hint: string, status: string): Kid => {
    const items = loose.filter((n) => n.meta.status === status);
    return items.length ? [h("h2", {}, title, h("small", {}, hint)), items.map((n) => noteCard(n))] : null;
  };
  const kids = flat([
    groups.size
      ? [
          h("h2", {}, "Replaced by a newer rule", h("small", {}, "each card shows the rule in use and, below it, what it replaced")),
          [...groups].map(replacement),
        ]
      : null,
    section("Rejected", "not used, and not learned again", "rejected"),
    section("Removed", "not used; can be learned again", "archived"),
    section("Replaced", "the rule that replaced them is no longer in use", "superseded"),
  ]);
  const nothing = "Nothing retired. Rules you remove, reject or replace are kept here, and can be brought back.";
  list.replaceChildren(...(kids.length ? kids : [h("div", { class: "empty" }, mark(), nothing)]));
}
