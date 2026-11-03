import type { V2 } from '../../src/net/geometry';
import { fromLocal, toLocal, type LatLon } from '../../src/world/geo';
import { cell as gridCell, CELL, nearestCell, type Cell } from '../../src/world/grid';
import { HILLS } from '../../src/world/hills';
import type { MapRecord } from '../../src/world/maps';
import { waterFromOutlines, type LonLatRing } from '../../src/world/outlines';
import type { GeneratedTerrain, TerrainReport } from '../../src/world/terrainMap';
import { defaultCacheDir, TerrainCache } from './cache';
import { clipRing, joinDirected, landFromCoast, linesNear, signedArea } from './clip';
import { boxAround, ELEVATION_ZOOM, Elevation, gridSize, type GeoBox } from './elevation';
import { naturalEarth, overpassQuery, parseOverpass, type LonLat, type RawWater, type RawWaterOutlines } from './osm';
import { DOME, FLAT_BAND, groundHeight, hillTriangles, replayStamps, segmentDistance, STAMP_REACH, stampsFor } from './stamps';

/**
 * A real place on Earth as a map the game can play: elevation from Terrain Tiles, water from OpenStreetMap, on demand
 * and kept on disk. Every choice is a function of the place on Earth, not of the city asking, so cities side by side
 * meet at their edges. See docs/TERRAIN_GEN.md.
 */

/** Goes up when the generator's output for a place changes: it is in the cache's key and in the map's water name. */
export const GENERATOR_VERSION = 2;

export const TILE_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
export const OVERPASS_URLS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
export const NE_URL = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson';
const USER_AGENT = 'one-more-lane-terrain/1 (city builder map generator)';

/**
 * Outlines stop this far past the cell's square (real metres), the same for every city. Not at the square itself:
 * outlines.ts reckons any edge of an outline as a shore, for 64 map metres, so a cut along the square would put a beach
 * along every border and make a river shallow where it crosses one. Past this, the cut can't be seen from the map.
 */
export const CLIP_MARGIN = 300;
/** How much further than that water is fetched: enough to know what a coast does just off the map, and for hills' shores. */
const FETCH_MARGIN = 2000;
/** Water or islands smaller than this (square metres) are left out: a few cells of the 8 m grid. */
const MIN_AREA = 5000;
/** The most outlines kept (the biggest). More than this can differ between neighbours: it warns. */
const MAX_OUTLINES = 3000;
/** A river known only as a line: half width in the map's metres, unless it says, and the widest it may say. */
const RIVER_HALF = 10, RIVER_MAX = 60;
/**
 * The game has one water level, so water high above the plain would sit in a pit. Water where the ground would stand
 * higher than this (game metres) is left out; lakes bigger than BIG_LAKE (square metres) always stay.
 */
const HIGH_WATER = 8, BIG_LAKE = 1e6;
const ROUND = 1e5; // (degrees to about a metre)

/** Which cell: a place in it, or its row and column. A city is always one whole cell (world/grid.ts). */
export type TerrainRequest = ({ lat: number; lon: number } | { row: number; col: number }) & {
  /** The map's metres to a real metre: a 50 km cell is 50 km x scale across on the map. */
  scale?: number;
  name?: string;
};

/** The scale every generated city is at unless told otherwise: the real Earth, a game metre to a metre. */
export const DEFAULT_SCALE = 1;

export interface TerrainOptions {
  cacheDir?: string;
  /** Stands in for the network in tests. */
  fetch?: typeof fetch;
  /** Make it again, though the finished terrain is on disk (fetched tiles and water are still used). */
  refresh?: boolean;
  log?: (msg: string) => void;
  /** Waits between retries (tests make it instant). */
  sleep?: (ms: number) => Promise<void>;
}

/** The cell's name, for its map's id and its files. */
export const cellName = (cell: Pick<Cell, 'row' | 'col'>): string => `r${cell.row}_c${cell.col}`;
/** The cache's name for a cell. */
export const terrainKey = (cell: Pick<Cell, 'row' | 'col'>, scale: number): string => `${cellName(cell)}_x${Math.round(scale * 1000)}_v${GENERATOR_VERSION}`;

