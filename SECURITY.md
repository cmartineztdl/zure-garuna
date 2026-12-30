# Security

## Reporting a vulnerability

Use **Report a vulnerability** in the repository's Security tab, not a public
issue. Say which version (`garuna --version`) and how to reproduce it. Don't
attach your own notes or transcripts: a made-up example is enough. Fixes go
into the latest version only.

## What there is to protect

- **Your notes and events** (`~/.local/share/garuna`): what you told your
  agents, and which rules were used where.
- **Your sessions**, which are read to learn from them.
- **What your agents are told.** A rule goes into the context of an agent that
  runs commands, so whoever can write a rule can influence what it does.

## What it defends against

| Who | What they could try | What stops them |
| --- | --- | --- |
| Another machine | Reaching the local server | It listens on `127.0.0.1` only. |
| A website you visit | Calling the server from your browser, or pointing its own domain at it (DNS rebinding) | Every request needs the right `Host`, and the API needs a token sent in a header. There is no cookie, and no other origin is allowed to read an answer. |
| Another local program or user that can reach the port | Reading notes or writing rules | The token. The page doesn't contain it: `garuna ui` signs the browser in with a code that works once, for a minute. |
| Another user of the machine | Reading the files | The store directory is `0700`, set again each time it is opened, which closes everything inside it whatever mode each file has. The config file is `0600`. |
| Text the agent reads (a web page, an issue, a file) | Becoming a rule | A lesson is only written without review if the words it quotes are in what you said. Anything else waits in the inbox. |
| Text inside a note | Running as code in the dashboard | Notes are added as text, never as HTML, and the page's policy only runs its own script. |
| A dependency or a build step | Reaching those who install the package | Few runtime dependencies, an audit in CI, updates that wait some days, actions pinned to a commit, and releases built by GitHub with provenance. |

What leaves the machine: when learning is on, the text of a session goes to the
model you chose as the extractor, with secrets redacted first. Upkeep,
translations and example prompts send that model your rules, as they are
written. Matching, search and the dashboard stay local; the matching model is
downloaded once from Hugging Face. `privacy.denylist` turns both learning and
injecting off for a directory.

## What it does not defend against

- **Programs running as you.** They can read the token and the notes, as they
  can read the rest of your files. An agent with access to your shell is one of
  them.
- **Another user of the machine taking the port first.** Clients don't check
  who answers. If someone else on a shared machine listens on the port before
  `garuna serve` does, the hooks send them your prompts and the token. On a
  shared machine, set `server.port` to one that others don't know, and if
  you suspect it happened delete `~/.local/share/garuna/.token` and restart
  the server.
- **What you paste.** Text in your own message counts as said by you, so a
  rule hidden in something you paste can be learned. Learned rules can be
  reviewed, undone or turned off in the dashboard.
- **Secrets that don't look like one.** Redaction goes by known formats and by
  how random a text looks. Use the denylist for directories that must never be
  read.
- **Backups and sync.** Files keep their permissions only where the copy does.
  Nothing is encrypted at rest beyond what your disk does.

## Rules for changes

- The server never listens on another address, and a new route goes behind the
  token unless it says why not.
- A request body is checked by a schema before it is used.
- Nothing a note, a transcript or an event says is put into the page as HTML.
- Every transcript passes through redaction before it goes to a model.
- A new way to write a rule without review needs a row in the first table.
