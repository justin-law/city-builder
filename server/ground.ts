import type http from 'node:http';
import path from 'node:path';
import { cellNamed, fromCell, type PlaneCell } from '../src/world/plane';
import { Koppen } from './terrain/koppen';

/**
 * The colour of a cell's ground, for browsers (docs/LAND_COLOUR.md). GET /api/ground/<cell>: its climate, as JSON. It depends only on the
 * place, so it is worked out on demand, kept in the terrain cache, and any server says the same of a cell.
 */
export const GROUND_VERSION = 1;

export interface GroundInfo { v: number; koppen: number; dryness: number; warmth: number; flavour: number }

/** A cell's climate: the classes at 5 x 5 places over it. Null at sea. */
export async function cellClimate(c: PlaneCell, koppen: Koppen): Promise<GroundInfo | null> {
  const places = [];
  for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) places.push(fromCell(c, { x: ((i + 0.5) / 5 - 0.5) * 2 * c.half, y: ((j + 0.5) / 5 - 0.5) * 2 * c.half }));
  const s = await koppen.square(places);
  return s && { v: GROUND_VERSION, ...s };
}

export function serveGround(res: http.ServerResponse, dataDir: string, id: string): void {
  const c = cellNamed(id);
  if (!c) { res.statusCode = 404; res.end('{}'); return; }
  Koppen.fromCache(path.join(dataDir, 'terrain-cache'))
    .then((k) => cellClimate(c, k))
    .then((g) => { res.setHeader('Cache-Control', 'public, max-age=86400'); res.end(JSON.stringify(g ?? { v: GROUND_VERSION, koppen: 0 })); })
    .catch((e: unknown) => { console.warn(`No ground for ${id}: ${e instanceof Error ? e.message : String(e)}`); res.statusCode = 503; res.end('{}'); });
}
