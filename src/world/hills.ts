import { MAP_HALF, onMapResize } from '../config';
import { bez, cubicLength, type Cubic } from '../net/geometry';
import { markDirty, TILE, TiledField } from './tiles';
import { waterDepth } from './water';

/**
 * Hills: ground raised above the plain (which is height 0 everywhere else).
 * One field of heights in metres on the same 8 m grid as the water, made by
 * replaying the player's raise and lower stamps in order, so it is saved and
 * sent online as a short list. Nothing is built on a hill: lots and surface
 * roads keep off it, a tunnel goes under it and a high enough bridge over it.
 * The grid is kept in tiles (tiles.ts): flat ground, which is nearly all of it, is never stored.
 */
export const HILL_CELL = 8;
let N = Math.ceil((MAP_HALF * 2) / HILL_CELL) + 1;

/**
 * Raise (h > 0) or lower (h < 0) the ground over a disc of radius r by up to |h| metres at its centre. With an
 * `op`: 'flat' brings the ground in the disc part of the way to height h, 'smooth' part of the way to the
 * average of the ground round each point (h unused). Either is worked out from the hills as they are when it
 * is replayed, so the list replays the same everywhere.
 */
export interface HillStamp {
  x: number; y: number; r: number; h: number; op?: 'flat' | 'smooth';
  /** How far Flatten or Smooth goes, as a share of HILLS.blend (brush.ts; absent: all of it). Raise and Lower have it in h. */
  k?: number;
  /** The shared world: who made it (absent: from before it was marked). */
  by?: string;
}
export const HILLS = {
  minR: 20, maxR: 120,
  /** How much one click raises or lowers the middle of the brush. */
  step: 6,
  /** The highest a hill can go. */
  maxH: 48,
  /** Dollars per cubic metre of earth moved. */
  cost: 2,
  maxStamps: 4000,
  /** The shared world: the most of them one player may have made, so nobody uses up the region's share alone. */
  perPlayer: 600,
  /** Ground higher than this counts as hill: no lots or surface roads on it. */
  flat: 0.6,
  /** How far one dab of Flatten or Smooth goes, in the middle of the brush (1: all the way). */
  blend: 0.6,
};

let field: TiledField | null = null;
const flat = () => new TiledField(N, () => 0);
let stamps: HillStamp[] = [];
/** Goes up whenever the hills change (the renderer and the trees watch it). */
export let hillVersion = 0;
let dirty: [number, number, number, number][] = [];

/** A smooth dome: full height in the middle, easing to nothing at the rim. */
export const dome = (d: number, r: number) => (d >= r ? 0 : 0.5 + 0.5 * Math.cos((Math.PI * d) / r));

export function pressStamp(f: TiledField, s: HillStamp): [number, number, number, number] {
  const i0 = Math.max(0, Math.floor((s.x - s.r + MAP_HALF) / HILL_CELL)), i1 = Math.min(N - 1, Math.ceil((s.x + s.r + MAP_HALF) / HILL_CELL));
  const j0 = Math.max(0, Math.floor((s.y - s.r + MAP_HALF) / HILL_CELL)), j1 = Math.min(N - 1, Math.ceil((s.y + s.r + MAP_HALF) / HILL_CELL));
  // (smoothing reads the ground as it was before this dab, so the order the cells are visited in doesn't matter)
  const was = s.op === 'smooth' ? new Float64Array((i1 - i0 + 3) * (j1 - j0 + 3)) : null, wide = i1 - i0 + 3, blend = HILLS.blend * (s.k ?? 1);
  if (was) for (let j = j0 - 1; j <= j1 + 1; j++) for (let i = i0 - 1; i <= i1 + 1; i++) was[(j - j0 + 1) * wide + i - i0 + 1] = f.get(Math.max(0, Math.min(N - 1, i)), Math.max(0, Math.min(N - 1, j)));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const k = dome(Math.hypot(-MAP_HALF + i * HILL_CELL - s.x, -MAP_HALF + j * HILL_CELL - s.y), s.r);
    if (k <= 0) continue;
    const v = f.get(i, j);
    let to = v + s.h * k;
    if (s.op === 'flat') to = v + (Math.max(0, s.h) - v) * k * blend;
    else if (was) {
      let sum = 0;
      for (let b = 0; b < 3; b++) for (let a = 0; a < 3; a++) sum += was[(j - j0 + b) * wide + i - i0 + a];
      to = v + (sum / 9 - v) * k * blend;
    }
    f.set(i, j, Math.max(0, Math.min(HILLS.maxH, to)));
  }
  return [i0, j0, i1, j1];
}

