import { MAP_HALF, onMapResize } from '../config';
import { bez, cubicLength, type Cubic } from '../net/geometry';
import { markDirty, TILE, TiledField } from './tiles';

/**
 * Rivers, lakes and the sea. One field over the map: metres inside the nearest water body (negative on
 * land, clamped at -60), sampled on an 8 m grid. Which map it is comes from a WaterSource (see maps.ts):
 * the region's (an ocean along the east edge, a river winding down from the north past the centre to an
 * estuary in the south-east, and lakes scattered across it, below) or New York's (nyc.ts).
 *
 * The grid is kept in 512 m tiles (tiles.ts), each worked out the first time anything asks about it, so a
 * 40 km map costs memory only along its shores. Everything that cares about water (lots, trees, roads, the
 * renderer) reads it from here. A coarse copy (64 m) serves the far view and the map in the corner.
 */
export const WATER_CELL = 8;
const FAR = -60;
/** Grid points along each side of the map. */
let N = Math.ceil((MAP_HALF * 2) / WATER_CELL) + 1;
/** Spacing of the coarse copy, in metres. */
export const COARSE = 64;

/** Where a map's water comes from (see maps.ts). */
export interface WaterSource {
  /** Grid points (tx * TILE + a, ty * TILE + b) of the 8 m grid, row by row; or one number for a tile all alike. */
  tile(tx: number, ty: number): Float32Array | number;
  /** nx by ny values on a coarser grid: from (x0, y0), every `step` metres (the far view, the map in the corner). */
  grid(x0: number, y0: number, step: number, nx: number, ny: number): Float32Array;
  /** Is a shore here the sea's (a beach, no woods) rather than a river's or a lake's? */
  beach(x: number, y: number): boolean;
  /** Like `grid`, or one number when it is sure it is all alike (a window on several maps asks this: online/windowWater.ts). */
  patch?(x0: number, y0: number, step: number, nx: number, ny: number): Float32Array | number;
}

/** River centreline control points: x, y, half width (it widens downstream). */
const RIVER: [number, number, number][] = [
  [-350, 5300, 24], [-150, 4400, 26], [320, 3500, 28], [-40, 2500, 31],
  [250, 1600, 34], [330, 1250, 38], [470, 950, 40], [355, 640, 42], [450, 330, 45], [392, 40, 48],
  [435, -260, 50], [345, -560, 52], [470, -880, 56], [615, -1160, 62], [860, -1265, 72], [1150, -1260, 90],
  [1750, -1330, 95], [2500, -1720, 105], [3350, -1520, 115], [4150, -1900, 130], [5300, -2000, 150],
];
const LAKES = [
  { x: -1080, y: -960, r: 175 },
  { x: -1150, y: 1010, r: 150 },
  { x: -2650, y: 2350, r: 270 }, { x: 2900, y: 2650, r: 230 }, { x: -3350, y: -1850, r: 310 }, { x: 1850, y: -3500, r: 250 },
  { x: -1500, y: 3950, r: 210 }, { x: 3550, y: 650, r: 190 }, { x: -4050, y: 700, r: 240 }, { x: 250, y: -4250, r: 220 },
];

function hash(x: number, y: number): number {
  let h = Math.imul(x * 374761393 + y * 668265263 + 912367, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
export function noise(x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const s = (t: number) => t * t * (3 - 2 * t);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * s(xf) + (c - a) * s(yf) + (a - b - c + d) * s(xf) * s(yf);
}

/** x of the region's coastline at latitude y. */
export const coastX = (y: number) => 4560 + 150 * Math.sin(y / 900 + 2) + 55 * Math.sin(y / 260 + 1) + 70 * (noise(y / 140, 3.5) - 0.5);

/** The river as dense samples (Catmull-Rom through the control points). */
function riverSamples(): { x: number; y: number; hw: number }[] {
  const out: { x: number; y: number; hw: number }[] = [];
  const P = RIVER;
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(P.length - 1, i + 2)];
    const n = Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 3);
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      const cr = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      const x = cr(p0[0], p1[0], p2[0], p3[0]), y = cr(p0[1], p1[1], p2[1], p3[1]);
      const hw = (p1[2] + (p2[2] - p1[2]) * t) * (0.85 + 0.3 * noise(x / 70, y / 70));
      out.push({ x, y, hw });
    }
  }
  return out;
}

