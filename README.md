<p align="center">
  <img src="packages/web/src/garuna.svg" width="128" alt="garuna icon: a brain, one half stone, one half wood">
</p>

<h1 align="center">Zure Garuna</h1>

<p align="center">
  Shared, inspectable memory for coding agents.<br>
  <em>Zure garuna</em> is Basque for “your brain”.
</p>

Zure Garuna learns from the corrections you make to **Claude Code** and **OpenCode**,
stores each lesson as a plain Markdown note that you own, and injects only the
relevant ones into each prompt. What you correct in one agent is remembered in
the other, across all your projects.

```
you:   "no, in this repo we use bun, never npm"         (Claude Code)
                ↓ session ends → lesson extracted → notes/01J….md
you:   "how do I install lodash here?"                  (OpenCode, next day)
agent: "bun add lodash — this repo uses bun, never npm."
```

- **One memory, many agents.** Thin adapters over a shared core.
- **Relevant, not everything.** A local multilingual embedding model with
  per-prompt retrieval, filtered by scope (global, language, stack, project).
  Topic-free preferences such as reply language are tagged `always` and load
  once per session.
- **At the moment it applies.** Rules reach the agent with the prompt, and in
  Claude Code also right before a command or a tool call they are about.
- **You stay in control.** Markdown notes, a review inbox for low-confidence
  lessons, supersede history instead of deletion, and a CLI, web dashboard and
  TUI that show what was learned, what was injected where, why, and what it
  cost.
- **Private by default.** Embeddings run locally. Secrets are redacted before
  anything reaches the extractor. A per-directory denylist turns Zure Garuna off for
  sensitive repos. Your memories never live in this repo.

## The name

*Zure garuna* means "your brain" in Basque (Euskara), a language older than any of its
neighbours and related to none of them. The icon is a brain made of stone and
wood, the materials things were kept in before paper: memory you can pick up
and look at. That is the idea of the project too. What your agents remember is
a folder of plain Markdown notes that you own, read and edit.

## Install

```sh
npm install -g zure-garuna
garuna setup
```

The command is `garuna`. To try it without a global install: `npx zure-garuna setup`.

`garuna setup` is a guided, repeatable setup. It creates your settings and
notes folder, connects Claude Code and OpenCode if it finds them (asking
first), downloads the embedding model (about 120 MB, once) and checks that
everything works. Use `--yes` to accept every default.

