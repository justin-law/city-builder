import { arcTable, bez, closest, cubicLength, tAtLength, tangent, type Cubic, type V2 } from '../net/geometry';
import type { RoadNetwork, RSeg } from '../net/network';
import { roadWidth, ROAD_TYPES, type RoadTypeId } from '../net/roadTypes';

/**
 * Roads drawn on top of roads. Drawing a street along an avenue (say, from one of its junctions to the
 * next) used to build a second road in the same place: two lanes of traffic where the player sees one road,
 * and a route finder choosing between them. Ordinary roads only: a ramp is meant to run along its highway
 * for a while where it leaves or joins it.
 */
const SURFACE = new Set<RoadTypeId>(['street', 'avenue', 'stroad']);
export const surface = (t: RoadTypeId) => SURFACE.has(t);
/** Shortest stretch (metres) that counts as running along a road (a crossing at a shallow angle is shorter). */
const ALONG_MIN = 12;
const STEP = 3;

const box = (c: Cubic, m: number) => [Math.min(c.p0.x, c.p1.x, c.p2.x, c.p3.x) - m, Math.min(c.p0.y, c.p1.y, c.p2.y, c.p3.y) - m, Math.max(c.p0.x, c.p1.x, c.p2.x, c.p3.x) + m, Math.max(c.p0.y, c.p1.y, c.p2.y, c.p3.y) + m];

/** The ordinary road (other than `skip`) that point p, heading tg at height lv, runs along, if any. */
function roadUnder(net: RoadNetwork, p: V2, tg: V2, lv: number, near: RSeg[], skip?: (s: RSeg) => boolean): { seg: RSeg; t: number; same: boolean } | null {
  for (const s of near) {
    if (skip?.(s)) continue;
    const c = net.cubic(s), h = closest(c, p);
    // Beside it, not beyond one of its ends (the next piece of the same road carries straight on from there),
    // or right on an end (where a road drawn along it meets it).
    if (h.d > 1 && (h.t < 0.002 || h.t > 0.998)) continue;
    if (h.d > Math.max(2, net.halfWidth(s) - 1)) continue;
    const st = tangent(c, h.t), l = Math.hypot(st.x, st.y) * Math.hypot(tg.x, tg.y) || 1, dot = (st.x * tg.x + st.y * tg.y) / l;
    if (Math.abs(dot) < 0.97) continue; // (crossing it, not running along it)
    if (Math.abs(net.levelAt(s, h.t) - lv) > 0.3) continue;
    return { seg: s, t: h.t, same: dot > 0 };
  }
  return null;
}

const nearby = (net: RoadNetwork, c: Cubic) => {
  const b = box(c, 40);
  return [...net.segs.values()].filter((s) => {
    if (!surface(s.type)) return false;
    const o = box(net.cubic(s), 0);
    return !(o[0] > b[2] || o[2] < b[0] || o[1] > b[3] || o[3] < b[1]);
  });
};

/** The stretches of a new ordinary road along c (at height lv) that would lie on top of one already there, as [t0, t1]. */
export function alongRoads(net: RoadNetwork, c: Cubic, lv: number): [number, number][] {
  const table = arcTable(c), L = table[table.length - 1], n = Math.max(2, Math.ceil(L / STEP));
  const near = nearby(net, c);
  if (!near.length) return [];
  const on: boolean[] = [];
  for (let k = 0; k <= n; k++) { const t = tAtLength(table, (L * k) / n); on.push(!!roadUnder(net, bez(c, t), tangent(c, t), lv, near)); }
  const runs: [number, number][] = [];
  for (let k = 0; k <= n; k++) {
    if (!on[k]) continue;
    let e = k;
    while (e < n && on[e + 1]) e++;
    if (((e - k) * L) / n >= ALONG_MIN) runs.push([k === 0 ? 0 : tAtLength(table, (L * k) / n), e === n ? 1 : tAtLength(table, (L * e) / n)]);
    k = e;
  }
  return runs;
}

/** The parts of c that are not on an existing road (the complement of alongRoads), long enough to build. */
export function offRoads(net: RoadNetwork, c: Cubic, lv: number): [number, number][] | null {
  const runs = alongRoads(net, c, lv);
  if (!runs.length) return null;
  // (t is close enough to distance along a drawn road for telling a scrap from a piece worth building)
  const len = (a: number, b: number) => cubicLength(c) * (b - a);
  const out: [number, number][] = [];
  let t = 0;
  for (const [a, b] of runs) { if (len(t, a) >= 6) out.push([t, a]); t = b; }
  if (len(t, 1) >= 6) out.push([t, 1]);
  return out;
}

/**
 * Take out roads that lie on top of other roads (a save from before roads drawn along roads were merged):
 * the narrower of the two goes, its zoning passes to the one that stays if that has none, and a road that
 * joined the one taken out is joined to the one that stays instead. Returns how many were taken out.
 */
export function mergeOverlaps(net: RoadNetwork): number {
  let removed = 0;
  for (let pass = 0; pass < 20; pass++) {
    const segs = [...net.segs.values()].filter((s) => surface(s.type)).sort((a, b) => roadWidth(ROAD_TYPES[a.type], a.lanes) - roadWidth(ROAD_TYPES[b.type], b.lanes));
    let changed = false;
    for (const s of segs) {
      if (!net.segs.has(s.id)) continue;
      const c = net.cubic(s), L = cubicLength(c), n = Math.max(2, Math.ceil(L / STEP));
      const near = nearby(net, c);
      const hits = new Map<number, { seg: RSeg; n: number; same: number }>();
      let on = 0;
      for (let k = 0; k <= n; k++) {
        const t = k / n, lv = net.levelAt(s, t);
        const h = roadUnder(net, bez(c, t), tangent(c, t), lv, near, (o) => o.id === s.id);
        if (!h) continue;
        on++;
        const e = hits.get(h.seg.id) ?? hits.set(h.seg.id, { seg: h.seg, n: 0, same: 0 }).get(h.seg.id)!;
        e.n++; if (h.same) e.same++;
      }
      if (on < (n + 1) * 0.9) continue;
      const main = [...hits.values()].sort((a, b) => b.n - a.n)[0];
      if (roadWidth(ROAD_TYPES[s.type], s.lanes) > roadWidth(ROAD_TYPES[main.seg.type], main.seg.lanes)) continue; // (the wider one stays: it comes up when the other is looked at)
      // Its zoning goes to the road that stays, if that has none (sides swapped where they run opposite ways).
      if (s.zones && !main.seg.zones) main.seg.zones = main.same * 2 >= main.n ? { ...s.zones } : { l: s.zones.r, r: s.zones.l };
      const ends = [s.a, s.b];
      net.removeSeg(s.id);
      removed++;
      changed = true;
      // A road that joined it there now joins the one that stays.
      for (const id of ends) {
        if (!net.nodes.has(id) || net.segsAt(id).length !== 1) continue;
        const node = net.nodes.get(id)!, keep = [...net.segs.values()].filter((o) => surface(o.type) && o.id !== net.segsAt(id)[0].id)
          .map((o) => ({ o, h: closest(net.cubic(o), node) })).filter((x) => x.h.d < net.halfWidth(x.o)).sort((a, b) => a.h.d - b.h.d)[0];
        if (keep) net.weld(id, keep.o.id, keep.h.t);
      }
    }
    if (!changed) break;
  }
  if (removed) net.version++;
  return removed;
}
