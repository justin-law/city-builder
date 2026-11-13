import { climateOf, flavourAt } from '../../src/world/climate';
import type { LatLon } from '../../src/world/geo';
import type { GroundData } from '../../src/world/groundMap';
import { cellId, PLANE, unmerc, type PlaneCell } from '../../src/world/plane';
import { TerrainCache } from './cache';
import { Koppen } from './koppen';
import { degreesAt, Gibs, NDVI, SNOW, type GibsLayer } from './gibs';
import { encodePngRgba } from './png';
import { httpSource, openTiff, TileReader, type ByteSource } from './tiff';

/**
 * What the ground is made of, for its colour (docs/LAND_COLOUR.md): ESA WorldCover 2021 (10 m, CC BY 4.0) folded into four shares on a lattice fixed
 * to the Earth, about 100 m apart, with the climate across the cell from the Köppen-Geiger map.
 *
 * The lattice is the plane's (world/plane.ts): a cell is GROUND_PX x GROUND_PX squares of its plane square, and APRON more all round, which are
 * its neighbours' own squares. Everything in a square is worked out from the place alone, never from the cell asking, so two cells say the same
 * of the squares they share (tests/landColour.test.ts checks).
 */

/** Goes up when what is made for a place changes: it is in the cache's names, and browsers ask for it. */
export const GROUND_VERSION = 6;
/** Squares across a cell, and how many of the neighbours' all round. */
export const GROUND_PX = 512, APRON = 4;
/** How far built-up land and water take their shares from the nearest natural land, in squares (about 3 km); further than that, from the climate. */
export const FILL = 32;
/** Then what was filled is blurred, this many times over 5 x 5 squares, so it doesn't keep the streaks of how it spread. */
const BLURS = 3;
/** Squares of the neighbours' worked out all round, beyond the apron: as far as anything in the apron depends on. */
const PAD = APRON + FILL + 2 * BLURS + 2;
/** Samples of WorldCover across a square, each way. */
const SUB = 3;
/** The climate across a cell: CLIMATE_N x CLIMATE_N squares of it. */
export const CLIMATE_N = 8;

export const WORLDCOVER_URL = 'https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map';
/** WorldCover's overview used: the third, 1/3000 of a degree (about 37 m). */
const LEVEL = 2, LEVEL_PER_DEGREE = 3000;

export type { GroundData };

export type ClassAt = (p: LatLon) => number;

/** WorldCover's classes folded into the four shares: [bare, grass, trees, ice], or null for what isn't natural ground (built-up, water, no data). */
export function sharesOf(cls: number): 0 | 1 | 2 | 3 | -1 {
  switch (cls) {
    case 60: return 0; // bare and sparse vegetation
    case 30: case 40: case 90: case 100: return 1; // grassland, cropland, herbaceous wetland, moss and lichen
    case 10: case 20: case 95: return 2; // trees, shrubland, mangroves
    case 70: return 3; // snow and ice
    default: return -1; // 50 built-up, 80 water, 0 no data
  }
}

/** Shares a climate gives where nothing natural is near (open sea, the middle of a big city): mostly grass, bare in deserts, ice on ice caps. */
export function climateShares(koppen: number): [number, number, number, number] {
  if (koppen === 30) return [0, 0, 0, 1];
  if (!koppen) return [0, 1, 0, 0];
  const d = climateOf(koppen).dryness, t = Math.max(0, Math.min(1, (d - 0.6) / 0.4)), bare = t * t * (3 - 2 * t) * 0.9;
  return [bare, 1 - bare, 0, 0];
}

/** The plane points of a cell's squares: the lattice's x and y for square i (from -pad, west to east and south to north). */
const latticeX = (c: PlaneCell, i: number) => c.x - PLANE / 2 + (i + 0.5) * (PLANE / GROUND_PX);
const latticeY = (c: PlaneCell, j: number) => c.y - PLANE / 2 + (j + 0.5) * (PLANE / GROUND_PX);
const lonOf = (x: number) => unmerc({ x, y: 0 }).lon;
const latOf = (y: number) => unmerc({ x: 0, y }).lat;

/** The latitudes and longitudes a cell's ground looks at, with what it fills from. */
export function groundBox(c: PlaneCell): { south: number; north: number; west: number; east: number } {
  const pad = PAD + 1, s = PLANE / GROUND_PX;
  const west = lonOf(latticeX(c, -pad) - s), east0 = lonOf(latticeX(c, GROUND_PX + pad) + s);
  return { south: latOf(latticeY(c, -pad) - s), north: latOf(latticeY(c, GROUND_PX + pad) + s), west, east: east0 < west ? east0 + 360 : east0 };
}

