import type { LatLon } from '../../src/world/geo';
import type { MapRecord } from '../../src/world/maps';
import { cell, fromCell } from '../../src/world/plane';
import { regionOf, type RegionInfo } from '../../src/world/regions';
import type { Division } from './overture';

/** How far past each edge of a cell its neighbour's region is looked up (m): clear of the border, inside the next cell. */
const PAST_EDGE = 3000;

/**
 * A map's architecture region (world/regions.ts): the country and subdivision at its middle, and for a cell of the plane the regions just
 * across its four edges (north, east, south, west), for blending at the borders. Each is looked up with `ask` (Overture's divisions:
 * overture.ts fetchDivision) or, where that is false or fails, worked out from latitude and longitude. A region already looked up is kept;
 * only what is missing is asked.
 */
export async function lookUpRegion(map: MapRecord, ask: ((at: LatLon) => Promise<Division>) | false, warn: (msg: string) => void = () => {}): Promise<RegionInfo> {
  const one = async (at: LatLon): Promise<RegionInfo> => {
    let d: Division = {};
    if (ask) try { d = await ask(at); } catch (e) { warn(`No country for its region (${e instanceof Error ? e.message : String(e)}): going by latitude.`); }
    return regionOf(d.country, d.division, at);
  };
  const main = map.region?.from === 'survey' ? map.region : await one(map.origin);
  if (!map.cell) return main;
  if (map.region?.from === 'survey' && map.region.edges) return map.region;
  const c = cell(map.cell.row, map.cell.col), r = c.half + PAST_EDGE, edges: number[] = [];
  for (const p of [{ x: 0, y: r }, { x: r, y: 0 }, { x: 0, y: -r }, { x: -r, y: 0 }]) edges.push((await one(fromCell(c, p))).id);
  return { ...main, edges };
}
