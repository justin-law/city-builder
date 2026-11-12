import { bez, cubicLength, type Cubic, type V2 } from '../net/geometry';
import { outline } from './places';
import { cell, cellToPlane, wrapX, type PlaneCell, type PlanePoint } from './plane';
import type { PlaceBook, PlaneRing, UrbanArea } from './placeBook';

/**
 * A town's metro is its own (Justin, 2026-11-11): once a player's city has grown into a metro area (placeBook.ts), nobody else
 * builds inside it. The area is the metro as the card draws it, made solid: a park, a lake or fields the town has grown all the
 * way round are inside it too, where the survey's outline (places.ts) has a hole. Only holes: a bay open to the outside stays open,
 * and nothing is rounded off.
 *
 * Worked out on the front, where the worlds' reports are put together, as squares of the plane (a raster, METRO_STEP across):
 * the same squares the card draws, each world checks its edits against, and a browser checks before it sends one.
 */

/** The squares' size, in plane metres. A world's own squares (DENSITY_CELL) are 100 m: half that follows the outline closely enough. */
export const METRO_STEP = 50;
/** The most squares one metro may have: past it, they get bigger (a metro 100 km across at 50 m). */
const MOST_SQUARES = 4e6;

/** Whose a metro is. */
export interface PinOwner { owner: string; by: string }

export interface MetroRegion {
  /** Its core urban area's key (placeBook.ts). */
  key: string;
  /** What it's called: its core area's name. */
  name: string;
  /** The players whose towns make it up, and what they're called (in the same order). */
  owners: string[];
  by: string[];
  /** Its squares: the first's corner on the plane, how many across and up, and each row's runs of squares in it, [first, how many, ...]. */
  x0: number; y0: number; step: number; nx: number; ny: number;
  rows: number[][];
}

/** What a player is told when a metro is in the way. */
export function metroRefusal(r: Pick<MetroRegion, 'name' | 'by'>): string {
  const names = r.by.length ? r.by : ['its owner'];
  const who = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `That's inside ${r.name}'s metro area. Only ${who} can build there.`;
}

/**
 * Rings on the plane as squares: a square is in if its middle is inside (even-odd, so a hole ring makes a hole). With a square of
 * nothing all round, for the flood from outside.
 */
export function rasterize(rings: number[][], step = METRO_STEP): { x0: number; y0: number; step: number; nx: number; ny: number; mask: Uint8Array } | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rings) for (let k = 0; k + 1 < r.length; k += 2) { x0 = Math.min(x0, r[k]); x1 = Math.max(x1, r[k]); y0 = Math.min(y0, r[k + 1]); y1 = Math.max(y1, r[k + 1]); }
  if (!(x1 > x0 && y1 > y0)) return null;
  step = Math.max(step, Math.ceil(Math.sqrt(((x1 - x0) * (y1 - y0)) / MOST_SQUARES)));
  const gx = Math.floor(x0 / step) * step - step, gy = Math.floor(y0 / step) * step - step;
  const nx = Math.ceil((x1 - gx) / step) + 2, ny = Math.ceil((y1 - gy) / step) + 2, mask = new Uint8Array(nx * ny);
  const xs: number[] = [];
  for (let j = 0; j < ny; j++) {
    const y = gy + (j + 0.5) * step;
    xs.length = 0;
    for (const r of rings) {
      const m = Math.floor(r.length / 2);
      for (let k = 0; k < m; k++) {
        const e = (k + 1) % m, ax = r[2 * k], ay = r[2 * k + 1], bx = r[2 * e], by = r[2 * e + 1];
        if (ay > y !== by > y) xs.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil((xs[k] - gx) / step - 0.5)), to = Math.min(nx - 1, Math.floor((xs[k + 1] - gx) / step - 0.5));
      for (let i = from; i <= to; i++) mask[j * nx + i] = 1;
    }
  }
  return { x0: gx, y0: gy, step, nx, ny, mask };
}

/**
 * Fill the holes: every square not in, that can't be reached from beyond the edge without crossing one that is, is in. Reached
 * square by square across their sides, so squares in that only touch at a corner still close a hole off (patches count corners as
 * joined: places.ts). In place; how many squares were filled.
 */
