import { climateOf, SEASON_DRY } from './climate';
import { cell, cellAt, PLANE, wrapX, type PlaneWindow } from './plane';

/**
 * A cell's ground as the browser holds it (server/terrain/cover.ts makes it), and the window's pieces of every cell's put together into the
 * pictures the grass shader reads (render/toon.ts GRASS_GLSL). Plain arrays, no graphics, so tests can check them.
 */
export interface CellGround {
  /** Squares across, of which `apron` all round are the neighbours'. Row 0 is the north. */
  size: number; apron: number;
  /** Shares of bare, grass, trees and ice, 0 to 255, four a square. */
  rgba: Uint8Array;
  climate: { n: number; dryness: number[]; warmth: number[]; flavour: number[]; koppen: number[] };
  season?: CellSeason;
}

/**
 * A cell's ground as the server makes and sends it (server/terrain/cover.ts, GET /api/ground/<cell>): the picture still a PNG, base64, row 0
 * the north, its squares' shares of bare ground (red), grass (green), trees (blue) and lasting snow and ice (alpha), 0 to 255; the commonest
 * Köppen class; and the climate across the cell.
 */
export interface GroundMessage { v: number; cell: string; size: number; apron: number; png: string; koppen: number; climate: CellGround['climate']; season?: CellSeason }
/**
 * The seasons across a cell, by month (0 January to 11 December), on its climate's squares: how far the plants are from their greenest month,
 * and the share of the ground under snow (server/terrain/cover.ts groundSeasons).
 */
export interface CellSeason { brown: number[][]; snow: number[][] }
/** And as it is kept, with how it was made. */
export interface GroundData extends GroundMessage { report: { ms: number; source: 'worldcover' | 'climate'; natural: number; filled: number; guessed: number; warnings: string[] } }

/**
 * An 8-bit RGBA PNG into its pixels. `inflate` undoes zlib: the browser's DecompressionStream, or node's zlib in tests. (A canvas can't be used:
 * it keeps colours premultiplied by alpha, and the alpha here is the share of ice, mostly 0, which would wipe out the other shares.)
 */
export async function decodeRgbaPng(png: Uint8Array, inflate: (z: Uint8Array) => Promise<Uint8Array>): Promise<{ width: number; height: number; rgba: Uint8Array }> {
  const d = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let width = 0, height = 0;
  const idat: Uint8Array[] = [];
  for (let p = 8; p + 8 <= png.length;) {
    const len = d.getUint32(p), name = String.fromCharCode(png[p + 4], png[p + 5], png[p + 6], png[p + 7]);
    if (name === 'IHDR') {
      width = d.getUint32(p + 8); height = d.getUint32(p + 12);
      if (png[p + 16] !== 8 || png[p + 17] !== 6 || png[p + 20] !== 0) throw new Error('Only 8-bit RGBA PNGs, not interlaced, are read here.');
    } else if (name === 'IDAT') idat.push(png.subarray(p + 8, p + 8 + len));
    else if (name === 'IEND') break;
    p += 12 + len;
  }
  const z = new Uint8Array(idat.reduce((m, b) => m + b.length, 0));
  let o = 0;
  for (const b of idat) { z.set(b, o); o += b.length; }
  const raw = await inflate(z), stride = width * 4, px = new Uint8Array(stride * height);
  for (let r = 0; r < height; r++) {
    const f = raw[r * (stride + 1)], from = r * (stride + 1) + 1, at = r * stride;
    for (let i = 0; i < stride; i++) {
      const left = i >= 4 ? px[at + i - 4] : 0, up = r ? px[at + i - stride] : 0, corner = r && i >= 4 ? px[at + i - stride - 4] : 0;
      let add = 0;
      if (f === 1) add = left;
      else if (f === 2) add = up;
      else if (f === 3) add = (left + up) >> 1;
      else if (f === 4) { const e = left + up - corner, da = Math.abs(e - left), db = Math.abs(e - up), dc = Math.abs(e - corner); add = da <= db && da <= dc ? left : db <= dc ? up : corner; }
      px[at + i] = (raw[from + i] + add) & 255;
    }
  }
  return { width, height, rgba: px };
}

