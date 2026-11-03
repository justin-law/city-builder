import type { V2 } from '../net/geometry';
import { ROAD_TYPES, type RoadTypeId } from '../net/roadTypes';
import type { World } from '../world/world';

/**
 * The road a new road starting at p carries on from: the one whose open end is there (p is already snapped), with
 * its kind and the lanes it has now, widened or not. Null anywhere else: partway along a road, at a junction, on
 * open ground. Ramps are links, so a road drawn from one's end stays the road in hand, and so does one drawn from
 * a lone carriageway, which isn't the end of a two-way highway.
 */
export function roadToExtend(w: World, p: V2): { type: RoadTypeId; lanes: number } | null {
  const n = w.net.nearestNode(p, 0.5);
  const at = n ? w.net.segsAt(n.id) : [];
  if (at.length !== 1) return null;
  const s = at[0];
  if (s.link || s.type === 'ramp' || ROAD_TYPES[s.type].hidden) return null;
  if (s.type === 'highway' && !w.highwayEnd(p)) return null;
  return { type: s.type, lanes: s.lanes };
}
