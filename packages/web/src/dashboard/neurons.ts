import type { Fired, Hit, Link, Note, PulseAnswer } from "../wire";
import { goTab, select } from "./actions";
import { get } from "./api";
import { camera } from "./camera";
import { decisionsDue } from "./decisions";
import { h, type Kid, sv, tip } from "./dom";
import { focusPane } from "./focus";
import { type Layout, lobePath, neuronLayout, type Region } from "./layout";
import { noRules } from "./memory";
import { activeNotes, linksOf, noteById, notesById, state, usageOf } from "./state";
import { clip, count, scopeKind, scopeLabel, seeded } from "./text";

const WEEK = 7 * 86_400_000;

/** What the picture is drawn from. */
interface Tissue {
  notes: Note[];
  layout: Layout;
  /** The links between rules on the map. */
  fibres: Link[];
  links: (id: string) => Hit[];
  sel: Note | undefined;
  /** The chosen rule and those linked to it. */
  near: Set<string>;
  found: Set<string> | null;
}

/**
 * Memory drawn as nervous tissue. A rule is a neuron: it grows with use and glows if it fired
 * this week. Regions are where rules apply. A fibre joins two rules about related things.
 */
export function renderNeurons(list: HTMLElement, force: boolean): void {
  const notes = activeNotes();
  if (!notes.length) {
    list.replaceChildren(noRules());
    return;
  }
  const known = notesById(notes);
  const links = (id: string) => linksOf(id).filter((l) => known[l.id]);
  const fibres = state.links.filter((l) => known[l.a] && known[l.b]);
  const sel = known[state.sel ?? ""];
  state.sel = sel?.meta.id ?? null;
  const found = state.hits && new Set(state.hits.map((x) => x.id));

  const drawn = JSON.stringify([
    notes.map((n) => [n.meta.id, n.meta.updated, usageOf(n.meta.id)?.total ?? 0]),
    fibres.length,
    state.sel,
    state.combine,
    found && [...found],
  ]);
  // Nothing changed: leave the picture (and its motion) alone.
  if (!force && (list.firstChild as HTMLElement | null)?.dataset?.sig === drawn) return;

  const layout = layoutOf(notes, (id) => links(id).length);
  const near = new Set(sel ? [sel.meta.id, ...links(sel.meta.id).map((l) => l.id)] : []);
  const t: Tissue = { notes, layout, fibres, links, sel, near, found };
  const svg = sv(
    "svg",
    {
      class: "tissue",
      role: "group",
      "aria-label": `${notes.length} rules as neurons in ${layout.regions.length} regions, with ${fibres.length} fibres between related rules`,
    },
    layout.regions.map((R) => lobe(R, t)),
    fibres.map((l) => fibre(l, t)),
    notes.map((n) => neuron(n, t)),
  );
  const { look, zoom } = camera(svg, layout.box);
  const wrap = h(
    "div",
    { class: "brain", "data-sig": drawn },
    h(
      "div",
      { class: "map" },
      svg,
      h("div", { class: "feed", "aria-live": "polite" }),
      h(
        "div",
        { class: "cam" },
        h("button", { class: "btn", "aria-label": "Zoom in", onclick: () => zoom(0.75) }, "+"),
        h("button", { class: "btn", "aria-label": "Zoom out", onclick: () => zoom(1.33) }, "−"),
        h("button", { class: "btn", onclick: () => look(layout.box) }, "Fit"),
      ),
    ),
    h(
      "aside",
      {},
      sel
        ? [
            h("button", { class: "linkbtn", onclick: () => select(null) }, "Back to the whole memory"),
            focusPane(sel, links(sel.meta.id), select),
          ]
        : overview(t, (R) => look([R.x - R.r - 60, R.y - R.r - 70, R.r * 2 + 120, R.r * 2 + 130])),
    ),
  );
  list.replaceChildren(wrap);
  tip(null, "");
  for (const [id, f] of Object.entries(state.firing)) if (f.until > Date.now()) fire(id, f.until);
}

let laidOut = "";
/** The regions stay where they are until a rule comes, goes or moves to another scope. */
function layoutOf(notes: Note[], linkCount: (id: string) => number): Layout {
  const sig = notes.map((n) => n.meta.id + n.meta.scope).join() + "|" + state.links.length;
  if (state.layout && laidOut === sig) return state.layout;
  laidOut = sig;
  state.camera = null;
  return (state.layout = neuronLayout(notes, linkCount));
}

