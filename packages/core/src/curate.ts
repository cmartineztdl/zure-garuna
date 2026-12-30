import { type LLM, parseJsonObject } from "./extract";

/**
 * The curator: one look at the whole collection of rules in use, with how each is used, to
 * propose what would make the collection better as a set. The upkeep heuristics in tidy.ts
 * only see pairs that are nearly identical; this sees families, overlaps and rules that cost
 * more context than they are worth.
 */
export interface CurateRule {
  id: string;
  scope: string;
  body: string;
  always: boolean;
  /** Times given to an agent in the last 30 days, and in how many sessions. */
  given: number;
  sessions: number;
  /** Times the agent was corrected on it in a session where it had been given. */
  corrected: number;
  ageDays: number;
}

export type CurateKind = "merge" | "shorten" | "retire" | "conflict";

export interface CurateProposal {
  kind: CurateKind;
  /** merge: two or more. shorten, retire: one. conflict: two. */
  ids: string[];
  /** merge, shorten: the rule that would replace them. */
  text?: string;
  /** One sentence for the developer. */
  why: string;
  /** Estimated context saved per 30 days: tokens no longer given, by how often they were. */
  saves: number;
}

export const CURATE_SYSTEM = `You look after a developer's collection of rules for AI coding agents. Each rule is given to the agent when it matches what the developer is doing, so every rule costs context each time it is given. You will get the whole collection, with how each rule is used. Propose the few changes that make the collection better as a set: fewer and shorter rules that lose nothing the developer asked for.

Kinds of change:
- "merge": two or more rules of the SAME scope are about the same situation and would read better as one. Write the one rule. It must keep every requirement, exception, command, name and reason of all of them. Several short rules that restrict the same kind of action on the same thing (for example, what the agent must leave to the user on a pull request) are one situation. Rules about the same tool but different moments or steps are NOT a merge. Never merge an always rule with one that is not.
- "shorten": one rule is much longer than it needs to be (repetition, filler, a story of how it was learned). Write it shorter, keeping every requirement, exception, command, name and reason. Only when the result is clearly shorter. Prefer rules that are given often.
- "retire": one rule is not needed: another rule in the list already says all of it (name that rule in "why"), or it is about a one-off task that will not come up again. A rule that is rarely given is NOT a reason by itself: a rare rule can be the one that prevents a serious mistake.
- "conflict": two rules cannot both be followed in the same situation. Do not write a rule: the developer decides.

How to decide:
- Be conservative. Most rules are fine as they are; propose nothing for them. An empty list is a good answer.
- A rule appears in at most one proposal.
- Never change what a rule asks for, widen it, narrow it, or add anything that is not in the rules.
- A project rule that looks like a global one is not a merge: leave them. A project rule that differs from a global one is not a conflict either: it is that project's exception.
- A rule the agent was corrected on is one the developer cares about: do not retire it.
- Write rules in the imperative, self-contained, at most 3 sentences, {LANGUAGE}.
- "why" is one plain sentence for the developer saying what is gained.
- At most {MAX} proposals: the ones that save the most context or remove the most confusion.

Respond with JSON only: {"proposals":[{"kind":"merge","ids":["ID1","ID2"],"text":"…","why":"…"},{"kind":"shorten","ids":["ID"],"text":"…","why":"…"},{"kind":"retire","ids":["ID"],"why":"…"},{"kind":"conflict","ids":["ID1","ID2"],"why":"…"}]}`;

const tokens = (text: string) => Math.ceil(text.replace(/\s+/g, " ").trim().length / 4);
const flat = (text: string) => text.replace(/\s+/g, " ").trim();

