import { closest, cubicLength, dot, norm, tangent, type V2 } from './geometry';
import type { RNode, RoadNetwork, RSeg } from './network';

/**
 * Where a planned ramp's end goes on the road it was laid out on. The plain way of ending a road (RoadNetwork.resolve)
 * takes whatever is near: a node of a street passing underneath, another ramp, or the first road whose width covers
 * the point. A ramp has to meet its own road: the carriageway running its way, at its height.
 */

const SURFACE = new Set<RSeg['type']>(['street', 'avenue', 'stroad']);
/** How far off a highway's middle line a ramp's end may be planned (a copy of the highway lying along it, at most). */
const ON_HIGHWAY = 4;
/** ...and off a road's. */
const ON_ROAD = 1.5;
/** Closer than this to an end of its piece, a ramp's end takes that end's node: no sliver of road between them. */
const NO_SLIVER = 6;
/** Runs of highway longer than this all count as the same (it is only there to tell a leftover piece from the road). */
const LONG_RUN = 1500;

/** How much highway a piece is joined up with, as far as LONG_RUN. */
export function highwayRun(net: RoadNetwork, s: RSeg): number {
  const seen = new Set([s.id]), todo = [s];
  let run = 0;
  while (todo.length && run < LONG_RUN) {
    const o = todo.pop()!;
    run += cubicLength(net.cubic(o));
    for (const n of [o.a, o.b]) for (const q of net.segsAt(n)) if (q.type === 'highway' && !seen.has(q.id)) { seen.add(q.id); todo.push(q); }
  }
  return Math.min(run, LONG_RUN);
}

/** The piece of this carriageway to use at p: itself, unless it is a leftover copy lying along more of the highway than it has. */
export function mainCarriageway(net: RoadNetwork, s: RSeg, p: V2): RSeg {
  const c0 = net.cubic(s), h0 = closest(c0, p), d0 = tangent(c0, h0.t), lv = net.levelAt(s, h0.t);
  let best = s, run = highwayRun(net, s);
  for (const o of net.segsIn(p.x - ON_HIGHWAY, p.y - ON_HIGHWAY, p.x + ON_HIGHWAY, p.y + ON_HIGHWAY)) {
    if (o === s || o.type !== 'highway' || o.tunnel) continue;
    const c = net.cubic(o), h = closest(c, p);
    if (h.d > ON_HIGHWAY + h0.d || dot(tangent(c, h.t), d0) < 0.8 || Math.abs(net.levelAt(o, h.t) - lv) > 0.95) continue;
    const r = highwayRun(net, o);
    if (r > run) { run = r; best = o; }
  }
  return best;
}

/**
 * The node for a ramp's end at p, travelling `heading` there at this height: on a highway running that way (a real one
 * before a leftover copy of it, and of two alike the nearer), else on a road. Null if neither is there: then it is
 * only a road's end like any other.
 */
export function rampEndNode(net: RoadNetwork, p: V2, heading: V2, level: number): RNode | null {
  let best: { s: RSeg; t: number; d: number; run: number } | null = null;
  const d = norm(heading), r = ON_HIGHWAY;
  for (const s of net.segsIn(p.x - r, p.y - r, p.x + r, p.y + r)) {
    if (s.tunnel || s.type !== 'highway') continue;
    const c = net.cubic(s), h = closest(c, p);
    if (h.d > ON_HIGHWAY || dot(tangent(c, h.t), d) < 0.5 || Math.abs(net.levelAt(s, h.t) - level) > 0.95) continue;
    const run = highwayRun(net, s);
    if (!best || run > best.run || (run === best.run && h.d < best.d)) best = { s, t: h.t, d: h.d, run };
  }
  if (!best) for (const s of net.segsIn(p.x - r, p.y - r, p.x + r, p.y + r)) {
    if (s.tunnel || !SURFACE.has(s.type)) continue;
    const h = closest(net.cubic(s), p);
    if (h.d > ON_ROAD || Math.abs(net.levelAt(s, h.t) - level) > 0.5 || (best && h.d >= best.d)) continue;
    best = { s, t: h.t, d: h.d, run: 0 };
  }
  if (!best) return null;
  const c = net.cubic(best.s), len = cubicLength(c);
  if (best.t * len < NO_SLIVER) return net.nodes.get(best.s.a) ?? null;
  if ((1 - best.t) * len < NO_SLIVER) return net.nodes.get(best.s.b) ?? null;
  return net.splitSeg(best.s.id, best.t);
}
