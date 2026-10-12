import { MAP_HALF } from '../config';
import { add, bez, cubicLength, mul, quadToCubic, type Cubic, type V2 } from '../net/geometry';
import type { RSeg } from '../net/network';
import { curveSamples, lotCorners, roadOverLot } from './buildings';
import type { World } from './world';
import { waterDepth } from './water';
import { setZone } from './zoning';

/** Street spacing that fits two rows of back-to-back lots (32 m deep each) plus the street. */
const ROW = 82;

/**
 * A suburban "pod": a curving spine street off an arterial, with cul-de-sacs
 * branching off both sides every 80 m (fishbone), every street lined with
 * houses and every dead end finished with a bulb of pie-shaped lots. Streets
 * that would hit something are left out individually. Returns houses built.
 */
export function layPod(w: World, start: V2, dir: V2, opts: { length?: number; branch?: number; bend?: number; seed?: number } = {}): number {
  const net = w.net;
  let s = (opts.seed ?? 1) >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const L = opts.length ?? 220 + rnd() * 80;
  const perp = { x: -dir.y, y: dir.x };
  const bend = opts.bend ?? (rnd() - 0.5) * 50;
  const spine = quadToCubic(start, add(add(start, mul(dir, L * 0.5)), mul(perp, bend)), add(add(start, mul(dir, L)), mul(perp, bend * 0.4)));
  const from = net.nearestSeg(start, 3); // the road the pod hangs off isn't an obstacle
  const fromNodes = from ? new Set([from.seg.a, from.seg.b]) : new Set<number>();
  const notFrom = (sg: RSeg) => !from || (sg.id !== from.seg.id && !fromNodes.has(sg.a) && !fromNodes.has(sg.b));

  if (!clear(w, curveSamples(spine).slice(6), notFrom, 30)) return 0;
  const before = new Set(net.segs.keys());
  net.addRoad(spine, 'street', 0);
  const spineIds = new Set([...net.segs.keys()].filter((id) => !before.has(id)));

  // Fishbone cul-de-sacs, both sides, one street spacing apart.
  const total = cubicLength(spine);
  const bl = opts.branch ?? 80 + rnd() * 25;
  const branches: Cubic[] = [];
  for (let d = ROW; d <= total - 40; d += ROW) {
    const t = d / total, p = bez(spine, t);
    for (const side of [1, -1]) {
      const out = mul(perp, side), len = bl * (0.8 + rnd() * 0.35);
      const c = quadToCubic(p, add(add(p, mul(out, len * 0.55)), mul(dir, (rnd() - 0.5) * 4)), add(add(p, mul(out, len)), mul(dir, (rnd() - 0.5) * 5)));
      if (clear(w, curveSamples(c).slice(5), (sg) => notFrom(sg) && !spineIds.has(sg.id), 26)) branches.push(c);
    }
  }
  for (const c of branches) net.addRoad(c, 'street', 0);
  let houses = 0;
  for (const seg of [...net.segs.values()]) {
    if (before.has(seg.id) || seg.type !== 'street') continue;
    setZone(seg, 0, 'res-low'); // the developer zones its own streets for houses
    houses += w.subdivide(seg);
  }
  return houses;
}

/** Is the land around these planned street points free of roads and lots? */
function clear(w: World, pts: V2[], counts: (s: RSeg) => boolean, gap: number): boolean {
  for (const q of pts) {
    if (Math.abs(q.x) > MAP_HALF - 60 || Math.abs(q.y) > MAP_HALF - 60) return false;
    if (w.plots && !w.plots.owns(q)) return false; // a subdivision stays on the land its developer was given
    if (w.net.nearestSeg(q, gap, counts)) return false;
    if (waterDepth(q.x, q.y) > -30) return false; // developers don't build bridges
  }
  if (!pts.length) return true;
  const mid = pts[pts.length >> 1];
  for (const b of w.buildings.values()) {
    if (Math.hypot(b.ox - mid.x, b.oy - mid.y) > 400) continue;
    if (roadOverLot(lotCorners(b), pts, 24)) return false;
  }
  return true;
}
