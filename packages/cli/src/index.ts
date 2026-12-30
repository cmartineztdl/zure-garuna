#!/usr/bin/env bun
import { HOOK_EVENTS, type HookEvent, handleHook } from "@zure-garuna/adapter-claude";
import { releaseModels, VERSION } from "@zure-garuna/core";
import * as install from "./commands/install";
import * as interfaces from "./commands/interfaces";
import * as learning from "./commands/learning";
import * as matching from "./commands/matching";
import * as notes from "./commands/notes";
import * as usage from "./commands/usage";
import { type Call, fail, out, parseCall, readStdin } from "./io";

const HELP = `◖◗ Zure Garuna ${VERSION} — shared, inspectable memory for coding agents

Usage: garuna <command> [options]

Memory
  list [--status inbox|active|superseded|rejected|archived] [--scope S]
                                                                  List notes (default: active + inbox)
  inbox                                                           List notes waiting for review
  show <id>                                                       Show one note
  search <query> [--all]                                          Semantic search
  add <text> [--scope global|project|lang:x|stack:x] [--tags a,b] Add a rule by hand
  approve <id...> / reject <id...> / restore <id...>              Change status
                                                                  reject --reason covered|one-off|not-agent|wrong|not-worth
                                                                  says why, so that kind of lesson stops being proposed
  edit <id>                                                       Open the note in $EDITOR
  context [--cwd DIR]                                             Show detected project and scopes
  preview <prompt> [--cwd DIR]                                    Show what would be injected for a prompt
  why <prompt> [--cwd DIR]                                        Show how each of the closest rules scored for a prompt, and why
  examples                                                        Write example prompts on notes that have none (calls the extractor)
  stats [--days 30] [--json]                                      Usage: injections, learning, review, unused and ineffective notes
  usage [<id>]                                                    How often each note was injected (or one note's history)
  history [--days 30] [--limit 20] [--dry-run]                    Learn from past Claude Code sessions (calls the extractor; lessons go to the inbox)
  tidy [--dry-run]                                                Upkeep: archive expired notes, suggest unused ones, propose rewordings and merges
  translate [--to <language>] [--dry-run]                         Rewrite notes in other languages into learn.language (calls the extractor)
  archive <id...>                                                 Put a note away (it can be learned again; restore brings it back)

Interfaces
  ui [--port N] [--no-open]     Start the local server and open the dashboard
  serve [--port N] [--quiet]    Start the local server (keeps the model warm for hooks)
  tui                           Interactive terminal review

Setup
  setup [--yes] [--no-model]         Guided setup: memory, agents, model, check (safe to repeat)
  init [--claude] [--opencode]       Create config and store; optionally install agent hooks
  uninstall [--claude] [--opencode]  Remove agent hooks (memory is kept)
  doctor                             Check the installation
  reindex                            Rebuild the search index from the notes

Internal
  hook claude <session-start|user-prompt-submit|pre-tool-use|stop|pre-compact|session-end>
                                                              Claude Code hook entrypoint (stdin JSON)
  learn --agent A --session ID --cwd DIR (--transcript PATH | --turns-file PATH | stdin) [--keep]
                                                              Extract lessons from a session (--keep: it is still running)
`;

const COMMANDS: Record<string, (call: Call) => Promise<void>> = {
  list: notes.list,
  inbox: notes.list,
  show: notes.show,
  search: notes.search,
  add: notes.add,
  approve: notes.setStatus,
  reject: notes.setStatus,
  archive: notes.setStatus,
  restore: notes.setStatus,
  edit: notes.edit,
  context: matching.context,
  preview: matching.preview,
  why: matching.why,
  reindex: matching.reindex,
  learn: learning.learn,
  history: learning.history,
  examples: learning.examples,
  tidy: learning.tidy,
  translate: learning.translate,
  usage: usage.usage,
  stats: usage.stats,
  init: install.init,
  uninstall: install.uninstall,
  doctor: install.doctor,
  setup: install.setup,
  serve: interfaces.serveOrOpen,
  ui: interfaces.serveOrOpen,
  tui: interfaces.tui,
};

async function main(argv: string[]): Promise<void> {
  const cmd = argv[0];
  const rest = argv.slice(1);
  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") return out(HELP);
  if (cmd === "--version" || cmd === "-v") return out(VERSION);

  // Hooks first: never fail, never print errors, exit 0.
  if (cmd === "hook") {
    const [agent, event] = rest;
    if (agent !== "claude" || !(HOOK_EVENTS as readonly string[]).includes(event ?? "")) return;
    let input = {};
    try {
      input = JSON.parse((await readStdin()) || "{}");
    } catch {
      // Not JSON: handled as an event with no details.
    }
    const res = await handleHook(event as HookEvent, input);
    if (res) out(res);
    return;
  }

  const call = parseCall(cmd, rest);
  const run = Object.hasOwn(COMMANDS, cmd) ? COMMANDS[cmd] : undefined;
  if (!run) return fail(`unknown command "${cmd}". Run \`garuna help\`.`);
  await run(call);
}

main(process.argv.slice(2)).then(
  // Free the model first: exiting with it loaded can crash Bun during teardown.
  () => releaseModels().finally(() => process.exit(0)),
  (e) => {
    // Hooks must never fail the agent.
    if (process.argv[2] === "hook") process.exit(0);
    fail((e as Error).message);
  },
);
