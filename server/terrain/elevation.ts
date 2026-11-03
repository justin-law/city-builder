import { EARTH_RADIUS, fromLocal, type LatLon } from '../../src/world/geo';
import { decodePng } from './png';

/**
 * Elevation from Terrain Tiles (Terrarium PNGs in the Web Mercator tile grid). Every city reads the same zoom through the
 * same resampling, whatever its size: the height at a place on Earth does not depend on who asks, which is what lets
 * neighbouring cities meet along an edge.
 */
export const TILE_PX = 256;
/** The zoom heights are read at: 38 m a pixel at the equator, 26 m at 47 degrees. */
export const ELEVATION_ZOOM = 12;
/** The zoom the regional ground level is worked out from (see regionalBase). */
export const BASE_ZOOM = 10;
const MERCATOR_LAT = 85.0511;
const RAD = Math.PI / 180;

/** Metres above sea level from a Terrarium pixel. */
export const terrarium = (r: number, g: number, b: number): number => r * 256 + g + b / 256 - 32768;

/** A place in tile units at a zoom: x east, y south, not wrapped (x may run past the antimeridian). */
export function tileXY(p: LatLon, z: number): { x: number; y: number } {
  const n = 2 ** z, lat = Math.max(-MERCATOR_LAT, Math.min(MERCATOR_LAT, p.lat)) * RAD;
  return { x: ((p.lon + 180) / 360) * n, y: ((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2) * n };
}

/** Ground metres a pixel of a tile covers at this latitude. */
export const metresPerPixel = (lat: number, z: number): number => (2 * Math.PI * EARTH_RADIUS * Math.cos(lat * RAD)) / (TILE_PX * 2 ** z);

/** A box in degrees. East may run past 180 and west below -180: longitudes keep going, round the map's origin. */
export interface GeoBox { south: number; west: number; north: number; east: number }

/** The box round a square of ground +-half metres from an origin (found by walking its edge: the square is turned on the map). */
export function boxAround(origin: LatLon, half: number, scale = 1): GeoBox {
  let south = 90, north = -90, west = Infinity, east = -Infinity;
  for (let k = 0; k <= 32; k++) {
    const t = (k / 8) % 4, side = Math.floor(t), f = (t - side) * 2 - 1;
    const x = side === 0 ? f * half : side === 1 ? half : side === 2 ? -f * half : -half;
    const y = side === 0 ? -half : side === 1 ? f * half : side === 2 ? half : -f * half;
    const p = fromLocal(origin, { x, y }, scale);
    const lon = origin.lon + (p.lon - origin.lon) - 360 * Math.round((p.lon - origin.lon) / 360);
    south = Math.min(south, p.lat); north = Math.max(north, p.lat); west = Math.min(west, lon); east = Math.max(east, lon);
  }
  return { south, west, north, east };
}

export interface TileRange { z: number; x0: number; x1: number; y0: number; y1: number }

/** The tiles covering a box at a zoom (x not wrapped). */
export function tileRange(box: GeoBox, z: number): TileRange {
  const a = tileXY({ lat: box.north, lon: box.west }, z), b = tileXY({ lat: box.south, lon: box.east }, z);
  return { z, x0: Math.floor(a.x), x1: Math.floor(b.x), y0: Math.max(0, Math.floor(a.y)), y1: Math.min(2 ** z - 1, Math.floor(b.y)) };
}

/** Fetches a tile's PNG (x already wrapped into range). */
export type TileLoader = (z: number, x: number, y: number) => Promise<Uint8Array>;

/**
 * Heights, tile by tile as they are needed. Ask for what you will read (`needBox`, `needAt`), then read it (`at`,
 * `relief`) as plain calls. Reading a tile nobody asked for is an error, not a guess: a clamped edge would be a seam.
 */
export class Elevation {
  private tiles = new Map<string, Float32Array>();
  private bases = new Map<string, number>();

  constructor(private readonly load: TileLoader) {}

  private key = (z: number, x: number, y: number) => `${z}/${x}/${y}`;
  private wrap = (z: number, x: number) => ((x % 2 ** z) + 2 ** z) % 2 ** z;
  private clampY = (z: number, y: number) => Math.max(0, Math.min(2 ** z - 1, y));

  private async fetchAll(wanted: Iterable<[number, number, number]>): Promise<void> {
    const todo = new Map<string, [number, number, number]>();
    for (const [z, x, y] of wanted) {
      const k = this.key(z, x, y);
      if (!this.tiles.has(k)) todo.set(k, [z, x, y]);
    }
    const queue = [...todo.values()];
    // (a few at a time: these are plain files, but there is no reason to rush them)
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const [z, x, y] = job, t = decodePng(await this.load(z, x, y));
        if (t.width !== TILE_PX || t.height !== TILE_PX) throw new Error(`Elevation tile is ${t.width}x${t.height}.`);
        const v = new Float32Array(TILE_PX * TILE_PX);
        for (let i = 0; i < v.length; i++) v[i] = terrarium(t.rgb[i * 3], t.rgb[i * 3 + 1], t.rgb[i * 3 + 2]);
        this.tiles.set(this.key(z, x, y), v);
      }
    }));
  }

  /** The tiles a regional base node's percentile is taken over. */
  private baseTiles(i: number, j: number): [number, number, number][] {
    const z = BASE_ZOOM, out: [number, number, number][] = [];
    for (const y of [j - 1, j]) for (const x of [i - 1, i]) out.push([z, this.wrap(z, x), this.clampY(z, y)]);
    return out;
  }

  /** Make everything inside a box readable. */
  async needBox(box: GeoBox): Promise<void> {
    const wanted: [number, number, number][] = [], fine = tileRange(box, ELEVATION_ZOOM), coarse = tileRange(box, BASE_ZOOM);
    // (one tile more all round: a place near a tile's edge reads the pixels across it)
    for (let y = fine.y0 - 1; y <= fine.y1 + 1; y++) for (let x = fine.x0 - 1; x <= fine.x1 + 1; x++) wanted.push([ELEVATION_ZOOM, this.wrap(ELEVATION_ZOOM, x), this.clampY(ELEVATION_ZOOM, y)]);
    for (let j = coarse.y0; j <= coarse.y1 + 1; j++) for (let i = coarse.x0; i <= coarse.x1 + 1; i++) wanted.push(...this.baseTiles(i, j));
    await this.fetchAll(wanted);
  }

  /** Make these places readable, wherever they are. */
  async needAt(points: readonly LatLon[]): Promise<void> {
    const wanted: [number, number, number][] = [];
    for (const p of points) {
      const t = tileXY(p, ELEVATION_ZOOM), u = t.x * TILE_PX - 0.5, v = t.y * TILE_PX - 0.5;
      for (const a of [u, u + 1]) for (const b of [v, v + 1]) wanted.push([ELEVATION_ZOOM, this.wrap(ELEVATION_ZOOM, Math.floor(a / TILE_PX)), this.clampY(ELEVATION_ZOOM, Math.floor(b / TILE_PX))]);
      const c = tileXY(p, BASE_ZOOM), i = Math.floor(c.x), j = Math.floor(c.y);
      for (const a of [i, i + 1]) for (const b of [j, j + 1]) wanted.push(...this.baseTiles(a, b));
    }
    await this.fetchAll(wanted);
  }

  private pixel(z: number, u: number, v: number): number {
    const span = 2 ** z * TILE_PX, wu = ((u % span) + span) % span, cv = Math.max(0, Math.min(span - 1, v));
    const x = Math.floor(wu / TILE_PX), y = Math.floor(cv / TILE_PX), t = this.tiles.get(this.key(z, x, y));
    if (!t) throw new Error(`Elevation tile ${z}/${x}/${y} was read before it was fetched.`);
    return t[(cv - y * TILE_PX) * TILE_PX + (wu - x * TILE_PX)];
  }

  /** Metres above the sea at a place, between the four nearest pixels' middles. */
  at(p: LatLon): number {
    const t = tileXY(p, ELEVATION_ZOOM), u = t.x * TILE_PX - 0.5, v = t.y * TILE_PX - 0.5;
    const i = Math.floor(u), j = Math.floor(v), fx = u - i, fy = v - j;
    const a = this.pixel(ELEVATION_ZOOM, i, j), b = this.pixel(ELEVATION_ZOOM, i + 1, j), c = this.pixel(ELEVATION_ZOOM, i, j + 1), d = this.pixel(ELEVATION_ZOOM, i + 1, j + 1);
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
  }

  /** The low ground round a corner of the coarse tile grid: a low share of the ground in the four tiles that meet there. */
  private baseNode(i: number, j: number): number {
    const k = `${this.wrap(BASE_ZOOM, i)}/${j}`, had = this.bases.get(k);
    if (had !== undefined) return had;
    const values: number[] = [];
    for (const [z, x, y] of this.baseTiles(i, j)) {
      const t = this.tiles.get(this.key(z, x, y));
      if (!t) throw new Error(`Elevation tile ${z}/${x}/${y} was read before it was fetched.`);
      for (let n = 0; n < t.length; n += 3) values.push(Math.max(0, t[n])); // (the sea floor counts as the sea)
    }
    const base = values.sort((a, b) => a - b)[Math.floor(values.length * REGIONAL_SHARE)];
    this.bases.set(k, base);
    return base;
  }

  /**
   * The level ground counts as flat from, round a place: low ground of the region, on one fixed lattice for the whole
   * Earth (corners of the coarse tile grid, about 25 km apart) and smooth between its points. So it is the same for every
   * city, and Innsbruck's valley or Denver's plain can still be built on, while the sea is the level on any coast.
   */
  regionalBase(p: LatLon): number {
    const t = tileXY(p, BASE_ZOOM), i = Math.floor(t.x), j = Math.floor(t.y), fx = t.x - i, fy = t.y - j;
    return (this.baseNode(i, j) * (1 - fx) + this.baseNode(i + 1, j) * fx) * (1 - fy) + (this.baseNode(i, j + 1) * (1 - fx) + this.baseNode(i + 1, j + 1) * fx) * fy;
  }

  /** Metres of real ground above the region's low ground (negative below it). */
  relief(p: LatLon): number {
    return Math.max(0, this.at(p)) - this.regionalBase(p);
  }
}
const REGIONAL_SHARE = 0.1;

/** A square grid of values over a map, row by row from the south-west corner, `step` metres apart. */
export interface Grid { n: number; step: number; half: number; v: Float32Array }

/** Points a side of a grid of this spacing over a map. */
export const gridSize = (half: number, step: number): number => Math.floor((half * 2) / step) + 1;
