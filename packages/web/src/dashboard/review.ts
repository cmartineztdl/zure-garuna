// What a card in the inbox adds: what a decision needs, in the order it is asked.
import type { InboxContext, Note } from "../wire";
import { draftOne } from "./actions";
import { h, type Kid, where } from "./dom";
import { noteById, reasonText, usageOf } from "./state";
import { ago, scopeLabel, tokensOf } from "./text";

/** What kind of decision it is, as the card's title. `reason` is how upkeep and learning word theirs. */
export function proposalTitle(n: Note, replaces: number): string {
  const reason = n.meta.reason ?? "";
  if (!replaces) return n.meta.kind === "discovery" ? "Something the agent found out" : "New lesson";
  if (reason.startsWith("Merges")) return `One rule in place of these ${replaces}`;
  if (reason.startsWith("Clearer")) return "A clearer wording of a rule in use";
  if (reason.startsWith("Adds to")) return "A rule in use, with what a later session added";
  if (reason.startsWith("The same rule is in use")) return "One rule for every project in place of a project rule";
  if (reason.startsWith("The same rule")) return `One rule for every project in place of ${replaces} project rules`;
  return "A replacement for a rule in use";
}

const fact = (label: string, ...kids: Kid[]) => h("div", { class: "fact" }, h("span", { class: "k" }, label), h("div", {}, kids));
const given = (n: Note) => {
  const u = usageOf(n.meta.id);
  return u ? `given ${u.total}×, last ${ago(u.last)}` : "never given";
};

/** `marked`: the card's text already shows what changes from the one rule it replaces. */
export const facts = (n: Note, replaced: Note[], marked: boolean) =>
  h("div", { class: "facts" }, whatChanges(n, replaced, marked), whyProposed(n, !replaced.length), comesUp(n));

function whatChanges(n: Note, replaced: Note[], marked: boolean): Kid {
  const [only] = replaced;
  const reason = n.meta.reason ?? "";
  if (!only) return null;
  const says: Kid =
    replaced.length > 1
      ? [
          h("div", {}, `Approve replaces these ${replaced.length} rules with the one above; Reject keeps them as they are:`),
          h(
            "ul",
            {},
            replaced.map((x) => h("li", {}, h("div", {}, x.body), h("span", { class: "muted" }, where(x.meta.scope), `, ${given(x)}`))),
          ),
        ]
      : marked
        ? h(
            "div",
            {},
            "Approve replaces the rule in use with the text above (",
            h("ins", {}, "added"),
            ", ",
            h("del", {}, "removed"),
            "); Reject keeps it as it is.",
          )
        : [
            h("div", {}, "Approve replaces the rule in use with the text above; Reject keeps it as it is. The rule in use says:"),
            h("blockquote", {}, only.body),
          ];
  const before = replaced.reduce((sum, x) => sum + tokensOf(x.body), 0);
  const after = tokensOf(n.body);
  const change = after > before ? ` (${after - before} more)` : after < before ? ` (${before - after} fewer)` : "";
  const wider = n.meta.scope === "global" ? replaced.filter((x) => x.meta.scope !== "global").map((x) => scopeLabel(x.meta.scope)) : [];
  return fact(
    "What changes",
    says,
    h(
      "div",
      { class: "muted" },
      `About ${before} → ${after} tokens each time it is given${change}.`,
      replaced.length === 1 ? ` The rule in use: ${given(only)}.` : "",
      wider.length ? ` It would apply in every project, not only in ${[...new Set(wider)].join(", ")}.` : "",
    ),
    reason && !reason.startsWith("Merges") ? h("div", {}, reason) : null,
  );
}

/** `fresh`: it replaces nothing, so its reason (why it was not written on its own) is told here. */
function whyProposed(n: Note, fresh: boolean): Kid {
  const { source, kind, confidence, evidence = {}, seen = 1, reason } = n.meta;
  const upkeep = source.agent === "tidy";
  const strength = upkeep
    ? "Proposed by upkeep from rules already in use, not from a session."
    : fresh && reason
      ? reason
      : kind === "discovery"
        ? "The agent found this out in a session; you did not say it."
        : confidence >= 0.85
          ? "You said it explicitly."
          : "Inferred from the session; you did not state it as a rule.";
  return fact(
    "Why",
    evidence.said ? h("blockquote", {}, `“${evidence.said}”`) : null,
    evidence.why ? h("div", {}, evidence.why) : null,
    h(
      "div",
      { class: "muted" },
      strength,
      seen > 1 && !upkeep ? ` It came up again: ${seen} sessions so far.` : "",
      upkeep ? "" : ` ${[source.project, source.date].filter(Boolean).join(" · ")}.`,
      !evidence.said && !evidence.why && !upkeep && !reason ? " Learned before lessons kept what was said in the session." : "",
    ),
  );
}

function comesUp(n: Note): Kid {
  if (n.meta.tags.includes("always")) return fact("Comes up", "At the start of every session, whatever the task.");
  const examples = (n.meta.examples ?? []).slice(0, 2);
  const triggers = n.meta.triggers ?? [];
  const scope = scopeLabel(n.meta.scope);
  return fact(
    "Comes up",
    examples.length
      ? [h("div", { class: "muted" }, `${scope}, for requests like:`), examples.map((x) => h("span", { class: "ex" }, `“${x}”`))]
      : h("div", { class: "muted" }, `${scope}. No example prompts yet: it is matched by the rule text.`),
    triggers.length
      ? h(
          "div",
          { class: "muted" },
          "Also whenever the agent is about to run ",
          triggers.map((t, i) => [i ? ", " : "", h("code", {}, t)]),
          ". That command waits once, so the agent reads the rule first.",
        )
      : null,
  );
}

/** What a waiting lesson sits next to: a rule in use that says nearly the same, or one turned down before. */
export function neighbours(n: Note, ctx: InboxContext[string], dropAsCovered: () => HTMLButtonElement): Kid {
  const inUse = ctx.active.map((x) => noteById(x.id)).filter((o) => o && !n.meta.supersedes.includes(o.meta.id)) as Note[];
  const turnedDown = noteById(ctx.rejected?.id);
  const reason = ctx.rejected?.reason;
  return [
    inUse.map((o) => {
      const near = h("div", { class: "near" });
      const drop = dropAsCovered();
      drop.title = "Rejects this lesson as already covered. The rule in use stays as it is.";
      const fold = draftOne(() => near, {
        ids: [o.meta.id, n.meta.id],
        fallback: o.body,
        waiting: "Writing one rule from both… this takes about 10 seconds.",
        says: "This one rule replaces the rule in use and this lesson. Both move to Retired, where you can undo it.",
        save: "Save as the one rule",
      });
      near.append(
        h("b", {}, "A rule in use says nearly the same"),
        " ",
        where(o.meta.scope),
        h("div", {}, o.body),
        h(
          "div",
          { class: "actions" },
          drop,
          h(
            "button",
            { class: "btn", title: "Drafts one rule that says what both say. Nothing changes until you save.", onclick: fold },
            "Write one rule from both…",
          ),
        ),
      );
      return near;
    }),
    turnedDown
      ? h(
          "div",
          { class: "near" },
          h("b", {}, "Close to a lesson you turned down"),
          h("span", { class: "muted" }, reason ? `: ${reasonText(reason)}` : ""),
          h("div", {}, turnedDown.body),
        )
      : null,
  ];
}
