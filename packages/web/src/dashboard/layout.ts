// Where the map of memory puts each rule. Only arithmetic: the same rules always give the same picture.
import type { Note } from "../wire";
import { seeded } from "./text";

export interface Region {
  scope: string;
  members: Note[];
  x: number;
  y: number;
  r: number;
}
export interface Layout {
  regions: Region[];
  pos: Record<string, { x: number; y: number }>;
  box: [number, number, number, number];
}

/** Between two neurons. */
const STEP = 44;

/**
 * Each place rules apply to is a region; "Everywhere" sits in the middle and the others pack
 * around it. Inside a region the neurons follow a sunflower spiral, the most connected in the
 * middle, so they never overlap and nothing has to be simulated.
 */
export function neuronLayout(notes: Note[], linkCount: (id: string) => number): Layout {
  const byScope = new Map<string, Note[]>();
  for (const n of notes) byScope.set(n.meta.scope, [...(byScope.get(n.meta.scope) ?? []), n]);
  const scopes = [...byScope].sort(([a, inA], [b, inB]) =>
    a === "global" ? -1 : b === "global" ? 1 : inB.length - inA.length || a.localeCompare(b),
  );
  const regions = scopes.map(([scope, all], i): Region => {
    const members = all.sort((a, b) => linkCount(b.meta.id) - linkCount(a.meta.id) || (a.meta.id < b.meta.id ? -1 : 1));
    const angle = (i / Math.max(1, scopes.length - 1)) * 2 * Math.PI + 0.6;
    return {
      scope,
      members,
      r: Math.max(70, STEP * Math.sqrt(members.length) + 34),
      x: i === 0 ? 0 : Math.cos(angle) * 400,
      y: i === 0 ? 0 : Math.sin(angle) * 300,
    };
  });
  pack(regions);

  const pos: Layout["pos"] = {};
  for (const R of regions)
    R.members.forEach((n, i) => {
      const rad = STEP * Math.sqrt(i + 0.35);
      const th = i * 2.399963 + seeded(R.scope, 3) * 6.28;
      pos[n.meta.id] = { x: R.x + Math.cos(th) * rad, y: R.y + Math.sin(th) * rad };
    });

  const pad = 40;
  const x0 = Math.min(...regions.map((R) => R.x - R.r)) - pad;
  const y0 = Math.min(...regions.map((R) => R.y - R.r)) - pad - 20;
  const x1 = Math.max(...regions.map((R) => R.x + R.r)) + pad;
  const y1 = Math.max(...regions.map((R) => R.y + R.r)) + pad;
  return { regions, pos, box: [x0, y0, x1 - x0, y1 - y0] };
}

/** Pulls the regions towards the first one, which stays put, and pushes apart those that touch. */
function pack(regions: Region[]): void {
  const fixed = regions[0];
  for (let round = 0; round < 400; round++)
    regions.forEach((A, i) => {
      if (A !== fixed) {
        A.x -= A.x * 0.02;
        A.y -= A.y * 0.03;
      }
      for (const B of regions.slice(i + 1)) {
        const dx = B.x - A.x;
        const dy = B.y - A.y;
        const d = Math.hypot(dx, dy) || 1;
        const want = A.r + B.r + 46;
        if (d >= want) continue;
        const push = (want - d) / d;
        const share = A === fixed ? 0 : 0.5;
        A.x -= dx * push * share;
        A.y -= dy * push * share;
        B.x += dx * push * (1 - share);
        B.y += dy * push * (1 - share);
      }
    });
}

/** The outline of a region: a circle that wobbles a little, so it reads as tissue, not as a chart. */
export function lobePath(R: Region): string {
  const N = 14;
  const pts = Array.from({ length: N }, (_, i): [number, number] => {
    const t = (i / N) * 2 * Math.PI;
    const r = R.r * (1 + 0.05 * Math.sin(3 * t + seeded(R.scope, 5) * 6) + 0.035 * Math.sin(5 * t + seeded(R.scope, 9) * 6));
    return [R.x + Math.cos(t) * r, R.y + Math.sin(t) * r];
  });
  const point = (i: number) => pts[i % N]!;
  const mid = (i: number) => `${(point(i)[0] + point(i + 1)[0]) / 2} ${(point(i)[1] + point(i + 1)[1]) / 2}`;
  return `M${mid(N - 1)}${pts.map((p, i) => ` Q${p.join(" ")} ${mid(i)}`).join("")}Z`;
}
