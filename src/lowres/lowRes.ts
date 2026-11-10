import { PLANE, ROUND, type PlaneCell } from '../world/plane';
import type { WaterSource } from '../world/water';
import { maskWater } from './lowWater';
import type { LowResReply, LowResRequest } from './worker';

/** The world's side in tiles at a zoom, and a point of the plane as a fraction of the world from its north-west corner. */
export const tilesAt = (z: number): number => 2 ** z;
export const worldU = (x: number): number => x / ROUND + 0.5;
export const worldV = (y: number): number => 0.5 - y / ROUND;
/** A tile's side in plane metres. */
export const tileSide = (z: number): number => ROUND / 2 ** z;

/** The size a tile is painted at. */
export const TILE_PX = 512;
/** Each pixel of a cell's water, about 32 m at New York. */
const CELL_PX = 2048;
/** The zoom of the tiles a cell's water is painted from: tiles of 39 km of plane, with the shores in about 10 m steps. */
const CELL_Z = 10;

/** The attribution the tiles ask for, and the water's and place names' (Overture Maps, read by the server): shown wherever they are. */
export const ATTRIBUTION = 'OpenFreeMap © OpenMapTiles · Data © OpenStreetMap contributors (ODbL), Overture Maps Foundation (CDLA) · ESA WorldCover, Beck et al. Köppen-Geiger, NASA';

const KEEP_CELLS = 8;

/**
 * The low-resolution world under everything: one worker and what has come back from it. It is what the map shows beyond its detailed cells,
 * what the globe is drawn from, and a cell's water until its survey comes in.
 */
export class LowRes {
  private worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  private nextId = 1;
  private waiting = new Map<number, (r: LowResReply) => void>();
  private cells = new Map<string, Promise<WaterSource | null>>();
  /** The pictures: the globe makes its own textures from those the map has just had, so the same tiles are to hand at the handover. */
  private pictures = new Map<string, Promise<ImageBitmap | null>>();
  /** What has been fetched and how many of each, for the figures. */
  readonly stats = { bytes: 0, tiles: 0, cells: 0, tilesFailed: 0 };

  constructor(api: string) {
    this.worker.onmessage = (e: MessageEvent<LowResReply>) => {
      const r = e.data, f = this.waiting.get(r.id);
      this.stats.bytes += r.bytes;
      if (f) { this.waiting.delete(r.id); f(r); }
    };
    this.send({ t: 'fallback', url: `${api}/api/natural-earth` });
  }

  private send(m: LowResRequest): void { this.worker.postMessage(m); }

  /** A coded picture of a tile (red water, green woods, blue ice and sand), or null if it can't be had. */
  tile(z: number, x: number, y: number): Promise<ImageBitmap | null> {
    const key = `${z}/${x}/${y}`, had = this.pictures.get(key);
    if (had) { this.pictures.delete(key); this.pictures.set(key, had); return had; }
    const p = new Promise<ImageBitmap | null>((resolve) => {
      const id = this.nextId++;
      this.waiting.set(id, (r) => {
        if (r.t !== 'tile') return;
        this.stats.tiles++;
        if (!r.image) { this.stats.tilesFailed++; this.pictures.delete(key); }
        resolve(r.image);
      });
      this.send({ t: 'tile', id, z, x, y, size: TILE_PX });
    });
    this.pictures.set(key, p);
    if (this.pictures.size > MAX_TEXTURES) this.pictures.delete(this.pictures.keys().next().value as string);
    return p;
  }

  /** A cell's water, in its own metres, from the tiles. */
  cellWater(c: PlaneCell): Promise<WaterSource | null> {
    const key = `${c.row}/${c.col}`;
    const had = this.cells.get(key);
    if (had) { this.cells.delete(key); this.cells.set(key, had); return had; }
    const p = new Promise<WaterSource | null>((resolve) => {
      const id = this.nextId++, pad = 1.02, u = worldU(c.x), v = worldV(c.y), h = ((PLANE / ROUND) / 2) * pad;
      this.waiting.set(id, (r) => {
        if (r.t !== 'cell') return;
        this.stats.cells++;
        if (!r.mask) { this.cells.delete(key); resolve(null); return; }
        resolve(maskWater(r.mask, CELL_PX, c.half * pad));
      });
      this.send({ t: 'cell', id, z: CELL_Z, x0: u - h, y0: v - h, x1: u + h, y1: v + h, size: CELL_PX });
    });
    this.cells.set(key, p);
    if (this.cells.size > KEEP_CELLS) this.cells.delete(this.cells.keys().next().value as string);
    return p;
  }
}

/** The most tile textures one drawing context holds: each is about 1.4 MB of graphics memory with its mipmaps, so about 64 MB. */
export const MAX_TEXTURES = 48;
/** The most tiles a view may want of one zoom: past that it takes the next zoom out, so what is on screen always fits. */
export const MOST_IN_VIEW = 40;

/**
 * Which tiles to give back to come down to `keep` textures: only those not drawn this frame, the furthest from the middle of the view first
 * (u, v: as fractions of the world, going the short way round the Earth).
 */
export function furthestFirst<T extends { z: number; x: number; y: number; used: number; tex: unknown }>(tiles: Iterable<T>, clock: number, keep: number, u: number, v: number): T[] {
  const held = [...tiles].filter((t) => t.tex), away = (t: T) => {
    const n = tilesAt(t.z), dx = Math.abs((t.x + 0.5) / n - u);
    return Math.hypot(Math.min(dx, 1 - dx), (t.y + 0.5) / n - v);
  };
  return held.filter((t) => t.used < clock).sort((a, b) => away(b) - away(a)).slice(0, Math.max(0, held.length - keep));
}

/** Which tiles a box of the plane lies on, at a zoom, with columns round the Earth. */
export function tilesOver(x0: number, y0: number, x1: number, y1: number, z: number): { x: number; y: number; col: number }[] {
  const n = tilesAt(z), out: { x: number; y: number; col: number }[] = [];
  for (let y = Math.max(0, Math.floor(worldV(y1) * n)); y <= Math.min(n - 1, Math.floor(worldV(y0) * n)); y++) {
    for (let col = Math.floor(worldU(x0) * n); col <= Math.floor(worldU(x1) * n); col++) out.push({ x: ((col % n) + n) % n, y, col });
  }
  return out;
}

