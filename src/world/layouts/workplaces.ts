import type { Building } from '../buildings';
import { landfillDocks } from './civic';
import { dock, localSpace, OFFICE_NAMES, stallRows } from '../layoutParts';
import { sizeOf } from '../sizes';
import { regionById, styleKey, worldRegion } from '../regions';
import { streetOffice } from './regionalWork';

// ---- offices, industry, and the first three utilities: power, water and the landfill

const POWER_NAMES = ['SPRAWL POWER & LIGHT', 'TRI-COUNTY ELECTRIC', 'VALLEY GENERATING CO.'];
const WATER_NAMES = ['REGIONAL WATER', 'CLEARWATER WORKS', 'MUNICIPAL WATER DISTRICT'];
const LANDFILL_NAMES = ['COUNTY LANDFILL', 'MOUNT TRASHMORE', 'REGIONAL WASTE AUTHORITY'];


/** Office parks: twin mid-rise glass blocks, a low sprawling campus round a lawn, or one big glass box. */
export function officeLayout(b: Building, rnd: () => number): void {
  if (styleKey(b) === 'streetOffice') { streetOffice(b, rnd, regionById(worldRegion().id)?.key); return; } // (layouts/regionalWork.ts)
  const [name, bg, fg] = OFFICE_NAMES[(rnd() * OFFICE_NAMES.length) | 0];
  const style = (rnd() * 3) | 0;
  if (sizeOf(b) !== 'medium') { officeSized(b, rnd, style); b.sign = { text: name, bg, fg }; return; }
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

/**
 * An office park at another size, in the same three looks, buildings at the back and parking in front. Small:
 * one glass block of five floors with a low annex, a low U round a lawn, or a smaller glass box. Large: three
 * glass mid-rises, a bigger campus round two lawns, or a glass tower on a two-storey podium.
 */
function officeSized(b: Building, rnd: () => number, style: number): void {
  const big = sizeOf(b) === 'large', W = b.w, D = b.d;
  let front: number; // where the buildings start: the car park runs up to here
  if (style === 0) {
    const bd = big ? 36 : 30, v = D - 4 - bd / 2;
    front = v - bd / 2;
    if (big) {
      const hs = [30, 22 + ((rnd() * 3) | 0) * 3.5, 18];
      if (rnd() < 0.5) hs.reverse();
      for (let k = 0; k < 3; k++) b.blocks.push({ u: (k - 1) * 56, v, w: k === 1 ? 44 : 48, d: bd, h: hs[k], color: k === 1 ? '#9fc3d6' : '#8fb4c9', roof: 'flat', windows: 'bands', glass: '#4f7fa8' });
    } else {
      b.blocks.push({ u: -14, v, w: 40, d: bd, h: 18.5, color: '#8fb4c9', roof: 'flat', windows: 'bands', glass: '#4f7fa8' });
      b.blocks.push({ u: 24, v: v + 6, w: 22, d: 18, h: 8, color: '#9fc3d6', roof: 'flat', windows: 'bands', glass: '#4f7fa8' }); // annex
    }
  } else if (style === 1) {
    const c = ['#d9cdb5', '#c9b8a6', '#e3dccb'][(rnd() * 3) | 0];
    if (big) { // two courtyards: a long back range, end wings and a middle wing
      b.blocks.push({ u: 0, v: D - 4 - 9, w: 160, d: 18, h: 9, color: c, roof: 'flat' });
      for (const u of [-71, 71]) b.blocks.push({ u, v: D - 22 - 25, w: 18, d: 50, h: 9, color: c, roof: 'flat' });
      b.blocks.push({ u: 0, v: D - 22 - 22, w: 18, d: 44, h: 9, color: c, roof: 'flat' });
      for (const u of [-35.5, 35.5]) b.blocks.push({ u, v: D - 22 - 21, w: 50, d: 38, h: 0.06, color: '#5d9e3c', plain: true }); // courtyard lawns
      b.trees = [{ u: -50, v: D - 40, s: 1.1 }, { u: -30, v: D - 46, s: 1.2 }, { u: -20, v: D - 34, s: 1 }, { u: 22, v: D - 44, s: 1.1 }, { u: 38, v: D - 36, s: 1 }, { u: 52, v: D - 48, s: 1.2 }];
      front = D - 72;
    } else { // one courtyard, open to the car park
      b.blocks.push({ u: 0, v: D - 4 - 7, w: 76, d: 14, h: 9, color: c, roof: 'flat' });
      for (const u of [-31, 31]) b.blocks.push({ u, v: D - 18 - 8, w: 14, d: 16, h: 9, color: c, roof: 'flat' });
      b.blocks.push({ u: 0, v: D - 18 - 7, w: 46, d: 12, h: 0.06, color: '#5d9e3c', plain: true }); // courtyard lawn
      b.trees = [{ u: -12, v: D - 25, s: 1.1 }, { u: 10, v: D - 24, s: 1 }];
      front = D - 34;
    }
  } else if (big) { // a glass tower on a podium
    const v = D - 4 - 24;
    b.blocks.push({ u: 0, v, w: 76, d: 48, h: 8, color: '#2e4a63', roof: 'flat', windows: 'curtain', glass: '#6fb3d9' });
    b.blocks.push({ u: 0, v: v + 2, w: 40, d: 32, h: 56, y0: 8, color: '#2e4a63', roof: 'flat', windows: 'curtain', glass: '#6fb3d9' });
    b.blocks.push({ u: 0, v: v + 2, w: 41, d: 33, h: 1.6, y0: 64, color: '#c8ccd2', plain: true });
    front = v - 24;
  } else { // a smaller glass box
    const v = D - 4 - 14;
    b.blocks.push({ u: 0, v, w: 44, d: 28, h: 18.5, color: '#2e4a63', roof: 'flat', windows: 'curtain', glass: '#6fb3d9' });
    b.blocks.push({ u: 0, v, w: 45, d: 29, h: 1.2, y0: 18.5, color: '#c8ccd2', plain: true });
    front = v - 14;
  }
  stallRows(b, -W / 2 + (big ? 4 : 3), W / 2 - (big ? 4 : 3), big ? 8 : 6, front - 4);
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
  if (sizeOf(b) !== 'medium') { warehouseSized(b, rnd, wall, trim); b.sign = { text: name, bg, fg }; return; }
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
 * A warehouse at another size: small, a local depot (a shed two-thirds as long, six dock doors, two trucks of its
 * own); large, a regional distribution centre (a shed half as long again and deeper, sixteen doors, five trucks,
 * a two-storey office and a bigger staff car park).
 */
function warehouseSized(b: Building, rnd: () => number, wall: string, trim: string): void {
  const big = sizeOf(b) === 'large';
  const sw = big ? 132 : 62, sd = big ? 80 : 39, sf = big ? 42 : 29, dv = sf - 8; // the shed, its front, and the dock line before it
  b.blocks.push({ u: 8, v: sf + sd / 2, w: sw, d: sd, h: big ? 12 : 9, color: wall, roof: 'flat' });
  b.blocks.push({ u: 8, v: sf - 0.1, w: sw, d: 0.3, h: 1.2, y0: big ? 10 : 7.2, color: trim, plain: true }); // colour band over the dock doors
  if (big) b.blocks.push({ u: -66, v: 34, w: 20, d: 14, h: 7.6, color: '#ece7dc', roof: 'flat', windows: 'bands' }); // office
  else b.blocks.push({ u: -32, v: 25, w: 14, d: 9, h: 4.6, color: '#ece7dc', roof: 'flat', windows: 'bands' });
  b.paved.push(big ? { u: 10, v: 21, w: 112, d: 42 } : { u: 12, v: 14, w: 52, d: 28 }); // truck yard
  const n = big ? 16 : 6, own = big ? 5 : 2, visiting = big ? 5 : 2, u0 = big ? -40 : -8;
  for (let k = 0; k < n; k++) {
    const u = u0 + k * 5.6;
    if (k < own) dock(b, u, dv, 2);
    else if (k < own + visiting) dock(b, u, dv, 1);
    else if (rnd() < 0.7) b.blocks.push({ u, v: dv + 1.5, w: 2.6, d: 12, h: 2.9, y0: 1.1, color: TRAILER, plain: true });
  }
  if (big) stallRows(b, -77, -47, 2, 26);
  else stallRows(b, -42.5, -24, 2, 18);
  b.trees = [];
  for (let u = -b.w / 2 + 6; u < b.w / 2 - 4; u += 14) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
}

/**
 * A factory: a production hall under a saw-tooth roof, a front office, two
 * tall stacks and a tank farm out the back, docks for the trucks.
 */
export function factoryLayout(b: Building, rnd: () => number): void {
  const brick = ['#b86b4a', '#a8553f', '#c9a77c', '#9a6b52'][(rnd() * 4) | 0], roof = ['#8d9198', '#7a7f87', '#9aa0a6'][(rnd() * 3) | 0];
  const [name, bg, fg] = FACTORY_NAMES[(rnd() * FACTORY_NAMES.length) | 0];
  if (sizeOf(b) !== 'medium') { factorySized(b, rnd, brick, roof); b.sign = { text: name, bg, fg }; return; }
  for (let k = 0; k < 4; k++) b.blocks.push({ u: 12, v: 42.5 + k * 13, w: 74, d: 13, h: 9, color: brick, roof: 'gable', rise: 3.2, roofColor: roof, windows: 'bands' });
  b.blocks.push({ u: -41, v: 36, w: 24, d: 14, h: 7.4, color: '#e3dccb', roof: 'flat' }); // offices
  for (const [u, h] of [[40, 30], [32, 25]]) stack(b, u, 96, h);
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

/** A banded factory stack: brick, with a pale band near the top. */
function stack(b: Building, u: number, v: number, h: number): void {
  b.blocks.push({ u, v, w: 3.2, d: 3.2, h, color: '#a8553f', plain: true });
  b.blocks.push({ u, v, w: 3.5, d: 3.5, h: 2.2, y0: h - 4.5, color: '#efeae0', plain: true });
}

/**
 * A factory at another size: small, a works of three shorter saw-tooth bays, one stack and a pair of tanks, five
 * docks; large, six long bays, a three-storey office block, three stacks, a bigger tank farm and ten docks.
 */
function factorySized(b: Building, rnd: () => number, brick: string, roof: string): void {
  const big = sizeOf(b) === 'large';
  const bays = big ? 6 : 3, bw = big ? 100 : 50, bdp = big ? 13 : 12, bu = big ? 16 : 10, bf = big ? 42 : 30; // saw-tooth bays and where they start
  for (let k = 0; k < bays; k++) b.blocks.push({ u: bu, v: bf + bdp / 2 + k * bdp, w: bw, d: bdp, h: 9, color: brick, roof: 'gable', rise: 3.2, roofColor: roof, windows: 'bands' });
  if (big) b.blocks.push({ u: -60, v: 40, w: 30, d: 16, h: 11, color: '#e3dccb', roof: 'flat' }); // offices
  else b.blocks.push({ u: -32, v: 30, w: 18, d: 12, h: 7.4, color: '#e3dccb', roof: 'flat' });
  const sv = bf + bays * bdp + (big ? 8 : 5); // stacks behind the bays
  for (const [u, h] of big ? [[60, 34], [50, 30], [40, 26]] : [[28, 26]]) stack(b, u, sv, h);
  const tanks = big ? [[-66, 68, 11, 13], [-66, 84, 11, 10], [-52, 76, 8, 15], [-54, 94, 8, 12]] : [[-34, 48, 8, 11], [-24, 52, 6, 13]];
  for (const [u, v, s, h] of tanks) b.blocks.push({ u, v, w: s, d: s, h, color: '#dfe3e6', plain: true }); // tanks
  if (big) b.blocks.push({ u: -60, v: 80, w: 30, d: 38, h: 0.07, color: '#b9b3a7', plain: true }); // tank farm pad
  else b.blocks.push({ u: -29, v: 50, w: 20, d: 14, h: 0.07, color: '#b9b3a7', plain: true });
  b.paved.push(big ? { u: 22, v: 21, w: 100, d: 42 } : { u: 12, v: 15, w: 50, d: 30 });
  const n = big ? 10 : 5, own = big ? 3 : 1, visiting = big ? 4 : 2, u0 = big ? -18 : -6, dv = bf - 8;
  for (let k = 0; k < n; k++) {
    const u = u0 + k * 5.6;
    if (k < own) dock(b, u, dv, 2);
    else if (k < own + visiting) dock(b, u, dv, 1);
    else if (rnd() < 0.7) b.blocks.push({ u, v: dv + 1.5, w: 2.6, d: 12, h: 2.9, y0: 1.1, color: TRAILER, plain: true });
  }
  if (big) stallRows(b, -82, -30, 2, 30);
  else stallRows(b, -45, -24, 2, 22);
  b.trees = [];
  for (let u = -b.w / 2 + 6; u < b.w / 2 - 4; u += 14) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
}

/** A power station: turbine hall, two tall banded stacks, a switchyard out front. */
export function powerLayout(b: Building, rnd: () => number): void {
  const hall = ['#b9bec4', '#c9bfae', '#a9b4bd'][(rnd() * 3) | 0], band = ['#c8443a', '#2f6fa8', '#d9822b'][(rnd() * 3) | 0], power = POWER_NAMES[(rnd() * POWER_NAMES.length) | 0];
  if (sizeOf(b) !== 'medium') { powerSized(b, rnd, hall, band); b.sign = { text: power, bg: '#20303c', fg: '#ffd23f' }; return; }
  b.blocks.push({ u: 8, v: 62, w: 62, d: 34, h: 18, color: hall, roof: 'flat', windows: 'bands', glass: '#5b6b7d' });
  b.blocks.push({ u: -36, v: 58, w: 22, d: 22, h: 9, color: '#cfd3d8', roof: 'flat', plain: true });
  for (const u of [22, 36]) chimney(b, u, 88, 46, band);
  switchyard(b, 14, 24, 54, 20, -8, 6, 15);
  stallRows(b, -52, -26, 3, 24);
  b.trees = [];
  for (let u = -b.w / 2 + 6; u < b.w / 2 - 4; u += 16) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
  b.sign = { text: power, bg: '#20303c', fg: '#ffd23f' };
}

/** A power station's stack: pale concrete with two coloured bands near the top. */
function chimney(b: Building, u: number, v: number, h: number, band: string): void {
  b.blocks.push({ u, v, w: 4.6, d: 4.6, h, color: '#d9d5cc', plain: true });
  for (const y of [h - 12, h - 6]) b.blocks.push({ u, v, w: 4.9, d: 4.9, h: 3, y0: y, color: band, plain: true });
}

/** A switchyard: a gravel pad (w x d, centred at u, v) with n gantries every 9 m from u0, their beams `beam` long. */
function switchyard(b: Building, u: number, v: number, w: number, d: number, u0: number, n: number, beam: number): void {
  b.blocks.push({ u, v, w, d, h: 0.07, color: '#9a968c', plain: true }); // switchyard gravel
  for (let k = 0; k < n; k++) {
    const gu = u0 + k * 9;
    b.blocks.push({ u: gu, v, w: 2.4, d: 2.4, h: 3.2, color: '#8d9198', plain: true });
    b.blocks.push({ u: gu, v, w: 0.4, d: beam, h: 0.4, y0: 6.2, color: '#5b626b', plain: true });
    b.blocks.push({ u: gu, v, w: 0.5, d: 0.5, h: 6.2, color: '#5b626b', plain: true });
  }
}

/** A cooling tower, as near as boxes get: a wide base, a waist, and a flared lip. */
function coolingTower(b: Building, u: number, v: number, s: number): void {
  b.blocks.push({ u, v, w: s, d: s, h: s * 0.6, color: '#cdc9c0', plain: true });
  b.blocks.push({ u, v, w: s * 0.8, d: s * 0.8, h: s * 0.4, y0: s * 0.6, color: '#d6d2c9', plain: true });
  b.blocks.push({ u, v, w: s * 0.88, d: s * 0.88, h: s * 0.3, y0: s, color: '#cdc9c0', plain: true });
}

/**
 * A power station at another size: small, one boiler hall with a single stack and a small switchyard; large,
 * a long hall of several units, three stacks, two cooling towers and a switchyard half as big again.
 */
function powerSized(b: Building, rnd: () => number, hall: string, band: string): void {
  const big = sizeOf(b) === 'large';
  if (big) {
    b.blocks.push({ u: 14, v: 70, w: 100, d: 36, h: 20, color: hall, roof: 'flat', windows: 'bands', glass: '#5b6b7d' });
    b.blocks.push({ u: -58, v: 64, w: 26, d: 26, h: 10, color: '#cfd3d8', roof: 'flat', plain: true });
    for (const u of [30, 44, 58]) chimney(b, u, 100, 52, band);
    for (const u of [-58, -26]) coolingTower(b, u, 116, 24);
    switchyard(b, 20, 26, 82, 26, -16, 9, 20);
    stallRows(b, -80, -34, 2, 30);
  } else {
    b.blocks.push({ u: 8, v: 47, w: 40, d: 26, h: 16, color: hall, roof: 'flat', windows: 'bands', glass: '#5b6b7d' });
    b.blocks.push({ u: -24, v: 44, w: 14, d: 14, h: 7, color: '#cfd3d8', roof: 'flat', plain: true });
    chimney(b, 20, 68, 38, band);
    switchyard(b, 10, 18, 36, 14, -3.5, 4, 11);
    stallRows(b, -43, -24, 2, 20);
  }
  b.trees = [];
  for (let u = -b.w / 2 + 6; u < b.w / 2 - 4; u += 16) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
}

/** A water works: settling basins, a pump house and a tank on legs. */
export function waterworksLayout(b: Building, rnd: () => number): void {
  if (sizeOf(b) !== 'medium') return waterworksSized(b, rnd);
  for (const [u, v] of [[-22, 34], [4, 34], [-22, 60], [4, 60]]) basin(b, u, v, 22);
  const tile = ['#5b7f9a', '#8e4a3a', '#4f6f58'][(rnd() * 3) | 0], water = WATER_NAMES[(rnd() * WATER_NAMES.length) | 0];
  b.blocks.push({ u: 34, v: 36, w: 18, d: 14, h: 6.5, color: ['#e3dccb', '#d9c7a0', '#c9d3d8'][(rnd() * 3) | 0], roof: rnd() < 0.5 ? 'hip' : 'gable', rise: 2.2, roofColor: tile });
  waterTower(b, 36, 64, 16, 11, 3);
  b.paved.push({ u: 34, v: 14, w: 20, d: 28 });
  for (const u of [28, 31, 34, 37, 40]) b.spaces.push(localSpace(b, u, 12, 1));
  b.trees = [];
  for (let u = -b.w / 2 + 6; u < b.w / 2 - 4; u += 14) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
  b.sign = { text: water, bg: '#2f6fa8', fg: '#ffffff' };
}

/** A settling basin: a concrete rim s across, water inside. */
function basin(b: Building, u: number, v: number, s: number): void {
  b.blocks.push({ u, v, w: s, d: s, h: 1.2, color: '#c9c3b6', plain: true });
  b.blocks.push({ u, v, w: s - 2.5, d: s - 2.5, h: 0.2, y0: 1.2, color: '#4fa9d6', plain: true });
}

/** A water tank s across on four legs (at ±leg) h tall, with a blue band. */
function waterTower(b: Building, u: number, v: number, h: number, s: number, leg: number): void {
  for (const [du, dv] of [[-leg, -leg], [leg, -leg], [leg, leg], [-leg, leg]]) b.blocks.push({ u: u + du, v: v + dv, w: 0.7, d: 0.7, h, color: '#9aa0a6', plain: true });
  b.blocks.push({ u, v, w: s, d: s, h: 6, y0: h, color: '#dfe6ea', plain: true });
  b.blocks.push({ u, v, w: s + 0.3, d: s + 0.3, h: 1.2, y0: h + 2, color: '#4f93c4', plain: true });
}

/**
 * A water works at another size: small, two basins, a little pump house and a short tank; large, six basins,
 * the pump house with a filter hall beside it, and a taller, bigger tank.
 */
function waterworksSized(b: Building, rnd: () => number): void {
  const big = sizeOf(b) === 'large';
  for (const [u, v] of big ? [[-48, 38], [-22, 38], [4, 38], [-48, 64], [-22, 64], [4, 64]] : [[-24, 30], [-4, 30]]) basin(b, u, v, big ? 22 : 18);
  const tile = ['#5b7f9a', '#8e4a3a', '#4f6f58'][(rnd() * 3) | 0], water = WATER_NAMES[(rnd() * WATER_NAMES.length) | 0];
  const wall = ['#e3dccb', '#d9c7a0', '#c9d3d8'][(rnd() * 3) | 0], roof = rnd() < 0.5 ? 'hip' : 'gable';
  const pu = big ? 46 : 24;
  b.blocks.push(big ? { u: pu, v: 36, w: 18, d: 14, h: 6.5, color: wall, roof, rise: 2.2, roofColor: tile } : { u: pu, v: 26, w: 14, d: 11, h: 5.5, color: wall, roof, rise: 1.8, roofColor: tile });
  if (big) b.blocks.push({ u: pu, v: 58, w: 18, d: 12, h: 7, color: wall, roof: 'flat', windows: 'bands' }); // filter hall
  if (big) waterTower(b, 50, 88, 18, 13, 3.6);
  else waterTower(b, 26, 46, 13, 8, 2.2);
  b.paved.push(big ? { u: pu, v: 14, w: 26, d: 26 } : { u: pu, v: 10, w: 16, d: 18 });
  for (let k = 0, n = big ? 7 : 3; k < n; k++) b.spaces.push(localSpace(b, pu + (k - (n - 1) / 2) * 3, big ? 12 : 9, 1));
  b.trees = [];
  for (let u = -b.w / 2 + 6; u < b.w / 2 - 4; u += 14) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
  b.sign = { text: water, bg: '#2f6fa8', fg: '#ffffff' };
}

/** A landfill: terraces of capped rubbish, an open working face, a gatehouse and a weighbridge. */
export function landfillLayout(b: Building, rnd: () => number): void {
  if (sizeOf(b) !== 'medium') return landfillSized(b, rnd);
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

/**
 * A landfill at another size: small, a lower mound of four terraces, one weighbridge and two garbage trucks;
 * large, a bigger mound of five, a leachate pond beside it, weighbridges in and out and five trucks.
 */
function landfillSized(b: Building, rnd: () => number): void {
  const big = sizeOf(b) === 'large';
  const tiers: [number, number, number, string][] = big
    ? [[124, 92, 3.5, '#8f9a6a'], [100, 72, 3.5, '#8a9564'], [76, 52, 3.5, '#84905f'], [52, 34, 3.2, '#7d745f'], [28, 18, 2.4, '#6f6656']]
    : [[70, 50, 3.2, '#8f9a6a'], [52, 36, 3.2, '#84905f'], [34, 22, 2.8, '#7d745f'], [16, 10, 2, '#6f6656']];
  const mu = big ? 12 : 4, mv = big ? 88 : 48, spread = big ? 1.4 : 0.7;
  let y = 0;
  for (const [w, d, h, color] of tiers) { b.blocks.push({ u: mu, v: mv, w, d, h, y0: y, color, plain: true }); y += h; }
  for (let k = 0; k < (big ? 20 : 8); k++) b.blocks.push({ u: mu + (rnd() - 0.5) * 20 * spread, v: mv + (rnd() - 0.5) * 12 * spread, w: 1.5 + rnd() * 2, d: 1.5 + rnd() * 2, h: 0.6 + rnd(), y0: y, color: ['#c8443a', '#e9ebec', '#3b6cb8', '#eebf3f', '#34373d'][(rnd() * 5) | 0], plain: true });
  if (big) {
    b.blocks.push({ u: -64, v: 92, w: 22, d: 34, h: 0.15, color: '#5f7a6a', plain: true }); // leachate pond
    b.blocks.push({ u: -60, v: 12, w: 10, d: 8, h: 3.4, color: '#e3dccb', roof: 'flat' });
    for (const u of [-48, -42]) b.blocks.push({ u, v: 13, w: 4, d: 16, h: 0.12, color: '#8d9198', plain: true }); // weighbridges, in and out
    b.paved.push({ u: -42, v: 18, w: 50, d: 36 });
    for (const u of [-62, -59, -56, -53, -50]) b.spaces.push(localSpace(b, u, 30, 1));
    for (const u of [-34, -30, -26, -22, -18]) dock(b, u, 26, 2);
  } else {
    b.blocks.push({ u: -37, v: 8, w: 8, d: 6, h: 3.2, color: '#e3dccb', roof: 'flat' });
    b.blocks.push({ u: -30, v: 9, w: 4, d: 12, h: 0.12, color: '#8d9198', plain: true }); // weighbridge
    b.paved.push({ u: -24, v: 11, w: 30, d: 22 });
    for (const u of [-38, -35]) b.spaces.push(localSpace(b, u, 18.5, 1));
    for (const u of [-22, -18]) dock(b, u, 15, 2);
  }
  b.sign = { text: LANDFILL_NAMES[(rnd() * LANDFILL_NAMES.length) | 0], bg: '#5a5248', fg: '#f4efe0' };
}
