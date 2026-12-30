import type { Suggestion } from "@zure-garuna/core";
import type { Note } from "../wire";
import { state } from "./state";
import { inboxGroups } from "./topics";

/** The rules a decision from upkeep is about; null when it no longer applies. */
export function decisionParts(sg: Suggestion, notes: Note[]): { note: Note; other?: Note } | null {
  const note = notes.find((n) => n.meta.id === sg.id && n.meta.status === "active");
  if (!note) return null;
  if (sg.kind !== "conflict") return { note };
  // Conflicts recorded before `other` existed only name the second rule in their text.
  const otherId = sg.other || /same as (\w{6})/.exec(sg.detail)?.[1];
  const other = otherId ? notes.find((n) => n.meta.id.endsWith(otherId) && n.meta.status === "active") : undefined;
  return other ? { note, other } : null;
}

/** What waits for the user: lessons about the same thing count once, like the inbox shows them. */
export function decisionsDue(): number {
  if (!state.stats) return 0;
  const suggestions = state.stats.suggestions.filter((sg) => decisionParts(sg, state.notes));
  return inboxGroups(state.notes, state.inbox.context).length + suggestions.length;
}
