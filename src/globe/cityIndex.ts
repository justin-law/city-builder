import { MAPS, type MapRecord } from '../world/maps';

/**
 * A dot on the globe: a map's id, name and place on Earth (as in its MapRecord), how big it is, and who serves it.
 * `half` and `scale` are the record's, when known. No `url`: the server this page is already talking to.
 */
export interface GlobeCity extends Pick<MapRecord, 'id' | 'name' | 'origin'>, Partial<Pick<MapRecord, 'half' | 'scale'>> {
  population: number;
  /** The WebSocket address of the server that holds this city (the same as ?server=). */
  url?: string;
}

/** How many people live in the maps this build has (not in a map's record yet). */
const POPULATION: Record<string, number> = { nyc: 8_800_000 };

/** Places with no map or server yet, to show what the globe will hold. */
const STUB: GlobeCity[] = [
  { id: 'london', name: 'London', origin: { lat: 51.507, lon: -0.128 }, population: 8_900_000 },
  { id: 'tokyo', name: 'Tokyo', origin: { lat: 35.68, lon: 139.77 }, population: 14_000_000 },
  { id: 'sao-paulo', name: 'São Paulo', origin: { lat: -23.55, lon: -46.63 }, population: 11_400_000 },
  { id: 'sydney', name: 'Sydney', origin: { lat: -33.87, lon: 151.21 }, population: 5_300_000 },
];

/** The cities on the globe. */
export async function loadCities(): Promise<GlobeCity[]> {
  // TODO(multi-city server): fetch the real list here, e.g. (await fetch('/api/cities')).json(). Until then every city is this server's world.
  // (a made-up map, like The Region, has no place on the globe)
  const maps = Object.values(MAPS).filter((m) => m.onGlobe).map((m): GlobeCity => ({ id: m.id, name: m.name, origin: m.origin, half: m.half, scale: m.scale, population: POPULATION[m.id] ?? 100_000 }));
  return [...maps, ...STUB];
}