/** Each place being made, so two asking at once share one set of downloads. */
const inFlight = new Map<string, Promise<GeneratedTerrain>>();

export function generateTerrain(req: TerrainRequest, opts: TerrainOptions = {}): Promise<GeneratedTerrain> {
  const scale = req.scale ?? DEFAULT_SCALE;
  if (!(scale >= 0.1 && scale <= 2)) return Promise.reject(new Error(`A map cannot be at scale ${scale}.`));
  if ('lat' in req && (!(Math.abs(req.lat) <= 80) || !(Math.abs(req.lon) <= 180))) return Promise.reject(new Error(`No map at ${req.lat}, ${req.lon}.`));
  let cell: Cell;
  try { cell = 'lat' in req ? nearestCell(req) : gridCell(req.row, req.col); } catch (e) { return Promise.reject(e as Error); }
  const key = terrainKey(cell, scale), flight = `${opts.cacheDir ?? ''}|${key}`;
  const going = inFlight.get(flight);
  if (going) return going;
  const p = make(key, cell, scale, req.name, opts).finally(() => inFlight.delete(flight));
  inFlight.set(flight, p);
  return p;
}

async function make(key: string, cell: Cell, scale: number, name: string | undefined, opts: TerrainOptions): Promise<GeneratedTerrain> {
  const cache = new TerrainCache(opts.cacheDir ?? defaultCacheDir()), log = opts.log ?? (() => {});
  const done = `terrain/${key}.json`;
  if (!opts.refresh) {
    const had = cache.read(done);
    if (had) { log(`cache: ${done}`); return JSON.parse(had.toString('utf8')) as GeneratedTerrain; }
  }
  const net = new Net(opts.fetch ?? fetch, opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))), log);
  // (`half` is on the ground; everything up to the outlines is worked out in real metres, and only the map's own is in map metres)
  const origin: LatLon = { lat: cell.lat, lon: cell.lon }, half = CELL / 2, mapHalf = half * scale;
  const frame: Frame = { origin, half, mapHalf, scale };
  const warnings: string[] = [];
  const elevation = new Elevation((z, x, y) => cache.through(`tiles/${z}/${x}/${y}.png`, () => net.bytes(`${TILE_URL}/${z}/${x}/${y}.png`)));
  await elevation.needBox(boxAround(origin, half + STAMP_REACH + DOME));

  // The water: OpenStreetMap if it can be had, and checked against the elevation, which knows where the sea is.
  let source: TerrainReport['source']['water'] = 'overpass', built: Built;
  const raw = await loadOverpass(net, cache, key, boxAround(origin, half + CLIP_MARGIN + FETCH_MARGIN)).catch((e: Error) => { warnings.push(`Overpass failed (${e.message}): using Natural Earth.`); return null; });
  if (raw) {
    built = await outlinesFrom(raw, frame, elevation);
    if (seaMismatch(built, frame, elevation) > 0.2) {
      warnings.push('The coastline disagrees with the elevation about where the sea is: using Natural Earth.');
      built = await naturalEarthOutlines(net, cache, frame, elevation, warnings);
      source = 'natural-earth';
    }
  } else {
    built = await naturalEarthOutlines(net, cache, frame, elevation, warnings);
    source = 'natural-earth';
  }
  warnings.push(...built.warnings);

  // The hills, from the place alone.
  const shore = segmentDistance(built.shores, STAMP_REACH);
  const stamps = stampsFor(origin, half, scale, (p) => elevation.relief(p), (p) => { const q = toLocal(origin, p); return shore(q.x, q.y); });
  if (stamps.length > HILLS.maxStamps / 2) warnings.push(`${stamps.length} hill stamps: the player shares a limit of ${HILLS.maxStamps} with them, and they can't be thinned without a seam.`);

  // What it comes to, measured on the map's own water and the stamps replayed.
  const step = Math.max(16, Math.ceil(mapHalf / 320)), n = gridSize(mapHalf, step);
  const depth = waterFromOutlines({ half: mapHalf, origin, scale }, built.outlines).grid(-mapHalf, -mapHalf, step, n, n);
  const heights = replayStamps(stamps, n, step, mapHalf);
  let land = 0, flat = 0, peak = 0, relief = 0, sum = 0, raised = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i, h = heights[k];
    peak = Math.max(peak, h);
    if (depth[k] > 0) continue;
    land++;
    if (h < HILLS.flat) flat++;
    const r = elevation.relief(fromLocal(origin, { x: -mapHalf + i * step, y: -mapHalf + j * step }, scale));
    relief = Math.max(relief, r);
    if (h >= HILLS.flat) { sum += (h - groundHeight(r)) ** 2; raised++; }
  }
  const triangles = hillTriangles(heights, step);
  if (triangles > 1_000_000) warnings.push(`The hills will draw about ${(triangles / 1e6).toFixed(1)} million triangles: render/hillMesh.ts has no far detail levels yet.`);

  const inner = Math.min(6000, mapHalf * 0.4);
  const map: MapRecord = {
    // (a city's files live in a folder named by its id: letters, digits and underscores only)
    id: `earth_${cellName(cell)}`,
    name: name ?? `${origin.lat.toFixed(3)}, ${origin.lon.toFixed(3)}`,
    origin, onGlobe: true, scale, half: mapHalf,
    downtown: nearestFlat(heights, depth, n, step, mapHalf),
    rings: { core: 700, inner },
    water: `terrain:${key}`, shared: 'none', sea: 'none',
  };
  const terrain: GeneratedTerrain = {
    version: GENERATOR_VERSION, map,
    outlines: built.outlines,
    sea: built.sea,
    stamps,
    report: {
      source: { elevation: 'Terrain Tiles (Terrarium)', zoom: ELEVATION_ZOOM, water: source },
      base: round1(elevation.regionalBase(origin)), flatBand: FLAT_BAND, relief: round1(relief), peak: round1(peak), rms: round1(raised ? Math.sqrt(sum / raised) : 0),
      buildable: Number((land ? flat / land : 1).toFixed(3)), landShare: Number((land / (n * n)).toFixed(3)),
      hillTriangles: triangles, warnings,
    },
  };
  cache.write(done, JSON.stringify(terrain));
  log(`made: ${done}`);
  return terrain;
}