/**
 * The shares of every square of a cell and its apron, from what is at each place: WorldCover's class and the Köppen class. Pure, so tests can
 * hand it made-up land. Row 0 is the north.
 */
export function groundShares(c: PlaneCell, classAt: ClassAt, koppenAt: ClassAt): { rgba: Uint8Array; size: number; natural: number; filled: number; guessed: number } {
  const pad = PAD, n = GROUND_PX + 2 * pad, s = PLANE / GROUND_PX;
  const lons = new Float64Array(n * SUB), lats = new Float64Array(n * SUB);
  for (let i = 0; i < n * SUB; i++) {
    lons[i] = lonOf(latticeX(c, -pad) - s / 2 + ((i + 0.5) / SUB) * s);
    lats[i] = latOf(latticeY(c, -pad) - s / 2 + ((i + 0.5) / SUB) * s);
  }
  // Each square: the share of each kind among its natural samples (none if it has none).
  const share = new Float32Array(n * n * 4), has = new Uint8Array(n * n);
  const p = { lat: 0, lon: 0 };
  let natural = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i;
    let nat = 0;
    for (let b = 0; b < SUB; b++) for (let a = 0; a < SUB; a++) {
      p.lat = lats[j * SUB + b]; p.lon = lons[i * SUB + a];
      const sh = sharesOf(classAt(p));
      if (sh >= 0) { share[k * 4 + sh]++; nat++; }
    }
    if (nat) { for (let q = 0; q < 4; q++) share[k * 4 + q] /= nat; has[k] = 1; natural++; }
  }
  // Built-up land and water: the shares of the natural land round them, spreading a square a step, the same steps whatever cell asks.
  let filled = 0;
  const next = new Float32Array(share), now = new Uint8Array(has), natural0 = new Uint8Array(has);
  for (let step = 0; step < FILL; step++) {
    let changed = 0;
    for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) {
      const k = j * n + i;
      if (has[k]) continue;
      let w = 0;
      const acc = [0, 0, 0, 0];
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const m = k + dj * n + di;
        if (!has[m]) continue;
        const wt = di && dj ? 0.7 : 1;
        w += wt;
        for (let q = 0; q < 4; q++) acc[q] += share[m * 4 + q] * wt;
      }
      if (!w) continue;
      for (let q = 0; q < 4; q++) next[k * 4 + q] = acc[q] / w;
      now[k] = 1; changed++;
    }
    if (!changed) break;
    share.set(next); has.set(now);
    filled += changed;
  }
  // What was filled, blurred (natural land stays as it is), each pass from the last, so it is the same whatever cell asks.
  for (let pass = 0; pass < BLURS; pass++) {
    const from = share.slice();
    for (let j = 2; j < n - 2; j++) for (let i = 2; i < n - 2; i++) {
      const k = j * n + i;
      if (!has[k] || natural0[k]) continue;
      const acc = [0, 0, 0, 0];
      let w = 0;
      for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
        const m = k + dj * n + di;
        if (!has[m]) continue;
        w++;
        for (let q = 0; q < 4; q++) acc[q] += from[m * 4 + q];
      }
      for (let q = 0; q < 4; q++) share[k * 4 + q] = acc[q] / w;
    }
  }
  // Out of the picture's reach of any natural land: what the climate says.
  const size = GROUND_PX + 2 * APRON, rgba = new Uint8Array(size * size * 4);
  let guessed = 0;
  for (let r = 0; r < size; r++) for (let i = 0; i < size; i++) {
    const j = size - 1 - r + pad - APRON, k = j * n + i + pad - APRON, o = (r * size + i) * 4;
    let v: ArrayLike<number> = share.subarray(k * 4, k * 4 + 4);
    if (!has[k]) { p.lat = lats[j * SUB + 1]; p.lon = lons[(i + pad - APRON) * SUB + 1]; v = climateShares(koppenAt(p)); guessed++; }
    for (let q = 0; q < 4; q++) rgba[o + q] = Math.round(v[q] * 255);
  }
  return { rgba, size, natural, filled, guessed };
}