function lobe(R: Region, { sel, near }: Tissue): Node {
  const away = sel && !R.members.some((n) => near.has(n.meta.id));
  return sv(
    "g",
    { class: `lobe k-${scopeKind(R.scope)}${away ? " dim" : ""}` },
    sv("path", { d: lobePath(R) }),
    sv(
      "text",
      { x: R.x, y: R.y - R.r - 8, "text-anchor": "middle" },
      scopeLabel(R.scope),
      sv("tspan", { class: "n" }, `  ${R.members.length}`),
    ),
  );
}

function fibre(l: Link, { layout, sel, found }: Tissue): Node {
  const a = layout.pos[l.a]!;
  const b = layout.pos[l.b]!;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const bend = (seeded(l.a + l.b, 11) - 0.5) * 0.5;
  const middle = `${(a.x + b.x) / 2 - dy * bend} ${(a.y + b.y) / 2 + dx * bend}`;
  const on = sel && (l.a === sel.meta.id || l.b === sel.meta.id);
  return sv(
    "g",
    { class: `fibre${on ? " on" : sel || found ? " dim" : ""}`, "data-a": l.a, "data-b": l.b },
    sv("path", { d: `M${a.x} ${a.y} Q${middle} ${b.x} ${b.y}`, "stroke-width": 0.8 + (l.score - 0.86) * 22 }),
  );
}

