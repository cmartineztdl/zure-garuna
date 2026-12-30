// Building the page. Everything a note says goes in as a text node, never as HTML.
import { scopeKind, scopeLabel } from "./text";

export type Kid = Node | string | number | false | null | undefined | readonly Kid[];
type Value = string | number | boolean | null | undefined;
type Handlers<E> = { [K in keyof HTMLElementEventMap as `on${K}`]?: (ev: HTMLElementEventMap[K] & { currentTarget: E }) => unknown };
type Attrs<E> = Handlers<E> & { [name: string]: Value | ((ev: never) => unknown) };

function fill<E extends Element>(el: E, attrs: object, kids: Kid[]): E {
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const kid of flat(kids)) el.append(kid);
  return el;
}

/** What is really there, in one list: without the parts that were left out. */
export const flat = (kids: Kid): (Node | string)[] =>
  ([kids] as unknown[]).flat(Infinity).flatMap((kid) => (kid == null || kid === false ? [] : [kid instanceof Node ? kid : String(kid)]));

export const h = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs<HTMLElementTagNameMap[K]> = {}, ...kids: Kid[]) =>
  fill(document.createElement(tag), attrs, kids);

export const sv = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs<SVGElementTagNameMap[K]> = {}, ...kids: Kid[]) =>
  fill(document.createElementNS("http://www.w3.org/2000/svg", tag), attrs, kids);

/** An element of dashboard.html. */
export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`the page has no #${id}`);
  return el as T;
}

export const mark = () => sv("svg", { class: "mark", "aria-hidden": "true" }, sv("use", { href: "#mark" }));

export const where = (scope: string) =>
  h("span", { class: "where", title: scope }, h("i", { class: `dot k-${scopeKind(scope)}` }), scopeLabel(scope));

export function showError(e: unknown): void {
  const box = byId("error");
  box.textContent = e ? String((e as Error).message || e) : "";
  box.hidden = !e;
}

let tipEl: HTMLElement | undefined;

/** The text that follows the pointer. An empty text hides it. */
export function tip(at: { clientX: number; clientY: number } | null, text: string, wide = false): void {
  tipEl ??= document.body.appendChild(h("div", { class: "tip", hidden: true }));
  tipEl.classList.toggle("wide", wide);
  tipEl.hidden = !text;
  if (!text || !at) return;
  tipEl.textContent = text;
  tipEl.style.left = Math.min(at.clientX + 12, window.innerWidth - tipEl.offsetWidth - 8) + "px";
  tipEl.style.top = (wide ? Math.min(at.clientY + 16, window.innerHeight - tipEl.offsetHeight - 8) : at.clientY - 34) + "px";
}
