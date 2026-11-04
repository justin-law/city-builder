import type { LatLon } from '../world/geo';

/**
 * A dot on the globe: a city on this server (its id is the shard's, as in ?shard=), and the place on Earth a flight to it
 * ends, which is its downtown: where the street camera starts (main.ts), not the middle of its map.
 */
export interface GlobeCity { id: string; name: string; at: LatLon; /** How big it is: from far out, only the biggest have their names shown. */ size?: number }

/** The cities on the globe; `problem` is what to tell the player if that's none, or none could be had. */
export interface CityList {
  cities: GlobeCity[];
  problem?: string;
}

/** How long the list may take before the globe opens without it. */
const LIST_MS = 8000;

/** GET /api/cities as dots: [{id, name, lon, lat}] (the server leaves out maps with no place on Earth). Anything else is skipped. */
export function parseCities(data: unknown): GlobeCity[] {
  if (!Array.isArray(data)) return [];
  const cities: GlobeCity[] = [];
  for (const c of data as Record<string, unknown>[]) {
    if (typeof c?.id !== 'string' || typeof c.name !== 'string' || typeof c.lat !== 'number' || typeof c.lon !== 'number') continue;
    if (Math.abs(c.lat) > 90 || Math.abs(c.lon) > 180) continue;
    cities.push({ id: c.id, name: c.name, at: { lat: c.lat, lon: c.lon }, ...(typeof c.size === 'number' ? { size: c.size } : {}) });
  }
  return cities;
}

/** The cities on the server at `api` ('': the one that served this page). Never rejects: the globe works without them. */
export async function loadCities(api = '', get: typeof fetch = fetch): Promise<CityList> {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), LIST_MS);
  try {
    const res = await get(`${api}/api/cities`, { signal: stop.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const cities = parseCities(await res.json());
    return cities.length ? { cities } : { cities, problem: 'No cities on the globe yet.' };
  } catch (err) {
    console.warn('No list of cities:', err);
    return { cities: [], problem: "Can't get the list of cities just now." };
  } finally {
    clearTimeout(timer);
  }
}

/** The address of a city, from the page's own (keeping ?server= and ?name=): `globe=land` asks for the arrival over it. */
export function cityHref(href: string, id: string): string {
  const u = new URL(href);
  u.pathname = u.pathname.startsWith('/@') ? '/' : u.pathname; // (a shared spot is a place in the city being left)
  u.searchParams.set('shard', id);
  u.searchParams.set('globe', 'land');
  return u.href;
}