/** A cell's climate, CLIMATE_N x CLIMATE_N squares, row 0 the south, from 4 x 4 Köppen classes in each. */
export function groundClimate(c: PlaneCell, koppenAt: ClassAt): GroundData['climate'] & { common: number } {
  const N = CLIMATE_N, out = { n: N, dryness: [] as number[], warmth: [] as number[], flavour: [] as number[], koppen: [] as number[] }, all = new Map<number, number>();
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  for (let v = 0; v < N; v++) for (let u = 0; u < N; u++) {
    const count = new Map<number, number>();
    let d = 0, w = 0, m = 0;
    for (let b = 0; b < 4; b++) for (let a = 0; a < 4; a++) {
      const at = unmerc({ x: c.x + ((u + (a + 0.5) / 4) / N - 0.5) * PLANE, y: c.y + ((v + (b + 0.5) / 4) / N - 0.5) * PLANE }), k = koppenAt(at);
      if (!k) continue;
      const cl = climateOf(k);
      d += cl.dryness; w += cl.warmth; m++;
      count.set(k, (count.get(k) ?? 0) + 1);
      all.set(k, (all.get(k) ?? 0) + 1);
    }
    const mid = unmerc({ x: c.x + ((u + 0.5) / N - 0.5) * PLANE, y: c.y + ((v + 0.5) / N - 0.5) * PLANE });
    const fallback = climateOf(0);
    out.dryness.push(r3(m ? d / m : fallback.dryness));
    out.warmth.push(r3(m ? w / m : fallback.warmth));
    out.flavour.push(flavourAt(mid));
    out.koppen.push(m ? [...count].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0][0] : 0);
  }
  // (sea all over: the climate of the land's places is all there is, and there are none)
  const common = all.size ? [...all].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0][0] : 0;
  return { ...out, common };
}

/** A source whose ranges are kept in the cache: WorldCover's tiles are read once per server, and neighbours share them. */
export function cachedSource(src: ByteSource, cache: TerrainCache, prefix: string): ByteSource {
  return {
    async read(offset, length) {
      const rel = `${prefix}/${offset}-${length}.bin`, had = cache.read(rel);
      if (had) return new Uint8Array(had);
      const b = await src.read(offset, length);
      cache.write(rel, b);
      return b;
    },
  };
}

/** WorldCover's file for the 3-degree square a place is in (named by its south-west corner). */
export function worldCoverFile(lat: number, lon: number): string {
  const la = Math.floor(lat / 3) * 3, lo = Math.floor(lon / 3) * 3;
  return `ESA_WorldCover_10m_2021_v200_${la < 0 ? 'S' : 'N'}${String(Math.abs(la)).padStart(2, '0')}${lo < 0 ? 'W' : 'E'}${String(Math.abs(lo)).padStart(3, '0')}_Map.tif`;
}

/** WorldCover's classes over a box of latitude and longitude, read in at once. A file that isn't there is open sea. */
export async function worldCoverRegion(box: { south: number; north: number; west: number; east: number }, cache: TerrainCache, fetcher: typeof fetch = fetch): Promise<{ classAt: ClassAt; files: number; missing: number }> {
  const parts: { left: number; top: number; x0: number; y0: number; w: number; h: number; px: Uint8Array | null }[] = [];
  const jobs: Promise<void>[] = [];
  let missing = 0;
  for (let la = Math.floor(box.south / 3) * 3; la < box.north; la += 3) for (let lo = Math.floor(box.west / 3) * 3; lo < box.east; lo += 3) {
    const left = lo - 360 * Math.round((lo + 1.5) / 360), name = worldCoverFile(la, left);
    // (the part of the box in this file, in its overview's pixels)
    const x0 = Math.max(0, Math.floor((Math.max(box.west, lo) - lo) * LEVEL_PER_DEGREE)), x1 = Math.min(3 * LEVEL_PER_DEGREE, Math.ceil((Math.min(box.east, lo + 3) - lo) * LEVEL_PER_DEGREE));
    const y0 = Math.max(0, Math.floor((la + 3 - Math.min(box.north, la + 3)) * LEVEL_PER_DEGREE)), y1 = Math.min(3 * LEVEL_PER_DEGREE, Math.ceil((la + 3 - Math.max(box.south, la)) * LEVEL_PER_DEGREE));
    const part = { left, top: la + 3, x0, y0, w: x1 - x0, h: y1 - y0, px: null as Uint8Array | null };
    parts.push(part);
    if (cache.read(`cover/${name}/missing`)) { missing++; continue; }
    jobs.push((async () => {
      const src = cachedSource(httpSource(`${WORLDCOVER_URL}/${name}`, fetcher), cache, `cover/${name}`);
      try {
        const t = await openTiff(src), img = t.images[LEVEL];
        if (!img || img.width !== 3 * LEVEL_PER_DEGREE) throw new Error(`${name} has no overview of the size expected.`);
        part.px = await new TileReader(src, img, 16).box(x0, y0, part.w, part.h, 80);
      } catch (e) {
        if ((e as { code?: string }).code !== 'ENOENT') throw e;
        cache.write(`cover/${name}/missing`, '');
        missing++;
      }
    })());
  }
  await Promise.all(jobs);
  const classAt: ClassAt = (p) => {
    const lon = p.lon - 360 * Math.round(p.lon / 360);
    for (const q of parts) {
      const x = Math.floor((lon - q.left) * LEVEL_PER_DEGREE) - q.x0, y = Math.floor((q.top - p.lat) * LEVEL_PER_DEGREE) - q.y0;
      if (x < 0 || y < 0 || x >= q.w || y >= q.h) continue;
      return q.px ? q.px[y * q.w + x] : 80;
    }
    return 80;
  };
  return { classAt, files: parts.length, missing };
}

