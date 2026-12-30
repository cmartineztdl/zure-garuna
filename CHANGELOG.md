# Changelog

All notable changes to Zure Garuna. Versions follow [SemVer](https://semver.org);
entries come from the Conventional Commits since the previous tag.

## Unreleased

### Security

- The dashboard page no longer contains the server's token. Any local process
  that could reach the port could read it and write rules. `garuna ui` now
  opens the page with a link that works once; a bookmark keeps working in a
  browser that has signed in.
- `/api/health` no longer says where the store is.
- The store and the config file are closed to other users of the machine. An
  existing store is closed the next time it is opened. Errors are no longer
  logged to `/tmp` when the config can't be read.
- The dashboard only runs its own script (a content security policy with a
  nonce), and the local API refuses a body that doesn't fit, naming the field.
- A learned rule is written without review only if the words it quotes are
  really yours. Text the agent read somewhere can't become a rule by itself.
- The npm package no longer installs OpenCode's plugin SDK, nor the packages
  with known vulnerabilities that came with it.

### Fixes

- The inbox says why a lesson waits for review when its words were not found in
  the session.
- Several sessions at once no longer read each other's half-written state files,
  learn twice from the same session, or run upkeep at the same time.
- What you dismiss while upkeep is running stays dismissed.
- A suggestion to retire a rule can be dismissed.
- A transcript line that is JSON but not a message no longer stops learning
  from that session.

## 0.2.0 (2026-12-28)

Memory that is used at the moment it applies, learns during a session, and is
kept in shape over time; and the tools to see what it does and why.

### Upgrading from 0.1.0

```sh
npm install -g zure-garuna@latest
kill $(lsof -t -iTCP:47821 -sTCP:LISTEN)   # once: the 0.1.0 server keeps running and can't be asked to stop
garuna setup                                # adds the new Claude Code hooks; safe to repeat
```

- The background server left by 0.1.0 has to be stopped once by hand (the
  line above, with your port if you changed it). From 0.2.0 on, a server left
  by another version is replaced on its own.
- `garuna setup` (or `garuna init --claude`) adds the three new Claude Code
  hooks to `~/.claude/settings.json`. With the plugin, update the plugin
  instead: `claude plugin marketplace update zure-garuna`, then
  `claude plugin update zure-garuna@zure-garuna`, and restart Claude Code.
- Notes and settings are kept as they are. The search index is rebuilt on
  first use (a few seconds). New rules are written in English unless you set
  `learn.language`; `garuna translate` rewrites the ones you have.

### Features

**Using memory**

- Memory at action time (Claude Code): shell commands and MCP tool calls are
  matched against the notes before they run. Calls that can't be taken back,
  such as sending a message, wait once with the rule as the reason
  (`actions.hold`).
- What brings a rule up can be set apart from its text, in the note's
  frontmatter: `when` (the situation, matched instead of the rule text),
  `not` (prompts it must stay out of) and `triggers` (words or phrases that
  always bring it up). The dashboard edits them in each rule's "When it comes
  up" panel and tries a prompt against the unsaved draft.
- `garuna why <prompt>`: how each of the closest rules scored for a prompt
  and what the score was made of.

**Learning**

- Learning during a session: every 20 minutes and before compaction, not only
  at the end.
- Learns more than corrections: explicit approval of a way of working,
  temporary circumstances with an expiry date, and discoveries (what the
  agent found out the hard way). Discoveries always wait for review.
- Only rules about how the agent works are learned (extraction prompt v8).
  Product and design decisions about what a project builds are left to that
  project's docs.
- Rules grow instead of multiplying: a lesson that adds to an existing rule
  is proposed as that rule with the addition, and the same rule learned in
  another project is proposed once as a global rule.
- One language for the rules: `learn.language` (default English, asked by
  `garuna setup`; `"auto"` keeps the language of each session), and
  `garuna translate` to rewrite the notes you already have.
- `garuna history`: learn from past Claude Code sessions; lessons go to the
  inbox.
- `extractor.models` names another model of the same provider per kind of
  call (`extract`, `judge`, `examples`, `amend`, `translate`, `curate`,
  `tidy`).

**Review**

- Reject with a reason (dashboard, TUI, `garuna reject --reason`). The most
  recent reasons are shown to the extractor, so that kind of lesson stops
  being proposed.
- A waiting lesson can be edited and approved in one step. The inbox is
  grouped by topic, next to the rule in use each lesson is closest to, and
  each rule keeps its earlier versions.
- New `archived` status (`garuna archive <id>`): put away without a
  judgement, so it can be learned again.

**Upkeep**

- `garuna tidy`, a daily automatic run and a "Tidy up now" button: archives
  expired notes, suggests archiving unused ones and moving near-constant ones
  to AGENTS.md, and proposes rewordings, merges and broader rules through the
  inbox. Two rules about the same thing that disagree are shown as a conflict
  with explicit choices that end in one rule.
- A curator pass: the model reads every rule in use with how it is used and
  proposes merges, shorter wordings and rules to retire, at most 5, ordered
  by context saved. Weekly on automatic runs, every time on `garuna tidy` and
  the button. Nothing in use changes until you accept it.

**Seeing what it does**

- Usage tracking: how often each note was given, by route (prompt, action,
  session start), per day and per session, with mean, median and percentiles
  of what a session gets. A Usage tab in the dashboard, counts and sorting in
  the TUI, `garuna usage` and `garuna stats`.
- What running it costs: every call to the extractor model is logged with
  its model, purpose and tokens (never its text), and its cost when the
  provider reports one; `costs` in the settings prices the others. Injected
  blocks are sized in characters, words and estimated tokens.
- Dashboard: memory drawn as neurons. A rule is a neuron that grows with use
  and glows if used this week, regions are where rules apply, and fibres
  join related rules. A neuron fires on screen the moment its rule is given
  to an agent. A plain list is one click away. The chosen rule sits beside
  the rules linked to it, and any two can be made one (keep either, a
  drafted mix, or your own text). Scope and tags can be edited. Superseded,
  rejected and archived notes are one Retired view, where a replacement can
  be undone as a whole. Each page has its own path, so a reload stays there.

### Fixes

- Long messages no longer pull in rules over one ordinary shared word: the
  bonus for words in common fades once a prompt has more than 8 content words
  (`retrieval.lexShort`). Replaying a real 22-prompt session against 37 rules
  injected 13 rules before and 2 after.
- What a session was already given is remembered on disk, so a restarted
  server or a cold hook does not give it again.
- A server left running by another version is replaced after an upgrade
  (`/api/health` reports the version; `garuna doctor` shows a mismatch).
- The CLI no longer crashes on exit after using the embedding model.

## 0.1.0 (2026-12-20)

First public release, on npm as `zure-garuna`.

### Features

- Memory store: one Markdown note per lesson, with scopes (global, language,
  stack, project), a review inbox, and supersede history instead of deletion.
- Local multilingual embeddings and per-prompt retrieval: per-note
  calibration, example prompts, z-score plus lexical scoring, follow-up
  handling, no repeats within a session, and `always` rules loaded once per
  session.
- Learning: lessons extracted from finished sessions in a detached
  `garuna learn`, with redaction first, evidence counting, refusals and
  interruptions as signals, duplicate and conflict checks, and a notice of
  what was learned.
- Adapters: Claude Code hooks and plugin (with a "remember that…" skill), and
  an OpenCode V2 plugin. Both use the warm `garuna serve` (about 6 ms per
  prompt at 1,000 notes).
- Web dashboard, TUI and CLI (`inbox`, `approve`, `search`, `preview`, `stats`,
  `doctor`, `examples`, …).
- One npm package that brings its own Bun, and a guided `garuna setup`.

### Notes

- The command is `garuna`. Data and config paths (`~/.local/share/garuna`,
  `~/.config/garuna`), `GARUNA_*` variables and the `<garuna-memory>` block
  keep the `garuna` name.
