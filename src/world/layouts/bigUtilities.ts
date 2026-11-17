import type { Building } from '../buildings';
import { localSpace, pick } from '../layoutParts';

// ---- the big utilities, for a city: each makes six or more times what the ordinary plant of its kind does
// (see living.ts SUPPLY). They come in one size: they are the big size.

/** Trees along the back of the lot, every `step` metres. */
function backTrees(b: Building, rnd: () => number, step = 14): void {
  b.trees = [];
  for (let u = -b.w / 2 + 6; u < b.w / 2 - 4; u += step) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
}

/** A front car park w wide centred at u, with n spaces along it. */
function frontParking(b: Building, u: number, w: number, n: number): void {
  b.paved.push({ u, v: 12, w, d: 20 });
  for (let k = 0; k < n; k++) b.spaces.push(localSpace(b, u + (k - (n - 1) / 2) * 3, 8, 1));
}

/** A hyperboloid cooling tower as near as boxes get, s across at the base. */
function bigCoolingTower(b: Building, u: number, v: number, s: number): void {
  b.blocks.push({ u, v, w: s, d: s, h: s * 0.55, color: '#cdc9c0', plain: true });
  b.blocks.push({ u, v, w: s * 0.78, d: s * 0.78, h: s * 0.35, y0: s * 0.55, color: '#d6d2c9', plain: true });
  b.blocks.push({ u, v, w: s * 0.86, d: s * 0.86, h: s * 0.25, y0: s * 0.9, color: '#cdc9c0', plain: true });
}

/**
 * A nuclear plant: two great cooling towers, a reactor's containment building (a square stepped dome), the turbine
 * hall beside it and a switchyard out front. No smoke: only steam, and a hum.
 */
export function nuclearLayout(b: Building, rnd: () => number): void {
  bigCoolingTower(b, -58, 118, 42);
  bigCoolingTower(b, -12, 118, 42);
  const shell = pick(['#d9d5cc', '#cfd3d8', '#e3dccb'], rnd);
  // The containment: a drum and a dome in steps.
  b.blocks.push({ u: 50, v: 118, w: 30, d: 30, h: 26, color: shell, plain: true });
  b.blocks.push({ u: 50, v: 118, w: 24, d: 24, h: 6, y0: 26, color: shell, plain: true });
  b.blocks.push({ u: 50, v: 118, w: 15, d: 15, h: 4, y0: 32, color: shell, plain: true });
  b.blocks.push({ u: 50, v: 80, w: 56, d: 24, h: 20, color: pick(['#b9bec4', '#a9b4bd'], rnd), roof: 'flat', windows: 'bands', glass: '#5b6b7d' }); // turbine hall
  b.blocks.push({ u: 18, v: 102, w: 14, d: 14, h: 14, color: '#c7ccd2', roof: 'flat', plain: true }); // the auxiliary building
  // The switchyard.
  b.blocks.push({ u: 40, v: 40, w: 70, d: 24, h: 0.07, color: '#9a968c', plain: true });
  for (let k = 0; k < 8; k++) {
    const gu = 9 + k * 9;
    b.blocks.push({ u: gu, v: 40, w: 2.4, d: 2.4, h: 3.2, color: '#8d9198', plain: true });
    b.blocks.push({ u: gu, v: 40, w: 0.4, d: 20, h: 0.4, y0: 6.2, color: '#5b626b', plain: true });
    b.blocks.push({ u: gu, v: 40, w: 0.5, d: 0.5, h: 6.2, color: '#5b626b', plain: true });
  }
  b.blocks.push({ u: -50, v: 42, w: 30, d: 16, h: 8, color: '#e3dccb', roof: 'flat', windows: 'bands', glass: '#5b6b7d' }); // the visitor centre and offices
  frontParking(b, -45, 60, 12);
  backTrees(b, rnd, 16);
  b.sign = { text: pick(['ATOMIC CREEK GENERATING', 'GRID CITY NUCLEAR', 'TWIN PEAKS NUCLEAR'], rnd), bg: '#20303c', fg: '#7fe0ff' };
}

/** A filter bed or settling basin: a concrete rim s across, water inside. */
function basin(b: Building, u: number, v: number, s: number, water = '#4fa9d6'): void {
  b.blocks.push({ u, v, w: s, d: s, h: 1.2, color: '#c9c3b6', plain: true });
  b.blocks.push({ u, v, w: s - 2.5, d: s - 2.5, h: 0.2, y0: 1.2, color: water, plain: true });
}

