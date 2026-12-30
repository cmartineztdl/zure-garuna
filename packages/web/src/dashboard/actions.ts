// What buttons do: change something on the server or in the state, and draw again.
import type { InboxAnswer, Link, Note, StatsAnswer } from "../wire";
import { get, post } from "./api";
import { byId, flat, h, type Kid, showError } from "./dom";
import { syncUrl } from "./route";
import { activeNotes, state, type Tab } from "./state";
import { scopeChoice } from "./text";

let draw: (force?: boolean) => void = () => undefined;
/** The page says how it is drawn; the views it draws come here to ask for it again. */
export const onDraw = (fn: typeof draw) => {
  draw = fn;
};

export function render(force?: boolean): void {
  draw(force);
  if (state.stats) syncUrl();
}

const stamp = (notes: Note[]) => notes.map((n) => n.meta.id + n.meta.updated).join();
/** Something half written or half decided is on the page. */
export const isEditing = () => !!document.querySelector(".editor, .when[open], .hold");

export async function refresh(): Promise<void> {
  try {
    const [stats, { notes }] = await Promise.all([get<StatsAnswer>(`/api/stats?days=${state.days}`), get<{ notes: Note[] }>("/api/notes")]);
    state.stats = stats;
    state.notes = notes;
    showInfo(stats);
    // Links between notes only change when the set of active notes does.
    const active = stamp(activeNotes());
    if (active !== state.linksFor) {
      state.links = (await get<{ links: Link[] }>("/api/links")).links;
      state.linksFor = active;
    }
    // What each waiting lesson sits next to; it changes with any note, and only the inbox reads it.
    // Not waited for: the first answer embeds every note, and the page must not sit blank meanwhile.
    const all = stamp(notes);
    if (all !== state.inboxFor) {
      state.inboxFor = all;
      get<InboxAnswer>("/api/inbox")
        .then((inbox) => {
          state.inbox = inbox;
          if (state.tab !== "active" && !state.busy && !isEditing()) render();
        })
        .catch(showError);
    }
    showError(null);
    render();
  } catch (e) {
    showError(e);
  }
}

/** What the header's "i" and the form to add a rule offer. */
function showInfo(stats: StatsAnswer): void {
  const info: Kid = [
    h("dt", {}, "Memory folder"),
    h("dd", {}, stats.storePath),
    h("dt", {}, "Matching model (runs on this machine)"),
    h("dd", {}, stats.embedding),
    stats.errors.length ? [h("dt", {}, "Problems"), h("dd", {}, `${stats.errors.length} unreadable note(s)`)] : null,
  ];
  byId("info").replaceChildren(...flat(info));
  const pick = byId<HTMLSelectElement>("addScope");
  const kept = pick.value;
  pick.replaceChildren(...[...new Set(["global", ...stats.scopes])].map((sc) => h("option", { value: sc }, scopeChoice(sc))));
  pick.value = kept;
}

type Pressed = { currentTarget: HTMLButtonElement };

/** Runs what a button started, with the button marked as working and switched off until it ends. */
export const runThen = (fn: () => unknown) => async (ev: Pressed) => {
  const btn = ev.currentTarget;
  btn.classList.add("loading");
  btn.disabled = true;
  btn.setAttribute("aria-busy", "true");
  try {
    await fn();
    await refresh();
  } catch (e) {
    showError(e);
  } finally {
    btn.classList.remove("loading");
    btn.disabled = false;
    btn.removeAttribute("aria-busy");
  }
};

/** A button that does something on the server and brings the page up to date. */
export const act = (label: string, fn: () => unknown, cls = "", title?: string) =>
  h("button", { class: `btn ${cls}`.trim(), title, onclick: runThen(fn) }, label);

export const cancel = () => h("button", { class: "btn", onclick: () => render(true) }, "Cancel");

export function goTab(tab: Tab): void {
  state.tab = tab;
  state.hits = null;
  byId<HTMLInputElement>("q").value = "";
  render();
}

export function select(id: string | null): void {
  state.sel = id;
  state.combine = null;
  render();
}

interface Draft {
  ids: string[];
  /** What to start from when the model gives nothing. */
  fallback: string;
  waiting: string;
  /** What saving does, in words. */
  says: string;
  save: string;
  scope?: string;
}

/** A button's work: the model drafts one rule from several, shown below it to edit. Nothing changes until it is saved. */
export const draftOne = (box: () => Element | null, d: Draft) => async (ev: Pressed) => {
  const btn = ev.currentTarget;
  const at = box() ?? btn.parentElement!;
  const wait = h("span", { class: "spin", role: "status" }, d.waiting);
  btn.disabled = true;
  btn.classList.add("loading");
  state.busy = true;
  at.append(wait);
  try {
    const { text } = await post<{ text: string }>("/api/combine/propose", { ids: d.ids });
    const ta = h("textarea", { "aria-label": "The one rule to keep" }, text || d.fallback);
    const save = act(d.save, () => post("/api/combine", { ids: d.ids, text: ta.value, scope: d.scope }), "primary");
    at.append(h("div", { class: "choose hold" }, h("div", { class: "muted" }, d.says), ta, h("div", { class: "actions" }, save, cancel())));
    ta.focus();
  } catch (e) {
    showError(e);
    btn.disabled = false;
  } finally {
    state.busy = false;
    wait.remove();
    btn.classList.remove("loading");
  }
};
