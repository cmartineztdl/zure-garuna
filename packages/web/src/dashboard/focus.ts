import type { Hit, Note } from "../wire";
import { act, render } from "./actions";
import { post } from "./api";
import { noteCard } from "./card";
import { h, showError, where } from "./dom";
import { noteById, state } from "./state";
import { scopeKind } from "./text";

/**
 * Two rules about the same thing, and the ways to end with one: keep either, let the model
 * draft a mix, or write it. Every button says what will happen; nothing is saved before Save.
 * `leave`: what "leave both as they are" does, when that is one of the answers.
 */
export function chooser(a: Note, b: Note, leave?: (ev: { currentTarget: HTMLButtonElement }) => unknown): HTMLElement {
  const ids = [a.meta.id, b.meta.id];
  const box = h("div", { class: "choose" });
  const busy = h("span", { class: "muted" });
  const combine = async (choice: { keep: string } | { text: string }) => {
    state.sel = (await post<Note>("/api/combine", { ids, ...choice })).meta.id;
  };
  const editor = (text: string) => {
    const ta = h("textarea", { "aria-label": "The one rule to keep" }, text);
    box.replaceChildren(
      h("div", { class: "muted" }, "This one rule replaces both. They move to Retired, where you can undo it."),
      ta,
      h(
        "div",
        { class: "actions" },
        act("Save as the one rule", () => combine({ text: ta.value }), "primary"),
        h("button", { class: "btn", onclick: () => render(true) }, "Cancel"),
      ),
    );
    ta.focus();
  };
  const keep = (n: Note, i: 1 | 2) => {
    const btn = act("", () => combine({ keep: n.meta.id }));
    btn.className = "opt";
    btn.append(
      h("b", {}, `Keep rule ${i}`),
      h("span", {}, n.body),
      h("small", {}, `Rule ${i === 1 ? 2 : 1} is removed (it stays in Retired).`),
    );
    return btn;
  };
  const propose = async (ev: { currentTarget: HTMLButtonElement }) => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    btn.classList.add("loading");
    busy.className = "spin";
    busy.textContent = "Writing a draft… this takes about 10 seconds.";
    state.busy = true;
    try {
      editor((await post<{ text: string }>("/api/combine/propose", { ids })).text || a.body);
    } catch (e) {
      showError(e);
      busy.textContent = "";
      busy.className = "muted";
      btn.disabled = false;
      btn.classList.remove("loading");
    } finally {
      state.busy = false;
    }
  };
  const giveUp = () => {
    state.combine = null;
    render(true);
  };
  box.append(
    keep(a, 1),
    keep(b, 2),
    h(
      "button",
      { class: "opt", onclick: propose },
      h("b", {}, "Propose one rule mixing both"),
      h("small", {}, "A draft you can edit before saving. Nothing changes until you save."),
    ),
    h("button", { class: "opt", onclick: () => editor(a.body) }, h("b", {}, "Write it myself"), h("small", {}, "Starts from rule 1.")),
    leave
      ? h(
          "button",
          { class: "opt", onclick: leave },
          h("b", {}, "Leave both as they are"),
          h("small", {}, "Don't ask about this pair again."),
        )
      : h("button", { class: "opt", onclick: giveUp }, h("b", {}, "Cancel")),
    busy,
  );
  return box;
}

const closeness = (score: number) => (score >= 0.92 ? "very close" : score >= 0.9 ? "close" : "related");

/** The chosen rule with the rules linked to it; clicking a linked rule moves there. Shared by both memory views. */
export function focusPane(sel: Note, linked: Hit[], go: (id: string) => void): HTMLElement {
  const leaf = ({ id, score }: Hit) => {
    const o = noteById(id);
    if (!o) return null;
    if (state.combine === id)
      return h(
        "div",
        { class: "card leaf" },
        h("div", { class: "proposal" }, "End with one rule", h("small", {}, "rule 1 is the one above, rule 2 is this one")),
        chooser(sel, o),
      );
    const makeOne = () => {
      state.combine = id;
      render();
    };
    return h(
      "div",
      { class: `card leaf k-${scopeKind(o.meta.scope)}` },
      h(
        "div",
        {
          class: "body click",
          role: "link",
          tabindex: 0,
          onclick: () => go(id),
          onkeydown: (ev) => ev.key === "Enter" && go(id),
        },
        o.body,
      ),
      h(
        "div",
        { class: "row" },
        where(o.meta.scope),
        h("span", { title: `similarity ${score}` }, closeness(score)),
        h(
          "div",
          { class: "actions" },
          h(
            "button",
            { class: "btn", title: "Keep one of the two, or replace both with one rule", onclick: makeOne },
            "Make these one rule",
          ),
        ),
      ),
    );
  };
  return h(
    "div",
    { class: "focus" },
    noteCard(sel),
    linked.length
      ? [h("h2", {}, "Linked to this rule", h("small", {}, "click one to go there")), h("div", { class: "tree" }, linked.map(leaf))]
      : h("p", { class: "muted" }, "No other rule is close to this one."),
  );
}