const round1 = (v: number) => Math.round(v * 10) / 10;

/** The flat dry point nearest the middle, for downtown (not right on the shore). */
function nearestFlat(heights: Float32Array, depth: Float32Array, n: number, step: number, half: number): V2 {
  let best: V2 = { x: 0, y: 0 }, far = Infinity;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i, x = -half + i * step, y = -half + j * step, d = Math.hypot(x, y);
    if (d < far && heights[k] < HILLS.flat && depth[k] < -40) { far = d; best = { x, y }; }
  }
  return best;
}

/** Fetching, politely: a few tries with a wait between them. */
class Net {
  constructor(private readonly get: typeof fetch, private readonly sleep: (ms: number) => Promise<void>, readonly log: (m: string) => void) {}

  /** The response's bytes; an error if it never came. Asked again only on a failure that may pass. */
  async bytes(url: string, init: RequestInit = {}, tries = 3, timeoutMs = 60000): Promise<Uint8Array> {
    let last: Error = new Error('no tries');
    for (let t = 0; t < tries; t++) {
      if (t) await this.sleep(2000 * 2 ** (t - 1));
      try {
        const r = await this.get(url, { ...init, headers: { 'User-Agent': USER_AGENT, ...init.headers }, signal: AbortSignal.timeout(timeoutMs) });
        if (r.ok) return new Uint8Array(await r.arrayBuffer());
        last = new Error(`${r.status} from ${url}`);
        if (r.status !== 429 && r.status < 500) break;
      } catch (e) { last = e as Error; }
    }
    throw last;
  }
}

