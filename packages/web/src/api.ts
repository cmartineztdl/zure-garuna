import { existsSync, readFileSync } from "node:fs";
import {
  computeStats,
  dismissSuggestion,
  type Garuna,
  noteHistory,
  REJECT_REASON_TEXT,
  REJECT_REASONS,
  readSuggestions,
  STATUSES,
  type StoredNote,
  SUGGESTION_KINDS,
} from "@zure-garuna/core";
import { z } from "zod";
import { err, json, Router } from "./router";
import type { Hit, InboxAnswer, Link, Note, PulseAnswer, StatsAnswer, TidyAnswer, WhyRow } from "./wire";

const text = z.string().trim().min(1);
const texts = z.array(z.string());
const ids = z.array(z.string()).min(2);

/** Who is asking, sent by the hooks. Lenient: an odd session id must not cost the user their rules. */
const caller = {
  cwd: z.string(),
  agent: z.string().catch("unknown"),
  session: z.string().optional().catch(undefined),
};

const Inject = z.object({ ...caller, prompt: z.string(), dedupe: z.boolean().catch(false) });
const Action = z.object({ ...caller, tool: z.string(), input: z.unknown() });
const NewNote = z.object({ body: text, scope: text.default("global"), tags: texts.default([]) });
const EditNote = z.object({
  body: z.string().optional(),
  scope: z.string().optional(),
  tags: texts.optional(),
  when: z.string().optional(),
  examples: texts.optional(),
  not: texts.optional(),
  triggers: texts.optional(),
  status: z.enum(STATUSES).optional(),
});
const Combine = z.union([z.object({ ids, keep: z.string() }), z.object({ ids, text: z.string(), scope: z.string().optional() })], {
  error: "ids and keep or text required",
});
const few = texts.transform((v) => v.slice(0, 12)).optional();
/** `draft`: what the rule would be matched with, tried before it is saved. */
const Why = z.object({
  prompt: text,
  id: z.string(),
  draft: z.object({ when: z.string().optional(), examples: few, not: few, triggers: few }).default({}),
});

/** A note as the dashboard sees it: without where it is on disk. */
function view(n: StoredNote): Note {
  const { path: _p, mtimeMs: _m, hash: _h, ...rest } = n;
  return rest;
}

function readEvents(path: string, limit: number): unknown[] {
  if (!existsSync(path)) return [];
  const lines = readFileSync(path, "utf8").trimEnd().split("\n");
  return lines
    .slice(-limit)
    .reverse()
    .flatMap((l) => {
      try {
        return [JSON.parse(l)];
      } catch {
        return [];
      }
    });
}

