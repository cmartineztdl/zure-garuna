import { actionText, actionTriggerText, HOLD_NOTICE, holdsTool, isCommand } from "./action";
import { type Config, loadConfig } from "./config";
import { detectContext, scopesFor } from "./context";
import { type Embedder, LocalEmbedder } from "./embed";
import { createLLM, fixedLanguage, type LLM } from "./extract";
import { type MatchParts, NoteIndex } from "./index-db";
import { addExamples, addTranslations, type LearnInput, type LearnResult, learn } from "./learn";
import { ALWAYS_TAG, isExpired, type Status } from "./note";
import { isDenied } from "./privacy";
import * as related from "./related";
import { countWords, explain, formatBlock, inject, type Scored, triggerHit } from "./retrieve";
import * as review from "./review";
import { forgetGiven, givenTo, pruneGiven, recordGiven } from "./sessions";
import { Store, type StoredNote } from "./store";
import { proposeCombined, type TidyResult, type Translation, tidy, translateNotes } from "./tidy";

export interface InjectInput {
  prompt: string;
  cwd: string;
  agent: string;
  session?: string;
  /**
   * Skip notes already injected earlier in this session. For agents that keep injected
   * context in the conversation (Claude Code); call resetSession after compaction.
   */
  dedupe?: boolean;
}

export interface ActionInput {
  /** Tool name as the agent reports it ("Bash", "mcp__slack__send_message"). */
  tool: string;
  input: unknown;
  cwd: string;
  agent: string;
  session?: string;
}

/** Small bounded map: per-session memory must not grow without limit in a long-lived server. */
class Bounded<V> extends Map<string, V> {
  constructor(private max = 500) {
    super();
  }
  override set(k: string, v: V) {
    if (!this.has(k) && this.size >= this.max) this.delete(this.keys().next().value!);
    return super.set(k, v);
  }
}

/** Facade the adapters, CLI and server use. One instance per process; keeps the model warm. */
export class Garuna {
  readonly store: Store;
  readonly index: NoteIndex;
  /** Per session, in memory only (never on disk): the last topical prompt. */
  private lastPrompt = new Bounded<string>();
  private alwaysLogged = new Bounded<boolean>();

  constructor(
    readonly config: Config,
    readonly embedder: Embedder,
    private llm: LLM | null,
  ) {
    this.store = new Store(config.storePath);
    this.index = new NoteIndex(this.store, embedder);
    // What learning costs: every model call leaves its token counts (never its text) in the log.
    if (llm) llm.onUsage = (u) => this.store.log({ type: "llm", provider: llm.name, ...u });
  }

  static open(opts: { config?: Config; embedder?: Embedder; llm?: LLM | null } = {}): Garuna {
    const config = opts.config ?? loadConfig();
    const embedder = opts.embedder ?? new LocalEmbedder(config.embedding.model);
    const llm = opts.llm !== undefined ? opts.llm : createLLM(config.extractor);
    return new Garuna(config, embedder, llm);
  }

  /** Returns the memory block for a prompt, or "" (denied dir, no hits). */
  async inject(input: InjectInput): Promise<string> {
    if (isDenied(input.cwd, this.config.privacy.denylist)) return "";
    this.store.archiveExpired();
    await this.index.sync();
    const ctx = detectContext(input.cwd);
    const scopes = scopesFor(ctx);
    const sid = input.session;
    const seen = sid && input.dedupe ? givenTo(this.store, sid) : undefined;
    const { block, items, usedPrev } = await inject(
      input.prompt,
      scopes,
      this,
      { agent: input.agent, session: sid, prev: sid ? this.lastPrompt.get(sid) : undefined, exclude: seen, project: ctx.project },
      this.config.retrieval,
    );
    if (sid) {
      // A prompt becomes the context for the next one unless it had to borrow this one.
      if (!usedPrev && input.prompt.trim()) this.lastPrompt.set(sid, input.prompt.trim().slice(0, 500));
      if (seen && items.length) recordGiven(this.store, sid, [...seen, ...items.map((r) => r.id)]);
    }
    return block;
  }

  /** Why each of the closest rules would or would not be given for a prompt. Read-only: nothing is logged. */
  async explain(input: { prompt: string; cwd: string; limit?: number }): Promise<Scored[]> {
    if (isDenied(input.cwd, this.config.privacy.denylist)) return [];
    await this.index.sync();
    return explain(input.prompt, scopesFor(detectContext(input.cwd)), this, this.config.retrieval, input.limit);
  }