/** The region's water, worked out whole (it is a 10 km map: 1.5 million points) and handed out tile by tile. */
function regionFull(): Float32Array {
  const f = new Float32Array(N * N).fill(FAR);
  const at = (i: number) => -MAP_HALF + i * WATER_CELL;
  // Ocean: closed-form, every grid point.
  for (let j = 0; j < N; j++) {
    const y = at(j), cx = coastX(y);
    for (let i = 0; i < N; i++) f[j * N + i] = Math.max(FAR, at(i) - cx);
  }
  // Lakes: each one over its own patch of the grid.
  for (const l of LAKES) {
    const R = l.r * 1.2 - FAR;
    const i0 = Math.max(0, Math.floor((l.x - R + MAP_HALF) / WATER_CELL)), i1 = Math.min(N - 1, Math.ceil((l.x + R + MAP_HALF) / WATER_CELL));
    const j0 = Math.max(0, Math.floor((l.y - R + MAP_HALF) / WATER_CELL)), j1 = Math.min(N - 1, Math.ceil((l.y + R + MAP_HALF) / WATER_CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = at(i), y = at(j);
      const v = l.r * (0.75 + 0.45 * noise(x / 80 + l.x, y / 80)) - Math.hypot(x - l.x, y - l.y);
      if (v > f[j * N + i]) f[j * N + i] = v;
    }
  }
  // River: stamp each sample's disc, keeping the deepest value.
  for (const s of riverSamples()) {
    const R = s.hw - FAR;
    const i0 = Math.max(0, Math.floor((s.x - R + MAP_HALF) / WATER_CELL)), i1 = Math.min(N - 1, Math.ceil((s.x + R + MAP_HALF) / WATER_CELL));
    const j0 = Math.max(0, Math.floor((s.y - R + MAP_HALF) / WATER_CELL)), j1 = Math.min(N - 1, Math.ceil((s.y + R + MAP_HALF) / WATER_CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const v = s.hw - Math.hypot(at(i) - s.x, at(j) - s.y);
      if (v > f[j * N + i]) f[j * N + i] = v;
    }
  }
  return f;
}

/** Cut a TILE x TILE patch out of a whole-map grid (n points a side), as one number if it is all alike. */
export function cutTile(f: Float32Array, n: number, tx: number, ty: number): Float32Array | number {
  const out = new Float32Array(TILE * TILE);
  let same = true;
  const first = f[Math.min(n - 1, ty * TILE) * n + Math.min(n - 1, tx * TILE)];
  for (let b = 0; b < TILE; b++) {
    const j = Math.min(n - 1, ty * TILE + b);
    for (let a = 0; a < TILE; a++) {
      const v = f[j * n + Math.min(n - 1, tx * TILE + a)];
      out[b * TILE + a] = v;
      if (v !== first) same = false;
    }
  }
  return same ? first : out;
}

/** The 10 km region's water (the default map). */
export function regionWater(): WaterSource {
  let full: Float32Array | null = null;
  const get = () => (full ??= regionFull());
  return {
    tile: (tx, ty) => cutTile(get(), N, tx, ty),
    grid(x0, y0, step, nx, ny) {
      const f = get(), out = new Float32Array(nx * ny);
      for (let b = 0; b < ny; b++) for (let a = 0; a < nx; a++) {
        const i = Math.max(0, Math.min(N - 1, Math.round((x0 + a * step + MAP_HALF) / WATER_CELL)));
        const j = Math.max(0, Math.min(N - 1, Math.round((y0 + b * step + MAP_HALF) / WATER_CELL)));
        out[b * nx + a] = f[j * N + i];
      }
      return out;
    },
    beach: (x, y) => x >= coastX(y) - 140,
  };
}

let source: WaterSource = regionWater();
/** The map as it was made, before anybody dug or filled anything. */
let natural: TiledField | null = null;
/** The map as it is: the natural tiles, shared until a stamp lands on one (then that tile is a copy). */
let field: TiledField | null = null;
/** A coarse copy of the water as it is, for the far view and the map in the corner (rebuilt when the shore moves). */
let coarse: { f: Float32Array; n: number; version: number } | null = null;
/**
 * On the plane the coarse copy is worked out a little a frame (pumpCoarse), never all at once when something asks: it holds land
 * until it is told otherwise. Parts still to do, as [i0, j0, i1, j1], in order.
 */
let coarseLater: [number, number, number, number][] | null = null;
export function coarseByFrames(): void { coarseLater ??= []; }
/** Is any of the coarse copy still to be worked out? */
export const coarseBusy = (): boolean => !!coarseLater?.length;
const ROWS_AT_ONCE = 8;
/** Work out some of what is left of the coarse copy; true when it has just all been done. */
export function pumpCoarse(budgetMs: number): boolean {
  if (!coarseLater?.length || !coarse) return false;
  const t0 = performance.now(), { f, n } = coarse;
  while (coarseLater.length && performance.now() - t0 < budgetMs) {
    const box = coarseLater[0], [i0, j0, i1] = box, j1 = Math.min(box[3], j0 + ROWS_AT_ONCE - 1), w = i1 - i0 + 1, h = j1 - j0 + 1;
    const g = source.grid(-MAP_HALF + i0 * COARSE, -MAP_HALF + j0 * COARSE, COARSE, w, h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) f[(j0 + j) * n + i0 + i] = g[j * w + i];
    const x0 = -MAP_HALF + i0 * COARSE, x1 = -MAP_HALF + i1 * COARSE, y0 = -MAP_HALF + j0 * COARSE, y1 = -MAP_HALF + j1 * COARSE;
    for (const s of stamps) {
      const R = s.r + (s.fill ? 40 : 16);
      if (s.x + R < x0 || s.x - R > x1 || s.y + R < y0 || s.y - R > y1) continue;
      for (let j = Math.max(j0, Math.floor((s.y - R + MAP_HALF) / COARSE)); j <= Math.min(j1, Math.ceil((s.y + R + MAP_HALF) / COARSE)); j++) for (let i = Math.max(i0, Math.floor((s.x - R + MAP_HALF) / COARSE)); i <= Math.min(i1, Math.ceil((s.x + R + MAP_HALF) / COARSE)); i++) f[j * n + i] = pressed(s, Math.hypot(-MAP_HALF + i * COARSE - s.x, -MAP_HALF + j * COARSE - s.y), f[j * n + i]);
    }
    if (j1 >= box[3]) coarseLater.shift(); else box[1] = j1 + 1;
  }
  if (coarseLater.length) return false;
  // (all there: what is drawn from it is drawn again)
  terrainVersion++;
  coarse.version = terrainVersion;
  return true;
}

const naturalField = () => (natural ??= new TiledField(N, (tx, ty) => source.tile(tx, ty)));
const theField = () => (field ??= new TiledField(N, (tx, ty) => pressedTile(tx, ty)));
/** After a shift or a new set of stamps (setTerrain), a tile coming into the map hasn't had the stamps on it pressed into it yet. */
let lateStamps = false;
function pressedTile(tx: number, ty: number): Float32Array | number {
  const t = naturalField().tile(tx, ty);
  if (!lateStamps || !stamps.length) return t;
  const T = TILE * WATER_CELL, x0 = -MAP_HALF + tx * T, y0 = -MAP_HALF + ty * T;
  let a: Float32Array | null = null;
  for (const s of stamps) {
    const R = s.r + (s.fill ? 40 : 16);
    if (s.x + R < x0 || s.x - R > x0 + T || s.y + R < y0 || s.y - R > y0 + T) continue;
    a ??= typeof t === 'number' ? new Float32Array(TILE * TILE).fill(t) : t.slice();
    // (the grid points `press` would reach, as press does: the same values, in the same order)
    const c0 = Math.max(0, Math.floor((s.x - R - x0) / WATER_CELL)), c1 = Math.min(TILE - 1, Math.ceil((s.x + R - x0) / WATER_CELL));
    const b0 = Math.max(0, Math.floor((s.y - R - y0) / WATER_CELL)), b1 = Math.min(TILE - 1, Math.ceil((s.y + R - y0) / WATER_CELL));
    for (let b = b0; b <= b1; b++) for (let c = c0; c <= c1; c++) a[b * TILE + c] = pressed(s, Math.hypot(x0 + c * WATER_CELL - s.x, y0 + b * WATER_CELL - s.y), a[b * TILE + c]);
  }
  return a ?? t;
}

/**
 * Terraforming: a disc of land filled in, or of water dug out. The map's water
 * is the natural field with every stamp applied in order.
 */
export interface Stamp { x: number; y: number; r: number; fill: boolean }
export const TERRAIN = { minR: 12, maxR: 60, /** dollars per square metre */ fillCost: 55, digCost: 35, maxStamps: 6000 };
let stamps: Stamp[] = [];
/** Goes up whenever the water changes (the renderer and the trees watch it). */
export let terrainVersion = 0;
/** Grid cells [i0, j0, i1, j1] changed since the renderer last asked. */
let dirty: [number, number, number, number][] = [];

/**
 * The depth bands the brushes work towards: land under a filled disc is grass (below the sand of a bank,
 * see render/water.ts), and digging over water already there takes it deeper, a step at a time, down to the
 * deep channel's blue.
 */
export const BRUSH = { grass: -7, deep: 40, step: 12 };

/** One value of a stamp's disc: the new value at distance d from its middle, where it was v. */
function pressed(s: Stamp, d: number, v: number): number {
  // Filled: grass to the rim, then a sandy bank down to the water's edge a few metres out.
  if (s.fill) return Math.max(FAR, Math.min(v, (d < s.r ? d - s.r : 2 * (d - s.r)) - 8));
  // Dug: a new pond is shallow; water already there goes a step deeper (less towards the rim).
  const dig = Math.min(s.r - d, BRUSH.step);
  return v > 0 ? Math.max(v, Math.min(BRUSH.deep, v + Math.max(0, dig))) : Math.max(v, dig);
}

function press(f: TiledField, s: Stamp): [number, number, number, number] {
  // A filled disc leaves land rising to a bank a few metres past its edge; a dug one, water shelving from its rim.
  const R = s.r + (s.fill ? 40 : 16);
  const i0 = Math.max(0, Math.floor((s.x - R + MAP_HALF) / WATER_CELL)), i1 = Math.min(N - 1, Math.ceil((s.x + R + MAP_HALF) / WATER_CELL));
  const j0 = Math.max(0, Math.floor((s.y - R + MAP_HALF) / WATER_CELL)), j1 = Math.min(N - 1, Math.ceil((s.y + R + MAP_HALF) / WATER_CELL));
  for (let ty = Math.floor(j0 / TILE); ty <= Math.floor(j1 / TILE); ty++) for (let tx = Math.floor(i0 / TILE); tx <= Math.floor(i1 / TILE); tx++) {
    const t = f.writable(tx, ty);
    for (let j = Math.max(j0, ty * TILE); j <= Math.min(j1, ty * TILE + TILE - 1); j++) for (let i = Math.max(i0, tx * TILE); i <= Math.min(i1, tx * TILE + TILE - 1); i++) {
      const k = (j - ty * TILE) * TILE + (i - tx * TILE);
      t[k] = pressed(s, Math.hypot(-MAP_HALF + i * WATER_CELL - s.x, -MAP_HALF + j * WATER_CELL - s.y), t[k]);
    }
  }
  return [i0, j0, i1, j1];
}

/** Replace all terraforming (a world being loaded, or arriving from the server). */
export function setTerrain(list: Stamp[]): void {
  if (!list.length && !stamps.length) return;
  // Only the ground under stamps that came or went needs redrawing.
  const key = (s: Stamp) => `${s.x},${s.y},${s.r},${s.fill}`;
  const had = new Set(stamps.map(key)), has = new Set(list.map(key));
  const changed = [...stamps.filter((s) => !has.has(key(s))), ...list.filter((s) => !had.has(key(s)))];
  if (!changed.length && list.length === stamps.length) return;
  stamps = [...list];
  field = null;
  // (each tile has the stamps on it pressed in when it is first asked for, not every tile under every stamp now: a city's stamps,
  // arriving as a city is flown into, worked out the natural water under all of them first, a third of a second)
  lateStamps = true;
  if (coarseLater && coarse) coarseLater = [[0, 0, coarse.n - 1, coarse.n - 1]];
  for (const s of changed) {
    const R = s.r + 40, c = (v: number) => Math.max(0, Math.min(N - 1, Math.round((v + MAP_HALF) / WATER_CELL)));
    markDirty(dirty, [c(s.x - R) - 1, c(s.y - R) - 1, c(s.x + R) + 1, c(s.y + R) + 1]);
  }
  terrainVersion++;
}

/** A fill being tried on (asIfFilled): the depth at (x, y) as it would be, from the depth as it is. */
let overlay: ((x: number, y: number, v: number) => number) | null = null;

/**
 * Run `fn` as if these discs had been filled in, without filling them (a cargo port trying a shore road, see
 * World.planAt): waterDepth answers as it would after addStamp of each, near enough.
 */
export function asIfFilled<T>(list: readonly Stamp[], fn: () => T): T {
  const was = overlay;
  overlay = (x, y, v) => {
    for (const s of list) {
      const d = Math.hypot(x - s.x, y - s.y);
      if (d < s.r + 40) v = pressed(s, d, v);
    }
    return v;
  };
  try { return fn(); } finally { overlay = was; }
}

/** Fill or dig one more disc. */
export function addStamp(s: Stamp): void {
  // (pressed before it joins the list: a tile first asked for here has the stamps before it pressed in, and not this one twice)
  markDirty(dirty, press(theField(), s));
  stamps.push(s);
  if (coarseLater && coarse) {
    const { f, n } = coarse, R = s.r + (s.fill ? 40 : 16), c = (v: number) => Math.max(0, Math.min(n - 1, Math.round((v + MAP_HALF) / COARSE)));
    for (let j = c(s.y - R); j <= c(s.y + R); j++) for (let i = c(s.x - R); i <= c(s.x + R); i++) f[j * n + i] = pressed(s, Math.hypot(-MAP_HALF + i * COARSE - s.x, -MAP_HALF + j * COARSE - s.y), f[j * n + i]);
  }
  terrainVersion++;
}

export const terrainStamps = (): readonly Stamp[] => stamps;

/** The grid cells changed since this was last called. */
export function takeDirty(): [number, number, number, number][] {
  const d = dirty;
  dirty = [];
  return d;
}

/** How much of a disc is water now: 0 (all land) to 1 (all water), from a handful of samples. */
export function wetShare(x: number, y: number, r: number): number {
  let wet = 0, n = 0;
  for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) {
    if (a * a + b * b > 5) continue;
    n++;
    if (waterDepth(x + (a / 2) * r, y + (b / 2) * r) > 0) wet++;
  }
  return wet / n;
}

/**
 * How much of a disc a brush would still change, 0 to 1, from samples inside it: filling, the share that
 * isn't grass yet (water, or a sandy bank); digging, the share of its middle that isn't deep water yet
 * (the water always shelves up to the rim).
 */
export function brushShare(x: number, y: number, r: number, fill: boolean): number {
  const k = (fill ? 0.9 : 0.6) * r / 4;
  let left = 0, n = 0;
  for (let a = -4; a <= 4; a++) for (let b = -4; b <= 4; b++) {
    if (a * a + b * b > 16) continue;
    n++;
    const v = waterDepth(x + a * k, y + b * k);
    if (fill ? v > BRUSH.grass : v < BRUSH.deep - 0.5) left++;
  }
  return left / n;
}

/**
 * Is the water only a guess for now? Online, a cell built on before its survey came in has Natural Earth's coarse water, and so has
 * one surveyed without OpenStreetMap (server/cells.ts). The browser draws the map tiles' own water there instead, and Natural Earth
 * can be kilometres out (the fjords of Greenland run far inland in it), so a bridge over its water would stand on land the player
 * sees. Nothing becomes a bridge over a guess: when the survey comes in, world/reconcile.ts bridges what crosses the real water.
 */
let guessed = false;
export const setWaterGuessed = (on: boolean): void => { guessed = on; };
export const waterGuessed = (): boolean => guessed;

/**
 * What a world stands on while its water is a guess (server/shardWorker.ts): dry land everywhere, so nothing is turned away as too
 * close to water the player can't see. A port or a dam waits for the survey (buildings.ts siteError); what turns out to be in the real
 * water is fitted to it then (world/reconcile.ts).
 */
export const DRY_LAND: WaterSource = { tile: () => -60, grid: (_x, _y, _s, nx, ny) => new Float32Array(nx * ny).fill(-60), beach: () => false, patch: () => -60 };

/**
 * Use another map's water (maps.ts, when the map changes). Terraforming is forgotten: the world being
 * loaded brings its own.
 */
export function setWaterSource(s: WaterSource): void {
  source = s;
  N = Math.ceil((MAP_HALF * 2) / WATER_CELL) + 1;
  natural = field = coarse = null;
  if (coarseLater) coarseLater = [];
  stamps = [];
  dirty = [];
  lateStamps = false;
  terrainVersion++;
}
onMapResize(() => { N = Math.ceil((MAP_HALF * 2) / WATER_CELL) + 1; natural = field = coarse = null; });

/**
 * The ground has been renumbered by this much, in whole tiles (the window has moved on along its row: world/plane.ts). The source
 * has moved with it. Everything worked out is still right, only at other numbers; what comes into the map is worked out when it is asked for.
 */
export function shiftWater(dx: number, dy: number): void {
  const T = TILE * WATER_CELL, di = Math.round(dx / T), dj = Math.round(dy / T);
  natural?.shift(di, dj);
  field?.shift(di, dj);
  stamps = stamps.map((s) => ({ ...s, x: s.x - dx, y: s.y - dy }));
  lateStamps = true;
  if (coarse) {
    const was = coarse.f, n = coarse.n, ci = Math.round(dx / COARSE), cj = Math.round(dy / COARSE), out = new Float32Array(n * n).fill(FAR);
    for (let j = 0; j < n; j++) {
      const sj = j + cj;
      if (sj < 0 || sj >= n) continue;
      for (let i = 0; i < n; i++) { const si = i + ci; if (si >= 0 && si < n) out[j * n + i] = was[sj * n + si]; }
    }
    coarse = { f: out, n, version: terrainVersion + 1 };
    // What has come in, and what was still to do, at its new numbers.
    const later = (coarseLater ?? []).map(([a0, b0, a1, b1]): [number, number, number, number] => [Math.max(0, a0 - ci), Math.max(0, b0 - cj), Math.min(n - 1, a1 - ci), Math.min(n - 1, b1 - cj)]).filter(([a0, b0, a1, b1]) => a0 <= a1 && b0 <= b1);
    if (cj > 0) later.push([0, n - cj, n - 1, n - 1]); else if (cj < 0) later.push([0, 0, n - 1, -cj - 1]);
    if (ci > 0) later.push([n - ci, 0, n - 1, n - 1]); else if (ci < 0) later.push([0, 0, -ci - 1, n - 1]);
    coarseLater = later;
  }
  dirty = [];
  terrainVersion++;
}

/** The source has new water for this part of the map (a cell's survey has come in): it is worked out again when next asked for. */
export function refreshWater(b: { x0: number; x1: number; y0: number; y1: number }): void {
  const T = TILE * WATER_CELL, A = Math.ceil(N / TILE), c = (v: number) => Math.max(0, Math.min(A - 1, Math.floor((v + MAP_HALF) / T)));
  for (let ty = c(b.y0); ty <= c(b.y1); ty++) for (let tx = c(b.x0); tx <= c(b.x1); tx++) { natural?.forget(tx, ty); field?.forget(tx, ty); }
  lateStamps = true;
  if (coarse) {
    const n = coarse.n, cc = (v: number) => Math.max(0, Math.min(n - 1, Math.round((v + MAP_HALF) / COARSE)));
    (coarseLater ??= []).push([cc(b.x0), cc(b.y0), cc(b.x1), cc(b.y1)]);
    coarse.version = terrainVersion + 1;
  }
  terrainVersion++;
}

/** Metres inside water at (x, y): positive in water, negative on land (down to -60). Off the map: as at the nearest edge. */
export function waterDepth(x: number, y: number): number {
  const v = fieldDepth(x, y);
  return overlay ? overlay(x, y, v) : v;
}

/** The water as it stands, without a fill being tried (see asIfFilled): what the sea-route grid is worked out from. */
export function fieldDepth(x: number, y: number): number {
  const f = theField();
  const gx = Math.max(0, Math.min(N - 1.001, (x + MAP_HALF) / WATER_CELL)), gy = Math.max(0, Math.min(N - 1.001, (y + MAP_HALF) / WATER_CELL));
  const i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j;
  const a = f.get(i, j), b = f.get(i + 1, j), c = f.get(i, j + 1), d = f.get(i + 1, j + 1);
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

export const isWater = (x: number, y: number) => waterDepth(x, y) > 0;

/** Is the shore at (x, y) the sea's (a beach) rather than a riverbank or a lakeshore? */
export const isBeach = (x: number, y: number) => source.beach(x, y);

/** Grid access for the renderer: points along each side, their spacing, and the value at a point (or a whole tile). */
export function waterGrid(): { n: number; cell: number; at: (i: number, j: number) => number; tile: (tx: number, ty: number) => Float32Array | number } {
  const f = theField();
  return { n: N, cell: WATER_CELL, at: (i, j) => f.get(i, j), tile: (tx, ty) => f.tile(tx, ty) };
}

/** How much of the water grid has been worked out (tiles) so far. */
export const waterTiles = () => theField().counts;

/** The coarse copy (COARSE metres apart, `n` a side, from the south-west corner), with terraforming pressed into it. */
export function coarseWater(): { f: Float32Array; n: number; step: number } {
  if (coarseLater) {
    const n = Math.ceil((MAP_HALF * 2) / COARSE) + 1;
    if (!coarse || coarse.n !== n) { coarse = { f: new Float32Array(n * n).fill(FAR), n, version: terrainVersion }; coarseLater = [[0, 0, n - 1, n - 1]]; }
    return { f: coarse.f, n: coarse.n, step: COARSE };
  }
  if (!coarse || coarse.version !== terrainVersion) {
    const n = Math.ceil((MAP_HALF * 2) / COARSE) + 1;
    const f = source.grid(-MAP_HALF, -MAP_HALF, COARSE, n, n);
    for (const s of stamps) {
      const R = s.r + (s.fill ? 40 : 16);
      const i0 = Math.max(0, Math.floor((s.x - R + MAP_HALF) / COARSE)), i1 = Math.min(n - 1, Math.ceil((s.x + R + MAP_HALF) / COARSE));
      const j0 = Math.max(0, Math.floor((s.y - R + MAP_HALF) / COARSE)), j1 = Math.min(n - 1, Math.ceil((s.y + R + MAP_HALF) / COARSE));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) f[j * n + i] = pressed(s, Math.hypot(-MAP_HALF + i * COARSE - s.x, -MAP_HALF + j * COARSE - s.y), f[j * n + i]);
    }
    coarse = { f, n, version: terrainVersion };
  }
  return { f: coarse.f, n: coarse.n, step: COARSE };
}

/** Water depth from the coarse copy: for looking over the whole map at once without working out every tile. */
export function coarseDepth(x: number, y: number): number {
  const { f, n, step } = coarseWater();
  const gx = Math.max(0, Math.min(n - 1.001, (x + MAP_HALF) / step)), gy = Math.max(0, Math.min(n - 1.001, (y + MAP_HALF) / step));
  const i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j;
  return (f[j * n + i] * (1 - fx) + f[j * n + i + 1] * fx) * (1 - fy) + (f[(j + 1) * n + i] * (1 - fx) + f[(j + 1) * n + i + 1] * fx) * fy;
}

/** Stretches of a curve over water, as curve parameters, with their length in metres. */
export function waterSpans(c: Cubic): { ta: number; tb: number; len: number }[] {
  const L = cubicLength(c), n = Math.max(4, Math.ceil(L / 2));
  const out: { ta: number; tb: number; len: number }[] = [];
  let start = -1;
  for (let k = 0; k <= n; k++) {
    const t = k / n, p = bez(c, t), wet = waterDepth(p.x, p.y) > 0;
    if (wet && start < 0) start = t;
    if ((!wet || k === n) && start >= 0) {
      out.push({ ta: start, tb: t, len: (t - start) * L });
      start = -1;
    }
  }
  return out.filter((s) => s.len > 6);
}