async function loadOverpass(net: Net, cache: TerrainCache, key: string, box: GeoBox): Promise<RawWater> {
  const rel = `osm/${key}.json`, had = cache.read(rel);
  if (had) return parseOverpass(JSON.parse(had.toString('utf8')));
  const query = overpassQuery(box);
  let last: Error = new Error('no servers');
  for (const url of OVERPASS_URLS) {
    try {
      net.log(`overpass: ${url}`);
      const bytes = await net.bytes(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `data=${encodeURIComponent(query)}` }, 2, 180000);
      const json = JSON.parse(Buffer.from(bytes).toString('utf8')) as { elements?: unknown[]; remark?: string };
      // (a query that runs out of time or memory still answers 200, with what it got so far and a remark)
      if (json.remark && /error|timed out|out of memory/i.test(json.remark)) throw new Error(json.remark);
      if (!Array.isArray(json.elements)) throw new Error('Overpass sent something else.');
      cache.write(rel, bytes);
      return parseOverpass(json as Parameters<typeof parseOverpass>[0]);
    } catch (e) { last = e as Error; net.log(`  failed: ${last.message}`); }
  }
  throw last;
}

/** The outlines ready for waterFromOutlines, with whether any of it is sea, and every shore for the hills to keep from. */
interface Built {
  outlines: GeneratedTerrain['outlines'];
  sea: boolean;
  /** Shore segments in the map's metres: all the way out to where the fetch stopped, not just the clipped outlines. */
  shores: [number, number, number, number][];
  warnings: string[];
}
/** A cell: its middle, half its width on the ground and on the map, and the map's scale. */
interface Frame { origin: LatLon; half: number; mapHalf: number; scale: number }

const roundDeg = (v: number) => Math.round(v * ROUND) / ROUND;

/** Share of the map where the land's outlines and the elevation clearly disagree about the sea. */
function seaMismatch(b: Built, f: Frame, elevation: Elevation): number {
  if (!b.sea) return 0;
  const step = Math.max(64, Math.ceil(f.mapHalf / 80)), n = gridSize(f.mapHalf, step);
  const sea = waterFromOutlines({ half: f.mapHalf, origin: f.origin, scale: f.scale }, { land: b.outlines.land, exact: true }).grid(-f.mapHalf, -f.mapHalf, step, n, n);
  let bad = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const v = sea[j * n + i];
    if (v > -40 && v < 40) continue;
    const e = elevation.at(fromLocal(f.origin, { x: -f.mapHalf + i * step, y: -f.mapHalf + j * step }, f.scale));
    if (v >= 40 ? e > 8 : e < -8) bad++;
  }
  return bad / (n * n);
}

function ringsToLonLat(rings: V2[][], f: Frame): LonLatRing[] {
  return rings.map((r) => r.map((p) => { const q = fromLocal(f.origin, p); return [roundDeg(q.lon), roundDeg(q.lat)] as LonLat; }));
}

/** An outline's area in square metres, from nothing but the outline: the same whichever city (or later cut of the cells) asks. */
function ringArea(r: readonly LonLat[]): number {
  const k = 111195 * Math.cos((r[0][1] * Math.PI) / 180);
  return Math.abs(signedArea(r.map(([lon, lat]) => ({ x: (lon - r[0][0]) * k, y: (lat - r[0][1]) * 111195 }))));
}

/** A ring's middle-ish places to judge its height by: spread round it by index, so the same whichever city asks. */
const ringSamples = (r: LonLat[]): LatLon[] => [0, 1, 2, 3, 4].map((k) => { const [lon, lat] = r[Math.floor((k * r.length) / 5)]; return { lat, lon }; });
const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1];
const pushSegments = (out: Built['shores'], ring: readonly V2[], closed: boolean) => {
  for (let i = 0; i + 1 < ring.length; i++) out.push([ring[i].x, ring[i].y, ring[i + 1].x, ring[i + 1].y]);
  if (closed && ring.length > 2) out.push([ring[ring.length - 1].x, ring[ring.length - 1].y, ring[0].x, ring[0].y]);
};

