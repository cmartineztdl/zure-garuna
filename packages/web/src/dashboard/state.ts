// What the page is showing. The views read it; actions and events change it and draw again.
import type { Fired, Hit, InboxAnswer, Link, Note, StatsAnswer } from "../wire";
import type { Layout } from "./layout";

export type Tab = "active" | "inbox" | "usage" | "retired" | "activity";

export const TABS: [Tab, string][] = [
  ["active", "Memory"],
  ["inbox", "Inbox"],
  ["usage", "Usage"],
  ["retired", "Retired"],
  ["activity", "Activity"],
];

// "Retired" is everything that is no longer used, whatever the reason (replaced, rejected, put away).
export const RETIRED = ["superseded", "rejected", "archived"] as const;
export const isRetired = (n: Note) => (RETIRED as readonly string[]).includes(n.meta.status);

/** x, y, width and height of what the map shows. */
export type Box = [number, number, number, number];

export const state = {
  tab: "active" as Tab,
  notes: [] as Note[],
  stats: null as StatsAnswer | null,
  /** What a search found; null when there is none. */
  hits: null as Hit[] | null,
  /** The period of the Usage tab. */
  days: 30,
  sort: "new",
  /** Which histories and panels are open, so drawing again keeps them so. */
  open: {} as Record<string, boolean>,
  links: [] as Link[],
  /** The notes `links` and `inbox` were asked for. */
  linksFor: "",
  inboxFor: "",
  inbox: { context: {}, reasons: {} } as InboxAnswer,
  /** The rule in focus, and the linked rule being made one with it. */
  sel: null as string | null,
  combine: null as string | null,
  view: "neurons" as "neurons" | "list",
  /** The map: where everything is, the camera, and the neurons lit now. */
  layout: null as Layout | null,
  camera: null as Box | null,
  dragged: false,
  firing: {} as Record<string, Fired & { until: number }>,
  pulseAt: 0,
  /** Reviewing the inbox one by one, at which decision, of how many. */
  one: localStorage.getItem("garuna.inbox") !== "all",
  at: 0,
  units: 0,
  /** A request that will fill part of the page is running: the page must not redraw under it. */
  busy: false,
  tidyMsg: "",
  activity: { filter: "all", empty: false },
  /** The Usage tables shown whole. */
  allRules: false,
  allBroken: false,
  allSessions: false,
};

export const noteById = (id: string | null | undefined) => state.notes.find((n) => n.meta.id === id);
export const notesById = (notes: Note[]): Record<string, Note> => Object.fromEntries(notes.map((n) => [n.meta.id, n]));
export const activeNotes = () => state.notes.filter((n) => n.meta.status === "active");
export const usageOf = (id: string) => state.stats?.usage.perNote[id];
export const reasonText = (reason: string) => state.inbox.reasons[reason] || reason;

/** The rules linked to one, closest first. */
export const linksOf = (id: string): Hit[] =>
  state.links
    .filter((l) => l.a === id || l.b === id)
    .map((l) => ({ id: l.a === id ? l.b : l.a, score: l.score }))
    .sort((x, y) => y.score - x.score);