/** Texels across the window's picture of what the ground is made of, and of its climate. */
export const LOCAL_PX = 128, CLIMATE_PX = 64;
/** The window's picture of the shares is smoothed by this many texels (about 400 m each), this many times: over about 5 km. */
export const SMOOTH_RADIUS = 6, SMOOTH_PASSES = 2;

const C00 = cell(0, 0);
/** A plane x and y's cell, quickly: row and column. */
const rowOf = (y: number) => cellAt({ x: C00.x, y }).row;
const colOf = (x: number) => cellAt({ x, y: C00.y }).col;
const key = (row: number, col: number) => `r${row}_c${col}`;

/**
 * The window's picture of the ground's shares: `px` x `px` texels over the window (row 0 the south, as a texture's v), each from the cell it
 * lies in, mixed between that cell's squares. Where a cell's ground hasn't come, the texel is all 0 (the shader then keeps its tint). `rows0` to
 * `rows1`: only those rows, so the work can be spread over frames.
 */
export function composeShares(w: PlaneWindow, cells: (id: string) => CellGround | undefined, px = LOCAL_PX, out = new Uint8Array(px * px * 4), rows0 = 0, rows1 = px): Uint8Array {
  const span = (2 * w.half) / w.k, step = span / px;
  // A cell's west edge depends on its column alone and its south edge on its row alone, so where each texel falls in its cell's picture is worked
  // out once a column and once a row (in squares from the picture's west edge, and from its south edge).
  const cols = new Int32Array(px), rows = new Int32Array(px), gxs = new Float64Array(px), gys = new Float64Array(px), s = PLANE / 512;
  for (let i = 0; i < px; i++) {
    const x = w.x - span / 2 + (i + 0.5) * step, c = cell(0, colOf(x));
    cols[i] = c.col; gxs[i] = wrapX(x - (c.x - PLANE / 2)) / s - 0.5;
    const y = w.y - span / 2 + (i + 0.5) * step, r = cell(rowOf(y), 0);
    rows[i] = r.row; gys[i] = (y - (r.y - PLANE / 2)) / s - 0.5;
  }
  out.fill(0, rows0 * px * 4, rows1 * px * 4);
  let last = '', g: CellGround | undefined;
  for (let j = rows0; j < rows1; j++) for (let i = 0; i < px; i++) {
    const k = key(rows[j], cols[i]);
    if (k !== last) { last = k; g = cells(k); }
    if (!g) continue;
    const size = g.size, rgba = g.rgba, gx = gxs[i] + g.apron, gy = size - 1 - (gys[j] + g.apron);
    const x0 = gx < 0 ? 0 : gx > size - 2 ? size - 2 : Math.floor(gx), y0 = gy < 0 ? 0 : gy > size - 2 ? size - 2 : Math.floor(gy);
    const fx = Math.max(0, Math.min(1, gx - x0)), fy = Math.max(0, Math.min(1, gy - y0)), o = (j * px + i) * 4, a0 = (y0 * size + x0) * 4, c0 = a0 + size * 4;
    for (let q = 0; q < 4; q++) {
      const a = rgba[a0 + q], b = rgba[a0 + 4 + q], cc = rgba[c0 + q], d = rgba[c0 + 4 + q];
      out[o + q] = (a + (b - a) * fx) * (1 - fy) + (cc + (d - cc) * fx) * fy + 0.5;
    }
  }
  return out;
}

/** Which month the ground shows (server setting SEASON): the real one, or the middle of summer or of winter wherever it is. */
export type SeasonMode = 'auto' | 'summer' | 'winter';
/** The month (0 January to 11 December) a place at this latitude shows. `now`: this month, for 'auto'. */
export function monthFor(mode: SeasonMode, now: number, lat: number): number {
  if (mode === 'auto') return ((now % 12) + 12) % 12;
  const north = lat >= 0;
  return (mode === 'summer') === north ? 6 : 0;
}

const smooth01 = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** How far temperate woods have turned in a month (0 to 1): October in the north, April in the south, and a little either side. */
export function autumnTurn(month: number, lat: number): number {
  const after = (month - (lat >= 0 ? 9 : 3) + 12) % 12;
  return after === 0 ? 1 : after === 1 ? 0.5 : after === 11 ? 0.25 : 0;
}