/**
 * OpenStreetMap's water as outlines for waterFromOutlines: projected, then clipped to the square plus CLIP_MARGIN. Clipping
 * is what makes this work at all: whole coastlines and sea-sized lakes have far too many pieces (it cuts them into 24 m
 * lengths). What is kept or dropped is judged on the whole outline, never the part inside this city, so a neighbour
 * comes to the same answer.
 */
export async function outlinesFrom(raw: RawWater, f: Frame, elevation: Elevation): Promise<Built> {
  const R = f.half + CLIP_MARGIN, warnings: string[] = [], shores: Built['shores'] = [];
  const project = (l: LonLat[]) => l.map(([lon, lat]) => toLocal(f.origin, { lat, lon }));
  const reach = R + FETCH_MARGIN * 0.9;
  const chains = joinDirected(raw.coast).filter((c) => !(c[0][0] === c[c.length - 1][0] && c[0][1] === c[c.length - 1][1]) || ringArea(c) >= MIN_AREA / 4).map(project);
  for (const c of chains) pushSegments(shores, c, false);

  // The coast's land, worked out out to where the fetch can see, then cut down: a coast just off the map still says which side the map is on.
  const coast = landFromCoast(chains, reach);
  if (coast.broken) warnings.push(`${coast.broken} coastline ends stopped near the map: carried straight to the edge.`);
  if (raw.brokenRings) warnings.push(`${raw.brokenRings} water outlines did not close and were left out.`);
  const square: V2[] = [{ x: -R, y: -R }, { x: R, y: -R }, { x: R, y: R }, { x: -R, y: R }];
  let land: V2[][], sea: boolean;
  if (coast.undecided) {
    // No coast anywhere near: all one thing, and open water is deep where the land's lows are not this widespread.
    let deep = 0;
    const N = 8;
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) if (elevation.at(fromLocal(f.origin, { x: (i / N - 0.5) * 2 * f.half, y: (j / N - 0.5) * 2 * f.half })) < -5) deep++;
    sea = deep > 0.9 * (N + 1) ** 2;
    land = sea ? [] : [square];
  } else {
    land = coast.land.map((r) => clipRing(r, R)).filter((r) => r.length >= 3);
    const whole = land.length === 1 && Math.abs(signedArea(land[0])) >= 0.999999 * (2 * R) ** 2;
    sea = !whole;
  }

  // Water too high to hold: judged from the place, for the whole outline.
  const small = raw.polygons.filter((p) => ringArea(p.outer) >= MIN_AREA);
  await elevation.needAt(small.filter((p) => ringArea(p.outer) < BIG_LAKE).flatMap((p) => ringSamples(p.outer)));
  let dropped = 0;
  const kept = small.filter((p) => {
    if (ringArea(p.outer) >= BIG_LAKE) return true;
    const high = groundHeight(median(ringSamples(p.outer).map((q) => elevation.relief(q)))) > HIGH_WATER;
    if (high) dropped++;
    return !high;
  });

  const clipped = (rings: V2[][], what: string) => {
    const out = rings.map((r) => clipRing(r, R)).filter((r) => r.length >= 3).sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)));
    if (out.length > MAX_OUTLINES) warnings.push(`Kept the biggest ${MAX_OUTLINES} of ${out.length} ${what}: a neighbour may not keep the same ones.`);
    return out.slice(0, MAX_OUTLINES);
  };
  for (const p of kept) pushSegments(shores, project(p.outer), true);
  const water = clipped([...coast.water, ...kept.map((p) => project(p.outer))], 'water outlines');
  const islands = clipped([...coast.islands, ...kept.flatMap((p) => p.inner.filter((r) => ringArea(r) >= MIN_AREA).map(project))], 'islands');

  // Rivers: cut where they climb too high to hold, then the stretches near the map. Looked at further out than the outlines
  // reach, since a hill just past the edge keeps from a river that is further on still, in the neighbour's square.
  const channels: GeneratedTerrain['outlines']['channels'] = [];
  const local = (l: readonly (readonly number[])[]) => l.map(([lon, lat]) => toLocal(f.origin, { lat, lon }));
  const runs = joinDirected(raw.rivers.map((r) => r.line.map(([lon, lat]) => [lon, lat, r.halfWidth ? r.halfWidth * f.scale : RIVER_HALF] as [number, number, number])))
    .flatMap((c) => linesNear(c, local(c), f.half + STAMP_REACH));
  await elevation.needAt(runs.flat().map(([lon, lat]) => ({ lat, lon })));
  for (const run of runs) {
    let cur: [number, number, number][] = [];
    const flush = () => {
      if (cur.length > 1) {
        pushSegments(shores, local(cur), false);
        for (const piece of linesNear(cur, local(cur), R)) channels.push(piece.map(([lon, lat, width]) => [roundDeg(lon), roundDeg(lat), Math.max(RIVER_HALF / 2, Math.min(RIVER_MAX, width))]));
      }
      cur = [];
    };
    for (const point of run) {
      if (groundHeight(elevation.relief({ lat: point[1], lon: point[0] })) > HIGH_WATER) { dropped++; flush(); continue; }
      cur.push(point);
    }
    flush();
  }
  if (dropped) warnings.push(`Left out ${dropped} water bodies and river points too high above the plain to hold water.`);

  return { outlines: { land: ringsToLonLat(land, f), water: ringsToLonLat(water, f), islands: ringsToLonLat(islands, f), channels, exact: true }, sea, shores, warnings };
}