export function fillHoles(mask: Uint8Array, nx: number, ny: number): number {
  const outside = new Uint8Array(nx * ny), stack: number[] = [];
  const seed = (k: number) => { if (!mask[k] && !outside[k]) { outside[k] = 1; stack.push(k); } };
  for (let i = 0; i < nx; i++) { seed(i); seed((ny - 1) * nx + i); }
  for (let j = 0; j < ny; j++) { seed(j * nx); seed(j * nx + nx - 1); }
  while (stack.length) {
    const k = stack.pop()!, i = k % nx, j = (k - i) / nx;
    if (i > 0) seed(k - 1);
    if (i < nx - 1) seed(k + 1);
    if (j > 0) seed(k - nx);
    if (j < ny - 1) seed(k + nx);
  }
  let n = 0;
  for (let k = 0; k < mask.length; k++) if (!mask[k] && !outside[k]) { mask[k] = 1; n++; }
  return n;
}

const toRows = (mask: Uint8Array, nx: number, ny: number): number[][] => {
  const rows: number[][] = [];
  for (let j = 0; j < ny; j++) {
    const runs: number[] = [];
    for (let i = 0; i < nx; i++) {
      if (!mask[j * nx + i]) continue;
      if (runs.length && runs[runs.length - 2] + runs[runs.length - 1] === i) runs[runs.length - 1]++;
      else runs.push(i, 1);
    }
    rows.push(runs);
  }
  return rows;
};

/** A region's squares, as a mask. */
export function regionMask(r: Pick<MetroRegion, 'nx' | 'ny' | 'rows'>): Uint8Array {
  const mask = new Uint8Array(r.nx * r.ny);
  r.rows.forEach((runs, j) => { for (let k = 0; k + 1 < runs.length; k += 2) mask.fill(1, j * r.nx + runs[k], j * r.nx + runs[k] + runs[k + 1]); });
  return mask;
}

/** Rings on the plane, solid: their squares with the holes filled in. */
export function solidRegion(rings: number[][], step = METRO_STEP): Omit<MetroRegion, 'key' | 'name' | 'owners' | 'by'> | null {
  const g = rasterize(rings, step);
  if (!g) return null;
  fillHoles(g.mask, g.nx, g.ny);
  return { x0: g.x0, y0: g.y0, step: g.step, nx: g.nx, ny: g.ny, rows: toRows(g.mask, g.nx, g.ny) };
}

/** An area's outline on the plane, x measured from `ref` the short way round (an area across the date line stays in one piece). */
function planeRings(a: Pick<UrbanArea, 'patches'>, ref: { x: number | null }, out: number[][]): void {
  for (const { w, id } of a.patches) {
    const c = cell(w.row, w.col);
    for (const r of w.report.patches.find((p) => p.id === id)?.rings ?? []) {
      const pts: number[] = [];
      for (let k = 0; k + 1 < r.length; k += 2) {
        const p = cellToPlane(c, { x: r[k], y: r[k + 1] });
        ref.x ??= p.x;
        pts.push(ref.x + wrapX(p.x - ref.x), p.y);
      }
      if (pts.length >= 6) out.push(pts);
    }
  }
}

/**
 * The metros to keep others out of, one for each urban area a pin names: the area itself, the places with no name in its metro, and
 * its outlying towns that are its owners' own. (An outlying town of someone else's is that player's: it has a metro of its own.)
 * Whose: the owners of the towns in the area, neighbourhoods too. Any of them builds anywhere in it.
 */
