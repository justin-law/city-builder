import { greatCircle, type LatLon } from './geo';

/**
 * Where a new guest comes down: somewhere random on the Earth's land, away from everyone else's. The server picks it (server/spawn.ts)
 * from the globe's land cover and the cells already built on, the places players have named and where the last guests came down.
 */

/** The land, as a latitude-longitude grid of the Earth (row 0 at the north): how much of each texel is land that can be built on, 0 to 1. */
export interface LandGrid { width: number; height: number; land: Uint8Array }

/** No further north or south than this: past it the map stretches, and the land is mostly tundra and ice. */
export const SPAWN_MAX_LAT = 60;
/** How much of a texel, and of each of its neighbours, has to be land: so a guest isn't put on a coast, a lake or a speck of island. */
export const SPAWN_LAND = 0.9;
/** How far a guest comes down from anything taken: a cell is 50 km across, so this is clear of a built cell's edge. */
export const SPAWN_GAP = 60_000;
export const SPAWN_TRIES = 400;

/** The share of land at a place, from the grid (nearest texel). */
export function landAt(g: LandGrid, at: LatLon): number {
  const i = ((Math.floor(((at.lon + 180) / 360) * g.width) % g.width) + g.width) % g.width;
  const j = Math.min(g.height - 1, Math.max(0, Math.floor(((90 - at.lat) / 180) * g.height)));
  return g.land[j * g.width + i] / 255;
}

/** Is it land through and through: this texel and the eight round it? */
export function inland(g: LandGrid, at: LatLon, share = SPAWN_LAND): boolean {
  const i = Math.floor(((at.lon + 180) / 360) * g.width), j = Math.floor(((90 - at.lat) / 180) * g.height);
  for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
    const jj = j + dj, ii = (((i + di) % g.width) + g.width) % g.width;
    if (jj < 0 || jj >= g.height || g.land[jj * g.width + ii] / 255 < share) return false;
  }
  return true;
}

/** A random place on the sphere between these latitudes, every square kilometre as likely as any other. */
export function randomPlace(random: () => number, maxLat = SPAWN_MAX_LAT): LatLon {
  const s = Math.sin((maxLat * Math.PI) / 180);
  return { lat: (Math.asin((random() * 2 - 1) * s) * 180) / Math.PI, lon: random() * 360 - 180 };
}

export interface SpawnOptions {
  /** Is this land a guest could build on? */
  land: (at: LatLon) => boolean;
  /** Places already taken: built-on cells, named places, the last guests. */
  taken: readonly LatLon[];
  /** Where to go if nowhere is found. */
  fallback: LatLon;
  gap?: number;
  tries?: number;
  random?: () => number;
}

/** A random empty place on land, or the fallback (`found` false) after so many tries. */
export function pickSpawn(o: SpawnOptions): { at: LatLon; found: boolean } {
  const random = o.random ?? Math.random, gap = o.gap ?? SPAWN_GAP;
  for (let k = 0; k < (o.tries ?? SPAWN_TRIES); k++) {
    const at = randomPlace(random);
    if (!o.land(at)) continue;
    if (o.taken.some((t) => greatCircle(t, at) < gap)) continue;
    return { at: { lat: Math.round(at.lat * 1e5) / 1e5, lon: Math.round(at.lon * 1e5) / 1e5 }, found: true };
  }
  return { at: o.fallback, found: false };
}
