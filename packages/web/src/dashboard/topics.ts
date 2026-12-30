import type { InboxContext, Note } from "../wire";

/** Two proposals that would replace the same rule: alternatives, so one decision and not several. */
export const rival = (a: Note, b: Note) => a.meta.supersedes.some((id) => b.meta.supersedes.includes(id));

/**
 * Waiting lessons, read by topic: lessons that say nearly the same are shown together, so one
 * decision can cover them, and lessons close to one that was turned down go last.
 */
export function inboxGroups(notes: Note[], context: InboxContext): Note[][] {
  const waiting = notes.filter((n) => n.meta.status === "inbox");
  const top = new Map(waiting.map((n) => [n.meta.id, n.meta.id]));
  const find = (id: string): string => {
    const up = top.get(id)!;
    if (up === id) return id;
    const root = find(up);
    top.set(id, root);
    return root;
  };
  const join = (a: string, b: string) => top.set(find(b), find(a));

  const plain = new Set(waiting.filter((n) => !n.meta.supersedes.length).map((n) => n.meta.id));
  for (const id of plain) for (const x of context[id]?.inbox ?? []) if (plain.has(x.id)) join(id, x.id);
  for (const a of waiting) for (const b of waiting) if (a !== b && rival(a, b)) join(a.meta.id, b.meta.id);

  const groups = new Map<string, Note[]>();
  for (const n of waiting) {
    const root = find(n.meta.id);
    groups.set(root, [...(groups.get(root) ?? []), n]);
  }
  const declined = (g: Note[]) => g.every((n) => context[n.meta.id]?.rejected);
  const effort = (g: Note[]) =>
    (declined(g) ? 10 : 0) + Math.max(...g.map((n) => Math.min(n.meta.supersedes.length, 2))) + (g.length > 1 ? 0.5 : 0);
  const sure = (g: Note[]) => Math.max(...g.map((n) => n.meta.confidence));
  return [...groups.values()].sort((a, b) => effort(a) - effort(b) || sure(b) - sure(a));
}
