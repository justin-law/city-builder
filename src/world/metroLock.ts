import { bez, cubicLength, type Cubic, type V2 } from '../net/geometry';
import { outline } from './places';
import { cell, cellToPlane, wrapX, type PlaneCell, type PlanePoint } from './plane';
import type { PlaceBook, PlaneRing, UrbanArea } from './placeBook';

/**
 * A town's metro is its own (Justin, 2026-11-11): once a player's city has grown into a metro area (placeBook.ts), nobody else
 * builds inside it. The area is the metro as the card draws it, with the holes the town has really grown round filled in: a park,
 * a lake or fields inside a city are the city's. A bay open to the outside stays open, and nothing is rounded off.
 *
 * What counts is what the survey counts (places.ts): people and jobs per square. A road on its own never does, so a ring road
 * claims nothing. Nor does a ring of houses one lot deep round empty land, or a loop of it off a big city: a hole is filled only if
 *  - the town round it is solid: it stays closed off when THIN_BAND is peeled from every edge of what is built, and
 *  - it is no bigger than HOLE_SHARE of what is built (all the holes filled together, too, smallest first),
 * so the rules grow with the city: a big city may have a big park, and no size of city is too big to work out.
 *
 * Worked out on the front, where the worlds' reports are put together, as squares of the plane, kept as runs along each row (so the
 * cost goes with the outline's length, not the area). The front sends each world (and each browser) the part near it; the same
 * squares are what the card draws, each world checks its edits against, and a browser checks before it sends one.
 */

/** The squares' size, in the world's own metres. A world's own squares (DENSITY_CELL) are 100 m: half that follows the outline closely enough. */
export const METRO_STEP = 50;
/**
 * How many squares (METRO_STEP) are peeled from every edge of what is built before asking whether a hole is still closed off: a
 * band thinner than 2 * THIN_BAND + 1 squares (150 m) round it doesn't close it. One street of houses (100 m of squares) doesn't;
 * two do.
 */
export const THIN_BAND = 1;
/** The most a hole may be of what is built round it (and all the holes of a metro together): a park inside a town, not a town round a park. */
export const HOLE_SHARE = 0.5;

/** Whose a metro is. */
export interface PinOwner { owner: string; by: string }

/**
 * The pins whose owners a metro is kept for: only those signed in to an account (Justin, 2026-11-13). A guest's town is anyone's to
 * build in, and a guest who owns a pin in a signed-in player's metro builds there no more than any other guest. A guest who makes an
 * account keeps its id, and a guest who signs in to one has its pins moved to it, so either way its town is kept from then on; an
 * account that has gone (`isGuest` says so of an id with no account) keeps nothing.
 */
export function signedInOwners(pins: Iterable<{ id: string; owner: string; by: string }>, isGuest: (id: string) => boolean): Map<string, PinOwner> {
  const out = new Map<string, PinOwner>();
  for (const p of pins) if (!isGuest(p.owner)) out.set(p.id, { owner: p.owner, by: p.by });
  return out;
}

/** A row's squares as runs: [first, past the last, ...], in order. */
export type Runs = number[];

export interface MetroRegion {
  /** Its core urban area's key (placeBook.ts). */
  key: string;
  /** What it's called: its core area's name. */
  name: string;
  /** The players whose towns make it up, and what they're called (in the same order). */
  owners: string[];
  by: string[];
  /** Its squares: the first's corner on the plane, their size there, how many across and up, and each row's runs. */
  x0: number; y0: number; step: number; nx: number; ny: number;
  rows: Runs[];
}

type Grid = Omit<MetroRegion, 'key' | 'name' | 'owners' | 'by'>;

/** What a player is told when a metro is in the way. */
export function metroRefusal(r: Pick<MetroRegion, 'name' | 'by'>): string {
  const names = r.by.length ? r.by : ['its owner'];
  const who = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `That's inside ${r.name}'s metro area. Only ${who} can build there.`;
}

