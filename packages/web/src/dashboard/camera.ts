// Moving around the map: wheel to zoom at the pointer, drag to move.
import { tip } from "./dom";
import { type Box, state } from "./state";

/** What is seen after zooming by `f` around a point, never closer than an eighth of the whole nor far past it. */
export function zoomed(view: Box, whole: Box, f: number, at?: { x: number; y: number }): Box {
  const [x, y, w, height] = view;
  const width = Math.min(whole[2] * 1.4, Math.max(whole[2] / 8, w * f));
  const s = width / w;
  const p = at ?? { x: x + w / 2, y: y + height / 2 };
  return [p.x - (p.x - x) * s, p.y - (p.y - y) * s, width, height * s];
}

export function camera(svg: SVGSVGElement, whole: Box) {
  const look = (box: Box) => {
    state.camera = box;
    svg.setAttribute("viewBox", box.join(" "));
    // Names appear once there is room for them.
    svg.classList.toggle("close", whole[2] / box[2] >= 1.5);
  };
  const view = () => state.camera ?? whole;
  const toMap = () => svg.getScreenCTM()!.inverse();
  const point = (ev: MouseEvent, inverse = toMap()) => new DOMPoint(ev.clientX, ev.clientY).matrixTransform(inverse);
  const zoom = (f: number, at?: { x: number; y: number }) => look(zoomed(view(), whole, f, at));

  svg.addEventListener(
    "wheel",
    (ev) => {
      ev.preventDefault();
      zoom(ev.deltaY > 0 ? 1.12 : 0.89, point(ev));
    },
    { passive: false },
  );
  let drag: { x: number; y: number; view: Box; inverse: DOMMatrix; from: DOMPoint } | null = null;
  svg.addEventListener("pointerdown", (ev) => {
    const inverse = toMap();
    drag = { x: ev.clientX, y: ev.clientY, view: view(), inverse, from: point(ev, inverse) };
    state.dragged = false;
  });
  svg.addEventListener("pointermove", (ev) => {
    if (!drag) return;
    // A click with a shaky hand is still a click.
    if (!state.dragged && Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) < 5) return;
    state.dragged = true;
    svg.setPointerCapture(ev.pointerId);
    svg.classList.add("grabbing");
    tip(null, "");
    const now = point(ev, drag.inverse);
    const [x, y, w, height] = drag.view;
    look([x - (now.x - drag.from.x), y - (now.y - drag.from.y), w, height]);
  });
  const drop = () => {
    drag = null;
    svg.classList.remove("grabbing");
    // The click that ends a drag comes after this and must not open a rule.
    setTimeout(() => {
      state.dragged = false;
    }, 0);
  };
  svg.addEventListener("pointerup", drop);
  svg.addEventListener("pointercancel", drop);

  look(view());
  return { look, zoom };
}
