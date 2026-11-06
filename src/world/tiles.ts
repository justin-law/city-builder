/**
 * A number at every point of a square grid over the map (water depth, hill height), kept in square
 * tiles of TILE x TILE points. A tile is only worked out the first time something asks about it, and a
 * tile that is all one value (open sea, dry land, flat ground) is kept as that one number. Memory and
 * set-up time grow with the coastline and with what has been built, not with the area of the map: the
 * 40 km New York map has 6,000 tiles, and most of them are never more than a number.
 */
export const TILE = 64;
const SHIFT = 6, MASK = TILE - 1;

/** Work out one tile: its values row by row (TILE * TILE of them), or a single number when they are all alike. */
export type TileSource = (tx: number, ty: number) => Float32Array | number;

export class TiledField {
  /** Tiles along each side. */
  readonly across: number;
  private tiles: (Float32Array | number | undefined)[];
  /** 1 where the tile's array belongs to this field (a copy it may write to), 0 where it may be shared. */
  private own: Uint8Array;

  /** `n` grid points along each side; `source` works a tile out when it is first needed. */
  constructor(readonly n: number, private readonly source: TileSource) {
    this.across = Math.ceil(n / TILE);
    this.tiles = new Array(this.across * this.across);
    this.own = new Uint8Array(this.across * this.across);
  }

  /** The ground has been renumbered by whole tiles (see world/plane.ts): what is worked out stays, and the rest will be asked for. */
  shift(di: number, dj: number): void {
    const A = this.across, tiles: (Float32Array | number | undefined)[] = new Array(A * A), own = new Uint8Array(A * A);
    for (let j = 0; j < A; j++) for (let i = 0; i < A; i++) {
      const x = i - di, y = j - dj;
      if (x < 0 || y < 0 || x >= A || y >= A) continue;
      tiles[y * A + x] = this.tiles[j * A + i];
      own[y * A + x] = this.own[j * A + i];
    }
    this.tiles = tiles;
    this.own = own;
  }

  /** Forget a tile: it is worked out afresh when next asked for. */
  forget(tx: number, ty: number): void {
    const k = ty * this.across + tx;
    this.tiles[k] = undefined;
    this.own[k] = 0;
  }

  /** A tile: its array, or the one value it has everywhere. */
  tile(tx: number, ty: number): Float32Array | number {
    const k = ty * this.across + tx;
    let t = this.tiles[k];
    if (t === undefined) t = this.tiles[k] = this.source(tx, ty);
    return t;
  }

  /** Has this tile been worked out yet? */
  ready(tx: number, ty: number): boolean {
    return this.tiles[ty * this.across + tx] !== undefined;
  }

  /** The value at grid point (i, j); both must be on the grid. */
  get(i: number, j: number): number {
    const t = this.tile(i >> SHIFT, j >> SHIFT);
    return typeof t === 'number' ? t : t[((j & MASK) << SHIFT) | (i & MASK)];
  }

  /** A tile this field may write to: on the first write it gets an array of its own. */
  writable(tx: number, ty: number): Float32Array {
    const k = ty * this.across + tx, t = this.tile(tx, ty);
    if (this.own[k]) return t as Float32Array;
    const a = typeof t === 'number' ? new Float32Array(TILE * TILE).fill(t) : t.slice();
    this.tiles[k] = a;
    this.own[k] = 1;
    return a;
  }

  /** Set grid point (i, j). */
  set(i: number, j: number, v: number): void {
    this.writable(i >> SHIFT, j >> SHIFT)[((j & MASK) << SHIFT) | (i & MASK)] = v;
  }

  /** The tiles worked out so far that are not all one value, as [tx, ty]. */
  varied(): [number, number][] {
    const out: [number, number][] = [];
    this.tiles.forEach((t, k) => { if (t !== undefined && typeof t !== 'number') out.push([k % this.across, Math.floor(k / this.across)]); });
    return out;
  }

  /** How many tiles have been worked out, and how many of those needed an array (for the numbers on the admin page and in tests). */
  get counts(): { ready: number; arrays: number; total: number } {
    let ready = 0, arrays = 0;
    for (const t of this.tiles) if (t !== undefined) { ready++; if (typeof t !== 'number') arrays++; }
    return { ready, arrays, total: this.tiles.length };
  }
}

/**
 * Note grid cells [i0, j0, i1, j1] as changed, for whoever redraws them (the renderer takes the list each frame).
 * Nothing takes it on the server, so past `cap` boxes the list becomes the one box round them all: as much gets
 * redrawn, and the list can't grow with every brush stroke for as long as the server runs.
 */
export function markDirty(list: [number, number, number, number][], box: [number, number, number, number], cap = 64): void {
  list.push(box);
  if (list.length <= cap) return;
  const all: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [i0, j0, i1, j1] of list) { all[0] = Math.min(all[0], i0); all[1] = Math.min(all[1], j0); all[2] = Math.max(all[2], i1); all[3] = Math.max(all[3], j1); }
  list.length = 0;
  list.push(all);
}
