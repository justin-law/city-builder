import type { V2 } from '../net/geometry';
import { EARTH_RADIUS, type LatLon } from './geo';

/**
 * The one flat Earth every cell is cut from: the Web Mercator plane, in equal squares of PLANE plane-metres.
 *
 * Mercator keeps angles, so a street is the same shape wherever it is; it stretches distances by 1 / cos(latitude). So a cell
 * is played in its own frame: (plane point - the cell's middle) * k, where k is the cosine of the latitude of its row's
 * middle. All of a row shares one k, so cells side by side differ only by a shift and their east-west borders match exactly.
 * Rows differ by about 0.7% in k: a point on a border still comes to the same plane point from either side, and only
 * sizes differ between the two, by that much.
 *
 * Going east, the columns come round to where they started, so a whole number of them has to fit round the Earth. That
 * makes PLANE a little different from a cell of exactly 50 km at New York: 49,997 m across.
 */

const RAD = Math.PI / 180;
/** Around the Earth, in plane metres. */
export const ROUND = 2 * Math.PI * EARTH_RADIUS;
/** New York's middle: row 0, column 0 is centred on it. */
const ANCHOR: LatLon = { lat: 40.7, lon: -73.97 };
/** Columns round the Earth. */
export const COLUMNS = Math.round(ROUND / (50000 / Math.cos(ANCHOR.lat * RAD)));
/** A cell's side, in plane metres. */
export const PLANE = ROUND / COLUMNS;
/** No cells nearer the poles than this: a cell there is only 11 km across, and Mercator goes on stretching without end. */
export const MAX_LAT = 80;

/** A point on the plane, in plane metres: x east from Greenwich, y north from the equator. */
export interface PlanePoint { x: number; y: number }

export function merc(p: LatLon): PlanePoint {
  return { x: EARTH_RADIUS * wrapLon(p.lon) * RAD, y: EARTH_RADIUS * Math.log(Math.tan(Math.PI / 4 + (p.lat * RAD) / 2)) };
}
export function unmerc(p: PlanePoint): LatLon {
  return { lat: (2 * Math.atan(Math.exp(p.y / EARTH_RADIUS)) - Math.PI / 2) / RAD, lon: wrapLon(p.x / EARTH_RADIUS / RAD) };
}
const wrapLon = (lon: number) => lon - 360 * Math.round(lon / 360);
/** Bring an east-west distance on the plane back to the short way round. */
export const wrapX = (dx: number) => dx - ROUND * Math.round(dx / ROUND);

const ORIGIN = merc(ANCHOR);
/** The rows there are. */
export const ROW_MIN = Math.ceil((merc({ lat: -MAX_LAT, lon: 0 }).y - ORIGIN.y) / PLANE), ROW_MAX = Math.floor((merc({ lat: MAX_LAT, lon: 0 }).y - ORIGIN.y) / PLANE);
/** A column's number, brought into 0..COLUMNS-1. */
const wrapCol = (col: number) => ((col % COLUMNS) + COLUMNS) % COLUMNS;

export interface PlaneCell {
  row: number; col: number;
  /** Its middle on the plane, and on Earth. */
  x: number; y: number; lat: number; lon: number;
  /** A plane metre in this cell's game metres. */
  k: number;
  /** Half its side, in the cell's own game metres. */
  half: number;
}

/** The cell's name: for the registry, a folder, an address. */
export const cellId = (c: Pick<PlaneCell, 'row' | 'col'>): string => `r${c.row}_c${c.col}`;
const NAME = /^r(-?\d+)_c(\d+)$/;
/** A cell from its name, or null if that isn't a cell's name. */
export function cellNamed(id: string): PlaneCell | null {
  const m = NAME.exec(id);
  if (!m) return null;
  const row = Number(m[1]), col = Number(m[2]);
  return row >= ROW_MIN && row <= ROW_MAX && col < COLUMNS ? cell(row, col) : null;
}

/** k is the same for a whole row, so the rows' are worth keeping. */
const rowK = new Map<number, number>();
function kOfRow(row: number): number {
  let k = rowK.get(row);
  if (k === undefined) rowK.set(row, (k = Math.cos(unmerc({ x: 0, y: ORIGIN.y + row * PLANE }).lat * RAD)));
  return k;
}

/** A cell by its row and column (columns go round: any number is one of them). */
export function cell(row: number, col: number): PlaneCell {
  if (!Number.isInteger(row) || !Number.isInteger(col) || row < ROW_MIN || row > ROW_MAX) throw new Error(`There is no cell at row ${row}, column ${col}.`);
  const c = wrapCol(col), x = wrapX(ORIGIN.x + c * PLANE), y = ORIGIN.y + row * PLANE, k = kOfRow(row), at = unmerc({ x, y });
  return { row, col: c, x, y, lat: at.lat, lon: at.lon, k, half: (PLANE * k) / 2 };
}

/** The row and column a point on the plane is in. (Beyond MAX_LAT: the nearest row there is.) */
export function cellAt(p: PlanePoint): PlaneCell {
  const row = Math.round((p.y - ORIGIN.y) / PLANE) + 0; // (no -0: it would be a different row to anything that compares strictly)
  return cell(Math.max(ROW_MIN, Math.min(ROW_MAX, row)), Math.round(wrapX(p.x - ORIGIN.x) / PLANE));
}
/** The cell a place on Earth is in. */
export const cellOf = (p: LatLon): PlaneCell => cellAt(merc(p));

