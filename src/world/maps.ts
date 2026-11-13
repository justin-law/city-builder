import { MAP_HALF, setMapHalf } from '../config';
import type { V2 } from '../net/geometry';
import { setFoliage } from './foliage';
import type { LatLon } from './geo';
import { setHills } from './hills';
import { fromLonLat, NYC_HALF, NYC_ORIGIN, NYC_SCALE, NYC_SEA_ENTRIES, nycPlaneSeaEntries, nycPlaneWater, nycSharedRoads, nycTrueSeaEntries, nycTrueWater, nycWater } from './nyc';
import { DOWNTOWN, regionSharedRoads, RINGS, SHARED } from './plots';
import { regionWater, setWaterSource, type WaterSource } from './water';
import { isRegionInfo, type RegionInfo } from './regions';

/**
 * The maps a world can be built on. A world is on one map for good: its save says which (see save.ts),
 * and an online server's world arrives with it (protocol.ts, `welcome`). Choosing a map sets the map's
 * size (config.ts), where downtown is, the shared roads and the rings round downtown (plots.ts), and
 * where the water is (water.ts).
 *
 *  - **region**: the 10 km region the game started with: a river, lakes and the sea along the east edge.
 *  - **nyc**: New York, 40 km a side (nyc.ts): sixteen times the region, at 0.8 scale.
 *
 * A map is a record, plain data that can be saved and sent (MapRecord): any map whose water, shared roads and sea
 * entries this build has can be played, whether or not its id is listed in MAPS.
 */
export type MapId = string;

/**
 * Where ships come in from beyond the map: a point in open water just inside the edge, and the heading
 * into the map (radians: 0 = east, counter-clockwise, y north). Anything sailing in from the open sea
 * (cargo, ferries, cruise ships) should start at one of these: from each, water deep enough for a ship
 * (waterDepth > 20) reaches the map's harbours.
 */
export interface SeaEntry { name: string; x: number; y: number; heading: number }

/** What a map's record can name: the parts that are code or big data, which every build carries. */
const WATER: Record<string, () => WaterSource> = { region: regionWater, nyc: nycWater, 'nyc-true': nycTrueWater, 'nyc-plane': nycPlaneWater };
const SHARED_ROADS: Record<string, () => V2[][]> = { none: () => [], region: regionSharedRoads, nyc: nycSharedRoads };
const SEA: Record<string, () => SeaEntry[]> = {
  none: () => [],
  region: () => [-3000, 0, 3000].map((y) => ({ name: 'The open sea', x: MAP_HALF - 40, y, heading: Math.PI })),
  nyc: () => NYC_SEA_ENTRIES.map((e) => ({ name: e.name, ...fromLonLat(e.lon, e.lat), heading: e.heading })),
  'nyc-true': nycTrueSeaEntries,
  'nyc-plane': nycPlaneSeaEntries,
};

/** Give a map's water a name its record can use (a map whose water is made from its own outlines: see outlines.ts). */
export const registerWater = (name: string, make: () => WaterSource): void => { WATER[name] = make; };

export interface MapRecord {
  id: MapId;
  name: string;
  /** Where the middle of the map is on Earth. */
  origin: LatLon;
  /** False for a made-up place: its origin means nothing, and it has no place on the globe. */
  onGlobe: boolean;
  /** The map's metres to a real metre. */
  scale: number;
  /** The cell of the plane this map is (world/plane.ts): its frame is that cell's, not the flat one round its origin. */
  cell?: { row: number; col: number };
  /** Half the width of the map, in metres. */
  half: number;
  downtown: V2;
  /** How far from downtown's middle the core and the inner ring reach. */
  rings: { core: number; inner: number };
  /** Its water, shared roads and sea entries: names in WATER, SHARED_ROADS and SEA above. */
  water: string;
  shared: string;
  sea: string;
  /** Its architecture region (regions.ts), looked up when the cell was surveyed; absent: worked out from where it is (worldRegion). */
  region?: RegionInfo;
}

export const MAPS: Record<MapId, MapRecord> = {
  region: {
    id: 'region', name: 'The Region', origin: { lat: 0, lon: 0 }, onGlobe: false, scale: 1,
    half: 5000, downtown: { x: -500, y: 0 }, rings: { core: 700, inner: 2000 },
    water: 'region', shared: 'region', sea: 'region',
  },
  nyc: {
    // Downtown is Midtown: the corner of plots nearest Times Square (45th Street and Sixth Avenue).
    id: 'nyc', name: 'New York', origin: { ...NYC_ORIGIN }, onGlobe: true, scale: NYC_SCALE,
    half: NYC_HALF, downtown: { x: -1000, y: 5000 }, rings: { core: 700, inner: 6000 },
    water: 'nyc', shared: 'nyc', sea: 'nyc', region: { id: 2, country: 'US', division: 'US-NY', from: 'survey' },
  },
};

export const isMapId = (v: unknown): v is MapId => typeof v === 'string' && Object.hasOwn(MAPS, v);

/** The biggest map a record may ask for, in metres (grids size themselves by it, and a record can come from a file). */
const MAX_HALF = 50000;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const known = (table: object, v: unknown) => typeof v === 'string' && Object.hasOwn(table, v);

/** Is this a map this build can play? (A record can come from a save file or a server.) */
export function isMapRecord(v: unknown): v is MapRecord {
  const m = v as Partial<MapRecord> | null;
  return !!m && typeof m === 'object' && typeof m.id === 'string' && typeof m.name === 'string' && typeof m.onGlobe === 'boolean'
    && finite(m.origin?.lat) && finite(m.origin?.lon) && Math.abs(m.origin.lat) <= 90 && Math.abs(m.origin.lon) <= 180
    && finite(m.scale) && m.scale > 0 && finite(m.half) && m.half > 0 && m.half <= MAX_HALF
    && finite(m.downtown?.x) && finite(m.downtown?.y) && finite(m.rings?.core) && finite(m.rings?.inner)
    && known(WATER, m.water) && known(SHARED_ROADS, m.shared) && known(SEA, m.sea) && (m.region === undefined || isRegionInfo(m.region));
}

let current: MapRecord = MAPS.region;
/** The map being played. */
export const mapId = (): MapId => current.id;
/** The whole record of the map being played. */
export const currentMap = (): MapRecord => current;
/** Where ships enter the current map from the open sea (see SeaEntry). */
export const seaEntries = (): SeaEntry[] => SEA[current.sea]();

/**
 * Play on another map: one listed in MAPS by its id, or any record. Everything sized or shaped by the map follows;
 * terraforming, hills and planting are cleared (a world loaded next brings its own). Returns false if it was the map already.
 */
export function setMap(map: MapId | MapRecord): boolean {
  const m = typeof map === 'string' ? MAPS[map] : map;
  if (!isMapRecord(m)) throw new Error(`This build cannot play that map (${typeof map === 'string' ? map : map?.id}).`);
  if (m === current || JSON.stringify(m) === JSON.stringify(current)) return false;
  current = m;
  setMapHalf(m.half);
  Object.assign(DOWNTOWN, m.downtown);
  Object.assign(RINGS, m.rings);
  SHARED.lines = SHARED_ROADS[m.shared]();
  setWaterSource(WATER[m.water]());
  setHills([]);
  setFoliage([]);
  return true;
}
