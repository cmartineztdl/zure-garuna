import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { CASES, NOTES } from "./fixtures/retrieval";
import { CLUSTER_NOTES, DISTRACTORS, EXTRA_CASES } from "./fixtures/retrieval-extended";
import { createLLM, loadConfig, translateRules } from "./internals";

const dir = join(import.meta.dir, "fixtures");
const llm = createLLM(loadConfig().extractor);
if (!llm) throw new Error("no extractor configured");
const notes: Record<string, string> = { ...NOTES, ...CLUSTER_NOTES, ...Object.fromEntries(DISTRACTORS.map((d, i) => [`d${i}`, d])) };

async function toSpanish(texts: string[]): Promise<(string | null)[]> {
  const out: (string | null)[] = [];
  for (let i = 0; i < texts.length; i += 20) {
    out.push(...(await translateRules(llm!, texts.slice(i, i + 20), "Spanish")));
    console.error(`${Math.min(i + 20, texts.length)}/${texts.length}`);
  }
  return out;
}

const keys = Object.keys(notes);
const bodies = await toSpanish(keys.map((k) => notes[k]!));
const translations: Record<string, { text: string }> = {};
for (const [i, k] of keys.entries()) if (bodies[i]) translations[k] = { text: bodies[i] };
writeFileSync(join(dir, "retrieval-translations-es.json"), JSON.stringify(translations, null, 1) + "\n");

const prompts = [
  ...new Set([...CASES, ...EXTRA_CASES].flatMap((c: { prompt: string; prev?: string }) => [c.prompt, ...(c.prev ? [c.prev] : [])])),
];
const es = await toSpanish(prompts);
writeFileSync(
  join(dir, "retrieval-prompts-es.json"),
  JSON.stringify(Object.fromEntries(prompts.flatMap((p, i) => (es[i] ? [[p, es[i]]] : []))), null, 1) + "\n",
);