/** The first words of a rule, as its name on the map. */
export function shortName(body: string): string {
  const words = body.replace(/[`*#]/g, "").split(/\s+/).slice(0, 4).join(" ");
  return words.length > 26 ? words.slice(0, 25) + "…" : words;
}

function neuron(n: Note, { layout, links, sel, near, found }: Tissue): Node {
  const { id, scope } = n.meta;
  const usage = usageOf(id);
  const total = usage?.total ?? 0;
  const linked = links(id).length;
  const chosen = sel === n;
  const lit = found ? found.has(id) : sel ? near.has(id) : true;
  const fired = usage && Date.parse(usage.last) > Date.now() - WEEK;
  const r = Math.min(15, 6.5 + 2.4 * Math.sqrt(total));
  const { x, y } = layout.pos[id]!;
  const stubs = Array.from({ length: 5 }, (_, i) => {
    const t = seeded(id, 20 + i) * 6.28;
    const len = r + 4 + seeded(id, 40 + i) * 9;
    return `M${Math.cos(t) * r * 0.8} ${Math.sin(t) * r * 0.8}L${Math.cos(t) * len} ${Math.sin(t) * len}`;
  }).join("");
  const about = `${n.body}\n\n${scopeLabel(scope)} · ${total ? `given ${total}×` : "not given yet"} · ${linked ? `${linked} linked` : "no links"}`;
  const press = () => select(chosen ? null : id);
  // Each neuron drifts a little at its own pace, so the tissue looks alive.
  const drift = (salt: number) => ((seeded(id, salt) - 0.5) * 5).toFixed(1);
  const pace = `--dx:${drift(61)}px;--dy:${drift(67)}px;--t:${(5 + seeded(id, 71) * 5).toFixed(1)}s;--d:-${(seeded(id, 73) * 8).toFixed(1)}s`;
  const cls = [
    "neuron",
    `k-${scopeKind(scope)}`,
    chosen && "sel",
    !lit && "dim",
    (near.has(id) || found?.has(id)) && "named",
    fired && "fired",
  ];
  return sv(
    "g",
    {
      class: cls.filter(Boolean).join(" "),
      transform: `translate(${x} ${y})`,
      "data-id": id,
      tabindex: 0,
      role: "button",
      "aria-label": `${n.body} (${scopeLabel(scope)}, given ${total} times, ${linked} linked)`,
      "aria-pressed": String(chosen),
      onclick: () => !state.dragged && press(),
      onkeydown: (ev) => {
        if (ev.key !== "Enter" && ev.key !== " ") return;
        ev.preventDefault();
        press();
      },
      onmousemove: (ev) => tip(ev, about, true),
      onmouseleave: () => tip(null, ""),
    },
    sv(
      "g",
      { class: "float", style: pace },
      sv("circle", { class: "ring", r: r + 2 }),
      sv("circle", { class: "halo", r: r + 9 }),
      sv("path", { class: "stubs", d: stubs }),
      sv("circle", { class: "soma", r }),
      sv("circle", { class: "core", r: r * 0.38 }),
    ),
    sv("text", { y: r + 14, "text-anchor": "middle" }, shortName(n.body)),
  );
}

/** Beside the map while no rule is chosen: how to read it, and where to go. */
function overview({ notes, layout, fibres, links }: Tissue, lookAt: (R: Region) => void): Kid {
  const linked = (n: Note) => links(n.meta.id).length;
  const top = notes
    .toSorted((a, b) => linked(b) - linked(a))
    .slice(0, 5)
    .filter(linked);
  const due = decisionsDue();
  const toInbox = (ev: Event) => {
    ev.preventDefault();
    goTab("inbox");
  };
  return [
    h(
      "div",
      { class: "card" },
      h("div", { class: "body" }, `${notes.length} rules, ${fibres.length} links between them.`),
      due ? h("a", { class: "due-note", href: "/inbox", onclick: toInbox }, `${count(due, "decision")} waiting in the inbox`) : null,
      h(
        "div",
        { class: "muted", style: "margin-top:6px" },
        "Each neuron is a rule. Hover one to read it, click it to open it and light up the rules it is linked to. Scroll to zoom, drag to move.",
      ),
      h(
        "div",
        { class: "legend" },
        h("span", {}, h("i", { class: "soma-s" }), h("i", { class: "soma-l" }), "bigger: given more often"),
        h("span", {}, h("i", { class: "glow" }), "glowing: given this week"),
        h("span", {}, h("i", { class: "line" }), "fibre: two rules about related things"),
      ),
    ),
    h("h2", {}, "Where rules apply", h("small", {}, "click one to zoom there")),
    layout.regions.map((R) =>
      h(
        "button",
        { class: "region", title: `Zoom to ${scopeLabel(R.scope)}`, onclick: () => lookAt(R) },
        h("i", { class: `dot k-${scopeKind(R.scope)}` }),
        scopeLabel(R.scope),
        h("small", {}, R.members.length),
      ),
    ),
    top.length
      ? [
          h("h2", {}, "Most connected"),
          top.map((n) =>
            h(
              "button",
              { class: "rule", onclick: () => select(n.meta.id) },
              h("span", { class: "txt" }, n.body),
              h("span", { class: "meta" }, `${linked(n)} linked`),
            ),
          ),
        ]
      : null,
  ];
}

const neuronEl = (id: string) => document.querySelector(`.tissue .neuron[data-id="${CSS.escape(id)}"]`);

/** Lights a neuron until a moment. */
function fire(id: string, until: number): void {
  const el = neuronEl(id);
  if (!el) return;
  el.classList.add("firing");
  setTimeout(() => el.classList.remove("firing"), Math.max(0, until - Date.now()));
}

/** A rule was just put into an agent's context: its neuron fires, its fibres light up and the feed says so. */
function announce(f: Fired): void {
  const n = noteById(f.id);
  const feed = document.querySelector(".feed");
  if (!n || !feed || !neuronEl(f.id)) return;
  const id = CSS.escape(f.id);
  for (const g of document.querySelectorAll(`.fibre[data-a="${id}"], .fibre[data-b="${id}"]`)) {
    g.classList.add("lit");
    setTimeout(() => g.classList.remove("lit"), 2600);
  }
  const when = f.agent === "preview" ? "" : f.via === "action" ? ", before an action" : f.via === "session" ? ", session start" : "";
  const line = h("div", {}, h("b", {}, "Given just now"), ` to ${f.agent}${when}`, h("span", {}, clip(n.body, 110)));
  feed.prepend(line);
  while (feed.children.length > 3) feed.lastChild!.remove();
  setTimeout(() => line.remove(), 9000);
}

/** Watches for injections while the neurons are on screen. */
export async function pulse(): Promise<void> {
  if (document.hidden || state.tab !== "active" || state.view === "list" || !document.querySelector(".tissue")) return;
  try {
    const res = await get<PulseAnswer>(`/api/pulse?since=${state.pulseAt || ""}`);
    state.pulseAt = res.now;
    for (const f of res.fired) {
      const until = Date.now() + 4200;
      state.firing[f.id] = { ...f, until };
      fire(f.id, until);
      announce(f);
    }
  } catch {
    // Only decoration: a server that is gone shows up on the next refresh.
  }
}
