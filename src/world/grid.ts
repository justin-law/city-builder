import { EARTH_RADIUS, type LatLon } from './geo';
import { MAPS } from './maps';

/**
 * The grid every city on the globe sits on. Rows are bands of latitude of a fixed height. Each row is cut into columns of a
 * fixed width in longitude, as many as fit round the Earth at that latitude, so a column's width in metres stays close to
 * the height. New York's middle is row 0, column 0, so its map and its save stay exactly as they are; column 0 of every row
 * is on New York's meridian.
 *
 * A cell is a tile of land, not a place: a real city falls wherever it falls, and a big one takes as many cells as it covers.
 *
 * A column's borders line up with the next row's only on that meridian: rows hold different numbers of columns, so going
 * north they slide against each other, like bricks.
 */

/** A cell's size on the ground, in metres: the ground New York's map covers. */
export const CELL = 50000;
/** Every city is at the Earth's own scale: land at two scales could never be joined up, as one road would be two lengths. */
export const CELL_SCALE = 1;
/** And so every city's half width, in the map's metres. */
export const CELL_HALF = (CELL / 2) * CELL_SCALE;
/** No cells nearer the poles than this: past it, the flat frames of neighbours turn too far against each other. */
export const MAX_LAT = 80;

export interface Cell extends LatLon { row: number; col: number }

const ANCHOR = MAPS.nyc.origin;
const RAD = Math.PI / 180;
const ROW_DEGREES = CELL / EARTH_RADIUS / RAD;
/** The rows there are: those whose middles are within MAX_LAT. */
export const ROW_MIN = Math.ceil((-MAX_LAT - ANCHOR.lat) / ROW_DEGREES);
export const ROW_MAX = Math.floor((MAX_LAT - ANCHOR.lat) / ROW_DEGREES);

const rowLat = (row: number) => ANCHOR.lat + row * ROW_DEGREES;
/** Longitude brought back to -180..180. */
const wrapLon = (lon: number) => lon - 360 * Math.round(lon / 360);

/** How many columns a row holds. */
export const columns = (row: number): number => Math.round((2 * Math.PI * EARTH_RADIUS * Math.cos(rowLat(row) * RAD)) / CELL);

/** A cell by its row and column (columns go round: any number is one of them). */
export function cell(row: number, col: number): Cell {
  if (!Number.isInteger(row) || !Number.isInteger(col) || row < ROW_MIN || row > ROW_MAX) throw new Error(`There is no cell at row ${row}, column ${col}.`);
  const n = columns(row), c = ((col % n) + n) % n;
  return { row, col: c, lat: rowLat(row), lon: wrapLon(ANCHOR.lon + (c * 360) / n) };
}

/** The cell a place on Earth falls in. (Nearer the poles than MAX_LAT: the nearest row there is.) */
export function nearestCell(p: LatLon): Cell {
  const row = Math.max(ROW_MIN, Math.min(ROW_MAX, Math.round((p.lat - ANCHOR.lat) / ROW_DEGREES)));
  return cell(row, Math.round(wrapLon(p.lon - ANCHOR.lon) / (360 / columns(row))));
}