/** A water treatment plant: twelve basins, a filter hall, a pumping station and two storage tanks. */
export function watertreatmentLayout(b: Building, rnd: () => number): void {
  for (const u of [-68, -44, -20, 4]) for (const v of [40, 64, 88]) basin(b, u, v, 22);
  const wall = pick(['#e3dccb', '#d9c7a0', '#c9d3d8'], rnd);
  b.blocks.push({ u: 50, v: 44, w: 36, d: 20, h: 9, color: wall, roof: 'flat', windows: 'bands', glass: '#5b6b7d' }); // filter hall
  b.blocks.push({ u: 50, v: 74, w: 24, d: 16, h: 7, color: wall, roof: 'hip', rise: 2.4, roofColor: pick(['#5b7f9a', '#8e4a3a', '#4f6f58'], rnd) }); // pumping station
  for (const u of [40, 62]) {
    b.blocks.push({ u, v: 110, w: 16, d: 16, h: 12, color: '#dfe6ea', plain: true });
    b.blocks.push({ u, v: 110, w: 16.3, d: 16.3, h: 1.4, y0: 8, color: '#4f93c4', plain: true });
  }
  frontParking(b, 50, 40, 9);
  backTrees(b, rnd);
  b.sign = { text: pick(['METRO WATER AUTHORITY', 'GREAT LAKES TREATMENT', 'CITY WATER BOARD'], rnd), bg: '#2f6fa8', fg: '#ffffff' };
}

/** A wastewater treatment plant: two rows of clarifiers, long aeration lanes, a row of digesters and a control building. */
export function sewageplantLayout(b: Building, rnd: () => number): void {
  for (const u of [-68, -40]) for (const v of [34, 62, 90]) {
    b.blocks.push({ u, v, w: 24, d: 24, h: 1.6, color: '#bdb6a8', plain: true });
    b.blocks.push({ u, v, w: 21.5, d: 21.5, h: 0.2, y0: 1.6, color: '#7d8a5c', plain: true });
    b.blocks.push({ u, v, w: 21.5, d: 0.5, h: 0.6, y0: 1.8, color: '#8d9198', plain: true });
  }
  for (let k = 0; k < 6; k++) {
    b.blocks.push({ u: 14, v: 30 + k * 12, w: 44, d: 10, h: 1.2, color: '#c9c3b6', plain: true });
    b.blocks.push({ u: 14, v: 30 + k * 12, w: 42, d: 8, h: 0.2, y0: 1.2, color: '#8a7a52', plain: true });
  }
  for (const u of [-10, 4, 18, 32]) {
    b.blocks.push({ u, v: 116, w: 9, d: 9, h: 11, color: '#c7ccd2', plain: true });
    b.blocks.push({ u, v: 116, w: 6.5, d: 6.5, h: 3.5, y0: 11, color: '#c7ccd2', plain: true });
  }
  b.blocks.push({ u: 62, v: 60, w: 18, d: 30, h: 6, color: '#c9c3b6', roof: 'flat', plain: true }); // blower house
  b.blocks.push({ u: 62, v: 30, w: 24, d: 14, h: 7.5, color: pick(['#e3dccb', '#c9d3d8'], rnd), roof: 'flat', windows: 'bands' });
  frontParking(b, 50, 40, 9);
  backTrees(b, rnd, 12);
  b.sign = { text: pick(['REGIONAL WATER RECLAMATION', 'BAYSIDE TREATMENT PLANT', 'METRO WASTEWATER'], rnd), bg: '#3d5a4a', fg: '#f4efe0' };
}

/**
 * A resource recovery park: a long tipping hall, a sorting shed for what can be recycled, two boiler lines that burn
 * the rest (and make some power) and one tall stack. Smoky, but far less land than the landfills it replaces.
 */
export function wasteparkLayout(b: Building, rnd: () => number): void {
  const shed = pick(['#b9bec4', '#c9bfae', '#9fb3c4'], rnd);
  b.blocks.push({ u: -40, v: 52, w: 74, d: 36, h: 16, color: shed, roof: 'flat', windows: 'bands', glass: '#5b6b7d' }); // tipping hall
  b.blocks.push({ u: -40, v: 33.9, w: 56, d: 0.4, h: 7, color: '#5b626b', plain: true }); // its bays' doors
  for (const u of [18, 48]) b.blocks.push({ u, v: 60, w: 26, d: 28, h: 32, color: '#d9d5cc', roof: 'flat', plain: true }); // boiler lines
  b.blocks.push({ u: 33, v: 96, w: 6, d: 6, h: 88, color: '#d9d5cc', plain: true });
  for (const y of [74, 80]) b.blocks.push({ u: 33, v: 96, w: 6.3, d: 6.3, h: 3, y0: y, color: '#2e8b57', plain: true });
  b.blocks.push({ u: -40, v: 112, w: 74, d: 34, h: 12, color: '#7a9a6a', roof: 'flat', plain: true }); // the sorting shed
  for (let k = 0; k < 8; k++) b.blocks.push({ u: -70 + k * 8, v: 136, w: 6, d: 6, h: 2.4, color: pick(['#2f6fa8', '#2e8b57', '#c8443a', '#eebf3f'], rnd), plain: true }); // bales
  b.paved.push({ u: -40, v: 18, w: 80, d: 30 });
  for (let k = 0; k < 8; k++) b.spaces.push(localSpace(b, 30 + k * 3, 10, 1));
  backTrees(b, rnd, 16);
  b.sign = { text: pick(['GREENLOOP RECOVERY', 'METRO RESOURCE PARK', 'CIRCLE CITY ENERGY'], rnd), bg: '#2f4a3a', fg: '#b6f0a0' };
}