/**
 * Rings on the plane as squares `step` across: a square is in if its middle is inside (even-odd, so a hole ring makes a hole).
 * With a square of nothing all round, for the flood from outside. Each edge is looked at only on the rows it crosses.
 */
export function rasterize(rings: number[][], step: number): Grid | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rings) for (let k = 0; k + 1 < r.length; k += 2) { x0 = Math.min(x0, r[k]); x1 = Math.max(x1, r[k]); y0 = Math.min(y0, r[k + 1]); y1 = Math.max(y1, r[k + 1]); }
  if (!(x1 > x0 && y1 > y0 && step > 0)) return null;
  const gx = Math.floor(x0 / step) * step - step, gy = Math.floor(y0 / step) * step - step;
  const nx = Math.ceil((x1 - gx) / step) + 2, ny = Math.ceil((y1 - gy) / step) + 2;
  const xs: number[][] = Array.from({ length: ny }, () => []);
  for (const r of rings) {
    const m = Math.floor(r.length / 2);
    for (let k = 0; k < m; k++) {
      const e = (k + 1) % m, ax = r[2 * k], ay = r[2 * k + 1], bx = r[2 * e], by = r[2 * e + 1];
      if (ay === by) continue;
      // (the rows whose middles y are in [low, high): where the edge crosses them, as (ay > y) !== (by > y) would say)
      const lo = Math.min(ay, by), hi = Math.max(ay, by);
      const j0 = Math.max(0, Math.ceil((lo - gy) / step - 0.5)), j1 = Math.min(ny - 1, Math.ceil((hi - gy) / step - 0.5) - 1);
      for (let j = j0; j <= j1; j++) { const y = gy + (j + 0.5) * step; xs[j].push(ax + ((y - ay) * (bx - ax)) / (by - ay)); }
    }
  }
  const rows: Runs[] = xs.map((list) => {
    list.sort((a, b) => a - b);
    const runs: Runs = [];
    for (let k = 0; k + 1 < list.length; k += 2) {
      const from = Math.max(0, Math.ceil((list[k] - gx) / step - 0.5)), to = Math.min(nx, Math.floor((list[k + 1] - gx) / step - 0.5) + 1);
      if (to <= from) continue;
      if (runs.length && runs[runs.length - 1] >= from) runs[runs.length - 1] = Math.max(runs[runs.length - 1], to);
      else runs.push(from, to);
    }
    return runs;
  });
  return { x0: gx, y0: gy, step, nx, ny, rows };
}

/** How many squares runs hold. */
const countRuns = (r: Runs) => { let n = 0; for (let k = 0; k + 1 < r.length; k += 2) n += r[k + 1] - r[k]; return n; };
/** The squares not in a row, within [0, nx). */
function gapsOf(r: Runs, nx: number): Runs {
  const out: Runs = [];
  let at = 0;
  for (let k = 0; k + 1 < r.length; k += 2) { if (r[k] > at) out.push(at, r[k]); at = r[k + 1]; }
  if (at < nx) out.push(at, nx);
  return out;
}
/** Runs both have. */
function both(a: Runs, b: Runs): Runs {
  const out: Runs = [];
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    const from = Math.max(a[i], b[j]), to = Math.min(a[i + 1], b[j + 1]);
    if (to > from) out.push(from, to);
    if (a[i + 1] < b[j + 1]) i += 2; else j += 2;
  }
  return out;
}
/** Runs either has, in order and joined. */
function either(a: Runs, b: Runs): Runs {
  const all: [number, number][] = [];
  for (const r of [a, b]) for (let k = 0; k + 1 < r.length; k += 2) all.push([r[k], r[k + 1]]);
  all.sort((p, q) => p[0] - q[0]);
  const out: Runs = [];
  for (const [f, t] of all) { if (out.length && out[out.length - 1] >= f) out[out.length - 1] = Math.max(out[out.length - 1], t); else out.push(f, t); }
  return out;
}
/** What is left of the rows with `by` squares peeled from every edge (a square stays if all those round it, corners too, are in). */
function peel(rows: Runs[], by: number): Runs[] {
  let now = rows;
  for (let s = 0; s < by; s++) {
    const shrunk = now.map((r) => { const out: Runs = []; for (let k = 0; k + 1 < r.length; k += 2) if (r[k + 1] - r[k] > 2) out.push(r[k] + 1, r[k + 1] - 1); return out; });
    now = shrunk.map((r, j) => (j === 0 || j === shrunk.length - 1 ? [] : both(both(shrunk[j - 1], r), shrunk[j + 1])));
  }
  return now;
}

