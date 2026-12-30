import { h, type Kid } from "./dom";

export type Run = { same: string[] } | { del: string[]; ins: string[] };

/**
 * What changed from one wording to the other, word by word. Runs of kept words and of
 * removed and added ones, so a reworded phrase is one change. null when most of the text
 * changed: then the two wordings are easier to read one after the other.
 */
export function diffWords(from: string, to: string): Run[] | null {
  const a = from.trim().split(/\s+/);
  const b = to.trim().split(/\s+/);
  // longest[i][j]: how many words the rest of `a` from i and the rest of `b` from j have in common, in order.
  const longest = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  const at = (i: number, j: number) => longest[i]![j]!;
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) longest[i]![j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  if (at(0, 0) < Math.max(a.length, b.length) * 0.6) return null;

  const runs: Run[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    let last = runs[runs.length - 1];
    if (i < a.length && j < b.length && a[i] === b[j]) {
      if (last && "same" in last) last.same.push(a[i]!);
      else runs.push({ same: [a[i]!] });
      i++;
      j++;
      continue;
    }
    if (!last || "same" in last) runs.push((last = { del: [], ins: [] }));
    if (j < b.length && (i === a.length || at(i, j + 1) >= at(i + 1, j))) last.ins.push(b[j++]!);
    else last.del.push(a[i++]!);
  }
  return runs;
}

/** The new wording with added words marked and removed words struck through. */
export function diffNodes(from: string, to: string): Kid | null {
  return (
    diffWords(from, to)?.map((r, k): Kid => {
      const gap = k ? " " : "";
      if ("same" in r) return [gap, r.same.join(" ")];
      return [
        gap,
        r.del.length ? h("del", {}, r.del.join(" ")) : "",
        r.del.length && r.ins.length ? " " : "",
        r.ins.length ? h("ins", {}, r.ins.join(" ")) : "",
      ];
    }) ?? null
  );
}