/** The year whose months are the seasons (NASA MODIS, monthly). A month GIBS lacks is taken from the year before. */
export const SEASON_YEAR = 2024;
/** GIBS zoom read for the seasons: 0.07 degree, about 8 km, close to a climate square. */
const SEASON_ZOOM = 3;

export type ValueAt = (p: LatLon) => number;

/**
 * The seasons across a cell, by month (0 January to 11 December), on its CLIMATE_N x CLIMATE_N squares, row 0 the south, 0 to 1:
 * - `brown`: how far the plants are from their greenest month (NDVI below the year's highest, as a share of it): grass dries towards straw
 *   in a dry season or a winter, and stays green where nothing changes.
 * - `snow`: the share of the ground under snow that month (MODIS's monthly average).
 * From 4 x 4 samples a square. Where NDVI is missing in a month (under snow, or cloud all month), nothing changes.
 */
export function groundSeasons(c: PlaneCell, ndvi: ValueAt[], snow: ValueAt[]): { brown: number[][]; snow: number[][] } {
  const N = CLIMATE_N, out = { brown: [] as number[][], snow: [] as number[][] }, r2 = (x: number) => Math.round(x * 100) / 100;
  const green = Array.from({ length: 12 }, () => new Array<number>(N * N).fill(NaN)), white = Array.from({ length: 12 }, () => new Array<number>(N * N).fill(0));
  for (let v = 0; v < N; v++) for (let u = 0; u < N; u++) {
    const places: LatLon[] = [];
    for (let b = 0; b < 4; b++) for (let a = 0; a < 4; a++) places.push(unmerc({ x: c.x + ((u + (a + 0.5) / 4) / N - 0.5) * PLANE, y: c.y + ((v + (b + 0.5) / 4) / N - 0.5) * PLANE }));
    // (land is where the plants were measured in some month: the snow is a share of that, so a coast's isn't thinned by its sea)
    const land = places.map((p) => ndvi.some((f) => Number.isFinite(f(p))));
    const onLand = land.filter(Boolean).length || places.length;
    for (let m = 0; m < 12; m++) {
      let g = 0, gn = 0, s = 0;
      places.forEach((p, k) => {
        const x = ndvi[m](p), y = snow[m](p);
        if (Number.isFinite(x)) { g += x; gn++; }
        if (Number.isFinite(y) && (land[k] || onLand === places.length)) s += y;
      });
      green[m][v * N + u] = gn >= 4 ? g / gn : NaN;
      white[m][v * N + u] = s / onLand / 100;
    }
  }
  for (let m = 0; m < 12; m++) { out.brown.push([]); out.snow.push([]); }
  for (let k = 0; k < N * N; k++) {
    let top = -Infinity;
    for (let m = 0; m < 12; m++) if (Number.isFinite(green[m][k])) top = Math.max(top, green[m][k]);
    for (let m = 0; m < 12; m++) {
      const x = green[m][k];
      // (no plants measured all year, as at sea or on ice: nothing to change)
      // (a month with no reading, under cloud or in the polar night, is left as it is, not counted as dormant)
      const brown = top === -Infinity || !Number.isFinite(x) ? 0 : Math.max(0, Math.min(1, (top - x) / Math.max(top, 0.15)));
      out.brown[m].push(r2(brown));
      out.snow[m].push(r2(Math.max(0, Math.min(1, white[m][k]))));
    }
  }
  return out;
}