/**
 * The gaps of each row, joined into pieces of open ground across their sides (so squares in that only touch at a corner close a hole
 * off), and which of those reach the edge. Gaps by row; the piece each is in; whether each piece reaches outside; its squares.
 */
function openGround(rows: Runs[], nx: number): { gaps: Runs[]; piece: number[][]; outside: boolean[]; size: number[] } {
  const gaps = rows.map((r) => gapsOf(r, nx)), parent: number[] = [], ids: number[][] = [];
  const find = (a: number): number => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  gaps.forEach((g, j) => {
    const mine: number[] = [];
    for (let k = 0; k + 1 < g.length; k += 2) { mine.push(parent.length); parent.push(parent.length); }
    ids.push(mine);
    if (!j) return;
    const up = gaps[j - 1], upIds = ids[j - 1];
    for (let a = 0, b = 0; a < g.length && b < up.length;) {
      if (Math.min(g[a + 1], up[b + 1]) > Math.max(g[a], up[b])) { const x = find(mine[a / 2]), y = find(upIds[b / 2]); if (x !== y) parent[x] = y; }
      if (g[a + 1] < up[b + 1]) a += 2; else b += 2;
    }
  });
  const outside = new Array<boolean>(parent.length).fill(false), size = new Array<number>(parent.length).fill(0);
  gaps.forEach((g, j) => {
    for (let k = 0; k + 1 < g.length; k += 2) {
      const root = find(ids[j][k / 2]);
      size[root] += g[k + 1] - g[k];
      if (j === 0 || j === gaps.length - 1 || g[k] === 0 || g[k + 1] === nx) outside[root] = true;
    }
  });
  return { gaps, piece: ids.map((row) => row.map(find)), outside, size };
}

/** The piece of open ground (openGround) square i of row j is in, or -1 if it's built on. */
function pieceAt(o: ReturnType<typeof openGround>, j: number, i: number): number {
  const g = o.gaps[j];
  let lo = 0, hi = g.length / 2 - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (i < g[2 * m]) hi = m - 1; else if (i >= g[2 * m + 1]) lo = m + 1; else return o.piece[j][m];
  }
  return -1;
}

/**
 * Fill the holes that count (see the top of this file): closed off from outside, still closed off with THIN_BAND peeled from what
 * is built, and small enough beside what is built. In place; how many squares were filled.
 */
export function fillHoles(rows: Runs[], nx: number): number {
  const built = rows.reduce((s, r) => s + countRuns(r), 0), now = openGround(rows, nx);
  const holes = [...new Set(now.piece.flat())].filter((p) => !now.outside[p]);
  if (!holes.length) return 0;
  // (peeled, a hole may run into another, or out: whether it is still closed off is the same for every square of it)
  const thin = openGround(peel(rows, THIN_BAND), nx), sealed = new Set<number>();
  now.piece.forEach((row, j) => row.forEach((p, k) => { if (!now.outside[p] && !thin.outside[pieceAt(thin, j, now.gaps[j][2 * k])]) sealed.add(p); }));
  let room = HOLE_SHARE * built;
  const fill = new Set<number>();
  for (const p of holes.filter((h) => sealed.has(h)).sort((a, b) => now.size[a] - now.size[b])) {
    if (now.size[p] > room) break;
    room -= now.size[p];
    fill.add(p);
  }
  let n = 0;
  rows.forEach((r, j) => {
    const add: Runs = [];
    now.piece[j].forEach((p, k) => { if (fill.has(p)) { add.push(now.gaps[j][2 * k], now.gaps[j][2 * k + 1]); n += now.gaps[j][2 * k + 1] - now.gaps[j][2 * k]; } });
    if (add.length) rows[j] = either(r, add);
  });
  return n;
}

