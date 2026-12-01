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

/**
 * Half the width of a road of this kind: how far off a road's middle line one drawn along it may run and still be on
 * it is the wider of the two's (less a metre), so the middle line of either lies on the other. An avenue dragged a
 * little aslant, or straight over a gently curving street, lies on it all the way and upgrades it; going by the
 * street's own width alone, it was built again beside it, the two overlapping. (Two avenues side by side, kerb to
 * kerb, are still two.)
 */
export const reachOf = (type: RoadTypeId, lanes = ROAD_TYPES[type].lanes) => roadWidth(ROAD_TYPES[type], lanes) / 2;

/** The ordinary road (other than `skip`) that point p, heading tg at height lv, runs along, if any. */
function roadUnder(net: RoadNetwork, p: V2, tg: V2, lv: number, near: RSeg[], skip?: (s: RSeg) => boolean, reach = 0): { seg: RSeg; t: number; same: boolean } | null {
  for (const s of near) {
    if (skip?.(s)) continue;
    const c = net.cubic(s), h = closest(c, p);
    // Beside it, not beyond one of its ends (the next piece of the same road carries straight on from there),
    // or right on an end (where a road drawn along it meets it).
    if (h.d > 1 && (h.t < 0.002 || h.t > 0.998)) continue;
    if (h.d > Math.max(2, Math.max(net.halfWidth(s), reach) - 1)) continue;
    const st = tangent(c, h.t), l = Math.hypot(st.x, st.y) * Math.hypot(tg.x, tg.y) || 1, dot = (st.x * tg.x + st.y * tg.y) / l;
    if (Math.abs(dot) < 0.97) continue; // (crossing it, not running along it)
    if (Math.abs(net.levelAt(s, h.t, false) - lv) > 0.3) continue; // (by its own height, not a bridge's climb: a deck stacked over a bridge is not on it)
    return { seg: s, t: h.t, same: dot > 0 };
  }
  return null;
}

const nearby = (net: RoadNetwork, c: Cubic) => {
  const b = box(c, 40);
  return net.segsIn(b[0], b[1], b[2], b[3]).filter((s) => { // (only the roads round it: see RoadNetwork.segsIn)
    if (!surface(s.type)) return false;
    const o = box(net.cubic(s), 0);
    return !(o[0] > b[2] || o[2] < b[0] || o[1] > b[3] || o[3] < b[1]);
  });
};

