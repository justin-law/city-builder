import { MAP_HALF, setMapHalf } from '../config';
import type { V2 } from '../net/geometry';
import { setFoliage } from './foliage';
import { setHills } from './hills';
import { fromLonLat, NYC_HALF, NYC_SEA_ENTRIES, nycSharedRoads, nycWater } from './nyc';
import { DOWNTOWN, regionSharedRoads, RINGS, SHARED } from './plots';
import { regionWater, setWaterSource, type WaterSource } from './water';

/**
 * The maps a world can be built on. A world is on one map for good: its save says which (see save.ts),
 * and an online server's world arrives with it (protocol.ts, `welcome`). Choosing a map sets the map's
 * size (config.ts), where downtown is, the shared roads and the rings round downtown (plots.ts), and
 * where the water is (water.ts).
 *
 *  - **region**: the 10 km region the game started with: a river, lakes and the sea along the east edge.
 *  - **nyc**: New York, 40 km a side (nyc.ts): sixteen times the region, at 0.8 scale.
 */
export type MapId = 'region' | 'nyc';

/**
 * Where ships come in from beyond the map: a point in open water just inside the edge, and the heading
 * into the map (radians: 0 = east, counter-clockwise, y north). Anything sailing in from the open sea
 * (cargo, ferries, cruise ships) should start at one of these: from each, water deep enough for a ship
 * (waterDepth > 20) reaches the map's harbours.
 */
export interface SeaEntry { name: string; x: number; y: number; heading: number }

export interface MapInfo {
  id: MapId;
  name: string;
  /** Half the width of the map, in metres. */
  half: number;
  downtown: V2;
  /** How far from downtown's middle the core and the inner ring reach. */
  rings: { core: number; inner: number };
  shared: () => V2[][];
  water: () => WaterSource;
  seaEntries: () => SeaEntry[];
}

export const MAPS: Record<MapId, MapInfo> = {
  region: {
    id: 'region', name: 'The Region', half: 5000, downtown: { x: -500, y: 0 }, rings: { core: 700, inner: 2000 },
    shared: regionSharedRoads, water: regionWater,
    seaEntries: () => [-3000, 0, 3000].map((y) => ({ name: 'The open sea', x: MAP_HALF - 40, y, heading: Math.PI })),
  },
  nyc: {
    // Downtown is Midtown: the corner of plots nearest Times Square (45th Street and Sixth Avenue).
    id: 'nyc', name: 'New York', half: NYC_HALF, downtown: { x: -1000, y: 5000 }, rings: { core: 700, inner: 6000 },
    shared: nycSharedRoads, water: nycWater,
    seaEntries: () => NYC_SEA_ENTRIES.map((e) => ({ name: e.name, ...fromLonLat(e.lon, e.lat), heading: e.heading })),
  },
};

export const isMapId = (v: unknown): v is MapId => v === 'region' || v === 'nyc';

let current: MapId = 'region';
/** The map being played. */
export const mapId = (): MapId => current;
export const mapInfo = (): MapInfo => MAPS[current];
/** Where ships enter the current map from the open sea (see SeaEntry). */
export const seaEntries = (): SeaEntry[] => MAPS[current].seaEntries();

/**
 * Play on another map. Everything sized or shaped by the map follows; terraforming, hills and planting are
 * cleared (a world loaded next brings its own). Returns false if it was the map already.
 */
export function setMap(id: MapId): boolean {
  if (id === current) return false;
  current = id;
  const m = MAPS[id];
  setMapHalf(m.half);
  Object.assign(DOWNTOWN, m.downtown);
  Object.assign(RINGS, m.rings);
  SHARED.lines = m.shared();
  setWaterSource(m.water());
  setHills([]);
  setFoliage([]);
  return true;
}
