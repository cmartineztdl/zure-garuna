// How rules relate to each other by meaning, for the inbox, the dashboard's map and search.
import { cosine, type Embedder } from "./embed";
import type { NoteIndex } from "./index-db";
import type { Status } from "./note";
import type { Store } from "./store";

export interface RelatedDeps {
  store: Store;
  index: NoteIndex;
  embedder: Embedder;
}

/** Rule texts this close say nearly the same thing (unrelated rules sit around 0.88 with this model). */
export const RELATED = 0.92;

/**
 * What each lesson waiting in the inbox sits next to, so the inbox can be read by topic: the
 * rules in use that say nearly the same, the other waiting lessons about it, and the closest
 * lesson that was turned down, with why. Closeness is of rule text, as for duplicates.
 */
export async function inboxContext(
  deps: RelatedDeps,
  near = RELATED,
): Promise<
  Record<
    string,
    {
      active: { id: string; score: number }[];
      inbox: { id: string; score: number }[];
      rejected?: { id: string; score: number; reason?: string };
    }
  >
> {
  await deps.index.sync();
  const scopes = [...new Set(deps.store.list().notes.map((n) => n.meta.scope))];
  const waiting = deps.index.candidates(scopes, ["inbox"]);
  const out: Awaited<ReturnType<typeof inboxContext>> = {};
  for (const n of waiting) {
    const close = (statuses: Status[]) =>
      deps.index
        .nearest(n.vector, scopes, statuses)
        .filter((x) => x.note.id !== n.id && x.score >= near)
        .slice(0, 3)
        .map((x) => ({ id: x.note.id, score: Math.round(x.score * 1000) / 1000 }));
    const [turned] = close(["rejected"]);
    out[n.id] = {
      active: close(["active"]),
      inbox: close(["inbox"]),
      ...(turned ? { rejected: { ...turned, reason: deps.store.get(turned.id)?.meta.rejected_reason } } : {}),
    };
  }
  return out;
}

/**
 * How the active notes relate, for drawing memory as a map: two notes are linked when each is
 * among the other's `k` closest, or when they are closer than `strong`. Embedding scores of
 * unrelated rules sit high (around 0.88), so a plain threshold would link everything.
 */
export async function links(
  deps: RelatedDeps,
  opts: { k?: number; strong?: number; max?: number } = {},
): Promise<{ a: string; b: string; score: number }[]> {
  await deps.index.sync();
  const scopes = [...new Set(deps.store.list().notes.map((n) => n.meta.scope))];
  const notes = deps.index.candidates(scopes, ["active"]).slice(0, opts.max ?? 400);
  const k = opts.k ?? 3;
  const strong = opts.strong ?? 0.9;
  const near = notes.map((n, i) =>
    notes
      .flatMap((m, j) => (i === j ? [] : [{ j, score: cosine(n.vector, m.vector) }]))
      .sort((x, y) => y.score - x.score)
      .slice(0, k),
  );
  const out: { a: string; b: string; score: number }[] = [];
  near.forEach((list, i) => {
    for (const { j, score } of list) {
      const mutual = near[j]!.some((x) => x.j === i);
      if (
        (mutual || score >= strong) &&
        !out.some((l) => (l.a === notes[j]!.id && l.b === notes[i]!.id) || (l.a === notes[i]!.id && l.b === notes[j]!.id))
      )
        out.push({ a: notes[i]!.id, b: notes[j]!.id, score: Math.round(score * 1000) / 1000 });
    }
  });
  return out;
}

/** Semantic search across every scope (for CLI / dashboard). */
export async function search(deps: RelatedDeps, query: string, opts: { statuses?: Status[]; limit?: number } = {}) {
  await deps.index.sync();
  const [q] = await deps.embedder.embed([query], "query");
  const all = deps.store.list().notes.map((n) => n.meta.scope);
  return deps.index.nearest(q!, [...new Set(all)], opts.statuses ?? ["active", "inbox"]).slice(0, opts.limit ?? 10);
}