You need Node 18 or later and npm. Zure Garuna runs on [Bun](https://bun.sh), which
npm installs with it, so there is nothing else to set up. The install is large
(about 750 MB), mostly the model runtime.

Learning needs a model to read finished sessions. The default is the `claude`
command (your Claude Code login). Without it, set `extractor` in the settings
file to the Anthropic API, Ollama or an OpenAI-compatible server.

To upgrade: `npm install -g zure-garuna@latest`, then `garuna setup` again so
new hooks are added. [CHANGELOG.md](CHANGELOG.md) has the notes for each
version.

To disconnect an agent: `garuna uninstall --claude --opencode`. Your notes are
kept. To connect by hand instead of through setup:

- **Claude Code**: `garuna init --claude` merges hooks into
  `~/.claude/settings.json` and keeps a backup. The repo also ships a plugin
  (`/plugin marketplace add cmartineztdl/zure-garuna`, `/plugin install zure-garuna@zure-garuna`), which
  adds a skill for "remember that…" requests.
- **OpenCode** (V2): `garuna init --opencode` writes
  `~/.config/opencode/plugins/zure-garuna.ts`.

## Use

Zure Garuna works on its own once installed. To look at what it learned:

```sh
garuna ui                  # dashboard: inbox review, edit, search, cost and usage per rule
garuna tui                 # the same review in the terminal, with how often each note was injected
garuna inbox               # lessons waiting for approval
garuna approve <id>        # ids can be shortened to their last characters
garuna reject <id> --reason one-off   # say why, so that kind of lesson stops being proposed
garuna search "testing"    # semantic search
garuna preview "run the tests with jest"  # what would be injected for this prompt, here
garuna why "run the tests with jest"      # how each close rule scored for it, and why
garuna add "Answer in Spanish." --tags always
garuna add "Use bun test, not jest." --scope project
garuna usage               # how often each note was injected; `garuna usage <id>` for one note's history
garuna stats               # injections, learning, review, and what the extractor model cost
garuna history --dry-run   # past Claude Code sessions it could learn from (drop --dry-run to do it)
garuna tidy                # upkeep: expired notes, unused ones, proposed rewordings, merges and rules to retire
garuna archive <id>        # put a note away (restore brings it back)
garuna translate --dry-run # notes in another language than learn.language (drop --dry-run to rewrite them)
garuna doctor              # check the installation
```

`garuna help` lists every command.

Notes live in `~/.local/share/garuna/notes/<id>.md`, one rule per file. You can
edit them by hand, sync them with git, or point `storePath` into an Obsidian
vault.

## How it works

| Step | Claude Code | OpenCode |
|---|---|---|
| Always-on rules | `SessionStart` hook | system part on each request |
| Relevant rules per prompt | `UserPromptSubmit` → local server (warm model) | `prompt` hook + `context` hook |
| Rules for an action | `PreToolUse` on shell commands and MCP tools: the rule arrives with the tool's result; calls that can't be taken back wait once | not yet |
| Learn | every 20 minutes (`Stop`), before compaction and at `SessionEnd` → detached `garuna learn` | idle/shutdown → detached `garuna learn` |

Learning reduces the session to user and assistant text, redacts secrets, and
asks the extractor for durable lessons. It then drops near-duplicates, lets the
model judge contradictions (the newer note supersedes the older one), and
writes the note: confident lessons go straight to `active`, the rest to the
inbox.

It learns from more than corrections: a way of working you explicitly
approve, a temporary circumstance (kept with an expiry date), and what the
agent found out the hard way in the session, such as a command that failed
and what worked instead. Those discoveries always wait in the inbox, because
they are the agent's conclusion and not your word.

Every lesson keeps where it came from: your own words in the session and one
line on what happened. The inbox shows them next to the rule, together with
what approving would change (reworded text is marked in place) and the kind
of request it would come up for, so a proposal can be judged weeks later. You
review them one at a time, with keys. A weak lesson nobody looked at in two
weeks, and that never came up again, is put away on its own.

Rules grow instead of multiplying. A lesson that adds to a rule you already
have is proposed as that rule with the addition, and the same rule learned in
a second project is proposed once as a global one. When you reject a lesson
you can say why (already covered, a one-off, not about the agent, wrong, not
worth keeping); the recent reasons are shown to the extractor, so that kind of
lesson stops coming.

Memory is kept up over time (`garuna tidy`, once a day on its own, or "Tidy up
now" in the dashboard). Notes nobody needed for months are suggested for
archiving, a rule that keeps being corrected gets a proposed clearer wording,
near-duplicates a proposed merge, and a rule injected in most sessions is
suggested for your AGENTS.md. Once a week a curator reads the whole collection
with how each rule is used and proposes what would make it smaller: merges,
shorter wordings, rules to retire. Nothing active changes until you accept it.

### When a rule comes up

A rule is given when the prompt, or the command the agent is about to run, is
much closer in meaning to it than ordinary requests are. It is compared with
the rule text and with a few example prompts stored in the note. You can see
and change this:

- `garuna why "<prompt>"` shows how each close rule scored and why. In the
  dashboard, each rule has a "When it comes up" panel with a box to try a
  prompt.
- In a note's frontmatter (or in that panel): `when` is one line describing
  the situation, matched instead of the rule text; `not` lists prompts the
  rule must stay out of; `triggers` lists words or phrases (`*` is a
  wildcard) that always bring it up. For a rule about a step the agent takes
  with one command, such as committing, the trigger is written for you
  (`git commit`). A command that contains a trigger of two words or more
  waits once, so the agent reads the rule before it runs
  (`actions.holdOnTrigger`); a single-word trigger brings the rule up without
  making the command wait.
- If you write prompts in more than one language, set `learn.alsoIn`
  (`["Spanish"]`): each rule's text is also kept in that language, only to
  find the rule. The agent is still given the rule as written, and the
  dashboard shows both. Run `garuna examples` to translate the rules you
  already have.
- `retrieval.calMin` in the settings (4 by default) is the bar every rule has
  to reach. Raise it if rules come up too easily.

### What it costs

Injection is local and free. Learning and upkeep call the extractor model:
the Usage tab and `garuna stats` show tokens and cost per model and per kind
of call, and how much text each session was given. Only counts are logged,
never the text.

See [docs/DESIGN.md](docs/DESIGN.md) for the design and
[packages/core/eval/RESULTS.md](packages/core/eval/RESULTS.md) for measured
retrieval and extraction quality.

## Configuration

`~/.config/garuna/config.json` (`GARUNA_CONFIG` overrides the path, and
`GARUNA_STORE` overrides the store):

```json
{
  "storePath": "~/.local/share/garuna",
  "extractor": { "provider": "claude-cli", "model": "haiku", "models": { "judge": "sonnet" } },
  "learn": { "language": "English", "autoWriteThreshold": 0.8, "midSession": { "everyMinutes": 20 }, "discoveries": true },
  "actions": { "enabled": true, "hold": ["^mcp__.*(send|post|publish|reply|comment|create_event|schedule)"] },
  "tidy": { "auto": true, "unusedDays": 90, "curate": { "enabled": true, "everyDays": 7 } },
  "retrieval": { "calMin": 4 },
  "privacy": { "denylist": ["~/work/clients"], "redact": true },
  "costs": { "my-model": { "input": 1, "output": 5 } }
}
```

Everything is optional; this shows the settings people change most.

- `extractor.models` uses another model of the same provider for one kind of
  call: `extract`, `judge`, `examples`, `amend`, `translate`, `curate` or
  `tidy`.
- `costs` is USD per million tokens by model name, for providers that report
  tokens but not cost (the API, Ollama, OpenAI-compatible servers). The
  `claude` command reports its own.
- `privacy.denylist` turns Zure Garuna off, for both injecting and learning,
  in those directories.

Extractor providers:

- `claude-cli`
- `anthropic` (uses `ANTHROPIC_API_KEY` or `ant auth login`)
- `ollama`
- `openai-compatible`
- `none`, which disables learning

## Develop

```sh
bun install
bun packages/cli/src/index.ts doctor         # run the CLI from source
bun run test && bun run typecheck
bun scripts/build-npm.ts                     # the npm package, in dist/npm
bun run --cwd packages/core eval:retrieval   # local, free
bun run --cwd packages/core eval:extraction  # calls the extractor model (so do eval:judge and eval:curate)
```

What Zure Garuna defends against, what it doesn't, and how to report a
vulnerability are in [SECURITY.md](SECURITY.md).

Repo rules for AI agents are in [AGENTS.md](AGENTS.md), and the skills are in
`.claude/skills/`.

## License

MIT
