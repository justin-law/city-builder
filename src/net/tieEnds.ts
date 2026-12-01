import { MAP_HALF } from '../config';
import { closest, cubicLength, dist, tangent, type Cubic, type V2 } from './geometry';
import type { RoadNetwork, RSeg } from './network';
import type { RoadTypeId } from './roadTypes';

/** Ordinary roads, which meet at grade: these are the ones whose near misses become junctions. */
const TIES = new Set<RoadTypeId>(['street', 'avenue', 'stroad']);
/**
 * How far past a road's kerb a dead end still joins it, and how long a stub left poking out past a junction may be
 * and still be cut off (m). More than the shortest road that can be built: a gap that size can't be closed by hand.
 */
export const TIE_GAP = 10;
const LEVEL_TOL = 0.4;

/** The way a road heads out of its dead end at node n. */
function outward(net: RoadNetwork, s: RSeg, n: number): V2 {
  const t = tangent(net.cubic(s), s.a === n ? 0 : 1);
  return s.a === n ? { x: -t.x, y: -t.y } : t;
}

/** Whether a segment is (near enough) straight: its control points lie on the line between its ends. */
function isStraight(c: Cubic): boolean {
  const d = { x: c.p3.x - c.p0.x, y: c.p3.y - c.p0.y }, L = Math.hypot(d.x, d.y) || 1;
  const off = (p: V2) => Math.abs((p.x - c.p0.x) * d.y - (p.y - c.p0.y) * d.x) / L;
  return off(c.p1) < 0.5 && off(c.p2) < 0.5;
}

/**
 * Join the dead end at node n to the nearest road it stops just short of (or runs just past), if there is one
 * within reach, and it heads that way. `onto` limits which roads it may join. Returns whether it joined.
 */
function tieEnd(net: RoadNetwork, n: number, onto: (s: RSeg) => boolean): boolean {
  const node = net.nodes.get(n), at = net.segsAt(n);
  if (!node || at.length !== 1 || !TIES.has(at[0].type)) return false;
  if (node.border || Math.abs(node.x) > MAP_HALF - 0.5 || Math.abs(node.y) > MAP_HALF - 0.5) return false; // (it carries on in the next cell)
  const mine = at[0], out = outward(net, mine, n), r = TIE_GAP + 12;
  let best: { s: RSeg; t: number; d: number } | null = null;
  for (const s of net.segsIn(node.x - r, node.y - r, node.x + r, node.y + r)) {
    if (s.id === mine.id || !TIES.has(s.type) || !onto(s) || [s.a, s.b].some((e) => e === mine.a || e === mine.b)) continue;
    const h = closest(net.cubic(s), node), hw = net.halfWidth(s);
    if (h.d > hw + TIE_GAP || Math.abs(net.levelAt(s, h.t) - node.level) > LEVEL_TOL) continue;
    // (off the road's surface, it has to be heading for it: not a road that only ends beside it, running alongside)
    const to = { x: h.pt.x - node.x, y: h.pt.y - node.y }, tl = Math.hypot(to.x, to.y);
    if (tl > hw + 0.5 && (out.x * to.x + out.y * to.y) / tl < 0.5) continue;
    if (!best || h.d < best.d) best = { s, t: h.t, d: h.d };
  }
  if (!best) return false;
  const straight = isStraight(net.cubic(mine));
  if (!net.weld(n, best.s.id, best.t)) return false;
  // (stretched to meet the road: a straight road stays straight)
  if (straight && net.segs.has(mine.id)) {
    const c = net.cubic(mine);
    mine.c1 = { x: c.p0.x + (c.p3.x - c.p0.x) / 3, y: c.p0.y + (c.p3.y - c.p0.y) / 3 };
    mine.c2 = { x: c.p0.x + ((c.p3.x - c.p0.x) * 2) / 3, y: c.p0.y + ((c.p3.y - c.p0.y) * 2) / 3 };
  }
  return true;
}