/**
 * A square's climate in a month: the grass drier as the plants brown (a dry season, a winter), temperate woods turning in October (April in the
 * south) and a little either side, and the snow. `brown` and `snow` are the month's (CellSeason), 0 to 1.
 */
export function seasonal(c: { dryness: number; warmth: number }, brown: number, snow: number, month: number, lat: number): { dryness: number; autumn: number; snow: number } {
  const turn = autumnTurn(month, lat);
  // (woods that turn: temperate and continental, not boreal conifers, the tropics or dry scrub)
  const deciduous = smooth01(0.25, 0.4, c.warmth) * (1 - smooth01(0.7, 0.85, c.warmth)) * (1 - smooth01(0.4, 0.7, c.dryness));
  return { dryness: c.dryness + (1 - c.dryness) * brown * SEASON_DRY, autumn: turn * deciduous, snow };
}

/**
 * The window's picture of the climate: dryness, warmth, the bare ground's flavour, and how far the woods have turned; mixed between the squares
 * of a lattice fixed to the plane, CLIMATE_N to a cell, whichever cell each is in. Where none is known, a temperate place. `month` gives the
 * month a latitude shows (null: no seasons, every cell as it is on average). `snow`, if given, gets the share of the ground under snow.
 */
export function composeClimate(w: PlaneWindow, cells: (id: string) => CellGround | undefined, px = CLIMATE_PX, month: ((lat: number) => number) | null = null, out = new Uint8Array(px * px * 4), snow?: Float32Array): Uint8Array {
  const span = (2 * w.half) / w.k, step = span / px, fallback = climateOf(0);
  const x0 = C00.x - PLANE / 2, y0 = C00.y - PLANE / 2;
  // (each square of the lattice is wanted by many texels: worked out once)
  const held = new Map<number, number[] | null>();
  const sample = (gx: number, gy: number, n: number): number[] | null => {
    const id = gx * 4096 + gy;
    if (held.has(id)) return held.get(id)!;
    const v = sampleOnce(gx, gy, n);
    held.set(id, v);
    return v;
  };
  const sampleOnce = (gx: number, gy: number, n: number): number[] | null => {
    const col = Math.floor(gx / n), row = Math.floor(gy / n), c = cellAt({ x: x0 + (col + 0.5) * PLANE, y: y0 + (row + 0.5) * PLANE });
    if (c.row !== row) return null; // (past the last row)
    const g = cells(key(c.row, c.col));
    if (!g || g.climate.n !== n) return null;
    const k = (gy - row * n) * n + (gx - col * n), cl = { dryness: g.climate.dryness[k], warmth: g.climate.warmth[k] };
    if (!month || !g.season) return [cl.dryness, cl.warmth, g.climate.flavour[k], 0, 0];
    const m = month(c.lat), s = seasonal(cl, g.season.brown[m][k], g.season.snow[m][k], m, c.lat);
    return [s.dryness, cl.warmth, g.climate.flavour[k], s.autumn, s.snow];
  };
  for (let j = 0; j < px; j++) for (let i = 0; i < px; i++) {
    const n = 8, at = PLANE / n;
    const fx = wrapX(w.x - span / 2 + (i + 0.5) * step - x0) / at - 0.5, fy = (w.y - span / 2 + (j + 0.5) * step - y0) / at - 0.5;
    const gx = Math.floor(fx), gy = Math.floor(fy), tx = fx - gx, ty = fy - gy;
    const acc = [0, 0, 0, 0, 0];
    let wsum = 0;
    for (const [dx, dy, wt] of [[0, 0, (1 - tx) * (1 - ty)], [1, 0, tx * (1 - ty)], [0, 1, (1 - tx) * ty], [1, 1, tx * ty]]) {
      const v = sample(gx + dx, gy + dy, n);
      if (!v || wt <= 0) continue;
      for (let q = 0; q < 5; q++) acc[q] += v[q] * wt;
      wsum += wt;
    }
    const o = (j * px + i) * 4, v = wsum > 0 ? acc.map((a) => a / wsum) : [fallback.dryness, fallback.warmth, 0, 0, 0];
    for (let q = 0; q < 4; q++) out[o + q] = Math.round(Math.max(0, Math.min(1, v[q])) * 255);
    if (snow) snow[j * px + i] = v[4];
  }
  return out;
}