/** Replace all hills (a world being loaded, or arriving from the server). */
export function setHills(list: readonly HillStamp[]): void {
  if (!list.length && !stamps.length) return;
  const key = (s: HillStamp) => `${s.x},${s.y},${s.r},${s.h},${s.op ?? ''},${s.k ?? ''},${s.by ?? ''}`;
  if (list.length === stamps.length && list.every((s, k) => key(s) === key(stamps[k]))) return;
  const before = stamps;
  stamps = [...list];
  field = flat();
  for (const s of stamps) pressStamp(field, s);
  for (const s of [...before, ...list]) {
    const c = (v: number) => Math.max(0, Math.min(N - 1, Math.round((v + MAP_HALF) / HILL_CELL)));
    markDirty(dirty, [c(s.x - s.r) - 1, c(s.y - s.r) - 1, c(s.x + s.r) + 1, c(s.y + s.r) + 1]);
  }
  hillVersion++;
}

/** Raise or lower one more disc. */
export function addHill(s: HillStamp): void {
  field ??= flat();
  stamps.push(s);
  markDirty(dirty, pressStamp(field, s));
  hillVersion++;
}

export const hillStamps = (): readonly HillStamp[] => stamps;

/** The ground has been renumbered by this much, in whole tiles (world/plane.ts). What comes into the map has no hills until `pressAll`. */
export function shiftHills(dx: number, dy: number): void {
  const T = TILE * HILL_CELL;
  field?.shift(Math.round(dx / T), Math.round(dy / T));
  stamps = stamps.map((s) => ({ ...s, x: s.x - dx, y: s.y - dy }));
  dirty = [];
  hillVersion++;
}
/** Work the field out again from the stamps. */
export function pressAll(): void {
  if (!stamps.length) return;
  field = flat();
  for (const s of stamps) pressStamp(field, s);
  hillVersion++;
}

/** The grid cells changed since this was last called. */
export function takeHillDirty(): [number, number, number, number][] {
  const d = dirty;
  dirty = [];
  return d;
}

/** Height of the ground at (x, y), in metres. */
/**
 * How much of a hill stands at a point, from how far inland it is (water depth: negative on land). Hills slope
 * down to nothing at the top of the beach, so they never stand in the sea, a lake or a river, nor cover them
 * (and land dug out into water later takes the hill down with it).
 */
export const shore = (depth: number) => Math.max(0, Math.min(1, (-depth - 8) / 14));

export function hillHeight(x: number, y: number): number {
  if (!field) return 0;
  const k = shore(waterDepth(x, y));
  if (k <= 0) return 0;
  const gx = (x + MAP_HALF) / HILL_CELL, gy = (y + MAP_HALF) / HILL_CELL;
  if (gx < 0 || gy < 0 || gx >= N - 1 || gy >= N - 1) return 0;
  const i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j, f = field;
  const a = f.get(i, j), b = f.get(i + 1, j), c = f.get(i, j + 1), d = f.get(i + 1, j + 1);
  return ((a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy) * k;
}

export const onHill = (x: number, y: number) => hillHeight(x, y) > HILLS.flat;

/** The highest ground within a disc (from a handful of samples). */
export function peakIn(x: number, y: number, r: number): number {
  let top = 0;
  for (let a = -4; a <= 4; a++) for (let b = -4; b <= 4; b++) {
    if (a * a + b * b > 16) continue;
    top = Math.max(top, hillHeight(x + (a / 4) * r, y + (b / 4) * r));
  }
  return top;
}

/**
 * Where a road along c would run into a hill, or null if it wouldn't. `deck`
 * is the height of the road above the plain (0 at ground level): a bridge
 * clears ground at least 2 m below its deck.
 */
export function hillOnRoad(c: Cubic, deck = 0): { x: number; y: number } | null {
  if (!field) return null;
  const n = Math.max(4, Math.ceil(cubicLength(c) / 4));
  for (let k = 0; k <= n; k++) {
    const p = bez(c, k / n);
    if (hillHeight(p.x, p.y) > Math.max(HILLS.flat, deck - 2)) return p;
  }
  return null;
}

/** Grid access for the renderer: null while there are no hills, and the tiles that have any (TILE points a side). */
export function hillGrid(): { f: TiledField | null; n: number; cell: number; tile: number } {
  return { f: field, n: N, cell: HILL_CELL, tile: TILE };
}

// A map of another size: no hills yet (the world being loaded brings its own).
onMapResize(() => { N = Math.ceil((MAP_HALF * 2) / HILL_CELL) + 1; field = null; stamps = []; dirty = []; hillVersion++; });