/** A GIBS layer's months over a box, as lookups (NaN where it has no data). */
export async function monthlyLookups(gibs: Gibs, layer: GibsLayer, box: { south: number; north: number; west: number; east: number }): Promise<ValueAt[]> {
  const d = degreesAt(SEASON_ZOOM), span = 512 * d, out: ValueAt[] = [];
  const r0 = Math.max(0, Math.floor((90 - box.north) / span)), r1 = Math.floor((90 - box.south) / span);
  // (a cell is under a degree across and a tile 36: it is in one or two columns of them)
  const colOf = (lon: number) => Math.floor((lon - 360 * Math.round(lon / 360) + 180) / span);
  const cols = [...new Set([colOf(box.west), colOf(box.east)])];
  for (let m = 0; m < 12; m++) {
    const tiles = new Map<string, Float32Array | null>();
    for (let r = r0; r <= r1; r++) for (const col of cols) {
      let t: Float32Array | null = null;
      for (const year of [SEASON_YEAR, SEASON_YEAR - 1]) {
        t = await gibs.tile(layer, `${year}-${String(m + 1).padStart(2, '0')}-01`, SEASON_ZOOM, r, col);
        if (t) break;
      }
      tiles.set(`${r},${col}`, t);
    }
    out.push((p) => {
      const lon = p.lon - 360 * Math.round(p.lon / 360), x = (lon + 180) / d, y = (90 - p.lat) / d;
      const t = tiles.get(`${Math.floor(y / 512)},${Math.floor(x / 512)}`);
      return t ? t[(Math.floor(y) % 512) * 512 + (Math.floor(x) % 512)] : NaN;
    });
  }
  return out;
}

/** Making the ground from the classes at places: the picture, the climate, and what happened. */
export function groundFrom(c: PlaneCell, classAt: ClassAt | null, koppenAt: ClassAt, ms0: number, warnings: string[] = [], seasons?: { ndvi: ValueAt[]; snow: ValueAt[] }): GroundData {
  const climate = groundClimate(c, koppenAt);
  const sh = groundShares(c, classAt ?? (() => 0), koppenAt);
  const { common, ...grid } = climate;
  return {
    v: GROUND_VERSION, cell: cellId(c), size: sh.size, apron: APRON,
    png: encodePngRgba({ width: sh.size, height: sh.size, rgba: sh.rgba }).toString('base64'),
    koppen: common, climate: grid,
    ...(seasons ? { season: groundSeasons(c, seasons.ndvi, seasons.snow) } : {}),
    report: { ms: Date.now() - ms0, source: classAt ? 'worldcover' : 'climate', natural: sh.natural, filled: sh.filled, guessed: sh.guessed, warnings },
  };
}

const making = new Map<string, Promise<GroundData>>();
const groundFile = (c: PlaneCell) => `ground/${cellId(c)}_v${GROUND_VERSION}.json`;
/** A cell's ground if it has been made before (from the cache), else null. */
export function cachedGround(c: PlaneCell, cacheDir: string): GroundData | null {
  const had = new TerrainCache(cacheDir).read(groundFile(c));
  return had ? (JSON.parse(had.toString('utf8')) as GroundData) : null;
}
/**
 * A cell's ground: from the cache, or made (WorldCover and the Köppen map fetched as needed, both kept in the cache). If WorldCover can't be had,
 * the climate alone, with a warning, and not kept, so it is tried again next time.
 */
export function cellGround(c: PlaneCell, cacheDir: string, fetcher: typeof fetch = fetch): Promise<GroundData> {
  const cache = new TerrainCache(cacheDir), rel = groundFile(c);
  const had = cachedGround(c, cacheDir);
  if (had) return Promise.resolve(had);
  let p = making.get(rel);
  if (!p) {
    p = (async () => {
      const t0 = Date.now(), box = groundBox(c);
      const koppenAt = await (await Koppen.fromCache(cacheDir, fetcher)).region(box);
      let classAt: ClassAt | null = null;
      const warnings: string[] = [];
      try { classAt = (await worldCoverRegion(box, cache, fetcher)).classAt; } catch (e) { warnings.push(`WorldCover could not be read (${e instanceof Error ? e.message : String(e)}): the ground is from the climate alone.`); }
      // The seasons: NASA's monthly greenness and snow (kept in the cache; a cell without them is green all year)
      let seasons: { ndvi: ValueAt[]; snow: ValueAt[] } | undefined;
      try {
        const gibs = new Gibs(cache, fetcher);
        seasons = { ndvi: await monthlyLookups(gibs, NDVI, box), snow: await monthlyLookups(gibs, SNOW, box) };
      } catch (e) { warnings.push(`The seasons could not be read (${e instanceof Error ? e.message : String(e)}).`); }
      const g = groundFrom(c, classAt, koppenAt, t0, warnings, seasons);
      if (classAt && seasons) cache.write(rel, JSON.stringify(g));
      return g;
    })().finally(() => making.delete(rel));
    making.set(rel, p);
  }
  return p;
}
