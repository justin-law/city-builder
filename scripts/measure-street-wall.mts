/**
 * Lot packing on a zoned block (docs/ART_STYLE.md "Lot packing"): a grid of streets, every side zoned, grown until nothing more
 * fits (homes, shops and the gap filling the growth pulse does), then the street wall round the middle block measured side by
 * side (see world/streetWall.ts): how much of each side has a building on it and the gaps between them.
 *
 *   node --import tsx scripts/measure-street-wall.mts [res-med|res-high|com-med] [block metres, default 120] [road type, default street]
 */
import type { RoadTypeId } from '../src/net/roadTypes';
import { growOut, middleBlock, zonedGrid } from '../src/world/streetWall';
import type { ZoneId } from '../src/world/zoning';

{
  const zone = (process.argv[2] ?? 'res-med') as ZoneId, B = Number(process.argv[3] ?? 120), type = (process.argv[4] ?? 'street') as RoadTypeId;
  const w = zonedGrid(zone, B, type), t0 = performance.now(), n = growOut(w, zone), ms = performance.now() - t0;
  const kinds: Record<string, number> = {};
  for (const b of w.buildings.values()) kinds[b.kind] = (kinds[b.kind] ?? 0) + 1;
  console.log(JSON.stringify({ zone, B, type, buildings: n, growMs: Math.round(ms), kinds }));
  console.table(middleBlock(w, B));
}