/** A point on the plane in a cell's game metres. */
export const planeToCell = (c: PlaneCell, p: PlanePoint): V2 => ({ x: wrapX(p.x - c.x) * c.k, y: (p.y - c.y) * c.k });
/** A point in a cell's game metres on the plane. */
export const cellToPlane = (c: PlaneCell, p: V2): PlanePoint => ({ x: c.x + p.x / c.k, y: c.y + p.y / c.k });
/** A place on Earth in a cell's game metres. */
export const toCell = (c: PlaneCell, p: LatLon): V2 => planeToCell(c, merc(p));
/** And back. */
export const fromCell = (c: PlaneCell, p: V2): LatLon => unmerc(cellToPlane(c, p));
/** One cell's game metres in another's. */
export const cellToCell = (p: V2, from: PlaneCell, to: PlaneCell): V2 => planeToCell(to, cellToPlane(from, p));
/** Is this point of a cell's own metres inside it? South and west borders count as in it, north and east as the next cell's. */
export const inCell = (c: PlaneCell, p: V2): boolean => p.x >= -c.half && p.x < c.half && p.y >= -c.half && p.y < c.half;

/**
 * The browser's piece of the plane: one square a cell's side across, so it never overlaps more than four cells however far
 * from the equator it is. Its middle sits on a lattice in the plane, and it is measured in the k of the row its middle is in,
 * so the cells of that row are only shifted, and the ones above and below are shifted and very slightly scaled.
 */
export interface PlaneWindow {
  /** Its middle on the plane. */
  x: number; y: number;
  /** A plane metre in the window's metres. */
  k: number;
  /** Half its side, in its own metres. */
  half: number;
}

/**
 * How far apart the places a window can be centred on are, in the window's own metres: a whole number of every grid the
 * browser keeps (512 m chunks of scenery, 512 m tiles of water and hills, the 64 m coarse water, 8 m trees). So moving along a
 * row is an exact shift of all of them: what is worked out already, and what is drawn, stays.
 */
export const LATTICE = 5120;

/**
 * How far a window's scale may be from that of the ground in its middle, as a share. Lots keep their size and only their places scale,
 * so at this much a 50 m lot is a metre out from its neighbour, which can't be seen; going on past it, the window starts again.
 */
export const KEEP_SCALE = 0.02;

/** The window centred nearest a point on the plane. */
export function windowAt(p: PlanePoint, keep?: PlaneWindow): PlaneWindow {
  const row = cellAt(p);
  // The same scale as before, while that is near enough: moving on is then only ever a shift, across rows as well.
  if (keep && Math.abs(row.k / keep.k - 1) <= KEEP_SCALE) {
    const on = LATTICE / keep.k;
    return { x: wrapX(Math.round(p.x / on) * on), y: keep.y + Math.round((p.y - keep.y) / on) * on, k: keep.k, half: keep.half };
  }
  const step = LATTICE / row.k, x = wrapX(Math.round(p.x / step) * step);
  // (its middle stays in the row whose k it is measured in)
  let j = Math.round((p.y - row.y) / step);
  if (Math.abs(j * step) >= PLANE / 2) j -= Math.sign(j);
  return { x, y: row.y + j * step, k: row.k, half: row.half };
}

/** How far a window has moved from another, in its metres, if that is only a shift: the same k, and no jump round the Earth. */
export function windowShift(from: PlaneWindow, to: PlaneWindow): V2 | null {
  if (from.k !== to.k || Math.abs(to.x - from.x) > ROUND / 2) return null;
  return { x: Math.round(((to.x - from.x) * to.k) / LATTICE) * LATTICE, y: Math.round(((to.y - from.y) * to.k) / LATTICE) * LATTICE };
}

/** Are these the same window? */
export const sameWindow = (a: PlaneWindow, b: PlaneWindow): boolean => a.x === b.x && a.y === b.y;

/** Window metres to the plane, and back. */
export const windowToPlane = (w: PlaneWindow, p: V2): PlanePoint => ({ x: w.x + p.x / w.k, y: w.y + p.y / w.k });
export const planeToWindow = (w: PlaneWindow, p: PlanePoint): V2 => ({ x: wrapX(p.x - w.x) * w.k, y: (p.y - w.y) * w.k });

/** How a cell's own metres sit in a window: multiply by `scale`, then add (dx, dy). */
export interface CellPlacement { scale: number; dx: number; dy: number }
export function placement(c: PlaneCell, w: PlaneWindow): CellPlacement {
  return { scale: w.k / c.k, dx: wrapX(c.x - w.x) * w.k, dy: (c.y - w.y) * w.k };
}
export const place = (m: CellPlacement, p: V2): V2 => ({ x: p.x * m.scale + m.dx, y: p.y * m.scale + m.dy });
export const unplace = (m: CellPlacement, p: V2): V2 => ({ x: (p.x - m.dx) / m.scale, y: (p.y - m.dy) / m.scale });

/** The cells a window overlaps: at most four, nearest first. */
export function cellsOver(w: PlaneWindow): PlaneCell[] {
  const h = PLANE / 2, seen = new Map<string, PlaneCell>();
  for (const dy of [-h, h]) for (const dx of [-h, h]) {
    // (a hair inside the corner: a window lying exactly on a border needs no neighbour beyond it)
    const c = cellAt({ x: wrapX(w.x + dx * 0.999999), y: w.y + dy * 0.999999 });
    seen.set(cellId(c), c);
  }
  const away = (c: PlaneCell) => Math.hypot(wrapX(c.x - w.x), c.y - w.y);
  return [...seen.values()].sort((a, b) => away(a) - away(b));
}
