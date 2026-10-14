import { closest, straight } from '../net/geometry';
import type { RSeg } from '../net/network';
import type { RoadTypeId } from '../net/roadTypes';
import { gradeSeparated, type World } from './world';

/** A straight length of road to put back: from (x0, y0) to (x1, y1), with the level at each end. */
export interface RoadPiece { type: RoadTypeId; lanes: number; from: [number, number]; to: [number, number]; l0: number; l1: number }

/**
 * Put lengths of road back into a world exactly as given (the server's back
 * office uses it to mend a shared road that has been lost). Nothing is charged
 * and nothing is knocked down. One-way roads run from `from` to `to`.
 * Returns the ids of the new segments.
 */
/** Ordinary roads that drivers can turn between at a junction. */
const SURFACE = new Set<RoadTypeId>(['street', 'avenue', 'stroad']);

/**
 * Join up roads that stop just short of each other: every dead end of a street,
 * avenue or stroad within `reach` metres of another such road at the same
 * height (in the box [x0, y0, x1, y1], if one is given) is joined to it, by
 * stretching it across a gap of a few metres or laying a short piece across a
 * longer one. Returns how many were joined.
 */
export function closeGaps(w: World, reach = 24, box?: number[]): number {
  const net = w.net;
  let joined = 0;
  for (const n of [...net.nodes.values()]) {
    if (!net.nodes.has(n.id) || (box && (n.x < box[0] || n.y < box[1] || n.x > box[2] || n.y > box[3]))) continue;
    const at = net.segsAt(n.id);
    if (at.length !== 1 || !SURFACE.has(at[0].type)) continue;
    const mine = at[0];
    let best: { d: number; t: number; pt: { x: number; y: number }; s: RSeg } | null = null;
    for (const s of net.segs.values()) {
      if (s.id === mine.id || !SURFACE.has(s.type) || [s.a, s.b].some((e) => e === mine.a || e === mine.b)) continue;
      const h = closest(net.cubic(s), n);
      if (h.d < 0.5 || h.d > reach || Math.abs(net.levelAt(s, h.t) - n.level) > 0.4) continue; // (0: it already ends on that road)
      if (!best || h.d < best.d) best = { d: h.d, t: h.t, pt: h.pt, s };
    }
    if (!best) continue;
    if (best.d <= 8) { if (net.weld(n.id, best.s.id, best.t)) joined++; }
    else if (net.addRoad(straight({ x: n.x, y: n.y }, best.pt), mine.type, n.level, mine.lanes).length) joined++;
  }
  if (joined) w.commit();
  return joined;
}

export function layPieces(w: World, pieces: RoadPiece[], remove: number[] = []): number[] {
  for (const id of remove) w.net.removeSeg(id);
  const ids: number[] = [];
  for (const p of pieces) {
    const noJunction = (o: RSeg) => gradeSeparated(p.type, o.type);
    ids.push(...w.net.addRoad(straight({ x: p.from[0], y: p.from[1] }, { x: p.to[0], y: p.to[1] }), p.type, p.l0, p.lanes, { levelEnd: p.l1, noJunction }));
  }
  w.commit();
  return ids;
}
