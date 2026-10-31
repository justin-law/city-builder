import { LEVEL_H } from '../config';
import { arcTable, tAtLength, tangent, type V2 } from '../net/geometry';
import type { RoadNetwork, RSeg } from '../net/network';

/**
 * Street View's walking: where on the roads the eye stands, and how it moves along them. The eye keeps to the
 * middle of a road; walking takes it along the road it is on, and at a junction on to the road that goes on most
 * nearly the way it is facing (like Google Street View's arrows). Pure: tests drive it without a screen.
 */

/** A spot on the roads: a segment and how far along it (0 at its node a, 1 at b). */
export interface RoadSpot { seg: number; t: number }

/** How high the eye stands over the road (metres). */
export const EYE_H = 2.5;
/** How far from a road a drop still finds it (metres beyond its edge). */
export const DROP_REACH = 25;

/** The compass heading (radians clockwise from north) of a direction on the ground. */
export const headingOf = (d: V2): number => Math.atan2(d.x, d.y);
/** The difference b - a between two headings, between -pi and pi. */
export function turnBetween(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** The road nearest p (within reach of its edge), or null: where a drop lands. */
export function dropAt(net: RoadNetwork, p: V2, reach = DROP_REACH): RoadSpot | null {
  const hit = net.nearestSeg(p, reach, (s) => !s.tunnel);
  return hit ? { seg: hit.seg.id, t: hit.t } : null;
}

/** Where the spot is: its point on the ground, the road's direction there (a towards b), and the eye's height. */
export function spotPose(net: RoadNetwork, at: RoadSpot): { p: V2; dir: V2; h: number } | null {
  const s = net.segs.get(at.seg);
  if (!s) return null;
  const c = net.cubic(s);
  return { p: net.pointAt(s, at.t), dir: tangent(c, at.t), h: net.levelAt(s, at.t) * LEVEL_H + EYE_H };
}

/** The heading along the road at `at` that is nearer `heading` (one of the road's two ways). */
export function alongRoad(net: RoadNetwork, at: RoadSpot, heading: number): number {
  const pose = spotPose(net, at);
  if (!pose) return heading;
  const h = headingOf(pose.dir);
  return Math.abs(turnBetween(heading, h)) <= Math.PI / 2 ? h : headingOf({ x: -pose.dir.x, y: -pose.dir.y });
}

/** The roads leaving a node, each with the heading it leaves in (other than `from`, unless it is the only one). */
function exits(net: RoadNetwork, node: number, from: number): { seg: RSeg; atA: boolean; heading: number }[] {
  const out: { seg: RSeg; atA: boolean; heading: number }[] = [];
  for (const s of net.segsAt(node)) {
    if (s.id === from || s.tunnel) continue;
    const c = net.cubic(s), atA = s.a === node;
    const d = tangent(c, atA ? 0 : 1);
    out.push({ seg: s, atA, heading: headingOf(atA ? d : { x: -d.x, y: -d.y }) });
  }
  return out;
}

/** Which way along its road a walk goes: towards node b (true) or node a. */
export function towardsB(net: RoadNetwork, at: RoadSpot, heading: number): boolean {
  const pose = spotPose(net, at);
  return !pose || Math.abs(turnBetween(heading, headingOf(pose.dir))) <= Math.PI / 2;
}

/**
 * Walk `metres` along the roads from `at`, towards node b (`toB`) or node a. At a junction it carries on along the
 * road that leaves nearest the heading `prefer` (the way the eye faces: turn to look down a side road to take it),
 * out of those that do not turn back more than 135 degrees. Returns where it ends up, which way it is going now,
 * how far the way it goes turned (radians, for the eye to turn with the road), and `stopped` at a dead end.
 */
export function walk(net: RoadNetwork, at: RoadSpot, toB: boolean, metres: number, prefer: number): { at: RoadSpot; toB: boolean; turn: number; stopped: boolean } {
  let seg = net.segs.get(at.seg), t = at.t, turn = 0, fwd = toB, left = Math.max(0, metres);
  if (!seg) return { at, toB, turn: 0, stopped: true };
  for (let guard = 0; guard < 64; guard++) {
    const c = net.cubic(seg), table = arcTable(c, 48), len = table[table.length - 1];
    const d0 = tangent(c, t), s = len * shareAt(table, t), room = fwd ? len - s : s;
    if (left <= room) {
      const t1 = tAtLength(table, fwd ? s + left : s - left);
      turn += turnBetween(headingOf(d0), headingOf(tangent(c, t1)));
      return { at: { seg: seg.id, t: t1 }, toB: fwd, turn, stopped: false };
    }
    // On to the end of this road, then on to the next.
    left -= room;
    const tEnd = fwd ? 1 : 0, dEnd = tangent(c, tEnd);
    turn += turnBetween(headingOf(d0), headingOf(dEnd));
    const going = headingOf(fwd ? dEnd : { x: -dEnd.x, y: -dEnd.y });
    let best: ReturnType<typeof exits>[number] | null = null;
    for (const w of exits(net, fwd ? seg.b : seg.a, seg.id)) {
      if (Math.abs(turnBetween(going, w.heading)) > (Math.PI * 3) / 4) continue;
      if (!best || Math.abs(turnBetween(prefer, w.heading)) < Math.abs(turnBetween(prefer, best.heading))) best = w;
    }
    if (!best) return { at: { seg: seg.id, t: tEnd }, toB: fwd, turn, stopped: true };
    turn += turnBetween(going, best.heading);
    seg = best.seg;
    fwd = best.atA;
    t = best.atA ? 0 : 1;
  }
  return { at: { seg: seg.id, t }, toB: fwd, turn, stopped: true };
}

/** How far along the arc-length table t is, as a share of the whole length (the inverse of tAtLength, near enough). */
function shareAt(table: Float64Array, t: number): number {
  const n = table.length - 1, total = table[n] || 1, f = Math.max(0, Math.min(1, t)) * n, i = Math.min(n - 1, Math.floor(f));
  return (table[i] + (table[i + 1] - table[i]) * (f - i)) / total;
}