/** Everything under /api/ that needs the token. */
export function apiRoutes(g: Garuna, onShutdown?: () => void): Router {
  const r = new Router();

  // Asked by the hooks and by newer installs.
  r.post("/api/inject", Inject, async ({ body }) => ({ block: await g.inject(body) }));
  r.post("/api/action", Action, ({ body }) => g.injectAction(body));
  r.post("/api/session/reset", z.object({ session: z.string() }), ({ body }) => {
    g.resetSession(body.session);
    return { ok: true };
  });
  // A newer install asks the server it replaces to go (see ensureServer in core).
  r.post("/api/shutdown", () => {
    if (!onShutdown) return err(404, "not found");
    onShutdown();
    return { ok: true };
  });

  // Notes.
  r.get("/api/notes", ({ query }) => {
    const status = query.get("status");
    const notes = g.store.list().notes.filter((n) => !status || n.meta.status === status);
    return { notes: notes.reverse().map(view) };
  });
  r.post("/api/notes", NewNote, ({ body }) =>
    json(view(g.store.create({ ...body, source: { agent: "dashboard", date: new Date().toISOString().slice(0, 10) } })), 201),
  );
  r.get("/api/notes/:id", ({ id }) => {
    const n = g.store.get(id);
    return n ? view(n) : err(404, "not found");
  });
  r.patch("/api/notes/:id", EditNote, async ({ id, body: { status, ...change } }) => {
    if (!g.store.get(id)) return err(404, "not found");
    await g.edit(id, change, "dashboard");
    if (status) g.store.setStatus(id, status, { via: "dashboard" });
    return view(g.store.get(id)!);
  });
  r.get("/api/notes/:id/usage", ({ id }) => ({ history: noteHistory(g.store, id) }));
  r.post("/api/notes/:id/approve", async ({ id }) => view(await g.approve(id)));
  r.post("/api/notes/:id/reject", z.object({ reason: z.enum(REJECT_REASONS).optional() }), async ({ id, body }) =>
    view(await g.reject(id, body.reason)),
  );
  r.post("/api/notes/:id/undo", ({ id }) => g.undoReplace(id));

  // Several notes at once.
  r.post("/api/approve-together", z.object({ ids }), async ({ body }) => (await g.approveTogether(body.ids)).map(view));
  r.post("/api/combine/propose", z.object({ ids }), async ({ body }) => ({ text: await g.proposeCombined(body.ids) }));
  r.post("/api/combine", Combine, async ({ body: { ids, ...choice } }) => view(await g.combine(ids, choice)));

  // Finding and explaining.
  r.post("/api/search", z.object({ query: z.string() }), async ({ body }) => {
    const hits = await g.search(body.query, { statuses: ["active", "inbox"], limit: 20 });
    return { hits: hits.map((h) => ({ id: h.note.id, score: h.score })) } satisfies { hits: Hit[] };
  });
  // How one rule scores for a prompt: the dashboard's "try a prompt". Nothing is logged.
  r.post("/api/why", Why, async ({ body }) => {
    const note = g.store.get(body.id);
    if (!note) return err(404, "not found");
    const draft = Object.fromEntries(Object.entries(body.draft).filter(([, v]) => v !== undefined));
    const row = await g.explainNote(body.prompt, note.meta.id, draft);
    return {
      row: row && {
        cos: row.cos,
        base: row.base,
        bonus: row.bonus,
        shared: row.shared,
        total: row.z,
        need: row.need,
        pass: row.pass,
        chosen: row.chosen,
        far: row.cos < g.config.retrieval.minScore,
        trigger: row.trigger,
        blocked: row.blocked === true,
      },
    } satisfies { row: WhyRow | null };
  });
  r.get("/api/links", async () => ({ links: await g.links() }) satisfies { links: Link[] });
  r.get("/api/inbox", async () => ({ context: await g.inboxContext(), reasons: REJECT_REASON_TEXT }) satisfies InboxAnswer);

  // Upkeep.
  r.post("/api/tidy", async () => {
    const res = await g.tidy({ curate: true });
    return {
      expired: res.expired.length,
      lapsed: res.lapsed.length,
      suggestions: res.suggestions.length,
      proposals: res.proposals.filter((p) => p.id).length,
    } satisfies TidyAnswer;
  });
  r.post("/api/suggestions/dismiss", z.object({ id: z.string(), kind: z.enum(SUGGESTION_KINDS) }), ({ body }) => {
    dismissSuggestion(g.store, body.id, body.kind);
    return { ok: true };
  });

  // What happened.
  r.get("/api/events", ({ query }) => ({ events: readEvents(g.store.eventsPath, Math.min(Number(query.get("limit") ?? 200), 2000)) }));
  // What was just put into an agent's context, for the dashboard to light up as it happens.
  // The log is shared by every garuna process, so cold hooks and other agents show too.
  r.get("/api/pulse", ({ query }) => {
    const since = Number(query.get("since")) || Date.now();
    const fired = g.store
      .events(since)
      .filter((e) => e.type === "injected" && Date.parse(String(e.ts)) > since && Array.isArray(e.hits))
      .flatMap((e) =>
        (e.hits as { id: string }[]).map((hit) => ({ id: hit.id, agent: String(e.agent ?? ""), via: String(e.via ?? "prompt") })),
      );
    return { now: Date.now(), fired } satisfies PulseAnswer;
  });
  r.get("/api/stats", ({ query }) => {
    const { notes, errors } = g.store.list();
    return {
      byStatus: Object.fromEntries(STATUSES.map((s) => [s, notes.filter((n) => n.meta.status === s).length])) as StatsAnswer["byStatus"],
      scopes: [...new Set(notes.map((n) => n.meta.scope))].sort(),
      errors,
      storePath: g.config.storePath,
      embedding: g.embedder.modelId,
      usage: computeStats(g.store, Number(query.get("days") ?? 30), Date.now(), g.config.costs),
      suggestions: readSuggestions(g.store),
      tidy: { auto: g.config.tidy.auto, at: g.store.getState<{ at: number }>("tidy-mark")?.at ?? null },
    } satisfies StatsAnswer;
  });
  return r;
}
