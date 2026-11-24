import { tangent, type V2 } from '../net/geometry';
import { mayCut, type RoadNetwork } from '../net/network';
import type { RoadTypeId } from '../net/roadTypes';
import { snapToRef } from './parallelSnap';

/**
 * Where a click with the road tool goes: onto a road end or junction near it, else onto a road under it, else where
 * it is. Which roads count: `under` tunnels only (a tunnel carrying on passes under the rest), `surface` the roads in
 * daylight and a tunnel's open end (where it comes up), `any` all of them (a tunnel may start from a road or a tunnel).
 * `type`: the road being drawn, which goes only onto roads it may join (an ordinary road never onto a highway: see
 * RoadNetwork.mayJoin), so an end dropped on or beside a highway stays where it was put, to pass over or under it.
 */
export function snapToRoad(net: RoadNetwork, p: V2, roads: 'any' | 'under' | 'surface' | 'down' = 'any', type?: RoadTypeId): V2 {
  // (generously: a click on the kerb beside a road, or on the edge of a cul-de-sac's bulb, means that road)
  const n = net.nearestNode(p, 14, undefined, (q) => net.mayJoin(type, q) && (roads === 'under' ? net.tunnelNode(q) : roads === 'surface' || roads === 'down' ? net.reachable(q) : true));
  if (n) return { x: n.x, y: n.y };
  const hit = net.nearestSeg(p, 5, (s) => mayCut(type, s) && (roads === 'under' ? !!s.tunnel : roads === 'surface' || roads === 'down' ? !s.tunnel : true));
  if (hit) return hit.pt;
  return p;
}

/** Direction of the road at point p (a node or a point on a road), or null. */
export function roadDirAt(net: RoadNetwork, p: V2): V2 | null {
  const n = net.nearestNode(p, 0.5);
  if (n) {
    const s = net.segsAt(n.id)[0];
    return s ? tangent(net.cubic(s), s.a === n.id ? 0 : 1) : null;
  }
  const hit = net.nearestSeg(p, 1);
  return hit ? tangent(net.cubic(hit.seg), hit.t) : null;
}

/**
 * Square up a straight road from a to end: if it leaves an existing road at nearly 0, 90 or 180 degrees, make it
 * exact (and if it ended on a road, it still ends on that road, where the squared-up line meets it); failing that,
 * run parallel or square to the road last pointed at (`ref`); failing that, if it runs nearly north-south or
 * east-west, put it on the map's grid; if it ends on a road at nearly a right angle, slide the end along that road
 * until it meets it square. `note` says which (shown in the tooltip); `parallel`: squared up to `ref`.
 */
export function squareUp(net: RoadNetwork, a: V2, end: V2, ref: { seg: number; dir: V2 } | null): { pt: V2; note: string; parallel: boolean } {
  const TOL = (7 * Math.PI) / 180;
  const d = { x: end.x - a.x, y: end.y - a.y }, L = Math.hypot(d.x, d.y);
  let out = end, note = '', parallel = false;
  if (L < 5) return { pt: end, note, parallel };
  const from = roadDirAt(net, a);
  if (from) {
    const rel = Math.atan2(d.y, d.x) - Math.atan2(from.y, from.x);
    const q = Math.round(rel / (Math.PI / 2)), off = rel - q * (Math.PI / 2);
    const wrapped = Math.atan2(Math.sin(off), Math.cos(off));
    if (Math.abs(wrapped) < TOL && Math.abs(wrapped) > 1e-4) {
      const ang = Math.atan2(d.y, d.x) - wrapped;
      out = { x: a.x + Math.cos(ang) * L, y: a.y + Math.sin(ang) * L };
      note = ['straight on', '90°', 'U-turn', '90°'][((q % 4) + 4) % 4];
      // Ending on a road (across to the next avenue, say): end where the turned line meets that road, not past it or short of it.
      const on = net.nearestSeg(end, 1);
      if (on) {
        const t = tangent(net.cubic(on.seg), on.t), u = { x: Math.cos(ang), y: Math.sin(ang) };
        const den = u.x * t.y - u.y * t.x;
        if (Math.abs(den) > 0.2) {
          const s = ((on.pt.x - a.x) * t.y - (on.pt.y - a.y) * t.x) / den; // (a + u s lies on the road's tangent line at on.pt)
          if (s > 0 && Math.abs(s - L) < 25) out = { x: a.x + u.x * s, y: a.y + u.y * s };
        }
      }
    } else if (Math.abs(wrapped) <= 1e-4) note = ['straight on', '90°', 'U-turn', '90°'][((q % 4) + 4) % 4];
  }
  // Failing that, the road last pointed at: run parallel to it, or square to it.
  if (!note && ref && net.segs.has(ref.seg)) {
    const s = snapToRef(a, end, ref.dir);
    if (s) {
      out = s.pt;
      parallel = true;
      note = s.kind === 'parallel' ? 'parallel to the lit road' : '90° to the lit road';
    }
  }
  // Nothing to square up against (or not close to it): the map's own grid, north-south and east-west, which is
  // how the plots lie.
  if (!note) {
    const ang = Math.atan2(d.y, d.x), q = Math.round(ang / (Math.PI / 2)), off = ang - q * (Math.PI / 2);
    if (Math.abs(off) < TOL) {
      out = q % 2 ? { x: a.x, y: a.y + Math.sign(d.y) * L } : { x: a.x + Math.sign(d.x) * L, y: a.y };
      note = q % 2 ? 'north-south, on the grid' : 'east-west, on the grid';
    }
  }
  // Meeting a road: slide along it to the square crossing point if close.
  const hit = net.nearestSeg(out, 3);
  if (hit && (!note || /grid/.test(note))) {
    const t = tangent(net.cubic(hit.seg), hit.t);
    const u = { x: out.x - a.x, y: out.y - a.y }, ul = Math.hypot(u.x, u.y) || 1;
    const cos = Math.abs((u.x * t.x + u.y * t.y) / ul);
    if (cos < Math.sin(TOL * 1.5)) {
      // Foot of the perpendicular from a onto the road's tangent line at the hit point.
      const k = (a.x - hit.pt.x) * t.x + (a.y - hit.pt.y) * t.y;
      const foot = { x: hit.pt.x + t.x * k, y: hit.pt.y + t.y * k };
      if (Math.hypot(foot.x - hit.pt.x, foot.y - hit.pt.y) < 25) { out = foot; note = '90° to the road'; }
    }
  }
  return { pt: out, note, parallel };
}
