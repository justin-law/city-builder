import type { V2 } from '../net/geometry';
import { centreOf } from '../world/buildings';
import type { World } from '../world/world';
import { setZone } from '../world/zoning';

/**
 * Cleaning up the shared world. Nobody there may change what someone else made (shared.ts), so whatever a
 * vandal did is all their own work, marked with their id and the time: taking it away puts the place back.
 *
 * - `undoPlayer`: everything one account ever made goes (roads, buildings placed, zoning, bus routes), and the
 *   buildings the city grew along their roads.
 * - `rollbackArea`: everything made in a box since a time goes, by whoever made it.
 *
 * Roads from before the shared world (no `made`) are never touched by an area rollback; `undoPlayer` takes the
 * roads its owner built in the plot days too.
 */
export interface Cleanup { roads: number; buildings: number; zones: number; routes: number }

export interface Box { x0: number; y0: number; x1: number; y1: number }
const inBox = (b: Box, p: V2) => p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1;

/** Take away what matches: roads, then what stood along them, then hand-placed buildings and zoning. */
function sweep(w: World, road: (id: number) => boolean, building: (id: number) => boolean, zone: (by: [string, number], at: V2) => boolean, route: (owner: string | undefined, at: V2) => boolean, area?: Box): Cleanup {
  const out: Cleanup = { roads: 0, buildings: 0, zones: 0, routes: 0 };
  const net = w.net;
  const gone = new Set<number>();
  for (const s of [...net.segs.values()]) if (road(s.id)) { gone.add(s.id); net.removeSeg(s.id); out.roads++; }
  for (const b of [...w.buildings.values()]) {
    // (and whatever stood along a road that has gone: in an area rollback, only inside the area)
    const orphan = !!b.access && gone.has(b.access.seg) && (!area || inBox(area, centreOf(b)));
    if (building(b.id) || orphan) { w.removeBuilding(b.id); out.buildings++; }
  }
  for (const s of net.segs.values()) {
    if (!s.zoneBy) continue;
    const at = net.pointAt(s, 0.5);
    for (const [k, side] of [['l', -1], ['r', 1]] as const) {
      const by = s.zoneBy[k];
      if (!by || !zone(by, at)) continue;
      setZone(s, side, null);
      delete s.zoneBy[k];
      out.zones++;
    }
  }
  const before = w.routes.length;
  w.routes = w.routes.filter((r) => !route(r.owner, r.stops[0] ?? { x: 0, y: 0 }));
  out.routes = before - w.routes.length;
  if (out.zones) net.version++;
  return out;
}

/** Everything one player made. */
export function undoPlayer(w: World, who: string): Cleanup {
  return sweep(w,
    (id) => w.net.segs.get(id)?.owner === who,
    (id) => w.buildings.get(id)?.owner === who,
    (by) => by[0] === who,
    (owner) => owner === who);
}

/** Everything made inside the box since `since` (ms since 1970), by anyone. */
export function rollbackArea(w: World, box: Box, since: number): Cleanup {
  const net = w.net;
  return sweep(w,
    (id) => { const s = net.segs.get(id)!; return (s.made ?? 0) >= since && inBox(box, net.pointAt(s, 0.5)); },
    (id) => { const b = w.buildings.get(id)!; return (b.made ?? 0) >= since && inBox(box, centreOf(b)); },
    (by, at) => by[1] >= since && inBox(box, at),
    () => false,
    box);
}

/** What one player has made, for the moderator: how much, where it starts and when. */
export function madeBy(w: World, who: string): { roads: number; buildings: number; first: number; last: number; at: V2 | null } {
  let roads = 0, buildings = 0, first = Infinity, last = 0, at: V2 | null = null;
  for (const s of w.net.segs.values()) if (s.owner === who) { roads++; if (s.made) { first = Math.min(first, s.made); last = Math.max(last, s.made); at = w.net.pointAt(s, 0.5); } }
  for (const b of w.buildings.values()) if (b.owner === who) { buildings++; if (b.made) { first = Math.min(first, b.made); last = Math.max(last, b.made); at ??= centreOf(b); } }
  return { roads, buildings, first: Number.isFinite(first) ? first : 0, last, at };
}
