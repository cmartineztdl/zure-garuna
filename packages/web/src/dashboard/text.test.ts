import { expect, test } from "bun:test";
import { ago, clip, commas, compact, lines, percent, scopeChoice, scopeKind, scopeLabel, seeded, usd } from "./text";

test("numbers are short but not misleading", () => {
  expect([950, 1234, 34_567, 5_600_000].map(compact)).toEqual(["950", "1.2k", "35k", "5.60M"]);
  expect([null, 0, 0.0012, 1.5].map(usd)).toEqual(["–", "$0.00", "$0.0012", "$1.50"]);
  expect([percent(1, 3), percent(0, 0)]).toEqual(["33%", "–"]);
});

test("dates are told from today", () => {
  const back = (days: number) => ago(new Date(Date.now() - days * 86_400_000).toISOString());
  expect([0, 1, 12, 90].map(back)).toEqual(["today", "yesterday", "12 days ago", "3 months ago"]);
});

test("scopes in words", () => {
  expect(["global", "project:shop", "lang:go"].map(scopeChoice)).toEqual(["Everywhere", "Only in shop", "Only for go"]);
  expect(scopeLabel("project:a:b")).toBe("a:b");
  expect(scopeKind("other:x")).toBe("global");
});

test("fields split into parts, without empty ones", () => {
  expect(lines(" a \n\n b,c ")).toEqual(["a", "b,c"]);
  expect(commas("a, ,b")).toEqual(["a", "b"]);
  expect(clip("abcdef", 3)).toBe("abc…");
});

test("a seeded number stays the same and within [0, 1)", () => {
  expect(seeded("01ABC", 3)).toBe(seeded("01ABC", 3));
  for (const id of ["", "a", "01KZ"]) expect(seeded(id, 7) >= 0 && seeded(id, 7) < 1).toBe(true);
});
