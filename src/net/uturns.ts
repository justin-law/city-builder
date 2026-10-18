import type { Cubic, V2 } from './geometry';
import type { NetSnapshot, RNode, RSeg } from './network';
import { highwaySpacing, ROAD_TYPES } from './roadTypes';

/**
 * U-turns at the open end of a highway. A highway drawn into the middle of
 * nowhere stops in a pair of dead ends, one per carriageway; traffic that gets
 * there turns round onto the other carriageway instead of being stuck. Nothing
 * is added to the road network (so interchanges, ramps and the Connect tool
 * never see it): the lane graph gets the turning lanes (net/lanes.ts) and the
 * renderer draws a paved turnaround (render/roadMesh.ts), both from the pairs
 * found here.
 */
export interface Uturn {
  /** The carriageway arriving at the end, and the one leaving from beside it. */
  arrive: RSeg;
  depart: RSeg;
  /** Their end nodes. */
  a: RNode;
  b: RNode;
  /** The way out of the end (the arriving carriageway's heading). */
  dir: V2;
}

const unit = (x: number, y: number): V2 => { const l = Math.hypot(x, y) || 1; return { x: x / l, y: y / l }; };

export function highwayUturns(net: NetSnapshot): Uturn[] {
  const nodes = new Map(net.nodes.map((n) => [n.id, n]));
  const degree = new Map<number, number>();
  for (const s of net.segs) for (const n of [s.a, s.b]) degree.set(n, (degree.get(n) ?? 0) + 1);
  // A carriageway end with nothing else there. Highways run a → b.
  const arrives: RSeg[] = [], departs: RSeg[] = [];
  for (const s of net.segs) {
    if (s.type !== 'highway') continue;
    if (degree.get(s.b) === 1) arrives.push(s);
    if (degree.get(s.a) === 1) departs.push(s);
  }
  const gap = highwaySpacing(ROAD_TYPES.highway.lanes), reach = gap * 2.2 + 260; // (one side may end up to 260 m short of the other)
  const used = new Set<number>(), out: Uturn[] = [];
  for (const s of arrives) {
    const a = nodes.get(s.b)!, dir = unit(a.x - s.c2.x, a.y - s.c2.y);
    let best: RSeg | null = null, bd = reach;
    for (const o of departs) {
      if (used.has(o.id) || o.id === s.id) continue;
      const b = nodes.get(o.a)!, d = Math.hypot(b.x - a.x, b.y - a.y);
      const leave = unit(o.c1.x - b.x, o.c1.y - b.y);
      if (d < 1 || d >= bd || dir.x * leave.x + dir.y * leave.y > -0.7) continue; // (the other carriageway runs back the other way)
      // Beside the end, a carriageway apart across the road (one may stop short of the other).
      const across = Math.abs((b.x - a.x) * dir.y - (b.y - a.y) * dir.x);
      if (across < gap * 0.6 || across > gap * 1.5) continue;
      best = o; bd = d;
    }
    if (!best) continue;
    used.add(best.id);
    const b = nodes.get(best.a)!;
    out.push({ arrive: s, depart: best, a, b, dir });
  }
  return out;
}

/** The centreline of the turnaround: out past the end and round, a little longer than a half circle. */
export function uturnCurve(u: Uturn): Cubic {
  const gap = Math.hypot(u.b.x - u.a.x, u.b.y - u.a.y), k = Math.max(gap, 11); // (as the lanes round it do: see connectionCurve in lanes.ts)
  return {
    p0: { x: u.a.x, y: u.a.y }, p1: { x: u.a.x + u.dir.x * k, y: u.a.y + u.dir.y * k },
    p2: { x: u.b.x + u.dir.x * k, y: u.b.y + u.dir.y * k }, p3: { x: u.b.x, y: u.b.y },
  };
}
