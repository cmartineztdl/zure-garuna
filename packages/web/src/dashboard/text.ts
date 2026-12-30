// Words and numbers as the page shows them. Nothing here touches the page.

export function ago(ts: string): string {
  const d = Math.floor((Date.now() - Date.parse(ts)) / 86400000);
  return d <= 0 ? "today" : d === 1 ? "yesterday" : d < 60 ? `${d} days ago` : `${Math.round(d / 30)} months ago`;
}

export const tokensOf = (t: string) => Math.ceil(t.replace(/\s+/g, " ").trim().length / 4);

const SCOPE_KINDS = ["global", "project", "lang", "stack"];
export function scopeKind(scope: string): string {
  const kind = scope.split(":")[0]!;
  return SCOPE_KINDS.includes(kind) ? kind : "global";
}

export const scopeLabel = (scope: string) => (scope === "global" ? "Everywhere" : scope.slice(scope.indexOf(":") + 1));

/** A scope as a choice in a list: "Only in garuna", "Only for typescript". */
export const scopeChoice = (scope: string) =>
  scope === "global" ? "Everywhere" : `${scope.startsWith("project:") ? "Only in" : "Only for"} ${scopeLabel(scope)}`;

/** "1 rule", "3 rules". */
export const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

export const clip = (text: string, max: number) => (text.length > max ? text.slice(0, max) + "…" : text);

/** 950, 1.2k, 34k, 5.60M */
export const compact = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n);

/** Small amounts keep the decimals that tell them from nothing. */
export const usd = (c: number | null) => (c === null ? "–" : c < 0.01 && c > 0 ? `$${c.toFixed(4)}` : `$${c.toFixed(2)}`);

export const percent = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "–");

/** The parts of a text field: one per line, or separated by commas. */
export const lines = (text: string) => parts(text, "\n");
export const commas = (text: string) => parts(text, ",");
const parts = (text: string, by: string) =>
  text
    .split(by)
    .map((x) => x.trim())
    .filter(Boolean);

/** A number in [0, 1) that is always the same for the same id: the picture must not change between visits. */
export function seeded(id: string, salt: number): number {
  let x = salt | 0;
  for (const c of id) x = (Math.imul(x, 31) + c.charCodeAt(0)) >>> 0;
  return (x % 10007) / 10007;
}
