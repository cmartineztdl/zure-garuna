// Draws what the state says.
import { goTab, render } from "./actions";
import { renderActivity } from "./activity";
import { noteCard } from "./card";
import { decisionsDue } from "./decisions";
import { byId, h, mark } from "./dom";
import { inboxUnits, reviewBar, tidyBar } from "./inbox";
import { renderMemory } from "./memory";
import { renderNeurons } from "./neurons";
import { renderRetired } from "./retired";
import { noteById, RETIRED, state, TABS, type Tab } from "./state";
import { count } from "./text";
import { renderUsage } from "./usage";

export function draw(force?: boolean): void {
  drawNav();
  const list = byId("list");
  const memory = state.tab === "active";
  const searchable = memory || state.tab === "inbox";
  document.querySelector("main")!.classList.toggle("wide", memory);
  document.querySelector<HTMLElement>(".toolbar")!.hidden = !searchable;
  byId("sort").hidden = !memory || state.view !== "list" || !!state.hits;
  byId("view").hidden = !memory;
  for (const b of document.querySelectorAll<HTMLElement>("#view button"))
    b.setAttribute("aria-pressed", String(b.dataset.view === state.view));

  if (state.tab === "activity") renderActivity(list);
  else if (state.tab === "usage") renderUsage(list);
  else if (state.tab === "retired") renderRetired(list);
  else if (state.tab === "inbox") list.replaceChildren(...(state.hits ? found() : inbox()));
  else if (state.view === "list" || state.hits?.length === 0) renderMemory(list);
  else renderNeurons(list, force === true);
}

function drawNav(): void {
  const due = decisionsDue();
  const by = state.stats?.byStatus;
  document.title = due ? `(${due}) Zure Garuna` : "Zure Garuna";
  const counter = (tab: Tab) => {
    if (tab === "inbox")
      return h(
        "span",
        { class: `count${due ? " due" : ""}`, title: due ? `${count(due, "decision")} waiting for you` : "Nothing to decide" },
        due,
      );
    if (tab === "active") return h("span", { class: "count" }, by?.active ?? 0);
    if (tab === "retired")
      return h(
        "span",
        { class: "count" },
        RETIRED.reduce((sum, s) => sum + (by?.[s] ?? 0), 0),
      );
    return null;
  };
  const link = ([tab, label]: [Tab, string]) => {
    const go = (ev: MouseEvent) => {
      // Opening it in another tab or window is the browser's business.
      if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button) return;
      ev.preventDefault();
      goTab(tab);
    };
    const href = tab === "active" ? "/" : "/" + tab;
    return h("a", { href, "aria-current": state.tab === tab ? "page" : null, onclick: go }, label, counter(tab));
  };
  byId("nav").replaceChildren(...TABS.map(link));
}

const empty = (text: string) => h("div", { class: "empty" }, mark(), text);

function found(): HTMLElement[] {
  const cards = (state.hits ?? []).flatMap((x) => {
    const n = noteById(x.id);
    return n ? [noteCard(n, x.score)] : [];
  });
  return cards.length ? cards : [empty("No rule matches that search. Try other words: the search goes by meaning.")];
}

function inbox(): HTMLElement[] {
  const units = state.stats ? inboxUnits() : [];
  const single = state.one && units.length > 1;
  state.at = Math.max(0, Math.min(state.at, units.length - 1));
  state.units = units.length;
  document.body.classList.toggle("onebyone", single);
  if (!units.length)
    return [tidyBar(), empty("Nothing to decide. New lessons and proposals about your rules show up here after your sessions.")];
  if (single) return [tidyBar(), reviewBar(units.length), units[state.at]!];
  return [tidyBar(), ...(units.length > 1 ? [reviewBar(0)] : []), ...units];
}

/** From anywhere to the map, as it is on the first visit. */
export function goHome(): void {
  Object.assign(state, { tab: "active", view: "neurons", sel: null, hits: null, camera: null });
  byId<HTMLInputElement>("q").value = "";
  render();
}
