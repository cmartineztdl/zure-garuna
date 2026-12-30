import { h, type Kid } from "./dom";

/** A column's title; numbers are aligned to the right. */
export interface Column {
  title: string;
  num?: boolean;
  hint?: string;
}
export const col = (title: string, hint?: string): Column => ({ title, hint });
export const num = (title: string, hint?: string): Column => ({ title, hint, num: true });

export interface Row {
  cells: Kid[];
  /** By column, what a cell says on hover. */
  hints?: Record<number, string>;
  title?: string;
  open?: () => void;
}

export function table(columns: Column[], rows: Row[], style?: string): HTMLElement {
  const cls = (i: number) => (columns[i]?.num ? "n" : null);
  return h(
    "table",
    { style },
    h(
      "thead",
      {},
      h(
        "tr",
        {},
        columns.map((c, i) => h("th", { class: cls(i), title: c.hint }, c.title)),
      ),
    ),
    h(
      "tbody",
      {},
      rows.map((r) =>
        h(
          "tr",
          { class: r.open ? "clickable" : null, title: r.title, ...(r.open ? { onclick: r.open } : {}) },
          r.cells.map((cell, i) => h("td", { class: cls(i), title: r.hints?.[i] }, cell)),
        ),
      ),
    ),
  );
}
