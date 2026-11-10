import type { Cubic } from '../net/geometry';
import { NetWatch, undoNet } from '../net/netWatch';
import { alongRoads, reachOf } from '../world/overlaps';
import type { RoadTypeId } from '../net/roadTypes';
import type { World } from '../world/world';

/**
 * Taking back a road drawn along smaller roads, which it upgraded in place (an avenue drawn over a street): the street
 * is cut where the drag began and ended and made an avenue, so taking away the road's new pieces, as an undo does for
 * any other road, left it an avenue, and the buildings that made way for it could not come back (the avenue was still
 * in their way). The same undo takes back a stroke when a later piece of it is refused, and an edit across cells when
 * another cell says no: those changed the roads and the buildings without a word to the players or the traffic.
 *
 * Call before the road (of this type, at this level) is built, along c; what it returns, once it is built: null if nothing was upgraded (the usual
 * undo does), or an undo that puts the roads round it back as they were. Refused, as the usual one is, once the road
 * has been changed or built onto since, or buildings have gone up along a new piece of it.
 */
export function watchUpgrade(w: World, c: Cubic, type: RoadTypeId, level: number): () => (() => string | null) | null {
  if (!alongRoads(w.net, c, level, reachOf(type)).length) return () => null; // (on no road: nothing to upgrade)
  const xs = [c.p0.x, c.p1.x, c.p2.x, c.p3.x], ys = [c.p0.y, c.p1.y, c.p2.y, c.p3.y], M = 60;
  // (a copy of the whole network's index: let go of once it is done with, or every undo kept would keep one, as junctions.ts once did)
  let watch: NetWatch | null = new NetWatch(w.net, [Math.min(...xs) - M, Math.min(...ys) - M, Math.max(...xs) + M, Math.max(...ys) + M]);
  let top = -Infinity; // (buildings get ever higher ids: any above this went up since)
  for (const id of w.buildings.keys()) if (id > top) top = id;
  return () => {
    const seen = watch;
    watch = null;
    if (!w.lastMerged || !seen) return null;
    const edit = seen.done(), net = w.net;
    // (what met the roads it changed in place, as undoNet keeps for its new ones: anything else meeting them came since)
    const around = new Set<number>();
    for (const [s] of edit.changed) for (const n of [s.a, s.b]) for (const o of net.segsAt(n)) around.add(o.id);
    return () => {
      for (const [s] of edit.changed) {
        if (net.segs.get(s.id) !== s) return 'That road has been changed since. Bulldoze it instead.';
        for (const n of [s.a, s.b]) if (net.segsAt(n).some((o) => !around.has(o.id) && !edit.around.has(o.id))) return 'Someone has built onto it since. Bulldoze it instead.';
      }
      const added = new Set(edit.added.map((s) => s.id));
      for (const b of w.buildings.values()) if (b.id > top && b.access && added.has(b.access.seg)) return 'Buildings have gone up along that road. Bulldoze it instead.';
      return undoNet(net, edit);
    };
  };
}