/** Rings on the plane, with the holes that count filled. `step`: the squares' size on the plane. */
export function solidRegion(rings: number[][], step = METRO_STEP): Grid | null {
  const g = rasterize(rings, step);
  if (!g) return null;
  fillHoles(g.rows, g.nx);
  return g;
}

/** An area's outline on the plane, x measured from `ref` the short way round (an area across the date line stays in one piece). */
function planeRings(a: Pick<UrbanArea, 'patches'>, ref: { x: number | null; k: number | null }, out: number[][]): void {
  for (const { w, id } of a.patches) {
    const c = cell(w.row, w.col);
    ref.k ??= c.k;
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
    const rings: number[][] = [], ref = { x: null as number | null, k: null as number | null };
    for (const p of parts) planeRings(p, ref, rings);
    // (squares METRO_STEP of the world's own metres across: the plane's metres are 1 / k of those)
    const solid = solidRegion(rings, METRO_STEP / (ref.k ?? 1));
    if (!solid) continue;
    const ids = [...who.keys()].sort();
    out.push({ key: a.key, name: a.name, owners: ids, by: ids.map((id) => who.get(id)!), ...solid });
  }
  return out;
}

/** Is square (i, j) of a region in it? */
export function regionHas(r: Pick<MetroRegion, 'nx' | 'ny' | 'rows'>, i: number, j: number): boolean {
  if (i < 0 || j < 0 || i >= r.nx || j >= r.ny) return false;
  const runs = r.rows[j];
  let lo = 0, hi = runs.length / 2 - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (i < runs[2 * m]) hi = m - 1; else if (i >= runs[2 * m + 1]) lo = m + 1; else return true;
  }
  return false;
}

/** Squares across a region's drawn outline at most: a bigger one is drawn from coarser squares (only the drawing). */
const DRAWN_SQUARES = 1e6;

/** A region's outline on the plane, for drawing. */
export function regionRings(r: MetroRegion): PlaneRing[] {
  const f = Math.max(1, Math.ceil(Math.sqrt((r.nx * r.ny) / DRAWN_SQUARES))), cx = Math.ceil(r.nx / f), cy = Math.ceil(r.ny / f), step = r.step * f;
  const n = Math.max(cx, cy), half = (n * step) / 2, squares: number[] = [];
  for (let J = 0; J < cy; J++) {
    if (f === 1) { const runs = r.rows[J]; for (let k = 0; k + 1 < runs.length; k += 2) for (let i = runs[k]; i < runs[k + 1]; i++) squares.push(J * n + i); continue; }
    for (let I = 0; I < cx; I++) if (regionHas(r, Math.min(r.nx - 1, I * f + (f >> 1)), Math.min(r.ny - 1, J * f + (f >> 1)))) squares.push(J * n + I);
  }
  const dx = r.x0 + half, dy = r.y0 + half;
  return outline(squares, n, half, step).map((ring) => ({ pts: ring.map((v, k) => Math.round((v + (k % 2 ? dy : dx)) * 10) / 10) }));
}

