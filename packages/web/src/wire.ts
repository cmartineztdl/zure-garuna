// What the API answers and the dashboard reads. Types only: the server checks its answers against
// them and the page is written against them, so neither can drift without the typecheck failing.
import type { Garuna, noteHistory, Stats, Status, StoredNote, Suggestion } from "@zure-garuna/core";

/** A note as the dashboard sees it: without where it is on disk. */
export type Note = Pick<StoredNote, "meta" | "body">;

export interface StatsAnswer {
  byStatus: Record<Status, number>;
  scopes: string[];
  errors: unknown[];
  storePath: string;
  embedding: string;
  usage: Stats;
  suggestions: Suggestion[];
  tidy: { auto: boolean; at: number | null };
}

export type Link = Awaited<ReturnType<Garuna["links"]>>[number];

/** What each waiting lesson sits next to, by note id. */
export type InboxContext = Awaited<ReturnType<Garuna["inboxContext"]>>;

export interface InboxAnswer {
  context: InboxContext;
  /** The reasons to turn a lesson down, and how each one reads. */
  reasons: Record<string, string>;
}

export interface Hit {
  id: string;
  score: number;
}

/** How one rule scores for a prompt being tried. */
export interface WhyRow {
  cos: number;
  base: number;
  bonus: number;
  shared: string[];
  total: number;
  need: number;
  pass: boolean;
  chosen: boolean;
  far: boolean;
  trigger?: string;
  blocked: boolean;
}

export type History = ReturnType<typeof noteHistory>;

export interface TidyAnswer {
  expired: number;
  lapsed: number;
  suggestions: number;
  proposals: number;
}

/** A rule that was just put into an agent's context. */
export interface Fired {
  id: string;
  agent: string;
  via: string;
}

export interface PulseAnswer {
  now: number;
  fired: Fired[];
}