  /**
   * How one note scores for a prompt, in its own scope, next to the active rules it would compete
   * with. `draft` replaces what the note is matched with (rule text, `when`, examples,
   * counter-examples, triggers) without saving anything, so a change can be tried first; a note
   * waiting in the inbox is scored as if it were active. null: unknown, or loaded at session
   * start instead of matched.
   */
  async explainNote(prompt: string, id: string, draft: Partial<MatchParts> = {}): Promise<Scored | null> {
    const note = this.store.get(id);
    if (!note) return null;
    await this.index.sync();
    const scopes = [...new Set(["global", note.meta.scope])];
    const parts: MatchParts = {
      body: note.body,
      when: note.meta.when,
      examples: note.meta.examples,
      not: note.meta.not,
      triggers: note.meta.triggers,
      ...draft,
    };
    const override = await this.index.build({ id: note.meta.id, scope: note.meta.scope, status: "active", tags: note.meta.tags }, parts);
    return (
      (await explain(prompt, scopes, this, this.config.retrieval, Number.POSITIVE_INFINITY, { override })).find(
        (r) => r.id === note.meta.id,
      ) ?? null
    );
  }

  /**
   * Memory for an action the agent is about to take (a shell command, an MCP tool call). A rule
   * matters most at the moment it applies, and the prompt often doesn't mention it ("tell the
   * team we shipped" → a Slack message). A note is given once per session, shared with prompt
   * injection. `hold`: the tool is one that should wait for the rules (`actions.hold`).
   */
  async injectAction(input: ActionInput): Promise<{ block: string; hold: boolean; notice: string }> {
    const none = { block: "", hold: false, notice: "" };
    if (!this.config.actions.enabled || isDenied(input.cwd, this.config.privacy.denylist)) return none;
    const text = actionText(input.tool, input.input);
    if (!text) return none;
    this.store.archiveExpired();
    await this.index.sync();
    const sid = input.session;
    const seen = sid ? givenTo(this.store, sid) : new Set<string>();
    const ctx = detectContext(input.cwd);
    const { block, items } = await inject(
      text,
      scopesFor(ctx),
      this,
      {
        agent: input.agent,
        session: sid,
        exclude: seen,
        via: "action",
        tool: input.tool.slice(0, 80),
        project: ctx.project,
        also: actionTriggerText(input.tool, input.input),
      },
      { ...this.config.retrieval, calMin: this.config.actions.calMin, lexWeight: this.config.actions.lexWeight },
    );
    if (sid && items.length) recordGiven(this.store, sid, [...seen, ...items.map((r) => r.id)]);
    const hold =
      block !== "" &&
      (holdsTool(input.tool, this.config.actions.hold) ||
        (this.config.actions.holdOnTrigger &&
          items.some(
            (r) =>
              r.trigger !== undefined &&
              isCommand(r.trigger) &&
              triggerHit([r.trigger], actionTriggerText(input.tool, input.input)) !== undefined,
          )));
    return { block, hold, notice: hold ? `${HOLD_NOTICE}\n${block}` : "" };
  }

  /**
   * Forget what this session was given (after compaction or /clear the agent no longer has it).
   * `why` is logged, so rules given again for that reason can be told from the rest.
   */
  resetSession(session: string, why?: string): void {
    forgetGiven(this.store, session);
    this.lastPrompt.delete(session);
    if (why) this.store.log({ type: "session-reset", session, why });
  }

  /**
   * Always-on rules (tag "always", e.g. reply language or verbosity) for this directory.
   * Topic-free preferences can't be found by prompt similarity, so they are loaded once
   * per session instead. Needs no embeddings, so it is fast enough for SessionStart.
   */
  alwaysBlock(cwd: string, who?: { agent: string; session?: string }): string {
    if (isDenied(cwd, this.config.privacy.denylist)) return "";
    pruneGiven(this.store);
    const scopes = new Set(scopesFor(detectContext(cwd)));
    const notes = this.store
      .list()
      .notes.filter(
        (n) => n.meta.status === "active" && n.meta.tags.includes(ALWAYS_TAG) && scopes.has(n.meta.scope) && !isExpired(n.meta),
      );
    // Logged once per session and process, so the dashboards can count always-rules too.
    const key = `${who?.agent}:${who?.session}`;
    const block = formatBlock(
      notes.map((n) => ({ id: n.meta.id, scope: n.meta.scope, body: n.body, score: 1 })),
      this.config.retrieval.maxInjectChars,
      this.config.retrieval.framing,
    );
    if (who && notes.length && !this.alwaysLogged.has(key)) {
      this.alwaysLogged.set(key, true);
      this.store.log({
        type: "injected",
        via: "session",
        agent: who.agent,
        session: who.session,
        hits: notes.map((n) => ({ id: n.meta.id, score: 1 })),
        chars: block.length,
        words: countWords(block),
      });
    }
    return block;
  }

  async learn(input: LearnInput): Promise<LearnResult> {
    if (!this.config.learn.enabled) return { skipped: "learning disabled", lessons: [] };
    if (isDenied(input.cwd, this.config.privacy.denylist)) return { skipped: "denylisted directory", lessons: [] };
    if (!this.llm) return { skipped: "no extractor configured", lessons: [] };
    return learn(
      input,
      { store: this.store, index: this.index, embedder: this.embedder, llm: this.llm },
      this.config.learn,
      this.config.privacy,
    );
  }

