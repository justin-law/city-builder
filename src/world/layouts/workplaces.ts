import type { Building } from '../buildings';
import { landfillDocks } from './civic';
import { dock, localSpace, OFFICE_NAMES, stallRows } from '../layoutParts';

// ---- offices, industry, and the first three utilities: power, water and the landfill

const POWER_NAMES = ['SPRAWL POWER & LIGHT', 'TRI-COUNTY ELECTRIC', 'VALLEY GENERATING CO.'];
const WATER_NAMES = ['REGIONAL WATER', 'CLEARWATER WORKS', 'MUNICIPAL WATER DISTRICT'];
const LANDFILL_NAMES = ['COUNTY LANDFILL', 'MOUNT TRASHMORE', 'REGIONAL WASTE AUTHORITY'];


/** Office parks: twin mid-rise glass blocks, a low sprawling campus round a lawn, or one big glass box. */
export function officeLayout(b: Building, rnd: () => number): void {
  const [name, bg, fg] = OFFICE_NAMES[(rnd() * OFFICE_NAMES.length) | 0];
  const style = (rnd() * 3) | 0;
  if (style === 0) {
    b.blocks.push({ u: -30, v: 92, w: 40, d: 34, h: 26, color: '#8fb4c9', roof: 'flat', windows: 'bands', glass: '#4f7fa8' });
    b.blocks.push({ u: 30, v: 92, w: 40, d: 34, h: 18, color: '#9fc3d6', roof: 'flat', windows: 'bands', glass: '#4f7fa8' });
  } else if (style === 1) {
    const c = ['#d9cdb5', '#c9b8a6', '#e3dccb'][(rnd() * 3) | 0];
    b.blocks.push({ u: 0, v: 104, w: 110, d: 16, h: 9, color: c, roof: 'flat' });
    b.blocks.push({ u: -47, v: 87, w: 16, d: 34, h: 9, color: c, roof: 'flat' });
    b.blocks.push({ u: 47, v: 87, w: 16, d: 34, h: 9, color: c, roof: 'flat' });
    b.blocks.push({ u: 0, v: 88, w: 70, d: 16, h: 0.06, color: '#5d9e3c', plain: true }); // courtyard lawn
    b.trees = [{ u: -20, v: 88, s: 1.1 }, { u: 0, v: 86, s: 1.2 }, { u: 20, v: 89, s: 1 }];
  } else {
    b.blocks.push({ u: 0, v: 92, w: 64, d: 40, h: 22, color: '#2e4a63', roof: 'flat', windows: 'curtain', glass: '#6fb3d9' });
    b.blocks.push({ u: 0, v: 92, w: 65, d: 41, h: 1.2, y0: 22, color: '#c8ccd2', plain: true });
  }
  stallRows(b, -62, 62, 8, 70);
  b.sign = { text: name, bg, fg };
}

const WAREHOUSE_WALLS = ['#cfd6dc', '#d9d4c7', '#c3cbd1', '#dcd8cf'], WAREHOUSE_TRIM = ['#2f6fb0', '#d9822b', '#3f8f6b', '#b8443a'];
const WAREHOUSE_NAMES: [string, string, string][] = [
  ['BOXWORKS LOGISTICS', '#2f4f8f', '#ffffff'], ['SAME-DAY DEPOT', '#d9822b', '#20242c'], ['FULFILLMENT HUB 7', '#20303c', '#ffd23f'], ['PALLET PALACE', '#3f8f6b', '#f4efe0'],
];
const FACTORY_NAMES: [string, string, string][] = [
  ['ACME WIDGETS', '#8e3a2f', '#f4efe0'], ['CONSOLIDATED SPROCKET', '#2e4a63', '#ffffff'], ['LONE STAR GASKET', '#20242c', '#ffd23f'], ['SPRAWLVILLE BOTTLING', '#1f6a5a', '#eafff6'],
];
const TRAILER = '#eef0f1';

/**
 * A distribution warehouse: one big shed with a row of loading docks facing a
 * truck yard, a small office on the corner and staff parking beside it.
 */
