import { ROAD_TYPES, highwaySpacing } from './roadTypes';
import { bez, cubicLength, tangent, type V2 } from './geometry';
import type { RoadNetwork, RSeg } from './network';

/** The stretch of a tunnel that goes, as a part of its piece of road: [t0, t1] along it. */
export interface TunnelSpan { seg: RSeg; t0: number; t1: number }

/** How far from a part of a tunnel the rest of it is not left behind on its own (metres): a stub this short goes too. */
const STUB = 12;

/** The pieces of tunnel running on from seg, to where it comes up, ends or meets another road. Only those `may` allows: a run stops at the first it doesn't. */
function runFrom(net: RoadNetwork, seg: RSeg, may: (s: RSeg) => boolean): RSeg[] {
  const out = new Map([[seg.id, seg]]);
  for (const start of [seg.a, seg.b]) {
    let node = start;
    for (let guard = 0; guard < 500; guard++) {
      const at = net.segsAt(node), next = at.find((o) => !out.has(o.id));
      if (at.length !== 2 || !next || !next.tunnel || next.type !== seg.type || !may(next)) break;
      out.set(next.id, next);
      node = next.a === node ? next.b : next.a;
    }
  }
  return [...out.values()];
}

/**
 * All of the tunnel that seg is part of, as the player sees it: the pieces of it from end to end, and, for a two-way
 * highway, the other carriageway beside it, drawn the other way round.
 */
export function tunnelRun(net: RoadNetwork, seg: RSeg, may: (s: RSeg) => boolean = () => true): RSeg[] {
  const run = runFrom(net, seg, may);
  if (seg.type !== 'highway') return run;
  const c = net.cubic(seg), m = bez(c, 0.5), tg = tangent(c, 0.5), gap = highwaySpacing(ROAD_TYPES.highway.lanes), own = new Set(run.map((s) => s.id));
  const twin = net.nearestSeg(m, gap * 1.5, (o) => {
    if (!o.tunnel || o.type !== 'highway' || own.has(o.id) || !may(o)) return false;
    const ok = net.cubic(o), t = tangent(ok, 0.5);
    return t.x * tg.x + t.y * tg.y < 0;
  });
  return twin ? [...run, ...runFrom(net, twin.seg, may)] : run;
}

/** Is p inside this outline? */
function inside(poly: readonly V2[], p: V2): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

/** The parts of the tunnels `may` allows that lie inside an outline on the map, cut where they cross its edge. */
export function tunnelSpans(net: RoadNetwork, poly: readonly V2[], may: (s: RSeg) => boolean = () => true): TunnelSpan[] {
  const xs = poly.map((p) => p.x), ys = poly.map((p) => p.y), out: TunnelSpan[] = [];
  for (const s of net.segsIn(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys))) {
    if (!s.tunnel || !may(s)) continue;
    const c = net.cubic(s), len = cubicLength(c), n = Math.max(2, Math.ceil(len / 5));
    let from = -1;
    for (let k = 0; k <= n + 1; k++) {
      const on = k <= n && inside(poly, bez(c, k / n));
      if (on && from < 0) from = k;
      if (!on && from >= 0) {
        const t0 = (from / n) * len < STUB ? 0 : from / n, t1 = (1 - (k - 1) / n) * len < STUB ? 1 : (k - 1) / n;
        if (t1 > t0) out.push({ seg: s, t0, t1 });
        from = -1;
      }
    }
  }
  return out;
}

/** All of each of these pieces. */
export const whole = (segs: readonly RSeg[]): TunnelSpan[] => segs.map((seg) => ({ seg, t0: 0, t1: 1 }));

/** How long these spans are, in metres. */
export const spansLength = (net: RoadNetwork, spans: readonly TunnelSpan[]): number =>
  spans.reduce((m, s) => m + cubicLength(net.cubic(s.seg)) * (s.t1 - s.t0), 0);

/** How much road these spans are to a player: a two-way highway's carriageways count as one road. */
export function roadLength(net: RoadNetwork, spans: readonly TunnelSpan[]): number {
  const dirs = spans.filter((s) => s.seg.type === 'highway').map((s) => tangent(net.cubic(s.seg), 0.5));
  const both = dirs.some((a) => dirs.some((b) => a.x * b.x + a.y * b.y < 0));
  return spansLength(net, spans) / (both ? 2 : 1);
}

/** Take these spans away, splitting a piece of road round a part of it. */
export function cutSpans(net: RoadNetwork, spans: readonly TunnelSpan[]): void {
  const bySeg = new Map<number, TunnelSpan[]>();
  for (const s of spans) (bySeg.get(s.seg.id) ?? bySeg.set(s.seg.id, []).get(s.seg.id)!).push(s);
  for (const [first, parts] of bySeg) {
    // From the far end back: what is left of the piece always starts where it did, so the part before keeps its place along it.
    let id = first, end = 1;
    for (const { t0, t1 } of parts.sort((a, b) => b.t0 - a.t0)) {
      if (t1 < end) { const two = net.splitAt(id, t1 / end); if (!two) continue; id = two[0]; end = t1; }
      if (t0 > 0) {
        const two = net.splitAt(id, t0 / end);
        if (!two) continue;
        net.removeSeg(two[1]);
        id = two[0]; end = t0;
      } else net.removeSeg(id);
    }
  }
}