/** The collection as the model reads it. Ids are short handles (R1, R2…), mapped back by the caller. */
export function curateInput(rules: CurateRule[]): string {
  return rules
    .map((r, i) => {
      const use = r.always
        ? "always rule: given at the start of every session"
        : r.given
          ? `given ${r.given}× in ${r.sessions} sessions in the last 30 days`
          : "not given in the last 30 days";
      return `[R${i + 1}] ${r.scope} · ${tokens(r.body)} tokens · ${use}${r.corrected ? ` · agent corrected ${r.corrected}× despite it` : ""} · ${r.ageDays} days old\n${flat(r.body)}`;
    })
    .join("\n\n");
}

/** A shortened rule has to be this much shorter to be worth a review. */
const SHORTER = 0.85;

/**
 * Asks the model and keeps only what holds up: ids that exist, one proposal per rule, merges
 * within one scope and one kind of rule, texts that are really shorter. Ordered by context saved.
 */
export async function curate(
  llm: LLM,
  rules: CurateRule[],
  opts: { max?: number; language?: string; dropped?: (raw: unknown) => void } = {},
): Promise<CurateProposal[]> {
  if (rules.length < 2) return [];
  const max = opts.max ?? 5;
  const system = CURATE_SYSTEM.replace("{LANGUAGE}", opts.language ? `in ${opts.language}` : "in the language of the rules").replace(
    "{MAX}",
    String(max),
  );
  const out = parseJsonObject(await llm.complete(system, curateInput(rules), "curate")) as { proposals?: unknown };
  const used = new Set<string>();
  const kept: CurateProposal[] = [];
  for (const raw of Array.isArray(out.proposals) ? out.proposals : []) {
    const p = raw as { kind?: unknown; ids?: unknown; text?: unknown; why?: unknown };
    const kind = p.kind as CurateKind;
    const picked = [
      ...new Set(Array.isArray(p.ids) ? p.ids.map((x) => rules[Number(String(x).replace(/^\[?R/i, "").replace(/\]$/, "")) - 1]) : []),
    ];
    if (picked.some((r) => !r) || picked.some((r) => used.has(r!.id))) {
      opts.dropped?.(raw);
      continue;
    }
    const rs = picked as CurateRule[];
    const text = typeof p.text === "string" ? p.text.trim().slice(0, 600) : "";
    const why = typeof p.why === "string" ? flat(p.why).slice(0, 300) : "";
    const before = rs.reduce((a, r) => a + tokens(r.body), 0);
    const weight = (r: CurateRule) => (r.always ? Math.max(r.sessions, 1) : r.given) + 1;
    let saves = 0;
    if (kind === "merge") {
      if (rs.length < 2 || !text || new Set(rs.map((r) => r.scope)).size > 1 || new Set(rs.map((r) => r.always)).size > 1) {
        opts.dropped?.(raw);
        continue;
      }
      if (tokens(text) >= before) {
        opts.dropped?.(raw);
        continue;
      }
      saves = rs.reduce((a, r) => a + tokens(r.body) * weight(r), 0) - tokens(text) * Math.max(...rs.map(weight));
    } else if (kind === "shorten") {
      if (rs.length !== 1 || !text || tokens(text) > before * SHORTER) {
        opts.dropped?.(raw);
        continue;
      }
      saves = (before - tokens(text)) * weight(rs[0]!);
    } else if (kind === "retire") {
      if (rs.length !== 1 || !why || rs[0]!.corrected > 0) {
        opts.dropped?.(raw);
        continue;
      }
      saves = before * weight(rs[0]!);
    } else if (kind === "conflict") {
      if (rs.length !== 2 || !why) {
        opts.dropped?.(raw);
        continue;
      }
    } else {
      opts.dropped?.(raw);
      continue;
    }
    for (const r of rs) used.add(r.id);
    kept.push({
      kind,
      ids: rs.map((r) => r.id),
      ...(kind === "merge" || kind === "shorten" ? { text } : {}),
      why,
      saves: Math.round(saves),
    });
  }
  // Conflicts first (they are wrong today, not only costly), then by what is saved.
  return kept.sort((a, b) => Number(b.kind === "conflict") - Number(a.kind === "conflict") || b.saves - a.saves).slice(0, max);
}