  /**
   * Learns only from turns not seen before in this session (sessions can be resumed),
   * keeping the two previous turns as context.
   */
  async learnSession(input: LearnInput & { session: string }): Promise<LearnResult> {
    const key = `cursor-${input.agent}-${input.session}`;
    const prev = this.store.getState<{ turns: number }>(key)?.turns ?? 0;
    if (input.turns.length <= prev) return { skipped: "no new turns", lessons: [] };
    const res = await this.learn({ ...input, turns: input.turns.slice(Math.max(0, prev - 2)) });
    this.store.setState(key, { turns: input.turns.length, at: Date.now() });
    return res;
  }

  /** Whether this session was already learned from (to any point). */
  learnedFrom(agent: string, session: string): boolean {
    return this.store.getState(`cursor-${agent}-${session}`) !== null;
  }

  /** Upkeep of the whole memory; see tidy.ts. */
  async tidy(opts: { dryRun?: boolean; curate?: boolean } = {}): Promise<TidyResult> {
    await this.index.sync();
    const res = await tidy({ store: this.store, index: this.index, embedder: this.embedder, llm: this.llm }, this.config, opts);
    await this.index.sync();
    return res;
  }

  /** Rewrites notes in other languages into `learn.language` (or the one given), in place. */
  async translate(opts: { dryRun?: boolean; language?: string } = {}): Promise<{ language: string; changed: Translation[] }> {
    const language = fixedLanguage(opts.language ?? this.config.learn.language);
    if (!language) throw new Error('learn.language is "auto": name a language, e.g. `garuna translate --to English`');
    if (!this.llm) throw new Error("translating needs the extractor model");
    const changed = await translateNotes({ store: this.store, llm: this.llm }, language, { dryRun: opts.dryRun });
    if (!opts.dryRun && changed.length) await this.index.sync();
    return { language, changed };
  }

  /** Writes example prompts on active/inbox notes that have none (all of them, or up to `limit`). */
  async backfillExamples(limit = Number.POSITIVE_INFINITY): Promise<number> {
    if (!this.llm) throw new Error("no extractor configured: examples are written by the extractor model");
    const n = await addExamples(
      { store: this.store, llm: this.llm },
      { examples: { ...this.config.learn.examples, backfillPerRun: limit } },
      [],
    );
    await this.index.sync();
    return n;
  }

  async backfillTranslations(limit = Number.POSITIVE_INFINITY): Promise<number> {
    if (!this.llm) throw new Error("no extractor configured: translations are written by the extractor model");
    const n = await addTranslations({ store: this.store, llm: this.llm }, this.config.learn.alsoIn, [], limit);
    await this.index.sync();
    return n;
  }

  /** inbox → active, applying any supersede the note proposed. */
  approve(id: string): Promise<StoredNote> {
    return this.synced(() => review.approve(this.store, id));
  }

  approveTogether(ids: string[]): Promise<StoredNote[]> {
    return this.synced(() => review.approveTogether(this.store, ids));
  }

  reject(id: string, reason?: string): Promise<StoredNote> {
    return this.synced(() => review.reject(this.store, id, reason));
  }

  edit(id: string, change: review.NoteEdit, via?: string): Promise<StoredNote> {
    return this.synced(() => review.edit(this.store, id, change, via));
  }

  inboxContext(near?: number): ReturnType<typeof related.inboxContext> {
    return related.inboxContext(this, near);
  }

  /** A draft of one rule in place of several that cover the same thing. Saves nothing. */
  async proposeCombined(ids: string[]): Promise<string> {
    if (!this.llm) throw new Error("proposing a rule needs the extractor model");
    const notes = ids.map((id) => this.store.get(id) ?? fail(`note not found: ${id}`));
    return proposeCombined(
      this.llm,
      notes.map((n) => n.body),
      this.config.learn.language,
    );
  }

  combine(ids: string[], choice: { keep: string } | { text: string; scope?: string }): Promise<StoredNote> {
    return this.synced(() => review.combine(this.store, ids, choice));
  }

  undoReplace(id: string): Promise<{ restored: string[] }> {
    return this.synced(() => review.undoReplace(this.store, id));
  }

  /** Runs a change to the notes and brings the index up to date. What the user decides lives in review.ts. */
  private async synced<T>(change: () => T): Promise<T> {
    const res = change();
    await this.index.sync();
    return res;
  }

  links(opts?: { k?: number; strong?: number; max?: number }): ReturnType<typeof related.links> {
    return related.links(this, opts);
  }

  search(query: string, opts?: { statuses?: Status[]; limit?: number }): ReturnType<typeof related.search> {
    return related.search(this, query, opts);
  }

  close(): void {
    this.index.close();
  }
}

function fail(message: string): never {
  throw new Error(message);
}