export function metroRegions(book: PlaceBook, owners: ReadonlyMap<string, PinOwner>): MetroRegion[] {
  const out: MetroRegion[] = [], ownersOf = new Map<string, Map<string, string>>();
  for (const t of book.towns.values()) {
    const o = owners.get(t.pin);
    if (!t.area || !o) continue;
    (ownersOf.get(t.area) ?? ownersOf.set(t.area, new Map()).get(t.area)!).set(o.owner, o.by);
  }
  for (const a of book.areas.values()) {
    const who = ownersOf.get(a.key);
    if (!a.pins.length || !who?.size) continue;
    const parts = new Set<UrbanArea>([a]);
    for (const k of a.outlyingAreas) { const o = book.areas.get(k); if (o) parts.add(o); }
    for (const pin of a.outlying) {
      const t = book.towns.get(pin), o = t?.area ? book.areas.get(t.area) : undefined, theirs = o ? ownersOf.get(o.key) : undefined;
      if (o && theirs && [...theirs.keys()].every((id) => who.has(id))) parts.add(o);
    }
    const rings: number[][] = [], ref = { x: null as number | null };
    for (const p of parts) planeRings(p, ref, rings);
    const solid = solidRegion(rings);
    if (!solid) continue;
    const ids = [...who.keys()].sort();
    out.push({ key: a.key, name: a.name, owners: ids, by: ids.map((id) => who.get(id)!), ...solid });
  }
  return out;
}

/** A region's outline on the plane, for drawing. */
export function regionRings(r: MetroRegion): PlaneRing[] {
  const n = Math.max(r.nx, r.ny), half = (n * r.step) / 2, squares: number[] = [];
  r.rows.forEach((runs, j) => { for (let k = 0; k + 1 < runs.length; k += 2) for (let i = runs[k]; i < runs[k] + runs[k + 1]; i++) squares.push(j * n + i); });
  const dx = r.x0 + half, dy = r.y0 + half;
  return outline(squares, n, half, r.step).map((ring) => ({ pts: ring.map((v, k) => Math.round((v + (k % 2 ? dy : dx)) * 10) / 10) }));
}

/** Does a region's box (on the plane) come within `margin` of a cell? */
export function regionNearCell(r: MetroRegion, c: PlaneCell, margin = 0): boolean {
  const h = c.half / c.k + margin, cx = r.x0 + (r.nx * r.step) / 2, cy = r.y0 + (r.ny * r.step) / 2;
  return Math.abs(wrapX(cx - c.x)) <= h + (r.nx * r.step) / 2 && Math.abs(cy - c.y) <= h + (r.ny * r.step) / 2;
}

/** Points along a curve, at most `every` metres apart, ends included. */
export function alongCurve(c: Cubic, every = 10): V2[] {
  const n = Math.max(1, Math.min(400, Math.ceil(cubicLength(c) / every))), out: V2[] = [];
  for (let k = 0; k <= n; k++) out.push(bez(c, k / n));
  return out;
}

/** The metros where they matter: a world's (its own metres, `toPlane`), or a browser's (the window's). */
export class MetroLock {
  private list: { r: MetroRegion; mask: Uint8Array }[];
  constructor(regions: readonly MetroRegion[], private readonly toPlane: (p: V2) => PlanePoint = (p) => p, private readonly admins: ReadonlySet<string> = new Set()) {
    this.list = regions.map((r) => ({ r, mask: regionMask(r) }));
  }

  get regions(): MetroRegion[] { return this.list.map((e) => e.r); }
  /** Is anything locked to this player at all? (Nothing to look at, otherwise.) */
  binds(who: string): boolean { return this.list.length > 0 && !this.admins.has(who); }

  /** The metros this point is in. */
  at(p: V2): MetroRegion[] {
    const q = this.toPlane(p), out: MetroRegion[] = [];
    for (const { r, mask } of this.list) {
      const i = Math.floor(wrapX(q.x - r.x0) / r.step), j = Math.floor((q.y - r.y0) / r.step);
      if (i >= 0 && j >= 0 && i < r.nx && j < r.ny && mask[j * r.nx + i]) out.push(r);
    }
    return out;
  }

  /**
   * The first metro that keeps `who` from any of these points, or null. A point in two metros (towns that had already grown into
   * each other) is open to the owners of either.
   */
  barring(pts: Iterable<V2>, who: string): MetroRegion | null {
    if (!this.binds(who)) return null;
    for (const p of pts) {
      if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) continue;
      const here = this.at(p);
      if (here.length && !here.some((r) => r.owners.includes(who))) return here[0];
    }
    return null;
  }

  /** Why `who` can't build at these points, or null. */
  refusal(pts: Iterable<V2>, who: string): string | null {
    const r = this.barring(pts, who);
    return r ? metroRefusal(r) : null;
  }
}