/** The stretches of a new ordinary road along c (at height lv, half `reach` wide: see reachOf) that would lie on top of one already there, as [t0, t1]. */
export function alongRoads(net: RoadNetwork, c: Cubic, lv: number, reach = 0): [number, number][] {
  const table = arcTable(c), L = table[table.length - 1], n = Math.max(2, Math.ceil(L / STEP));
  const near = nearby(net, c);
  if (!near.length) return [];
  // (each nearby road's box, padded by its width: a point outside it can't be on that road)
  const boxes = near.map((s) => box(net.cubic(s), Math.max(net.halfWidth(s), reach) + 2));
  const on: boolean[] = [];
  for (let k = 0; k <= n; k++) {
    const t = tAtLength(table, (L * k) / n), p = bez(c, t);
    const here = near.filter((_, i) => p.x >= boxes[i][0] && p.x <= boxes[i][2] && p.y >= boxes[i][1] && p.y <= boxes[i][3]);
    on.push(here.length > 0 && !!roadUnder(net, p, tangent(c, t), lv, here, undefined, reach));
  }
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

/**
 * The roads a new one along c would run along (and merge into, or turn into its kind), every few metres of the stretches alongRoads finds:
 * the very roads drawing it changes, by direction as well as distance, so that a road crossing it at a junction is never taken for one.
 */
export function roadsUnder(net: RoadNetwork, c: Cubic, lv: number, reach = 0): RSeg[] {
  const out = new Map<number, RSeg>(), near = nearby(net, c);
  for (const [t0, t1] of alongRoads(net, c, lv, reach)) {
    const n = Math.max(2, Math.ceil((cubicLength(c) * (t1 - t0)) / STEP));
    for (let k = 0; k <= n; k++) {
      const t = t0 + ((t1 - t0) * k) / n, h = roadUnder(net, bez(c, t), tangent(c, t), lv, near, undefined, reach);
      if (h) out.set(h.seg.id, h.seg);
    }
  }
  return [...out.values()];
}

/** Drawing this kind over that one upgrades it (street to avenue to stroad); a smaller road drawn over a bigger one just joins it. */
const upgrades = (drawn: RoadTypeId, there: RoadTypeId) => ROAD_TYPES[drawn].rank > ROAD_TYPES[there].rank;

/**
 * Merge a road drawn along c (type `type`, height lv) into the roads under it: where it runs along a smaller
 * kind, that stretch becomes the kind drawn (an avenue drawn over a street makes it an avenue), keeping its
 * zoning and the buildings on it. Returns the metres changed.
 */
export function convertAlong(net: RoadNetwork, c: Cubic, lv: number, type: RoadTypeId, reach = 0): number {
  let changed = 0;
  for (const [t0, t1] of alongRoads(net, c, lv, reach)) {
    // Which roads lie under this stretch, and how much of each.
    const near = nearby(net, c), under = new Map<number, [number, number]>();
    const n = Math.max(2, Math.ceil((cubicLength(c) * (t1 - t0)) / STEP));
    for (let k = 0; k <= n; k++) {
      const t = t0 + ((t1 - t0) * k) / n, h = roadUnder(net, bez(c, t), tangent(c, t), lv, near, undefined, reach);
      if (!h || !upgrades(type, h.seg.type)) continue;
      const r = under.get(h.seg.id);
      under.set(h.seg.id, r ? [Math.min(r[0], h.t), Math.max(r[1], h.t)] : [h.t, h.t]);
    }
    for (const [id, [a0, b0]] of under) {
      const s = net.segs.get(id);
      if (!s) continue;
      const L = cubicLength(net.cubic(s)), stub = 15 / Math.max(1, L);
      const a = a0 < stub ? 0 : a0, b = b0 > 1 - stub ? 1 : b0; // (on to its end rather than leave a scrap of the old kind)
      if ((b - a) * L < 6) continue;
      let piece = s.id;
      if (b < 1) piece = net.splitAt(piece, b)?.[0] ?? piece;
      if (a > 0) piece = net.splitAt(piece, a / b)?.[1] ?? piece;
      const p = net.segs.get(piece)!, t = ROAD_TYPES[type];
      p.type = type;
      p.lanes = Math.max(t.minLanes, Math.min(t.maxLanes, t.lanes));
      changed += cubicLength(net.cubic(p));
    }
  }
  if (changed) net.version++;
  return changed;
}

/** How much of a road drawn along c (0 to 1) lies on smaller roads, which drawing it would turn into its kind. */
export function convertShare(net: RoadNetwork, c: Cubic, lv: number, type: RoadTypeId, reach = 0): number {
  const runs = alongRoads(net, c, lv, reach);
  if (!runs.length) return 0;
  const near = nearby(net, c);
  let other = 0, all = 0;
  for (const [t0, t1] of runs) {
    const n = Math.max(2, Math.ceil((cubicLength(c) * (t1 - t0)) / STEP));
    for (let k = 0; k <= n; k++) {
      const t = t0 + ((t1 - t0) * k) / n, h = roadUnder(net, bez(c, t), tangent(c, t), lv, near, undefined, reach);
      all++;
      if (h && upgrades(type, h.seg.type)) other++;
    }
  }
  return all ? (other / all) * runs.reduce((m, [a, b]) => m + (b - a), 0) : 0;
}

/** The parts of c that are not on an existing road (the complement of alongRoads), long enough to build. */
export function offRoads(net: RoadNetwork, c: Cubic, lv: number, reach = 0): [number, number][] | null {
  const runs = alongRoads(net, c, lv, reach);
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
