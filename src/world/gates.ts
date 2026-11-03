import type { RoadNetwork, RNode } from '../net/network';
import { hasAccess } from '../net/roadTypes';
import type { SimBuilding } from '../sim/types';

/**
 * Traffic at a border (world/plane.ts). A road's end on a border is the way out of this cell, and each cell's simulation is its own,
 * so as far as the traffic knows there is a town just beyond it: people drive in from there, and out to work there, and vanish at
 * the border as if into a garage. It is not the same car on the other side, but from the road you can't tell. Gates are
 * only in what the simulation is sent: there is no building on the map.
 *
 * A road that goes on into land with nothing on it yet ends somewhere, and a gate's people need somewhere to drive to, so its far
 * end is a place to go too: a road across a border has traffic from the moment it is there.
 */

/** Numbers for a gate's two parts: far above any building's. */
const GATE = 2 ** 29, END = 2 ** 30;
/** How many households a lane of road brings in, and how many jobs out there it leads to. */
const PER_LANE = 12;

function hiddenSpaces(n: number, x: number, y: number) {
  return Array.from({ length: n }, () => ({ x, y, a: 0, hidden: true }));
}

/** Follow a road on from a gate, through bends, to where it ends: null if it joins other roads first. */
function farEnd(net: RoadNetwork, start: RNode): RNode | null {
  let at = start.id, from = -1;
  for (let guard = 0; guard < 400; guard++) {
    const on = net.segsAt(at).filter((s) => s.id !== from);
    if (!on.length) return at === start.id ? null : net.nodes.get(at)!;
    if (on.length > 1) return null;
    const s = on[0];
    from = s.id;
    at = s.a === at ? s.b : s.a;
    const n = net.nodes.get(at)!;
    if (n.border) return null;
  }
  return null;
}

/** What the roads' border ends come to, as buildings for the simulation. */
export function gateBuildings(net: RoadNetwork): SimBuilding[] {
  const out: SimBuilding[] = [];
  for (const n of net.nodes.values()) {
    if (!n.border) continue;
    const s = net.segsAt(n.id).find(hasAccess);
    if (!s) continue; // (a highway has no way on for a car from nowhere yet: it just stops)
    const t = s.a === n.id ? 0.04 : 0.96, p = net.pointAt(s, t), size = s.lanes * PER_LANE;
    out.push({
      id: GATE + n.id, kind: 'apartments', gate: true, x: n.x, y: n.y, households: size, cars: 1, jobs: size, spaces: hiddenSpaces(size * 2, p.x, p.y),
      access: { seg: s.id, t, side: 1, x: p.x, y: p.y },
    });
    const end = farEnd(net, n);
    if (!end) continue;
    const e = net.segsAt(end.id).find(hasAccess);
    if (!e) continue;
    const et = e.a === end.id ? 0.04 : 0.96, q = net.pointAt(e, et);
    out.push({
      id: END + end.id, kind: 'office', x: end.x, y: end.y, households: 0, jobs: size, spaces: hiddenSpaces(size * 2, q.x, q.y),
      access: { seg: e.id, t: et, side: 1, x: q.x, y: q.y },
    });
  }
  return out;
}
