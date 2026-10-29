import type { V2 } from '../net/geometry';
import { centreOf, lotCorners } from '../world/buildings';
import type { World } from '../world/world';

/**
 * A finger is wider than a cursor. In the mobile playtest a tap 7 px off a junction did nothing, and the
 * bulldozer and the place card only find a road within 4 m of the tap. So a tap that lands just beside what
 * the tool works on means that thing: these are the points to send instead.
 */

/** How far from a tap, on screen, a finger still means something: about half a fingertip. */
export const FINGER_PX = 24;

/** What a tool is aimed at: a junction (traffic lights, a roundabout), a road (a lane, a bus stop), or anything (the bulldozer, the place card). */
export type TapAim = 'junction' | 'road' | 'thing';

const segDist = (p: V2, a: V2, b: V2) => {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
};

/**
 * The point a tap at p means, with `r` metres of slack (FINGER_PX on screen): p itself when it is already on
 * something the tool works on, or when nothing is within r; otherwise a point on the nearest such thing.
 */
export function fingerTarget(w: World, p: V2, r: number, aim: TapAim): V2 {
  if (!(r > 0)) return p;
  const net = w.net;
  if (aim === 'junction') {
    if (w.junctionAt(p)) return p;
    let best: V2 | null = null, bd = r;
    for (const n of net.nodes.values()) {
      const d = Math.hypot(n.x - p.x, n.y - p.y);
      if (d < bd && net.segsAt(n.id).length >= 3) { bd = d; best = { x: n.x, y: n.y }; }
    }
    return best ?? p;
  }
  const on = net.nearestSeg(p, 0);
  if (on) return p;
  if (aim === 'thing' && w.buildingAt(p)) return p;
  const hit = net.nearestSeg(p, r);
  let best: V2 | null = hit ? hit.pt : null, bd = hit ? hit.d : r;
  if (aim === 'thing') {
    for (const b of w.buildings.values()) {
      const c = centreOf(b), reach = bd + Math.hypot(b.w, b.d) / 2;
      if (Math.abs(c.x - p.x) > reach || Math.abs(c.y - p.y) > reach) continue;
      const q = lotCorners(b);
      const d = Math.min(...q.map((a, i) => segDist(p, a, q[(i + 1) % q.length])));
      if (d < bd) { bd = d; best = c; }
    }
  }
  return best ?? p;
}
