import type { GroundData } from './groundMap';
import type { HillStamp } from './hills';
import { registerWater, type MapRecord } from './maps';
import { waterFromOutlines, waterFromOutlinesLater, type LonLatRing, type Outlines, type OutlinesData } from './outlines';
import { COARSE, DRY_LAND, type WaterSource } from './water';

/**
 * A map made from a real place (server/terrain/generate.ts): plain JSON a server can send to a browser, holding
 * everything the game needs that isn't in the map's record: the outlines of its water and the stamps of its hills.
 *
 * `map` and `outlines` are what the shard host's scripts/add-city.mts takes; the rest is extra. The browser must have the
 * outlines before `welcome`: setMap throws on a water name it has not been told about (see docs/TERRAIN_GEN.md).
 * A city's copy is frozen with the city: regenerating moves the shore under what is built on it.
 */
export interface GeneratedTerrain {
  /** The generator's version: its output for a place may change with it. */
  version: number;
  map: MapRecord;
  /** Rings are open: the last point joins the first. */
  outlines: {
    land: LonLatRing[];
    water: LonLatRing[];
    islands: LonLatRing[];
    channels: [lon: number, lat: number, halfWidth: number][][];
    exact: true;
  };
  /** Is any of the map's water the sea (whose shores are beaches), rather than only lakes and rivers? */
  sea: boolean;
  /** The hills, in the map's metres: none unless they were asked for (server/terrain/generate.ts). */
  stamps: HillStamp[];
  /** Where it came from, what it did and what to watch for (not needed to play it). */
  report: TerrainReport;
  /**
   * What the ground is made of and the climate, for its colour (docs/LAND_COLOUR.md): only for a cell of the plane, and only if asked for.
   * It is cosmetic: the live server makes it on demand (GET /api/ground/<cell>) rather than freezing it with the water.
   */
  ground?: GroundData;
  /** The ground's version (server/terrain/cover.ts GROUND_VERSION), when there is one. */
  groundVersion?: number;
}

/** The start of the warning a survey has when it gave up OpenStreetMap for Natural Earth over the sea (server/terrain/generate.ts). */
export const COAST_DISAGREES = 'The coastline disagrees';

/**
 * Did a survey have to do without OpenStreetMap? Then it is Natural Earth's land, with no rivers in it: up the Amazon, all land. It is only to go
 * on with, like coarseTerrain's. (Surveys from before the report said so have the warning.) So is one that gave OpenStreetMap up over the sea before
 * SEA_CHECK: at 1, a single closed way wrongly tagged as coastline (a hotel by the Rio Negro) was enough to throw out a cell's rivers; before 2, a bay
 * mapped as river water rather than behind a coastline (Marajó Bay, north of Belém) counted as land, and the cell got Natural Earth's coarse shore.
 */
export const surveyFellBack = (report: { overpassFailed?: boolean; seaCheck?: number; warnings?: string[] } | undefined): boolean =>
  !!report && (!!report.overpassFailed || !!report.warnings?.some((w) => w.startsWith('Overpass failed') || ((report.seaCheck ?? 0) < SEA_CHECK && w.startsWith(COAST_DISAGREES))));

/** How a survey judges whether OpenStreetMap and Natural Earth agree about the sea (server/terrain/generate.ts seaMismatch): see surveyFellBack. */
export const SEA_CHECK = 2;

/** The same, from a terrain file's text, without reading all of it into objects. */
export const fileFellBack = (text: string): boolean =>
  text.includes('"overpassFailed":true') || text.includes('"Overpass failed') || (text.includes(`"${COAST_DISAGREES}`) && !text.includes(`"seaCheck":${SEA_CHECK}`));

export interface TerrainReport {
  source: { elevation: string; zoom: number; water: 'overture' | 'overpass' | 'natural-earth' | 'elevation-only' };
  /** OpenStreetMap couldn't be had, so the water is Natural Earth's: no rivers. Only to go on with, and surveyed again (server/cells.ts). */
  overpassFailed?: boolean;
  /** How it judged the sea against Natural Earth (SEA_CHECK): older ones that disagreed are surveyed again. */
  seaCheck?: number;
  /** The region's low ground at the map's middle, in metres above the sea; land within `flatBand` above that level stays flat. */
  base: number;
  flatBand: number;
  /** Highest real ground on the map above the base, and the highest it comes out in the game. */
  relief: number;
  peak: number;
  /** How far the stamps' smooth sum is from the height curve, in the game's metres (over the raised land only). */
  rms: number;
  /** Share of dry land that stays below the height at which things can be built. */
  buildable: number;
  landShare: number;
  /** About how many triangles render/hillMesh.ts will draw for these hills. */
  hillTriangles: number;
  warnings: string[];
}

/** A shape check for terrain arriving from outside (a server or a file). */
export function isGeneratedTerrain(v: unknown): v is GeneratedTerrain {
  const t = v as Partial<GeneratedTerrain> | null;
  return !!t && typeof t === 'object' && typeof t.version === 'number' && !!t.map && typeof t.map.water === 'string'
    && !!t.outlines && Array.isArray(t.outlines.land) && Array.isArray(t.outlines.water) && Array.isArray(t.outlines.islands) && Array.isArray(t.outlines.channels)
    && Array.isArray(t.stamps);
}

/** As much of a map as its water takes: what the server sends a browser (protocol.ts, `outlines`). */
export interface TerrainWater { map: Pick<MapRecord, 'half' | 'origin' | 'scale' | 'cell'>; outlines: OutlinesData; sea: boolean }

/**
 * Is a shore here the sea's? Worked out once from the land's outlines alone, on the coarse grid: within reach of the
 * sea's shore, or in the sea. A lake or a river inland has no effect on it.
 */
function beachOf(t: TerrainWater): Outlines['beach'] {
  if (!t.sea) return () => false;
  let grid: Float32Array | null = null;
  const half = t.map.half, n = Math.ceil((half * 2) / COARSE) + 1;
  return (x, y) => {
    grid ??= waterFromOutlines(t.map, { land: t.outlines.land }).grid(-half, -half, COARSE, n, n);
    const i = Math.max(0, Math.min(n - 1, Math.round((x + half) / COARSE))), j = Math.max(0, Math.min(n - 1, Math.round((y + half) / COARSE)));
    return grid[j * n + i] > -59; // (distances stop at -60: further from the sea than that is inland)
  };
}

/** This terrain's water as a source (worked out once, here: keep what comes back). */
export const terrainWater = (t: TerrainWater): WaterSource => waterFromOutlines(t.map, { ...t.outlines, beach: beachOf(t) });

/** A shard's own water (server/shardWorker.ts): dry land while it is only a guess (water.ts setWaterGuessed), else this terrain's. */
export const worldWater = (t: TerrainWater, guessed: boolean): WaterSource => (guessed ? DRY_LAND : terrainWater(t));

/** The same, between frames. */
export const terrainWaterLater = (t: TerrainWater): Promise<WaterSource> => waterFromOutlinesLater(t.map, { ...t.outlines, beach: beachOf(t) });

/** Tell this build about a generated map's water, so its record can be played. Its stamps, if any, go in with the world: setHills. */
export function registerTerrain(t: GeneratedTerrain): void {
  let source: WaterSource | null = null;
  registerWater(t.map.water, () => (source ??= terrainWater(t)));
}