/**
 * Snow over the window's picture of the shares (in place): it covers grass and bare ground, so the ground goes white, and shows a little less
 * through trees (dark woods in a white land; the shader keeps it thinner under what trees are left). `snow` is composeClimate's, `n` x `n`
 * over the same box.
 */
export function addSnow(shares: Uint8Array, px: number, snow: Float32Array, n: number, rows0 = 0, rows1 = px): void {
  for (let j = rows0; j < rows1; j++) {
    const fy = Math.max(0, Math.min(n - 1, ((j + 0.5) / px) * n - 0.5)), y0 = Math.min(n - 2, Math.floor(fy)), ty = fy - y0;
    for (let i = 0; i < px; i++) {
      const fx = Math.max(0, Math.min(n - 1, ((i + 0.5) / px) * n - 0.5)), x0 = Math.min(n - 2, Math.floor(fx)), tx = fx - x0;
      const a = snow[y0 * n + x0], b = snow[y0 * n + x0 + 1], c = snow[(y0 + 1) * n + x0], d = snow[(y0 + 1) * n + x0 + 1];
      const s = (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
      if (s <= 0.005) continue;
      // (through the woods too, a little less: from above, snowy woods are dark trees on white)
      const o = (j * px + i) * 4, moved = (shares[o] + shares[o + 1]) * s + shares[o + 2] * s * 0.7;
      shares[o] *= 1 - s; shares[o + 1] *= 1 - s; shares[o + 2] *= 1 - s * 0.7;
      shares[o + 3] = Math.min(255, shares[o + 3] + moved);
    }
  }
}


/**
 * What the ground is made of at a point of the plane, from its cell's picture (the square it is in, no mixing): shares of bare ground, grass,
 * trees and ice, 0 to 1, and the climate's dryness there; or null if that cell's ground hasn't come. For the wild trees (render/trees.ts), which
 * only need to know roughly.
 */
export function sharesAtPlane(cells: (id: string) => CellGround | undefined, x: number, y: number): [number, number, number, number, number] | null {
  const row = rowOf(y), col = colOf(x), g = cells(key(row, col));
  if (!g) return null;
  const c = cell(row, col), s = PLANE / (g.size - 2 * g.apron);
  const i = Math.max(0, Math.min(g.size - 1, Math.floor(wrapX(x - (c.x - PLANE / 2)) / s) + g.apron));
  const j = Math.max(0, Math.min(g.size - 1, g.size - 1 - (Math.floor((y - (c.y - PLANE / 2)) / s) + g.apron)));
  const o = (j * g.size + i) * 4, r = g.rgba, n = g.climate.n;
  const u = Math.max(0, Math.min(n - 1, Math.floor((wrapX(x - (c.x - PLANE / 2)) / PLANE) * n))), v = Math.max(0, Math.min(n - 1, Math.floor(((y - (c.y - PLANE / 2)) / PLANE) * n)));
  return [r[o] / 255, r[o + 1] / 255, r[o + 2] / 255, r[o + 3] / 255, g.climate.dryness[v * n + u]];
}

/**
 * Smooth the window's picture of the shares (in place, RGBA, `px` x `px`): `passes` box blurs `radius` texels each way, so the ground is one
 * colour over a large area and changes over kilometres, not in patches of woods and fields. Edges repeat their last texel.
 */
export function blurShares(buf: Uint8Array, px: number, radius: number, passes: number): void {
  const tmp = new Float32Array(px * px * 4), width = 2 * radius + 1;
  const run = (from: ArrayLike<number>, to: Float32Array | Uint8Array, along: 'x' | 'y') => {
    for (let line = 0; line < px; line++) for (let q = 0; q < 4; q++) {
      const at = (k: number) => { const c = Math.max(0, Math.min(px - 1, k)); return (along === 'x' ? line * px + c : c * px + line) * 4 + q; };
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += from[at(k)];
      for (let k = 0; k < px; k++) {
        to[at(k)] = along === 'x' ? sum / width : Math.round(sum / width);
        sum += from[at(k + radius + 1)] - from[at(k - radius)];
      }
    }
  };
  for (let p = 0; p < passes; p++) { run(buf, tmp, 'x'); run(tmp, buf, 'y'); }
}
