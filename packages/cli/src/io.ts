import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { detectContext, type Garuna, type StoredNote } from "@zure-garuna/core";

const OPTIONS = {
  status: { type: "string" },
  days: { type: "string" },
  scope: { type: "string" },
  tags: { type: "string" },
  all: { type: "boolean" },
  cwd: { type: "string" },
  port: { type: "string" },
  quiet: { type: "boolean" },
  "no-open": { type: "boolean" },
  claude: { type: "boolean" },
  yes: { type: "boolean", short: "y" },
  "no-model": { type: "boolean" },
  opencode: { type: "boolean" },
  agent: { type: "string" },
  transcript: { type: "string" },
  "turns-file": { type: "string" },
  session: { type: "string" },
  delay: { type: "string" },
  keep: { type: "boolean" },
  limit: { type: "string" },
  "dry-run": { type: "boolean" },
  to: { type: "string" },
  json: { type: "boolean" },
  reason: { type: "string" },
} as const;

const parse = (args: string[]) => parseArgs({ args, allowPositionals: true, options: OPTIONS });

/** What a command was called with. */
export interface Call {
  /** The command's name: some share their code. */
  cmd: string;
  /** Options. */
  o: ReturnType<typeof parse>["values"];
  /** Everything that is not an option. */
  pos: string[];
  /** `--cwd`, or where it was run. */
  cwd: string;
}

export function parseCall(cmd: string, args: string[]): Call {
  const { values: o, positionals: pos } = parse(args);
  return { cmd, o, pos, cwd: resolve(o.cwd ?? process.cwd()) };
}

export const out = (s = ""): void => {
  process.stdout.write(s + "\n");
};
export const fail = (msg: string): never => {
  process.stderr.write(`garuna: ${msg}\n`);
  process.exit(1);
};

export function fmtNote(n: StoredNote, score?: number): string {
  const tag = n.meta.status === "active" ? "" : ` [${n.meta.status}]`;
  const sc = score !== undefined ? ` ${score.toFixed(3)}` : "";
  return `${n.meta.id}  ${n.meta.scope}${tag}${sc}\n    ${n.body.replace(/\s+/g, " ")}`;
}

export function resolveId(g: Garuna, prefix: string): string {
  const ids = g.store
    .list()
    .notes.map((n) => n.meta.id)
    .filter((id) => id.toUpperCase().endsWith(prefix.toUpperCase()) || id.toUpperCase().startsWith(prefix.toUpperCase()));
  if (ids.length === 1) return ids[0]!;
  return fail(ids.length ? `ambiguous id "${prefix}" (${ids.length} matches)` : `no note matches "${prefix}"`);
}

export function normaliseScope(scope: string, cwd: string): string {
  if (scope === "project") return `project:${detectContext(cwd).project}`;
  if (!/^(global|(lang|stack|project):\S+)$/.test(scope))
    fail(`invalid scope "${scope}" (use global, project, lang:x, stack:x, project:owner/repo)`);
  return scope;
}

export async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  return await new Response(Bun.stdin.stream()).text();
}
