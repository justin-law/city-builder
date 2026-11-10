import { climateOf } from './climate';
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
}

/**
 * A cell's ground as the server makes and sends it (server/terrain/cover.ts, GET /api/ground/<cell>): the picture still a PNG, base64, row 0
 * the north, its squares' shares of bare ground (red), grass (green), trees (blue) and lasting snow and ice (alpha), 0 to 255; the commonest
 * Köppen class; and the climate across the cell.
 */
export interface GroundMessage { v: number; cell: string; size: number; apron: number; png: string; koppen: number; climate: CellGround['climate'] }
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
export const LOCAL_PX = 512, CLIMATE_PX = 64;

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

/**
 * The window's picture of the climate: dryness, warmth, the bare ground's flavour, and (seasons) how far the woods have turned; mixed between the
 * squares of a lattice fixed to the plane, CLIMATE_N to a cell, whichever cell each is in. Where none is known, a temperate place.
 */
export function composeClimate(w: PlaneWindow, cells: (id: string) => CellGround | undefined, px = CLIMATE_PX, autumn: (g: CellGround, k: number) => number = () => 0, out = new Uint8Array(px * px * 4)): Uint8Array {
  const span = (2 * w.half) / w.k, step = span / px, fallback = climateOf(0);
  const x0 = C00.x - PLANE / 2, y0 = C00.y - PLANE / 2;
  const sample = (gx: number, gy: number, n: number): [number, number, number, number] | null => {
    const col = Math.floor(gx / n), row = Math.floor(gy / n), c = cellAt({ x: x0 + (col + 0.5) * PLANE, y: y0 + (row + 0.5) * PLANE });
    if (c.row !== row) return null; // (past the last row)
    const g = cells(key(c.row, c.col));
    if (!g || g.climate.n !== n) return null;
    const k = (gy - row * n) * n + (gx - col * n);
    return [g.climate.dryness[k], g.climate.warmth[k], g.climate.flavour[k], autumn(g, k)];
  };
  for (let j = 0; j < px; j++) for (let i = 0; i < px; i++) {
    const n = 8, at = PLANE / n;
    const fx = wrapX(w.x - span / 2 + (i + 0.5) * step - x0) / at - 0.5, fy = (w.y - span / 2 + (j + 0.5) * step - y0) / at - 0.5;
    const gx = Math.floor(fx), gy = Math.floor(fy), tx = fx - gx, ty = fy - gy;
    const acc = [0, 0, 0, 0];
    let wsum = 0;
    for (const [dx, dy, wt] of [[0, 0, (1 - tx) * (1 - ty)], [1, 0, tx * (1 - ty)], [0, 1, (1 - tx) * ty], [1, 1, tx * ty]]) {
      const v = sample(gx + dx, gy + dy, n);
      if (!v || wt <= 0) continue;
      for (let q = 0; q < 4; q++) acc[q] += v[q] * wt;
      wsum += wt;
    }
    const o = (j * px + i) * 4, v = wsum > 0 ? acc.map((a) => a / wsum) : [fallback.dryness, fallback.warmth, 0, 0];
    for (let q = 0; q < 4; q++) out[o + q] = Math.round(Math.max(0, Math.min(1, v[q])) * 255);
  }
  return out;
}
