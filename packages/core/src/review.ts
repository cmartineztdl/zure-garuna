// What the user decides about a rule: keep it, turn it down, change it, make one of several, or
// take that back. Only the store is touched; the engine brings the index up to date afterwards.
import { activate } from "./learn";
import { REJECT_REASONS, type RejectReason } from "./note";
import type { Store, StoredNote } from "./store";
import { clearSuggestions } from "./tidy";

export interface NoteEdit {
  body?: string;
  scope?: string;
  tags?: string[];
  when?: string;
  examples?: string[];
  not?: string[];
  triggers?: string[];
}

/** inbox → active, applying any supersede the note proposed. */
export function approve(store: Store, id: string): StoredNote {
  activate(store, id);
  return store.get(id)!;
}

export function approveTogether(store: Store, ids: string[]): StoredNote[] {
  const notes = [...new Set(ids)].map((id) => store.get(id) ?? fail(`note not found: ${id}`));
  if (notes.some((n) => n.meta.status !== "inbox")) throw new Error("only lessons waiting in the inbox can be approved");
  for (const n of notes)
    activate(
      store,
      n.meta.id,
      undefined,
      notes.map((x) => x.meta.id),
    );
  return notes.map((n) => store.get(n.meta.id)!);
}

/**
 * Turns a lesson down for good. `reason` says why (REJECT_REASONS): it is kept on the note and
 * shown to the extractor, so the same kind of lesson stops being proposed.
 */
export function reject(store: Store, id: string, reason?: string): StoredNote {
  if (reason !== undefined && !(REJECT_REASONS as readonly string[]).includes(reason))
    throw new Error(`unknown reason "${reason}": use ${REJECT_REASONS.join(", ")}`);
  if (!store.get(id)) throw new Error(`note not found: ${id}`);
  if (reason) store.update(id, (d) => void (d.meta.rejected_reason = reason as RejectReason));
  const n = store.setStatus(id, "rejected", reason ? { why: reason } : {});
  return n;
}

/**
 * Changes a note by hand: its text, where it applies, its tags, and what it is matched with.
 * An empty `when`, or an empty list, removes that field. Logged with the fields that changed,
 * so an edit made before approving counts as a correction of the proposal.
 */
export function edit(store: Store, id: string, change: NoteEdit, via = "manual"): StoredNote {
  const cur = store.get(id);
  if (!cur) throw new Error(`note not found: ${id}`);
  const list = (xs: string[]) => [...new Set(xs.map((x) => String(x).trim()).filter(Boolean))].slice(0, 12);
  const changed: string[] = [];
  store.update(id, (n) => {
    const set = <K extends "scope" | "tags" | "when" | "examples" | "not" | "triggers">(k: K, v: unknown) => {
      if (JSON.stringify(n.meta[k] ?? null) === JSON.stringify(v ?? null)) return;
      if (v === undefined) delete n.meta[k];
      else (n.meta as Record<string, unknown>)[k] = v;
      changed.push(k);
    };
    if (typeof change.body === "string" && change.body.trim() && change.body.trim() !== n.body) {
      n.body = change.body.trim();
      delete n.meta.translations;
      changed.push("body");
    }
    if (typeof change.scope === "string") set("scope", change.scope);
    if (change.tags)
      set(
        "tags",
        list(change.tags).map((t) => t.toLowerCase()),
      );
    if (typeof change.when === "string") set("when", change.when.trim().slice(0, 300) || undefined);
    for (const k of ["examples", "not", "triggers"] as const) if (change[k]) set(k, list(change[k]!).length ? list(change[k]!) : undefined);
  });
  if (changed.length) store.log({ type: "edited", id, via, changed, ...(cur.meta.status === "inbox" ? { inbox: true } : {}) });
  return store.get(id)!;
}

/**
 * Ends with one rule where there were several about the same thing: either one of them is
 * kept and the others are put away (`keep`), or a new rule (`text`) replaces them all.
 */
export function combine(store: Store, ids: string[], choice: { keep: string } | { text: string; scope?: string }): StoredNote {
  const notes = [...new Set(ids)].map((id) => store.get(id) ?? fail(`note not found: ${id}`));
  if (notes.length < 2) throw new Error("two or more notes are needed");
  let result: StoredNote;
  if ("keep" in choice) {
    result = notes.find((n) => n.meta.id === choice.keep) ?? fail("the note to keep is not one of them");
    for (const n of notes)
      if (n.meta.id !== choice.keep) store.setStatus(n.meta.id, "archived", { reason: "another rule covers it", by: choice.keep });
  } else {
    const text = choice.text.trim();
    if (text.length < 3) throw new Error("the rule is empty");
    const first = notes[0]!;
    result = store.create({
      body: text,
      scope: choice.scope ?? (notes.every((n) => n.meta.scope === first.meta.scope) ? first.meta.scope : "global"),
      tags: [...new Set(notes.flatMap((n) => n.meta.tags))].slice(0, 6),
      confidence: 1,
      source: { agent: "dashboard", date: new Date().toISOString().slice(0, 10) },
    });
    const examples = [...new Set(notes.flatMap((n) => n.meta.examples ?? []))].slice(0, 6);
    const triggers = [...new Set(notes.flatMap((n) => n.meta.triggers ?? []))].slice(0, 12);
    if (examples.length || triggers.length)
      store.update(result.meta.id, (d) => {
        if (examples.length) d.meta.examples = examples;
        if (triggers.length) d.meta.triggers = triggers;
      });
    store.supersede(
      result.meta.id,
      notes.map((n) => n.meta.id),
    );
  }
  clearSuggestions(
    store,
    notes.map((n) => n.meta.id),
  );
  return store.get(result.meta.id)!;
}

/**
 * Takes back a replacement (a merge, a rewording, a newer rule that superseded older ones):
 * the notes it replaced become active again and the replacement is archived. Restoring one
 * replaced note on its own would leave it active next to the rule that already contains it.
 */
export function undoReplace(store: Store, id: string): { restored: string[] } {
  const n = store.get(id);
  if (!n) throw new Error(`note not found: ${id}`);
  const restored = n.meta.supersedes.filter((old) => {
    const o = store.get(old);
    return o?.meta.status === "superseded" && o.meta.superseded_by === id;
  });
  if (!restored.length) throw new Error("this note replaced nothing that can be brought back");
  for (const old of restored) {
    store.update(old, (o) => {
      o.meta.status = "active";
      o.meta.superseded_by = null;
    });
    store.log({ type: "status", id: old, status: "active", reason: "replacement undone" });
  }
  store.update(id, (x) => void (x.meta.supersedes = x.meta.supersedes.filter((s) => !restored.includes(s))));
  store.setStatus(id, "archived", { reason: "replacement undone" });
  return { restored };
}

function fail(message: string): never {
  throw new Error(message);
}