export function warehouseLayout(b: Building, rnd: () => number): void {
  const wall = WAREHOUSE_WALLS[(rnd() * WAREHOUSE_WALLS.length) | 0], trim = WAREHOUSE_TRIM[(rnd() * WAREHOUSE_TRIM.length) | 0];
  const [name, bg, fg] = WAREHOUSE_NAMES[(rnd() * WAREHOUSE_NAMES.length) | 0];
  b.blocks.push({ u: 6, v: 64, w: 92, d: 58, h: 10.5, color: wall, roof: 'flat' });
  b.blocks.push({ u: 6, v: 34.9, w: 92, d: 0.3, h: 1.2, y0: 8.6, color: trim, plain: true }); // colour band over the dock doors
  b.blocks.push({ u: -41, v: 29, w: 18, d: 10, h: 4.6, color: '#ece7dc', roof: 'flat', windows: 'bands' }); // office
  b.paved.push({ u: 16, v: 17.5, w: 72, d: 35 }); // truck yard
  // Docks along the front of the shed: the building's own trucks, bays for visiting ones, and a few parked trailers.
  for (let k = 0; k < 10; k++) {
    const u = -14 + k * 5.6;
    if (k < 3) dock(b, u, 27, 2);
    else if (k < 6) dock(b, u, 27, 1);
    else if (rnd() < 0.7) b.blocks.push({ u, v: 28.5, w: 2.6, d: 12, h: 2.9, y0: 1.1, color: TRAILER, plain: true });
  }
  stallRows(b, -53, -22, 3, 22);
  b.trees = [];
  for (let u = -b.w / 2 + 6; u < b.w / 2 - 4; u += 14) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
  b.sign = { text: name, bg, fg };
}

/**
 * A factory: a production hall under a saw-tooth roof, a front office, two
 * tall stacks and a tank farm out the back, docks for the trucks.
 */
export function factoryLayout(b: Building, rnd: () => number): void {
  const brick = ['#b86b4a', '#a8553f', '#c9a77c', '#9a6b52'][(rnd() * 4) | 0], roof = ['#8d9198', '#7a7f87', '#9aa0a6'][(rnd() * 3) | 0];
  const [name, bg, fg] = FACTORY_NAMES[(rnd() * FACTORY_NAMES.length) | 0];
  for (let k = 0; k < 4; k++) b.blocks.push({ u: 12, v: 42.5 + k * 13, w: 74, d: 13, h: 9, color: brick, roof: 'gable', rise: 3.2, roofColor: roof, windows: 'bands' });
  b.blocks.push({ u: -41, v: 36, w: 24, d: 14, h: 7.4, color: '#e3dccb', roof: 'flat' }); // offices
  for (const [u, h] of [[40, 30], [32, 25]]) {
    b.blocks.push({ u, v: 96, w: 3.2, d: 3.2, h, color: '#a8553f', plain: true });
    b.blocks.push({ u, v: 96, w: 3.5, d: 3.5, h: 2.2, y0: h - 4.5, color: '#efeae0', plain: true });
  }
  for (const [u, v, s, h] of [[-44, 62, 10, 12], [-44, 76, 10, 9], [-32, 69, 7, 14]]) b.blocks.push({ u, v, w: s, d: s, h, color: '#dfe3e6', plain: true }); // tanks
  b.blocks.push({ u: -40, v: 69, w: 26, d: 28, h: 0.07, color: '#b9b3a7', plain: true }); // tank farm pad
  b.paved.push({ u: 20, v: 18, w: 72, d: 36 });
  for (let k = 0; k < 7; k++) {
    const u = -8 + k * 5.6;
    if (k < 2) dock(b, u, 27.5, 2);
    else if (k < 5) dock(b, u, 27.5, 1);
    else if (rnd() < 0.7) b.blocks.push({ u, v: 29, w: 2.6, d: 12, h: 2.9, y0: 1.1, color: TRAILER, plain: true });
  }
  stallRows(b, -58, -22, 3, 24);
  b.trees = [];
  for (let u = -b.w / 2 + 6; u < b.w / 2 - 4; u += 14) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
  b.sign = { text: name, bg, fg };
}

/** A power station: turbine hall, two tall banded stacks, a switchyard out front. */
export function powerLayout(b: Building, rnd: () => number): void {
  const hall = ['#b9bec4', '#c9bfae', '#a9b4bd'][(rnd() * 3) | 0], band = ['#c8443a', '#2f6fa8', '#d9822b'][(rnd() * 3) | 0], power = POWER_NAMES[(rnd() * POWER_NAMES.length) | 0];
  b.blocks.push({ u: 8, v: 62, w: 62, d: 34, h: 18, color: hall, roof: 'flat', windows: 'bands', glass: '#5b6b7d' });
  b.blocks.push({ u: -36, v: 58, w: 22, d: 22, h: 9, color: '#cfd3d8', roof: 'flat', plain: true });
  for (const u of [22, 36]) {
    b.blocks.push({ u, v: 88, w: 4.6, d: 4.6, h: 46, color: '#d9d5cc', plain: true });
    for (const y of [34, 40]) b.blocks.push({ u, v: 88, w: 4.9, d: 4.9, h: 3, y0: y, color: band, plain: true });
  }
  b.blocks.push({ u: 14, v: 24, w: 54, d: 20, h: 0.07, color: '#9a968c', plain: true }); // switchyard gravel
  for (let k = 0; k < 6; k++) {
    const u = -8 + k * 9;
    b.blocks.push({ u, v: 24, w: 2.4, d: 2.4, h: 3.2, color: '#8d9198', plain: true });
    b.blocks.push({ u, v: 24, w: 0.4, d: 15, h: 0.4, y0: 6.2, color: '#5b626b', plain: true });
    b.blocks.push({ u, v: 24, w: 0.5, d: 0.5, h: 6.2, color: '#5b626b', plain: true });
  }
  stallRows(b, -52, -26, 3, 24);
  b.trees = [];
  for (let u = -b.w / 2 + 6; u < b.w / 2 - 4; u += 16) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
  b.sign = { text: power, bg: '#20303c', fg: '#ffd23f' };
}

