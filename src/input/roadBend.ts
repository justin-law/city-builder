import { quadToCubic, straight, tangent, type Cubic, type V2 } from '../net/geometry';
import type { RoadNetwork } from '../net/network';

/**
 * How a new road is drawn (the Straight / Curve switch). 'straight': always a straight line, squared up as ever. 'curve':
 * carried on from the open end of a road, it bends smoothly out of that road's direction and ends under the pointer;
 * from open ground or the middle of a road there is no direction to bend out of, so it is straight there too.
 */
export type BendMode = 'straight' | 'curve';

/** The way the road ending at `a` was heading, if `a` is an open road end (one road there); null otherwise. */
export function carryOnAt(net: RoadNetwork, a: V2): V2 | null {
  const n = net.nearestNode(a, 0.5);
  if (!n) return null;
  const at = net.segsAt(n.id);
  if (at.length !== 1) return null;
  const s = at[0], t = tangent(net.cubic(s), s.a === n.id ? 0 : 1);
  return s.a === n.id ? { x: -t.x, y: -t.y } : t;
}

/**
 * The draft from a to the pointer at `end`. `from` is the heading of the road end it carries on from (carryOnAt);
 * `snap` squares up a straight road's end (Tools.snapAngle), and is not called for a curve.
 */
export function bendRoad(mode: BendMode, a: V2, end: V2, from: V2 | null, snap: (end: V2) => V2): Cubic {
  if (mode === 'curve' && from) {
    const d = { x: end.x - a.x, y: end.y - a.y }, L = Math.hypot(d.x, d.y) || 1;
    const cos = (d.x * from.x + d.y * from.y) / L;
    // (heading back the way the road came, no curve would do: a straight road)
    if (cos > -0.3) {
      const k = 0.45 + 0.15 * (1 - Math.max(0, cos)); // (sharper turns reach further out of the old road)
      return quadToCubic(a, { x: a.x + from.x * L * k, y: a.y + from.y * L * k }, end);
    }
  }
  return straight(a, snap(end));
}
