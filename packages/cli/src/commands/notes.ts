import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { Garuna, STATUSES, type Status } from "@zure-garuna/core";
import { type Call, fail, fmtNote, normaliseScope, out, resolveId } from "../io";

export async function list({ cmd, o }: Call): Promise<void> {
  const g = Garuna.open({ llm: null });
  const status = cmd === "inbox" ? "inbox" : o.status;
  if (status && !STATUSES.includes(status as Status)) fail(`unknown status ${status}`);
  const notes = g.store
    .list()
    .notes.filter(
      (n) => (status ? n.meta.status === status : ["active", "inbox"].includes(n.meta.status)) && (!o.scope || n.meta.scope === o.scope),
    );
  if (o.json)
    return out(
      JSON.stringify(
        notes.map(({ meta, body }) => ({ meta, body })),
        null,
        2,
      ),
    );
  if (!notes.length) return out(cmd === "inbox" ? "Inbox is empty." : "No notes.");
  for (const n of notes) out(fmtNote(n));
}

export async function show({ pos }: Call): Promise<void> {
  const g = Garuna.open({ llm: null });
  const n = g.store.get(resolveId(g, pos[0] ?? fail("usage: garuna show <id>")));
  return out(readFileSync(n!.path, "utf8").trimEnd() + `\n\n# ${n!.path}`);
}

export async function search({ pos, o }: Call): Promise<void> {
  const query = pos.join(" ").trim() || fail("usage: garuna search <query>");
  const g = Garuna.open({ llm: null });
  const hits = await g.search(query, { statuses: o.all ? [...STATUSES] : ["active", "inbox"], limit: 10 });
  if (!hits.length) return out("No matches.");
  for (const h of hits) out(fmtNote(g.store.get(h.note.id)!, h.score));
  g.close();
}

export async function add({ cwd, pos, o }: Call): Promise<void> {
  const body = pos.join(" ").trim() || fail('usage: garuna add "<rule>" [--scope ...]');
  const g = Garuna.open({ llm: null });
  const n = g.store.create({
    body,
    scope: normaliseScope(o.scope ?? "global", cwd),
    tags: o.tags
      ? o.tags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
      : [],
    source: { agent: process.env.CLAUDECODE ? "claude-code" : "manual", date: new Date().toISOString().slice(0, 10) },
  });
  await g.index.sync();
  return out(`added ${n.meta.id} (${n.meta.scope})`);
}

/** approve, reject, archive and restore. */
export async function setStatus({ cmd, pos, o }: Call): Promise<void> {
  if (!pos.length) fail(`usage: garuna ${cmd} <id...>`);
  const g = Garuna.open({ llm: null });
  for (const p of pos) {
    const id = resolveId(g, p);
    const n =
      cmd === "approve"
        ? await g.approve(id)
        : cmd === "reject"
          ? await g.reject(id, o.reason)
          : g.store.setStatus(id, cmd === "archive" ? "archived" : "active", { via: "cli" });
    out(`${{ approve: "approved", reject: "rejected", archive: "archived", restore: "restored" }[cmd]}  ${fmtNote(n)}`);
  }
}

export async function edit({ pos }: Call): Promise<void> {
  const g = Garuna.open({ llm: null });
  const id = resolveId(g, pos[0] ?? fail("usage: garuna edit <id>"));
  // $EDITOR may carry arguments (e.g. "code -w").
  const [editor, ...editorArgs] = (process.env.VISUAL ?? process.env.EDITOR ?? "vi").split(/\s+/).filter(Boolean);
  spawnSync(editor!, [...editorArgs, g.store.pathFor(id)], { stdio: "inherit" });
  try {
    g.store.get(id);
    g.store.log({ type: "edited", id, via: "cli" });
    await g.index.sync();
    out(`saved ${id}`);
  } catch (e) {
    fail(`the note no longer parses: ${(e as Error).message} — fix it with \`garuna edit ${id}\``);
  }
}