/**
 * Tidy up round a road just built, so that near misses become T junctions instead of gaps and stubs too short to
 * build or knock down by hand. `type` is the kind built (only ordinary roads are tidied); `oldSegs` and `oldNodes` are what was there before it was built.
 * - Where it crossed a road a few metres from that road's end (or ran a few metres past its own crossing), the
 *   stub left poking out past the junction is cut off.
 * - Where one of its ends stops just short of a road (or an end of a road stops just short of it), they join.
 * `mayChange`: the roads that were there which it may cut a stub off or stretch to meet it (in the shared world, those the player may change:
 * a neighbour's dead end used to be welded onto a road drawn past it, joining it to theirs, and the player could then no longer move their
 * own road or make a roundabout there, docs/permissions-audit.md 13).
 * Returns how many ends it tidied.
 */
export function tieEnds(net: RoadNetwork, type: RoadTypeId, oldSegs: Set<number>, oldNodes: Set<number>, mayChange: (s: RSeg) => boolean = () => true): number {
  if (!TIES.has(type)) return 0;
  let tied = 0;
  const fresh = () => [...net.segs.values()].filter((s) => !oldSegs.has(s.id));
  // Stubs: at a junction made by this road, a short piece out to a dead end that carries straight on from the
  // other side (the end of a road that was crossed, or of this one, overshooting).
  for (const n of new Set(fresh().flatMap((s) => [s.a, s.b]))) {
    if (oldNodes.has(n) || !net.nodes.has(n)) continue;
    const at = net.segsAt(n);
    if (at.length < 3) continue;
    const reach = Math.max(...at.map((s) => net.halfWidth(s))) + TIE_GAP;
    const stub = (s: RSeg) => { const end = s.a === n ? s.b : s.a; return TIES.has(s.type) && net.segsAt(end).length === 1 && cubicLength(net.cubic(s)) <= reach; };
    for (const s of at) {
      if (!stub(s) || (oldSegs.has(s.id) && !mayChange(s))) continue;
      const dir = outward(net, s, s.a === n ? s.b : s.a);
      // (and the road it is the end of carries on past the junction: a short road drawn across another stays whole)
      const through = at.some((o) => o !== s && o.type === s.type && !stub(o) && (() => { const d = outward(net, o, n); return d.x * dir.x + d.y * dir.y > 0.9; })());
      if (!through) continue;
      net.removeSeg(s.id);
      tied++;
      break; // (one stub at a junction: the crossing road's other side is the road itself)
    }
  }
  // Gaps: this road's own dead ends first (onto any road), then the dead ends of roads that were there (onto it).
  const ends = (old: boolean) => [...new Set(fresh().flatMap((s) => [s.a, s.b]))].filter((n) => oldNodes.has(n) === old && net.segsAt(n).length === 1);
  for (const n of ends(false)) if (tieEnd(net, n, () => true)) tied++;
  const near = new Set<number>();
  for (const s of fresh()) {
    const c = net.cubic(s), r = net.halfWidth(s) + TIE_GAP;
    const xs = [c.p0.x, c.p1.x, c.p2.x, c.p3.x], ys = [c.p0.y, c.p1.y, c.p2.y, c.p3.y];
    for (const o of net.segsIn(Math.min(...xs) - r, Math.min(...ys) - r, Math.max(...xs) + r, Math.max(...ys) + r)) for (const e of [o.a, o.b]) if (oldNodes.has(e) && net.segsAt(e).length === 1) near.add(e);
  }
  for (const n of near) if (net.segsAt(n).every(mayChange) && tieEnd(net, n, (s) => !oldSegs.has(s.id))) tied++;
  return tied;
}

/**
 * Whether a road along c would run from one road to another: both its ends on a road (at a node, or on its
 * surface). A link like that may be shorter than the shortest road, to close a gap.
 */
export function joinsRoads(net: RoadNetwork, c: Cubic): boolean {
  const on = (p: V2) => !!net.nearestNode(p, 1) || !!net.nearestSeg(p, 0);
  return on(c.p0) && on(c.p3) && dist(c.p0, c.p3) >= 1;
}