/** The part of a region within `margin` of a cell (on the plane), or null if none of it is: what that cell's world needs to know. */
export function regionNearCell(r: MetroRegion, c: PlaneCell, margin = 0): MetroRegion | null {
  const h = c.half / c.k + margin, cx = r.x0 + wrapX(c.x - r.x0);
  const i0 = Math.max(0, Math.floor((cx - h - r.x0) / r.step)), i1 = Math.min(r.nx, Math.ceil((cx + h - r.x0) / r.step));
  const j0 = Math.max(0, Math.floor((c.y - h - r.y0) / r.step)), j1 = Math.min(r.ny, Math.ceil((c.y + h - r.y0) / r.step));
  if (i1 <= i0 || j1 <= j0) return null;
  const rows = r.rows.slice(j0, j1).map((runs) => both(runs, [i0, i1]).map((v) => v - i0));
  if (!rows.some((runs) => runs.length)) return null;
  return { ...r, x0: r.x0 + i0 * r.step, y0: r.y0 + j0 * r.step, nx: i1 - i0, ny: j1 - j0, rows };
}

/** Points along a curve, at most `every` metres apart, ends included. */
export function alongCurve(c: Cubic, every = 10): V2[] {
  const n = Math.max(1, Math.min(400, Math.ceil(cubicLength(c) / every))), out: V2[] = [];
  for (let k = 0; k <= n; k++) out.push(bez(c, k / n));
  return out;
}

/** Who built what near a point (ownWork.ts WorkNear): inside someone else's metro, the land round a player's own work stays theirs. */
export interface OwnWork { opens(p: V2, who: string, owners: readonly string[], mates?: ReadonlySet<string>): boolean }

/** The metros where they matter: a world's (its own metres, `toPlane`), or a browser's (the window's). */
export class MetroLock {
  /** `mates`: a player's friend group (server/groups.ts): a metro is open to its owners' groupmates as to its owners. */
  constructor(readonly regions: readonly MetroRegion[], private readonly toPlane: (p: V2) => PlanePoint = (p) => p, private readonly admins: ReadonlySet<string> = new Set(), readonly mates: (who: string) => ReadonlySet<string> = () => new Set()) {}

  /** Does this metro let `who` build anywhere in it: one of its owners, or in a group with one? */
  opensTo(r: MetroRegion, who: string): boolean {
    if (r.owners.includes(who)) return true;
    const m = this.mates(who);
    return m.size > 0 && r.owners.some((o) => m.has(o));
  }

  /** Is anything locked to this player at all? (Nothing to look at, otherwise.) */
  binds(who: string): boolean { return this.regions.length > 0 && !this.admins.has(who); }

  /** The metros this point is in. */
  at(p: V2): MetroRegion[] {
    const q = this.toPlane(p);
    return this.regions.filter((r) => regionHas(r, Math.floor(wrapX(q.x - r.x0) / r.step), Math.floor((q.y - r.y0) / r.step)));
  }

  /**
   * The first metro that keeps `who` from any of these points, or null. A point in two metros (towns that had already grown into
   * each other) is open to the owners of either. `work`: whose work is where (in the same metres as the points), so that a player
   * keeps building round their own (ownWork.ts); a function is asked only when a point is in someone else's metro.
   */
  barring(pts: Iterable<V2>, who: string, work?: OwnWork | (() => OwnWork | null) | null): MetroRegion | null {
    if (!this.binds(who)) return null;
    let near: OwnWork | null | undefined = typeof work === 'function' ? undefined : work ?? null;
    for (const p of pts) {
      if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) continue;
      const here = this.at(p);
      if (!here.length || here.some((r) => this.opensTo(r, who))) continue;
      if (near === undefined) near = (work as () => OwnWork | null)();
      if (near && here.every((r) => near!.opens(p, who, r.owners, this.mates(who)))) continue;
      return here[0];
    }
    return null;
  }

  /** Why `who` can't build at these points, or null. */
  refusal(pts: Iterable<V2>, who: string, work?: OwnWork | (() => OwnWork | null) | null): string | null {
    const r = this.barring(pts, who, work);
    return r ? metroRefusal(r) : null;
  }
}
