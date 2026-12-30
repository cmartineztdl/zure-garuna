import type { Note, WhyRow } from "../wire";
import { act } from "./actions";
import { patch, post } from "./api";
import { flat, h, type Kid, showError } from "./dom";
import { state } from "./state";
import { commas, lines } from "./text";

/**
 * What makes a rule come up, kept apart from what the agent is told: a line for the situation,
 * example prompts, prompts it must stay out of, and words that always bring it up. All of it
 * can be changed and tried against a prompt before anything is saved.
 */
export function matchPanel(n: Note): Node | null {
  const { status, id } = n.meta;
  if (status !== "active" && status !== "inbox") return null;
  const key = "w:" + id;
  const panel = (...kids: Kid[]) =>
    h(
      "details",
      { class: "when", open: !!state.open[key], ontoggle: (ev) => (state.open[key] = ev.currentTarget.open) },
      h("summary", {}, "When it comes up"),
      kids,
    );
  if (n.meta.tags.includes("always"))
    return panel(h("p", {}, 'At the start of every session (it has the tag "always"), not matched to prompts.'));

  const situation = h("input", {
    type: "text",
    value: n.meta.when || "",
    placeholder: "e.g. Writing to Jira: creating, editing or commenting on a ticket",
  });
  const examples = h("textarea", { rows: 4 }, (n.meta.examples ?? []).join("\n"));
  const notFor = h("textarea", { rows: 2 }, (n.meta.not ?? []).join("\n"));
  const triggers = h("input", { type: "text", value: (n.meta.triggers ?? []).join(", "), placeholder: "acli, jira, mcp__*slack*" });
  const draft = () => ({
    when: situation.value.trim(),
    examples: lines(examples.value),
    not: lines(notFor.value),
    triggers: commas(triggers.value),
  });

  const saved = JSON.stringify(draft());
  const save = act("Save", () => patch(`/api/notes/${id}`, draft()), "primary");
  save.disabled = true;
  const unsaved = h("span", { class: "muted" });
  const changed = () => {
    const dirty = JSON.stringify(draft()) !== saved;
    save.disabled = !dirty;
    unsaved.textContent = dirty ? "Not saved yet: tests use what is written here." : "";
  };
  for (const f of [situation, examples, notFor, triggers]) f.addEventListener("input", changed);

  const verdict = h("div", { class: "verdict", "aria-live": "polite" });
  const prompt = h("input", {
    type: "text",
    placeholder: "Try a prompt…",
    "aria-label": "Try a prompt against this rule",
    onkeydown: (ev) => ev.key === "Enter" && tryIt(),
  });
  const addTo = (field: HTMLTextAreaElement, label: string) => {
    const add = () => {
      field.value = [...lines(field.value), prompt.value.trim()].join("\n");
      changed();
      tryIt();
    };
    return h("button", { class: "btn", onclick: add }, label);
  };
  const tryIt = async () => {
    const text = prompt.value.trim();
    if (!text) return;
    try {
      const { row } = await post<{ row: WhyRow | null }>("/api/why", { prompt: text, id, draft: draft() });
      if (!row) return verdict.replaceChildren("Not matched to prompts.");
      const has = (field: HTMLTextAreaElement) => lines(field.value).includes(text);
      const { head, why } = explain(row);
      verdict.replaceChildren(
        ...flat([
          h("b", { class: row.chosen ? "yes" : "no" }, head),
          why,
          !row.chosen && !row.blocked && !has(examples) ? addTo(examples, "It should: add as example") : null,
          row.chosen && !row.trigger && !has(notFor) ? addTo(notFor, 'It should not: add to "not for"') : null,
        ]),
      );
    } catch (e) {
      showError(e);
    }
  };

  const field = (title: string, hint: string, el: Node) => h("label", {}, h("span", {}, h("b", {}, title), " ", h("small", {}, hint)), el);
  const closer =
    "a prompt, or a command the agent is about to run, is much closer in meaning to what is written here than ordinary requests are.";
  return panel(
    h(
      "p",
      {},
      status === "inbox"
        ? `Once approved, it comes up when ${closer}`
        : `When ${closer} The rule text above is what the agent is told; this is only for finding it.`,
    ),
    h(
      "div",
      { class: "match" },
      field(
        "Situation",
        "one line. When filled in, prompts are compared with it instead of the rule text, so the rule can be reworded freely.",
        situation,
      ),
      field("Example prompts", "one per line: requests where the rule matters.", examples),
      field("Not for", "one per line: requests it must stay out of.", notFor),
      field(
        "Always when it says",
        "words or phrases, comma separated (* is a wildcard). Checked in prompts, commands and tool names.",
        triggers,
      ),
    ),
    h("div", { class: "try" }, prompt, h("button", { class: "btn", onclick: tryIt }, "Test"), save),
    unsaved,
    verdict,
  );
}

/** Whether a tried prompt would bring the rule up, and why, in words. */
export function explain(row: WhyRow): { head: string; why: string } {
  if (row.trigger) return { head: "Would be added: ", why: `the prompt contains "${row.trigger}".` };
  if (row.blocked) return { head: "Would not be added: ", why: 'the prompt is closer to one of the "not for" prompts.' };
  const head = row.chosen
    ? "Would be added. "
    : row.pass
      ? "Reaches the bar, but another rule fits better. "
      : row.far
        ? "Would not be added: too far in meaning. "
        : "Would not be added. ";
  // Stems are cut at five letters.
  const shared = row.shared.map((w) => (w.length === 5 ? w + "…" : w)).join(", ");
  const bonus = row.bonus ? ` + ${row.bonus.toFixed(1)} for ${shared ? `words in common (${shared})` : "being a project rule"}` : "";
  return { head, why: `Scores ${row.total.toFixed(1)} of the ${row.need} needed: meaning ${row.base.toFixed(1)}${bonus}.` };
}