/** A water works: settling basins, a pump house and a tank on legs. */
export function waterworksLayout(b: Building, rnd: () => number): void {
  for (const [u, v] of [[-22, 34], [4, 34], [-22, 60], [4, 60]]) {
    b.blocks.push({ u, v, w: 22, d: 22, h: 1.2, color: '#c9c3b6', plain: true });
    b.blocks.push({ u, v, w: 19.5, d: 19.5, h: 0.2, y0: 1.2, color: '#4fa9d6', plain: true });
  }
  const tile = ['#5b7f9a', '#8e4a3a', '#4f6f58'][(rnd() * 3) | 0], water = WATER_NAMES[(rnd() * WATER_NAMES.length) | 0];
  b.blocks.push({ u: 34, v: 36, w: 18, d: 14, h: 6.5, color: ['#e3dccb', '#d9c7a0', '#c9d3d8'][(rnd() * 3) | 0], roof: rnd() < 0.5 ? 'hip' : 'gable', rise: 2.2, roofColor: tile });
  for (const [du, dv] of [[-3, -3], [3, -3], [3, 3], [-3, 3]]) b.blocks.push({ u: 36 + du, v: 64 + dv, w: 0.7, d: 0.7, h: 16, color: '#9aa0a6', plain: true });
  b.blocks.push({ u: 36, v: 64, w: 11, d: 11, h: 6, y0: 16, color: '#dfe6ea', plain: true });
  b.blocks.push({ u: 36, v: 64, w: 11.3, d: 11.3, h: 1.2, y0: 18, color: '#4f93c4', plain: true });
  b.paved.push({ u: 34, v: 14, w: 20, d: 28 });
  for (const u of [28, 31, 34, 37, 40]) b.spaces.push(localSpace(b, u, 12, 1));
  b.trees = [];
  for (let u = -b.w / 2 + 6; u < b.w / 2 - 4; u += 14) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
  b.sign = { text: water, bg: '#2f6fa8', fg: '#ffffff' };
}

/** A landfill: terraces of capped rubbish, an open working face, a gatehouse and a weighbridge. */
export function landfillLayout(b: Building, rnd: () => number): void {
  const tiers: [number, number, number, string][] = [[96, 70, 3.5, '#8f9a6a'], [74, 52, 3.5, '#84905f'], [50, 34, 3.2, '#7d745f'], [26, 18, 2.4, '#6f6656']];
  let y = 0;
  for (const [w, d, h, color] of tiers) { b.blocks.push({ u: 4, v: 62, w, d, h, y0: y, color, plain: true }); y += h; }
  for (let k = 0; k < 14; k++) b.blocks.push({ u: 4 + (rnd() - 0.5) * 20, v: 62 + (rnd() - 0.5) * 12, w: 1.5 + rnd() * 2, d: 1.5 + rnd() * 2, h: 0.6 + rnd(), y0: y, color: ['#c8443a', '#e9ebec', '#3b6cb8', '#eebf3f', '#34373d'][(rnd() * 5) | 0], plain: true });
  b.blocks.push({ u: -44, v: 12, w: 9, d: 7, h: 3.4, color: '#e3dccb', roof: 'flat' });
  b.blocks.push({ u: -30, v: 10, w: 4, d: 14, h: 0.12, color: '#8d9198', plain: true }); // weighbridge
  b.paved.push({ u: -30, v: 13, w: 34, d: 26 });
  for (const u of [-44, -41, -38]) b.spaces.push(localSpace(b, u, 22, 1));
  landfillDocks(b);
  b.sign = { text: LANDFILL_NAMES[(rnd() * LANDFILL_NAMES.length) | 0], bg: '#5a5248', fg: '#f4efe0' };
}