/** Natural Earth's outlines the same way. Coarse (a few hundred metres at best), and it has no rivers. */
export function outlinesFromNaturalEarth(raw: RawWaterOutlines, f: Frame): Built {
  const R = f.half + CLIP_MARGIN, warnings = ['Water is from Natural Earth 10m: coarse shores, no rivers. A neighbour on OpenStreetMap will not meet it exactly.'], shores: Built['shores'] = [];
  const project = (l: LonLat[]) => l.map(([lon, lat]) => toLocal(f.origin, { lat, lon }));
  const keep = (rings: LonLat[][]) => rings.filter((r) => ringArea(r) >= MIN_AREA).map(project);
  const landAll = raw.land.map(project);
  const land = landAll.map((r) => clipRing(r, R)).filter((r) => r.length >= 3);
  const lakes = keep([...raw.holes, ...raw.lakes]);
  for (const r of lakes) pushSegments(shores, r, true);
  for (const r of land) pushSegments(shores, r, true);
  const water = lakes.map((r) => clipRing(r, R)).filter((r) => r.length >= 3);
  const islands = keep(raw.lakeIslands).map((r) => clipRing(r, R)).filter((r) => r.length >= 3);
  // (the map all land inside one big polygon comes out as the clip's own square: there is no sea on it to have a beach)
  const sea = !(land.length === 1 && Math.abs(signedArea(land[0])) >= 0.999 * (2 * R) ** 2);
  return { outlines: { land: ringsToLonLat(land, f), water: ringsToLonLat(water, f), islands: ringsToLonLat(islands, f), channels: [], exact: true }, sea, shores, warnings };
}

async function naturalEarthOutlines(net: Net, cache: TerrainCache, f: Frame, elevation: Elevation, warnings: string[]): Promise<Built> {
  const load = async (name: string) => JSON.parse((await cache.through(`ne/${name}.geojson`, () => net.bytes(`${NE_URL}/${name}.geojson`, {}, 3, 180000))).toString('utf8'));
  try {
    const raw = naturalEarth(await load('ne_10m_land'), await load('ne_10m_lakes'), boxAround(f.origin, f.half + CLIP_MARGIN + FETCH_MARGIN));
    return outlinesFromNaturalEarth(raw, f);
  } catch (e) {
    warnings.push(`Natural Earth failed too (${(e as Error).message}): water from elevation alone, so only open sea.`);
    return outlinesFrom({ coast: [], polygons: [], rivers: [], brokenRings: 0 }, f, elevation);
  }
}
