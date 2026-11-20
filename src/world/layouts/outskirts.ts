import type { Building, BuildingKind } from '../buildings';
import { dock, HOUSE_COLORS, localSpace, parkCars, pick, REAL_ROOFS, ROOF_COLORS, stallRows, turbine, underground } from '../layoutParts';
import { keepsGlobal } from '../regions';
import { sizeOf, type SizeId } from '../sizes';

// ---- utilities beyond the first three, schools beyond the high school, and farms (see living.ts)
// Each reads its size (sizes.ts): the small one is the modest works or school, the large one more of it.

const SEWAGE_NAMES = ['WASTEWATER TREATMENT', 'CLEARWATER RECLAMATION', 'BACKSIDE CREEK WORKS', 'MUNICIPAL SANITATION'];

/** A settling tank: a concrete basin of brown water with the scraper bridge across it. */
function clarifier(b: Building, u: number, v: number): void {
  b.blocks.push({ u, v, w: 24, d: 24, h: 1.6, color: '#bdb6a8', plain: true });
  b.blocks.push({ u, v, w: 21.5, d: 21.5, h: 0.2, y0: 1.6, color: '#7d8a5c', plain: true });
  b.blocks.push({ u, v, w: 21.5, d: 0.5, h: 0.6, y0: 1.8, color: '#8d9198', plain: true }); // the scraper bridge
}

/** An aeration lane, w long. */
function aeration(b: Building, u: number, v: number, w: number): void {
  b.blocks.push({ u, v, w, d: 10, h: 1.2, color: '#c9c3b6', plain: true });
  b.blocks.push({ u, v, w: w - 2, d: 8, h: 0.2, y0: 1.2, color: '#8a7a52', plain: true });
}

/** A sludge digester: a squat silo with a domed cap. */
function digester(b: Building, u: number, v: number): void {
  b.blocks.push({ u, v, w: 7, d: 7, h: 9, color: '#c7ccd2', plain: true });
  b.blocks.push({ u, v, w: 5, d: 5, h: 3, y0: 9, color: '#c7ccd2', plain: true });
}

/**
 * A sewage works: settling tanks, aeration lanes, two digesters and an office. A small one is a village works
 * (one tank, two lanes, one digester, a hut); a large one has three tanks, five lanes, three digesters and a blower house.
 */
export function sewageLayout(b: Building, rnd: () => number): void {
  const z = sizeOf(b);
  if (z !== 'medium') {
    const big = z === 'large', L = -b.w / 2;
    for (let k = 0; k < (big ? 3 : 1); k++) clarifier(b, L + 16, 30 + k * 28);
    for (let k = 0; k < (big ? 5 : 2); k++) aeration(b, big ? -12 : 6, 26 + k * 12, big ? 30 : 24);
    for (const u of big ? [30, 38, 46] : [28]) digester(b, u, big ? 92 : 52);
    if (big) b.blocks.push({ u: -12, v: 94, w: 14, d: 8, h: 4.5, color: '#c9c3b6', roof: 'flat', plain: true }); // the blower house
    b.blocks.push({ u: big ? 36 : 22, v: big ? 17 : 14, w: big ? 22 : 12, d: big ? 12 : 8, h: big ? 6.8 : 4.2, color: pick(['#e3dccb', '#c9d3d8'], rnd), roof: 'flat' });
    b.paved.push({ u: big ? 36 : 22, v: 5, w: big ? 30 : 16, d: 8 });
    for (let k = 0; k < (big ? 7 : 3); k++) b.spaces.push(localSpace(b, (big ? 27 : 19) + k * 3, 5, 1));
    b.trees = [];
    for (let u = L + 6; u < b.w / 2 - 4; u += 12) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
    b.sign = { text: pick(SEWAGE_NAMES, rnd), bg: '#3d5a4a', fg: '#f4efe0' };
    return;
  }
  for (const [u, v] of [[-26, 30], [-26, 60]]) clarifier(b, u, v);
  for (let k = 0; k < 3; k++) aeration(b, 8, 26 + k * 12, 30);
  for (const u of [32, 40]) digester(b, u, 66);
  b.blocks.push({ u: 30, v: 14, w: 16, d: 10, h: 4.2, color: pick(['#e3dccb', '#c9d3d8'], rnd), roof: 'flat' });
  b.paved.push({ u: 30, v: 5, w: 22, d: 8 });
  for (const u of [24, 27, 30, 33]) b.spaces.push(localSpace(b, u, 5, 1));
  b.trees = [];
  for (let u = -b.w / 2 + 6; u < b.w / 2 - 4; u += 12) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
  b.sign = { text: pick(SEWAGE_NAMES, rnd), bg: '#3d5a4a', fg: '#f4efe0' };
}


/**
 * A wind farm: three turbines on a grass lot, a track to each, a small substation by the gate. A small farm has
 * two, staggered so their blades clear; a large one five, with a maintenance hut by the substation.
 */
export function windLayout(b: Building, rnd: () => number): void {
  const z = sizeOf(b), L = -b.w / 2;
  const spots = z === 'small' ? [[-12, 30], [12, 60]] : z === 'large' ? [[-40, 36], [0, 66], [40, 30], [-30, 104], [30, 112]] : [[-28, 36], [10, 70], [32, 30]];
  spots.forEach(([u, v], k) => {
    b.blocks.push({ u, v: v / 2, w: 3.2, d: v, h: 0.05, color: '#b9b2a4', plain: true });
    turbine(b, u, v, rnd() * 2 + k);
  });
  if (z === 'medium') {
    b.blocks.push({ u: -36, v: 10, w: 12, d: 9, h: 0.07, color: '#9a968c', plain: true });
    for (const du of [-3, 0, 3]) b.blocks.push({ u: -36 + du, v: 10, w: 1.6, d: 1.6, h: 2.6, color: '#8d9198', plain: true });
    b.spaces.push(localSpace(b, -22, 6, 1), localSpace(b, -19, 6, 1));
  } else {
    const big = z === 'large', su = L + (big ? 10 : 8), sv = big ? 14 : 10;
    b.blocks.push({ u: su, v: sv, w: 12, d: 9, h: 0.07, color: '#9a968c', plain: true });
    for (const du of [-3, 0, 3]) b.blocks.push({ u: su + du, v: sv, w: 1.6, d: 1.6, h: 2.6, color: '#8d9198', plain: true });
    if (big) {
      b.blocks.push({ u: L + 24, v: 14, w: 8, d: 6, h: 3, color: '#dcdcd4', roof: 'flat', plain: true }); // the maintenance hut
      for (let k = 0; k < 4; k++) b.spaces.push(localSpace(b, L + 6 + k * 3, 4, 1));
    } else b.spaces.push(localSpace(b, L + 19, 6, 1), localSpace(b, L + 22, 6, 1));
  }
  b.sign = { text: pick(['BREEZY ACRES WIND', 'TALL GRASS WIND FARM', 'NORTHWIND ENERGY'], rnd), bg: '#2f6fa8', fg: '#ffffff' };
}

/** One row of solar panels from u0 to u1 at depth v, on legs every 12 m from `legs`. */
function panelRow(b: Building, u0: number, u1: number, v: number, legs: number): void {
  b.blocks.push({ u: (u0 + u1) / 2, v, w: u1 - u0, d: 3.6, h: 0.18, y0: 1.5, color: '#1f3a5c', plain: true });
  b.blocks.push({ u: (u0 + u1) / 2, v: v - 1.9, w: u1 - u0, d: 0.2, h: 0.2, y0: 1.5, color: '#c8ccd2', plain: true }); // the frame's edge
  for (let u = legs; u < u1; u += 12) b.blocks.push({ u, v, w: 0.3, d: 0.3, h: 1.5, color: '#8d9198', plain: true });
}

/**
 * A solar farm: rows of dark panels on legs, an inverter shed, a fence. The rows fill the lot, so a small farm
 * just has fewer and shorter ones; a large one splits into two fields either side of a service track, each with its inverter.
 */
export function solarLayout(b: Building, rnd: () => number): void {
  const rows = Math.floor((b.d - 22) / 7);
  if (sizeOf(b) === 'large') {
    for (let k = 0; k < rows; k++) {
      panelRow(b, -b.w / 2 + 19, 2, 20 + k * 7, -b.w / 2 + 16);
      panelRow(b, 10, b.w / 2 - 7, 20 + k * 7, 16);
    }
    b.blocks.push({ u: 6, v: b.d / 2 + 4, w: 4, d: b.d - 16, h: 0.05, color: '#b9b2a4', plain: true }); // the service track
    b.blocks.push({ u: 6, v: b.d - 8, w: 8, d: 6, h: 2.4, color: '#dcdcd4', roof: 'flat', plain: true }); // the second inverter, at its end
  } else for (let k = 0; k < rows; k++) {
    const v = 20 + k * 7;
    b.blocks.push({ u: 6, v, w: b.w - 26, d: 3.6, h: 0.18, y0: 1.5, color: '#1f3a5c', plain: true });
    b.blocks.push({ u: 6, v: v - 1.9, w: b.w - 26, d: 0.2, h: 0.2, y0: 1.5, color: '#c8ccd2', plain: true }); // the frame's edge
    for (let u = -b.w / 2 + 16; u < b.w / 2 - 6; u += 12) b.blocks.push({ u, v, w: 0.3, d: 0.3, h: 1.5, color: '#8d9198', plain: true });
  }
  b.blocks.push({ u: -b.w / 2 + 8, v: 10, w: 8, d: 6, h: 2.4, color: '#dcdcd4', roof: 'flat', plain: true }); // the inverter shed (low, so the picture in the menu shows the panels)
  for (const s of [-1, 1]) b.blocks.push({ u: s * (b.w / 2 - 1), v: b.d / 2, w: 0.15, d: b.d - 4, h: 2, color: '#9aa0a6', plain: true });
  b.spaces.push(localSpace(b, -b.w / 2 + 8, 3, 1));
  b.sign = { text: pick(['SUNNY SIDE SOLAR', 'BRIGHT ACRES SOLAR', 'HIGH NOON POWER'], rnd), bg: '#f2b134', fg: '#20242c' };
}

/** A switchyard of n transformer towers on gravel, centred at (u, v), d deep. */
function switchyard(b: Building, u: number, v: number, n: number, d: number): void {
  b.blocks.push({ u, v, w: n * 7 - 1, d, h: 0.07, color: '#9a968c', plain: true });
  for (let k = 0; k < n; k++) {
    const tu = u - (n - 1) * 3.5 + k * 7;
    b.blocks.push({ u: tu, v, w: 2.2, d: 2.2, h: 3, color: '#8d9198', plain: true });
    b.blocks.push({ u: tu, v, w: 0.4, d: d - 4, h: 0.4, y0: 6, color: '#5b626b', plain: true });
    b.blocks.push({ u: tu, v, w: 0.5, d: 0.5, h: 6, color: '#5b626b', plain: true });
  }
}

/**
 * A hydro station: a concrete dam along the back of the lot, holding back the river, a powerhouse and a switchyard.
 * A small one is a low weir with three gates and a one-turbine powerhouse; a large one a high dam with seven gates.
 */
export function hydroLayout(b: Building, rnd: () => number): void {
  const z = sizeOf(b);
  if (z !== 'medium') {
    const big = z === 'large', dd = big ? 14 : 9, dh = big ? 20 : 12, g = big ? 3 : 1;
    b.blocks.push({ u: 0, v: b.d - dd / 2, w: b.w, d: dd, h: dh, color: '#c9c5bb', roof: 'flat', plain: true });
    for (let k = -g; k <= g; k++) b.blocks.push({ u: k * (big ? 15 : 14), v: b.d - dd - 0.2, w: 8, d: 0.3, h: dh - 4, color: '#b4afa4', plain: true }); // the gates
    b.blocks.push({ u: 0, v: b.d - dd - 5, w: big ? 70 : 30, d: big ? 10 : 8, h: 0.2, color: '#5fb1dc', plain: true }); // the tailrace
    b.blocks.push({ u: big ? -30 : -22, v: big ? 30 : 16, w: big ? 40 : 18, d: big ? 18 : 12, h: big ? 11 : 7, color: pick(['#e3dccb', '#c9bfae'], rnd), roof: 'gable', rise: big ? 3 : 2, roofColor: '#4a4f58' });
    switchyard(b, big ? 30 : 14, big ? 22 : 14, big ? 6 : 3, big ? 18 : 12);
    b.paved.push({ u: big ? -30 : -22, v: big ? 10 : 5, w: big ? 30 : 16, d: big ? 14 : 8 });
    for (let k = 0; k < (big ? 5 : 2); k++) b.spaces.push(localSpace(b, (big ? -40 : -26) + k * 3, big ? 8 : 5, 1));
    b.sign = { text: pick(['FALLS HYDRO', 'RIVER BEND POWER', 'TAILWATER HYDRO'], rnd), bg: '#20303c', fg: '#7fd3ff' };
    return;
  }
  b.blocks.push({ u: 0, v: b.d - 6, w: b.w, d: 12, h: 16, color: '#c9c5bb', roof: 'flat', plain: true });
  for (let k = -2; k <= 2; k++) b.blocks.push({ u: k * 14, v: b.d - 12.2, w: 8, d: 0.3, h: 12, color: '#b4afa4', plain: true }); // the gates
  b.blocks.push({ u: 0, v: b.d - 17, w: 46, d: 10, h: 0.2, color: '#5fb1dc', plain: true }); // the tailrace
  b.blocks.push({ u: -24, v: 26, w: 26, d: 16, h: 9, color: pick(['#e3dccb', '#c9bfae'], rnd), roof: 'gable', rise: 2.4, roofColor: '#4a4f58' });
  b.blocks.push({ u: 18, v: 18, w: 28, d: 16, h: 0.07, color: '#9a968c', plain: true });
  for (let k = 0; k < 4; k++) {
    b.blocks.push({ u: 8 + k * 7, v: 18, w: 2.2, d: 2.2, h: 3, color: '#8d9198', plain: true });
    b.blocks.push({ u: 8 + k * 7, v: 18, w: 0.4, d: 12, h: 0.4, y0: 6, color: '#5b626b', plain: true });
    b.blocks.push({ u: 8 + k * 7, v: 18, w: 0.5, d: 0.5, h: 6, color: '#5b626b', plain: true });
  }
  b.paved.push({ u: -24, v: 8, w: 22, d: 14 });
  for (const u of [-32, -29, -26]) b.spaces.push(localSpace(b, u, 6, 1));
  b.sign = { text: pick(['FALLS HYDRO', 'RIVER BEND POWER', 'TAILWATER HYDRO'], rnd), bg: '#20303c', fg: '#7fd3ff' };
}

const BALES = ['#4f8fd0', '#e9ebec', '#c8443a', '#eebf3f', '#8d9198', '#b88a5a'], SKIPS = ['#2e8b57', '#1f6fb2', '#f2b134', '#c0392b'];

/**
 * A recycling centre: a big shed, bales of paper, plastic and metal, and skips for each. A small one is a depot
 * with a modest shed and three skips; a large one adds a baling hall beside the sorting shed.
 */
export function recyclingLayout(b: Building, rnd: () => number): void {
  const z = sizeOf(b);
  if (z !== 'medium') {
    const big = z === 'large', color = pick(['#2e7d4f', '#3f6f9f', '#7a8b5a'], rnd);
    b.blocks.push({ u: big ? 20 : 10, v: big ? 58 : 34, w: big ? 70 : 36, d: big ? 40 : 24, h: big ? 12 : 9, color, roof: 'gable', rise: big ? 3 : 2, roofColor: '#c8ccd2', plain: true });
    if (big) b.blocks.push({ u: -40, v: 74, w: 36, d: 22, h: 8, color, roof: 'gable', rise: 2, roofColor: '#c8ccd2', plain: true }); // the baling hall
    const cols = big ? 8 : 4, u0 = big ? -56 : -30, v0 = big ? 36 : 22;
    for (let k = 0; k < cols * 3; k++) b.blocks.push({ u: u0 + (k % cols) * 3, v: v0 + Math.floor(k / cols) * 3, w: 2.4, d: 2.4, h: 1.6 + (k % 3) * 0.8, color: pick(BALES, rnd), plain: true });
    for (let k = 0; k < (big ? 6 : 3); k++) b.blocks.push({ u: (big ? -55 : -30) + k * 6, v: big ? 52 : 44, w: 5, d: 9, h: 2.2, color: SKIPS[k % 4], plain: true });
    b.paved.push({ u: 0, v: big ? 16 : 10, w: b.w - 6, d: big ? 28 : 16 });
    for (let k = 0; k < (big ? 8 : 3); k++) b.spaces.push(localSpace(b, (big ? -50 : -28) + k * 3, big ? 8 : 6, 1));
    b.sign = { text: pick(['RE-CYCLE-O-RAMA', 'SECOND LIFE MATERIALS', 'ROUND AGAIN RECYCLING'], rnd), bg: '#2e8b57', fg: '#ffffff' };
    return;
  }
  b.blocks.push({ u: 10, v: 46, w: 54, d: 34, h: 11, color: pick(['#2e7d4f', '#3f6f9f', '#7a8b5a'], rnd), roof: 'gable', rise: 2.5, roofColor: '#c8ccd2', plain: true });
  for (let k = 0; k < 18; k++) b.blocks.push({ u: -38 + (k % 6) * 3, v: 30 + Math.floor(k / 6) * 3, w: 2.4, d: 2.4, h: 1.6 + (k % 3) * 0.8, color: pick(BALES, rnd), plain: true });
  for (let k = 0; k < 4; k++) b.blocks.push({ u: -36 + k * 6, v: 56, w: 5, d: 9, h: 2.2, color: SKIPS[k], plain: true });
  b.paved.push({ u: 0, v: 14, w: b.w - 6, d: 24 });
  for (const u of [-30, -27, -24, -21]) b.spaces.push(localSpace(b, u, 8, 1));
  b.sign = { text: pick(['RE-CYCLE-O-RAMA', 'SECOND LIFE MATERIALS', 'ROUND AGAIN RECYCLING'], rnd), bg: '#2e8b57', fg: '#ffffff' };
}

/** A tall stack at (u, v) with its red band near the top. */
function stack(b: Building, u: number, v: number, w: number, h: number): void {
  b.blocks.push({ u, v, w, d: w, h, color: '#d9d5cc', plain: true });
  b.blocks.push({ u, v, w: w + 0.3, d: w + 0.3, h: 3, y0: h - 10, color: '#c8443a', plain: true });
}

/**
 * A waste-to-energy plant: a tipping hall, a tall boiler house and one tall stack. Burns rubbish, makes a little power,
 * and smoke. A small one has one short line; a large one a long tipping hall feeding two boiler lines, each with its stack.
 */
export function incineratorLayout(b: Building, rnd: () => number): void {
  const z = sizeOf(b);
  if (z !== 'medium') {
    const big = z === 'large';
    b.blocks.push({ u: big ? -26 : -14, v: big ? 50 : 34, w: big ? 60 : 28, d: big ? 36 : 22, h: big ? 16 : 11, color: pick(['#b9bec4', '#c9bfae', '#9fb3c4'], rnd), roof: 'flat', windows: 'bands', glass: '#5b6b7d' });
    for (const u of big ? [22, 50] : [12]) {
      b.blocks.push({ u, v: big ? 58 : 42, w: big ? 26 : 18, d: big ? 26 : 18, h: big ? 30 : 24, color: '#d9d5cc', roof: 'flat', plain: true });
      stack(b, big ? u : 27, big ? 90 : 58, big ? 5 : 4, big ? 80 : 56);
    }
    b.blocks.push({ u: big ? -26 : -14, v: big ? 31.9 : 22.9, w: big ? 44 : 18, d: 0.4, h: big ? 7 : 5, color: '#5b626b', plain: true }); // the tipping bays' doors
    b.paved.push({ u: big ? -26 : -14, v: big ? 15 : 11, w: big ? 56 : 28, d: big ? 28 : 20 });
    for (let k = 0; k < (big ? 5 : 2); k++) b.spaces.push(localSpace(b, (big ? 24 : 14) + k * 3, 8, 1));
    b.sign = { text: pick(['BURNMORE ENERGY', 'ASHGROVE POWER', 'FURNACE HILL'], rnd), bg: '#4a4e5c', fg: '#ffb347' };
    return;
  }
  b.blocks.push({ u: -16, v: 40, w: 40, d: 30, h: 14, color: pick(['#b9bec4', '#c9bfae', '#9fb3c4'], rnd), roof: 'flat', windows: 'bands', glass: '#5b6b7d' });
  b.blocks.push({ u: 18, v: 50, w: 26, d: 26, h: 30, color: '#d9d5cc', roof: 'flat', plain: true });
  b.blocks.push({ u: 36, v: 74, w: 5, d: 5, h: 72, color: '#d9d5cc', plain: true });
  b.blocks.push({ u: 36, v: 74, w: 5.3, d: 5.3, h: 3, y0: 62, color: '#c8443a', plain: true });
  b.blocks.push({ u: -16, v: 24.9, w: 26, d: 0.4, h: 6, color: '#5b626b', plain: true }); // the tipping bays' doors
  b.paved.push({ u: -16, v: 12, w: 40, d: 22 });
  for (const u of [24, 27, 30]) b.spaces.push(localSpace(b, u, 8, 1));
  b.sign = { text: pick(['BURNMORE ENERGY', 'ASHGROVE POWER', 'FURNACE HILL'], rnd), bg: '#4a4e5c', fg: '#ffb347' };
}

/** A windowless data hall w wide and d deep centred at (u, v), a coloured band along its front and rows of chillers on the roof. */
function dataHall(b: Building, u: number, v: number, w: number, d: number, shell: string, trim: string): void {
  b.blocks.push({ u, v, w, d, h: 11, color: shell, roof: 'flat', plain: true });
  b.blocks.push({ u, v: v - d / 2 - 0.2, w: w - 2, d: 0.4, h: 0.9, y0: 8.6, color: trim, plain: true }); // a coloured band along the front
  // Chillers on the roof, in rows, each a box with a dark fan on top.
  for (let cu = u - w / 2 + 4; cu <= u + w / 2 - 4; cu += 6) for (let cv = v - d / 2 + 7; cv <= v + d / 2 - 6; cv += 7) {
    b.blocks.push({ u: cu, v: cv, w: 4.4, d: 4.4, h: 1.8, y0: 11, color: '#c9ccd0', plain: true });
    b.blocks.push({ u: cu, v: cv, w: 2.6, d: 2.6, h: 0.25, y0: 12.8, color: '#3d4048', plain: true });
  }
}

/** A cooling tower (render/life.ts finds them by this size, 12 wide and 13 tall, to steam them). */
function coolingTower(b: Building, u: number, v: number): void {
  b.blocks.push({ u, v, w: 12, d: 12, h: 13, color: '#cfd4d6', plain: true });
  b.blocks.push({ u, v, w: 12.6, d: 12.6, h: 1.2, y0: 13, color: '#9aa0a6', plain: true });
  b.blocks.push({ u, v, w: 7, d: 7, h: 0.3, y0: 14.2, color: '#3d4048', plain: true });
}

/**
 * A data center: two long windowless halls with banks of chillers on the roof, a glass entrance block, cooling
 * towers out the back, a row of backup generators and a substation. It draws a great deal of power and water,
 * and the warm water it lets out turns nearby rivers and lakes murky (see render/murkMesh.ts).
 * A small one is a single hall with two towers; a large campus has three deeper halls and five towers.
 */
export function datacenterLayout(b: Building, rnd: () => number): void {
  const shell = pick(['#e4e6e8', '#d9dcdf', '#e8e4dc'], rnd), trim = pick(['#2f6fa8', '#3a8f9a', '#5b6b7d'], rnd);
  const z = sizeOf(b);
  if (z !== 'medium') {
    const big = z === 'large', L = -b.w / 2;
    for (const [u, w] of big ? [[-44, 50], [10, 50], [57, 34]] : [[8, 52]]) dataHall(b, u, big ? 70 : 42, w, big ? 44 : 30, shell, trim);
    b.blocks.push({ u: big ? -50 : -31, v: big ? 34 : 20, w: big ? 26 : 18, d: big ? 14 : 10, h: 7, color: '#8fa7b8', roof: 'flat', windows: 'curtain', glass: '#3d5a73' }); // the entrance
    for (let k = 0; k < (big ? 5 : 2); k++) coolingTower(b, (big ? -64 : -30) + k * (big ? 18 : 16), big ? 114 : 66);
    for (let k = 0; k < (big ? 6 : 4); k++) b.blocks.push({ u: big ? 79 : 40, v: (big ? 52 : 30) + k * 7.5, w: 4, d: 6, h: 3, color: '#5b626b', plain: true });
    const su = big ? 48 : 22, sv = big ? 114 : 66;
    b.blocks.push({ u: su, v: sv, w: big ? 40 : 20, d: big ? 24 : 14, h: 0.07, color: '#9a968c', plain: true });
    for (const du of big ? [-12, -4, 4, 12] : [-5, 5]) for (const dv of big ? [-4, 4] : [-3, 3]) b.blocks.push({ u: su + du, v: sv + dv, w: 3, d: 2.4, h: 2.8, color: '#8d9198', plain: true });
    const n = b.spaces.length;
    stallRows(b, big ? -12 : -16, big ? 72 : 34, 3, 22);
    parkCars(b, rnd, n, 0.35);
    b.trees = [];
    for (let u = L + 5; u < (big ? -36 : -24); u += 11) b.trees.push({ u, v: 8, s: 0.9 + rnd() * 0.3 });
    b.sign = { text: pick(['NIMBUS CLOUD', 'DATAVAULT', 'CIRRUS COMPUTE', 'MEGAHASH'], rnd), bg: '#1e2a38', fg: '#7fd6ff' };
    return;
  }
  const halls: [number, number][] = [[-24, 52], [30, 40]]; // (u, width) of each hall
  for (const [u, w] of halls) dataHall(b, u, 56, w, 38, shell, trim);
  b.blocks.push({ u: -38, v: 25, w: 22, d: 12, h: 7, color: '#8fa7b8', roof: 'flat', windows: 'curtain', glass: '#3d5a73' }); // the entrance
  // Cooling towers out the back, steaming (see render/life.ts).
  for (const u of [-30, -12, 6]) coolingTower(b, u, 88);
  // Backup generators along the side, and a substation of transformers on gravel.
  for (let v = 42; v <= 72; v += 7.5) b.blocks.push({ u: 56, v, w: 4, d: 6, h: 3, color: '#5b626b', plain: true });
  b.blocks.push({ u: 38, v: 88, w: 30, d: 20, h: 0.07, color: '#9a968c', plain: true });
  for (const [u, v] of [[30, 84], [38, 84], [46, 84], [30, 92], [38, 92], [46, 92]]) b.blocks.push({ u, v, w: 3, d: 2.4, h: 2.8, color: '#8d9198', plain: true });
  const n = b.spaces.length;
  stallRows(b, -8, 50, 3, 22);
  parkCars(b, rnd, n, 0.35);
  b.trees = [];
  for (let u = -b.w / 2 + 5; u < -28; u += 11) b.trees.push({ u, v: 8, s: 0.9 + rnd() * 0.3 });
  b.sign = { text: pick(['NIMBUS CLOUD', 'DATAVAULT', 'CIRRUS COMPUTE', 'MEGAHASH'], rnd), bg: '#1e2a38', fg: '#7fd6ff' };
}

/** Shipping-container colours. */
const CONTAINERS = ['#c8443a', '#2f63b8', '#2f8a5b', '#e3a02c', '#8a5aa8', '#e9ebec', '#1fa3a3', '#b86b4a', '#5b626b'];

/** A headframe over a mine shaft at (u, v): two legs, the cross head and its wheel. */
function headframe(b: Building, u: number, v: number): void {
  for (const du of [-2.5, 2.5]) b.blocks.push({ u: u + du, v, w: 1, d: 1, h: 24, color: '#7a2f22', plain: true });
  b.blocks.push({ u, v, w: 7, d: 2, h: 2, y0: 24, color: '#7a2f22', plain: true });
  b.blocks.push({ u, v, w: 0.6, d: 5, h: 5, y0: 25, color: '#3d4048', plain: true });
}

/** A spoil heap at (u, v), s across and h high. */
function spoil(b: Building, rnd: () => number, u: number, v: number, s: number, h: number): void {
  b.blocks.push({ u, v, w: s, d: s * 0.8, h, color: pick(['#a8957a', '#9c8a70', '#b3a184'], rnd), roof: 'hip', rise: h * 0.6, roofColor: '#a8957a', plain: true });
}

/**
 * A mine: an open pit stepping down in terraces, spoil heaps behind it, a headframe over the shaft, a crusher
 * shed and ore bins with a conveyor between them, and a truck yard out front. It digs ore for the factories.
 * A small one is a quarry with a shallow pit, one bin and a couple of trucks; a large one a deep pit, two shafts and three bins.
 */
export function mineLayout(b: Building, rnd: () => number): void {
  const z = sizeOf(b);
  if (z !== 'medium') {
    const big = z === 'large';
    const pit = big ? [[100, 82], [84, 68], [68, 54], [52, 40], [36, 26], [20, 12]] : [[52, 44], [40, 32], [26, 20], [12, 8]];
    const tones = ['#a89a84', '#9a8a74', '#86776a', '#71655a', '#5c534b', '#463f39'].slice(big ? 0 : 2);
    pit.forEach(([w, d], k) => b.blocks.push({ u: big ? 34 : 22, v: big ? 100 : 56, w, d, h: 0.1 + k * 0.03, color: tones[k], plain: true }));
    for (const [u, v, s, h] of big ? [[-60, 134, 20, 10], [-36, 146, 16, 7], [66, 150, 18, 8]] : [[-36, 78, 14, 7], [-20, 84, 10, 5]]) spoil(b, rnd, u, v, s, h);
    for (const u of big ? [-62, -38] : [-32]) {
      headframe(b, u, big ? 92 : 48);
      b.blocks.push({ u, v: big ? 98 : 54, w: big ? 12 : 10, d: big ? 8 : 6, h: big ? 6 : 5, color: '#c9bfae', roof: 'gable', rise: 2, roofColor: '#5b5d63' }); // winding house
    }
    b.blocks.push({ u: big ? -46 : -28, v: big ? 58 : 30, w: big ? 44 : 22, d: big ? 22 : 12, h: big ? 12 : 9, color: pick(['#b9bec4', '#c9bfae'], rnd), roof: 'gable', rise: big ? 3 : 2.5, roofColor: '#7a7f87', windows: 'bands' }); // crusher
    for (const u of big ? [-16, -6, 4] : [-9]) b.blocks.push({ u, v: big ? 52 : 32, w: big ? 7 : 6, d: big ? 7 : 6, h: big ? 13 : 11, color: '#8d9198', plain: true }); // ore bins
    b.blocks.push({ u: big ? -21.75 : -14.5, v: big ? 52 : 32, w: big ? 4.5 : 5, d: 1.4, h: 1, y0: big ? 9 : 8, color: '#5b626b', plain: true }); // conveyor
    b.paved.push({ u: big ? 24 : 10, v: big ? 22 : 12, w: big ? 96 : 52, d: big ? 40 : 20 });
    for (let k = 0; k < (big ? 9 : 4); k++) dock(b, (big ? -8 : -2) + k * 5.6, big ? 34 : 19, k < (big ? 3 : 1) ? 2 : 1);
    if (big) stallRows(b, -85, -28, 3, 22); else stallRows(b, -46, -20, 3, 20);
    b.sign = { text: pick(['DEEP SEAM MINING', 'IRONRIDGE', 'RED HILL ORE CO.', 'BEDROCK MINERALS'], rnd), bg: '#3d342c', fg: '#f2b134' };
    return;
  }
  const pit: [number, number, string][] = [[78, 64, '#9a8a74'], [62, 50, '#86776a'], [46, 36, '#71655a'], [30, 22, '#5c534b'], [14, 10, '#463f39']];
  pit.forEach(([w, d, color], k) => b.blocks.push({ u: 22, v: 72, w, d, h: 0.1 + k * 0.03, color, plain: true }));
  for (const [u, v, s, h] of [[-46, 100, 18, 9], [-28, 108, 14, 6], [52, 108, 16, 7]]) spoil(b, rnd, u, v, s, h);
  headframe(b, -40, 66);
  b.blocks.push({ u: -40, v: 72, w: 12, d: 8, h: 6, color: '#c9bfae', roof: 'gable', rise: 2, roofColor: '#5b5d63' }); // winding house
  b.blocks.push({ u: -36, v: 40, w: 30, d: 16, h: 10, color: pick(['#b9bec4', '#c9bfae'], rnd), roof: 'gable', rise: 3, roofColor: '#7a7f87', windows: 'bands' }); // crusher
  for (const u of [-8, 2]) b.blocks.push({ u, v: 42, w: 7, d: 7, h: 13, color: '#8d9198', plain: true }); // ore bins
  b.blocks.push({ u: -20, v: 42, w: 18, d: 1.4, h: 1, y0: 9, color: '#5b626b', plain: true }); // conveyor
  b.paved.push({ u: 12, v: 17, w: 64, d: 32 });
  for (let k = 0; k < 6; k++) dock(b, -4 + k * 5.6, 27, k < 2 ? 2 : 1);
  stallRows(b, -62, -24, 3, 22);
  b.sign = { text: pick(['DEEP SEAM MINING', 'IRONRIDGE', 'RED HILL ORE CO.', 'BEDROCK MINERALS'], rnd), bg: '#3d342c', fg: '#f2b134' };
}

/**
 * A logging camp and sawmill: log piles waiting to be cut, a long mill shed, stacks of sawn timber, a log loader,
 * and a stand of trees left behind it. It sends timber to the factories. A small one is a camp with a short mill;
 * a large one a long mill and a planing mill behind it, with more piles, stacks and trucks.
 */
export function forestryLayout(b: Building, rnd: () => number): void {
  const bark = ['#7a4e2d', '#8a5a36', '#6b4428'], sawn = ['#d9b98a', '#e3c79a', '#cfae7c'];
  const z = sizeOf(b);
  if (z !== 'medium') {
    const big = z === 'large', piles = big ? 6 : 3, rows = big ? 3 : 2, mv = big ? 66 : 42, lu = big ? -34 : -24, lv = big ? 86 : 56;
    for (let k = 0; k < piles; k++) for (let j = 0; j < rows; j++) b.blocks.push({ u: (big ? -74 : -38) + k * 9, v: (big ? 60 : 38) + j * 5.5, w: 8, d: 4.6, h: 1.4 + rnd() * 1.4, color: pick(bark, rnd), plain: true }); // log piles
    const wall = pick(['#a8553f', '#8a6b4a', '#6f7a5a'], rnd);
    b.blocks.push({ u: big ? 26 : 16, v: mv, w: big ? 68 : 36, d: big ? 22 : 16, h: big ? 9 : 7, color: wall, roof: 'gable', rise: big ? 3 : 2.5, roofColor: '#5b5d63' }); // the mill
    if (big) b.blocks.push({ u: 58, v: 100, w: 36, d: 18, h: 7, color: wall, roof: 'gable', rise: 2.5, roofColor: '#5b5d63' }); // the planing mill
    b.blocks.push({ u: big ? -10 : -4, v: mv, w: 4, d: 1.2, h: 1, y0: big ? 4.5 : 3.5, color: '#5b626b', plain: true }); // log deck into the mill
    for (let k = 0; k < (big ? 5 : 3); k++) b.blocks.push({ u: (big ? -6 : 4) + k * 9, v: big ? 100 : 60, w: 7.5, d: 6, h: 1.6 + (k % 3) * 0.7, color: pick(sawn, rnd), plain: true }); // sawn timber
    b.blocks.push({ u: lu, v: lv, w: 3, d: 3, h: 9, color: '#e3a02c', plain: true }); // the log loader
    b.blocks.push({ u: lu, v: lv - 5, w: 1.2, d: 10, h: 1.2, y0: 8, color: '#e3a02c', plain: true });
    b.paved.push({ u: big ? 14 : 8, v: big ? 22 : 14, w: big ? 96 : 58, d: big ? 38 : 24, color: '#b9a98a' });
    for (let k = 0; k < (big ? 9 : 4); k++) dock(b, (big ? -8 : -4) + k * 5.6, big ? 34 : 22, k < (big ? 3 : 1) ? 2 : 1);
    for (let k = 0; k < (big ? 6 : 3); k++) b.spaces.push(localSpace(b, (big ? -76 : -41) + k * 3, 8, 1));
    b.trees = [];
    for (let u = -b.w / 2 + 5; u < b.w / 2 - 4; u += 7) b.trees.push({ u, v: b.d - 4 - rnd() * 6, s: 1 + rnd() * 0.4 });
    b.sign = { text: pick(['TALL PINE LUMBER', 'NORTHWOODS TIMBER', 'SAWDUST & SONS'], rnd), bg: '#3f5a2e', fg: '#f4ead2' };
    return;
  }
  for (let k = 0; k < 4; k++) for (let j = 0; j < 3; j++) b.blocks.push({ u: -46 + k * 9, v: 44 + j * 5.5, w: 8, d: 4.6, h: 1.4 + rnd() * 1.4, color: pick(bark, rnd), plain: true }); // log piles
  b.blocks.push({ u: 22, v: 50, w: 52, d: 20, h: 8, color: pick(['#a8553f', '#8a6b4a', '#6f7a5a'], rnd), roof: 'gable', rise: 3, roofColor: '#5b5d63' }); // the mill
  b.blocks.push({ u: -6, v: 50, w: 4, d: 1.2, h: 1, y0: 4, color: '#5b626b', plain: true }); // log deck into the mill
  for (let k = 0; k < 5; k++) b.blocks.push({ u: 6 + k * 9, v: 72, w: 7.5, d: 6, h: 1.6 + (k % 3) * 0.7, color: pick(sawn, rnd), plain: true }); // sawn timber
  b.blocks.push({ u: -20, v: 64, w: 3, d: 3, h: 9, color: '#e3a02c', plain: true }); // the log loader
  b.blocks.push({ u: -20, v: 59, w: 1.2, d: 10, h: 1.2, y0: 8, color: '#e3a02c', plain: true });
  b.paved.push({ u: 10, v: 16, w: 70, d: 30, color: '#b9a98a' });
  for (let k = 0; k < 6; k++) dock(b, -2 + k * 5.6, 26, k < 2 ? 2 : 1);
  for (const u of [-52, -49, -46, -43]) b.spaces.push(localSpace(b, u, 8, 1));
  b.trees = [];
  for (let u = -b.w / 2 + 5; u < b.w / 2 - 4; u += 7) b.trees.push({ u, v: b.d - 4 - rnd() * 6, s: 1 + rnd() * 0.4 });
  b.sign = { text: pick(['TALL PINE LUMBER', 'NORTHWOODS TIMBER', 'SAWDUST & SONS'], rnd), bg: '#3f5a2e', fg: '#f4ead2' };
}

/** A gantry crane on the quay at u: legs, a deck, the boom reaching `reach` out from behind the legs over the water, and the cab. */
function quayCrane(b: Building, u: number, reach: number): void {
  for (const du of [-7, 7]) for (const dv of [-8, 2]) b.blocks.push({ u: u + du, v: b.d - 10 + dv, w: 1.4, d: 1.4, h: 30, color: '#c8443a', plain: true });
  b.blocks.push({ u, v: b.d - 13, w: 17, d: 14, h: 3, y0: 30, color: '#c8443a', plain: true });
  b.blocks.push({ u, v: b.d + reach / 2 - 17, w: 4, d: reach, h: 2, y0: 33, color: '#c8443a', plain: true });
  b.blocks.push({ u, v: b.d - 16, w: 5, d: 5, h: 3, y0: 33, color: '#e9ebec', plain: true }); // the cab
}

/** A container yard: rows of stacks, one to three high, from (u0, v0), a few gaps. */
function containerYard(b: Building, rnd: () => number, rows: number, cols: number, u0: number, v0: number): void {
  for (let row = 0; row < rows; row++) for (let k = 0; k < cols; k++) {
    if (rnd() < 0.15) continue;
    const high = 1 + ((rnd() * 3) | 0);
    for (let h = 0; h < high; h++) b.blocks.push({ u: u0 + k * 13, v: v0 + row * 11, w: 12, d: 2.5, h: 2.5, y0: h * 2.6, color: pick(CONTAINERS, rnd), plain: true });
  }
}

/**
 * How many of a freight terminal's docks are home to its own trucks (the rest are for visiting trucks). Ports,
 * yards and airports are the town's busiest freight: their trucks haul everything that comes and goes by sea, rail
 * and air (see sim/supply.ts), so they keep far more of them than a warehouse does.
 */
export const TERMINAL_TRUCKS: Partial<Record<BuildingKind, Record<SizeId, number>>> = {
  seaport: { small: 4, medium: 8, large: 12, tall: 8 },
  railyard: { small: 3, medium: 5, large: 8, tall: 5 },
  airport: { small: 2, medium: 3, large: 4, tall: 3 },
};
const homeDocks = (b: Building) => TERMINAL_TRUCKS[b.kind]![sizeOf(b)];

/**
 * A terminal built before its trucks were added: the first of its docks become home docks, as a new one's are
 * (they are laid out in that order). Returns whether anything changed; running it again changes nothing.
 */
export function terminalDocks(b: Building): boolean {
  const n = TERMINAL_TRUCKS[b.kind]?.[sizeOf(b)];
  if (n === undefined) return false;
  let k = 0, changed = false;
  for (const sp of b.spaces) {
    if (!sp.truck) continue;
    const want = k++ < n ? 2 : 1;
    if (sp.truck !== want) { sp.truck = want; changed = true; }
  }
  return changed;
}

/**
 * A cargo port on the water: a quay along the back where the ships tie up, three gantry cranes reaching out over
 * the water, a yard of stacked containers, a transit shed, the ferry terminal for passengers with its car park,
 * and a truck gate out front. Ships come in from the open sea (see world/outside.ts). A small port has two
 * shorter cranes and a small yard; a large one four cranes, a deep yard and two transit sheds.
 */
export function seaportLayout(b: Building, rnd: () => number): void {
  const z = sizeOf(b);
  if (z !== 'medium') {
    const big = z === 'large', qd = big ? 16 : 12;
    b.blocks.push({ u: 0, v: b.d - qd / 2, w: b.w, d: qd, h: 1.2, color: '#bdb8ad', plain: true }); // the quay
    for (let k = 0; k <= Math.floor((b.w - 20) / 20); k++) b.blocks.push({ u: -b.w / 2 + 10 + k * 20, v: b.d - 0.6, w: 1.6, d: 1.2, h: 1.8, color: '#3d4048', plain: true }); // bollards
    for (const u of big ? [-66, -16, 34, 84] : [-24, 26]) quayCrane(b, u, big ? 46 : 36);
    containerYard(b, rnd, big ? 7 : 3, big ? 12 : 6, big ? -72 : -38, big ? 72 : 46);
    for (const v of big ? [82, 134] : [58]) b.blocks.push({ u: big ? 100 : 50, v, w: big ? 34 : 22, d: big ? 44 : 30, h: big ? 10 : 9, color: pick(['#9fb3c4', '#c9bfae', '#b9bec4'], rnd), roof: 'gable', rise: 2.5, roofColor: '#7a7f87', windows: 'bands' }); // transit shed
    const fu = big ? -100 : -56, fv = big ? 64 : 40, fd = big ? 22 : 14;
    b.blocks.push({ u: fu, v: fv, w: big ? 32 : 18, d: fd, h: big ? 8 : 6, color: '#8fa7b8', roof: 'flat', windows: 'curtain', glass: '#3d5a73' }); // ferry terminal
    b.blocks.push({ u: fu, v: (fv + fd / 2 + b.d - qd) / 2, w: 4, d: b.d - qd - fv - fd / 2, h: 4, y0: 3, color: '#d9d5cc', plain: true }); // its covered walkway to the quay
    b.paved.push({ u: big ? 40 : 22, v: big ? 24 : 14, w: big ? 150 : 80, d: big ? 46 : 26 });
    for (let k = 0; k < (big ? 14 : 6); k++) dock(b, (big ? -20 : 2) + k * 5.6, big ? 36 : 22, k < homeDocks(b) ? 2 : 1);
    if (big) stallRows(b, -118, -40, 3, 36); else stallRows(b, -65, -28, 3, 30);
    b.sign = { text: pick(['PORT AUTHORITY', 'HARBOR TERMINAL', 'BAYSIDE CONTAINER PORT'], rnd), bg: '#1f3a5f', fg: '#ffffff' };
    return;
  }
  b.blocks.push({ u: 0, v: b.d - 7, w: b.w, d: 14, h: 1.2, color: '#bdb8ad', plain: true }); // the quay
  for (let k = 0; k < 9; k++) b.blocks.push({ u: -b.w / 2 + 10 + k * 20, v: b.d - 0.6, w: 1.6, d: 1.2, h: 1.8, color: '#3d4048', plain: true }); // bollards
  for (const u of [-40, 10, 60]) quayCrane(b, u, 46);
  containerYard(b, rnd, 5, 9, -50, 62);
  b.blocks.push({ u: 72, v: 70, w: 30, d: 40, h: 10, color: pick(['#9fb3c4', '#c9bfae', '#b9bec4'], rnd), roof: 'gable', rise: 2.5, roofColor: '#7a7f87', windows: 'bands' }); // transit shed
  b.blocks.push({ u: -74, v: 52, w: 26, d: 18, h: 7, color: '#8fa7b8', roof: 'flat', windows: 'curtain', glass: '#3d5a73' }); // ferry terminal
  b.blocks.push({ u: -74, v: 94, w: 4, d: 66, h: 4, y0: 3, color: '#d9d5cc', plain: true }); // its covered walkway to the quay
  b.paved.push({ u: 30, v: 18, w: 110, d: 36 });
  for (let k = 0; k < 10; k++) dock(b, -16 + k * 5.6, 28, k < homeDocks(b) ? 2 : 1);
  stallRows(b, -88, -40, 3, 40);
  b.sign = { text: pick(['PORT AUTHORITY', 'HARBOR TERMINAL', 'BAYSIDE CONTAINER PORT'], rnd), bg: '#1f3a5f', fg: '#ffffff' };
}

const WAGONS = ['#7a3b2a', '#5b626b', '#2f5fa8', '#3f6f4a', '#8a5a36', '#c9bfae'];

/** A siding at depth v, ballast and two rails, with a train standing on it from u to end: maybe a locomotive, then wagons (or containers). */
function siding(b: Building, rnd: () => number, v: number, u: number, end: number, boxes: boolean): void {
  b.blocks.push({ u: 0, v, w: b.w - 10, d: 3.6, h: 0.12, color: '#8f877a', plain: true }); // ballast
  for (const dv of [-0.72, 0.72]) b.blocks.push({ u: 0, v: v + dv, w: b.w - 10, d: 0.2, h: 0.24, color: '#55585f', plain: true });
  if (rnd() < 0.8) { b.blocks.push({ u: u + 9, v, w: 18, d: 3, h: 4.2, y0: 0.4, color: pick(['#c8443a', '#e3a02c', '#2f63b8'], rnd), roof: 'flat', plain: true }); u += 20; }
  for (; u < end; u += 15) b.blocks.push({ u: u + 7, v, w: 14, d: 2.9, h: 3.4, y0: 0.6, color: boxes ? pick(CONTAINERS, rnd) : pick(WAGONS, rnd), plain: true });
}

/** A gantry crane at u over the container tracks, its legs at depths v0 and v1. */
function railGantry(b: Building, u: number, v0: number, v1: number): void {
  for (const du of [-6, 6]) for (const v of [v0, v1]) b.blocks.push({ u: u + du, v, w: 1.4, d: 1.4, h: 18, color: '#e3a02c', plain: true });
  b.blocks.push({ u, v: (v0 + v1) / 2, w: 14, d: v1 - v0 + 2, h: 2, y0: 18, color: '#e3a02c', plain: true });
}

/** The passenger platform at (u, v), w long, with its canopy on posts from p0 to p1. */
function platform(b: Building, u: number, v: number, w: number, p0: number, p1: number): void {
  b.blocks.push({ u, v, w, d: 4, h: 0.9, color: '#c9c6bd', plain: true }); // platform
  b.blocks.push({ u, v, w: w - 8, d: 3, h: 0.3, y0: 3.6, color: '#3f6f9f', plain: true }); // its canopy
  for (let pu = p0; pu <= p1; pu += 12) b.blocks.push({ u: pu, v, w: 0.3, d: 0.3, h: 3.6, color: '#3c4654', plain: true });
}

/**
 * A freight rail yard: sidings full of wagons, a locomotive or two, a gantry crane over the container tracks, a
 * station building with a platform for passengers, and a truck gate. Freight comes and goes by the rail line
 * that passes it (a railway or subway line with a station near the yard: see sim/supply.ts). A small yard has
 * three sidings and a halt; a large one seven, two gantries, a big station and a signal box.
 */
export function railyardLayout(b: Building, rnd: () => number): void {
  const z = sizeOf(b);
  if (z !== 'medium') {
    const big = z === 'large', n = big ? 7 : 3;
    for (let k = 0; k < n; k++) siding(b, rnd, (big ? 60 : 40) + k * 11, -b.w / 2 + 12 + rnd() * (big ? 40 : 20), b.w / 2 - 12 - rnd() * (big ? 50 : 30), k >= n - (big ? 2 : 1));
    for (const u of big ? [50, 100] : [30]) railGantry(b, u, big ? 54 : 34, big ? 132 : 70);
    b.blocks.push({ u: big ? -112 : -60, v: big ? 34 : 22, w: big ? 42 : 22, d: big ? 16 : 12, h: big ? 10 : 7, color: pick(['#b86b4a', '#c9a77c', '#a8553f'], rnd), roof: 'hip', rise: big ? 3.5 : 2.5, roofColor: '#4a4f58' }); // the station
    if (big) b.blocks.push({ u: -30, v: 46, w: 6, d: 5, h: 7, color: '#c9a77c', roof: 'gable', rise: 1.5, roofColor: '#4a4f58', windows: 'bands' }); // the signal box
    if (big) platform(b, -84, 48, 84, -120, -48); else platform(b, -42, 31, 44, -60, -24);
    b.paved.push({ u: big ? 20 : 24, v: big ? 18 : 12, w: big ? 120 : 80, d: big ? 34 : 22 });
    for (let k = 0; k < (big ? 11 : 5); k++) dock(b, (big ? -10 : 4) + k * 5.6, big ? 28 : 19, k < homeDocks(b) ? 2 : 1);
    if (big) stallRows(b, -145, -90, 3, 24); else stallRows(b, -80, -46, 2, 15);
    b.sign = { text: pick(['UNION FREIGHT YARD', 'CENTRAL RAIL TERMINAL', 'JUNCTION YARD'], rnd), bg: '#3a3f48', fg: '#f2b134' };
    return;
  }
  for (let k = 0; k < 5; k++) siding(b, rnd, 52 + k * 11, -b.w / 2 + 12 + rnd() * 30, b.w / 2 - 12 - rnd() * 40, k === 4);
  railGantry(b, 40, 46, 102);
  b.blocks.push({ u: -82, v: 30, w: 30, d: 14, h: 8, color: pick(['#b86b4a', '#c9a77c', '#a8553f'], rnd), roof: 'hip', rise: 3, roofColor: '#4a4f58' }); // the station
  platform(b, -60, 41, 60, -84, -36);
  b.paved.push({ u: 30, v: 16, w: 100, d: 30 });
  for (let k = 0; k < 8; k++) dock(b, -6 + k * 5.6, 25, k < homeDocks(b) ? 2 : 1);
  stallRows(b, -106, -56, 3, 22);
  b.sign = { text: pick(['UNION FREIGHT YARD', 'CENTRAL RAIL TERMINAL', 'JUNCTION YARD'], rnd), bg: '#3a3f48', fg: '#f2b134' };
}

const TAILS = ['#c8443a', '#2f63b8', '#2f8a5b', '#e3a02c', '#1fa3a3'];

/** An airliner nose-in at (u, v), s times the usual size: fuselage, wings, tailplane and fin in the airline's colour. */
function airliner(b: Building, u: number, v: number, s: number, tail: string): void {
  b.blocks.push({ u, v, w: 4 * s, d: 38 * s, h: 4 * s, y0: 1.2 * s, color: '#f4f2ec', roof: 'flat', plain: true });
  b.blocks.push({ u, v: v + 2 * s, w: 36 * s, d: 6 * s, h: 0.6 * s, y0: 2.6 * s, color: '#e3e5e8', plain: true });
  b.blocks.push({ u, v: v + 16 * s, w: 13 * s, d: 3 * s, h: 0.5 * s, y0: 4.6 * s, color: '#e3e5e8', plain: true });
  b.blocks.push({ u, v: v + 16 * s, w: 0.6, d: 5 * s, h: 6 * s, y0: 5.2 * s, color: tail, plain: true });
}

/** The control tower at (u, v), h tall, its glass cab c across. */
function controlTower(b: Building, u: number, v: number, h: number, c: number): void {
  b.blocks.push({ u, v, w: c - 4, d: c - 4, h, color: '#e3e5e8', plain: true });
  b.blocks.push({ u, v, w: c, d: c, h: c / 2.2, y0: h, color: '#3d5a73', plain: true });
  b.blocks.push({ u, v, w: c + 1, d: c + 1, h: 0.8, y0: h + c / 2.2, color: '#e3e5e8', plain: true });
}

/**
 * An airport: a runway along the length of the lot with a taxiway beside it, an apron where airliners stand at
 * the terminal, a control tower, a cargo shed with docks for the trucks, and a long-stay car park. Planes come
 * in over the edge of the map (see render/freight.ts, which knows where each size's runway is), and people drive
 * here to fly away. A small one is a regional airport (three gates, smaller jets); a large one an international
 * airport with seven gates, a midfield concourse with more stands, and a bigger cargo shed.
 */
export function airportLayout(b: Building, rnd: () => number): void {
  const z = sizeOf(b);
  if (z !== 'medium') {
    const big = z === 'large', rv = b.d - (big ? 60 : 40), rd = big ? 50 : 36;
    b.blocks.push({ u: 0, v: rv, w: b.w - (big ? 50 : 40), d: rd, h: 0.1, color: '#3d4048', plain: true }); // the runway
    for (let u = -b.w / 2 + (big ? 60 : 40); u < b.w / 2 - (big ? 60 : 40); u += 30) b.blocks.push({ u, v: rv, w: big ? 18 : 12, d: 0.9, h: 0.13, color: '#f4f2ec', plain: true }); // centre line
    for (const s of [-1, 1]) for (let k = 0; k < (big ? 7 : 5); k++) b.blocks.push({ u: s * (b.w / 2 - (big ? 45 : 30)), v: rv - (big ? 18 : 12) + k * 6, w: big ? 20 : 14, d: 2.4, h: 0.13, color: '#f4f2ec', plain: true }); // thresholds
    b.blocks.push({ u: 0, v: rv - (big ? 56 : 40), w: b.w - (big ? 120 : 100), d: big ? 22 : 16, h: 0.1, color: '#55585f', plain: true }); // taxiway
    const links = big ? [-1, -1 / 3, 1 / 3, 1].map((f) => f * (b.w / 2 - 80)) : [-b.w / 2 + 50, 0, b.w / 2 - 50];
    for (const u of links) b.blocks.push({ u, v: rv - (big ? 36 : 24), w: big ? 22 : 16, d: big ? 20 : 14, h: 0.1, color: '#55585f', plain: true });
    const tu = big ? -60 : -30, tv = big ? 86 : 64, td = big ? 36 : 28, th = big ? 14 : 9, tw = big ? 270 : 110, s = big ? 1.1 : 0.8;
    const gates = big ? 7 : 3, g0 = big ? -186 : -70, gap = big ? 42 : 40, nose = tv + td / 2 + 14;
    b.blocks.push({ u: tu, v: big ? 197 : 106, w: big ? 300 : 190, d: big ? 158 : 42, h: 0.09, color: '#8d9198', plain: true }); // the apron
    b.blocks.push({ u: tu, v: tv, w: tw, d: td, h: th, color: '#d9dcdf', roof: 'flat', windows: 'curtain', glass: '#3d5a73' }); // terminal
    b.blocks.push({ u: tu, v: tv, w: tw + 6, d: td + 4, h: 1.2, y0: th, color: '#f4f2ec', plain: true });
    for (let k = 0; k < gates; k++) b.blocks.push({ u: g0 + k * gap, v: nose - 7, w: 3.5 * s, d: 14, h: 4 * s, y0: 3 * s, color: '#c9ccd0', plain: true }); // jet bridges
    for (let k = 0; k < gates; k++) {
      if (rnd() < 0.25) continue;
      airliner(b, g0 + k * gap, nose + 19 * s, s, pick(TAILS, rnd));
    }
    if (big) { // the midfield concourse, airliners nosed in along its far side
      b.blocks.push({ u: tu, v: 222, w: 220, d: 16, h: 10, color: '#d9dcdf', roof: 'flat', windows: 'curtain', glass: '#3d5a73' });
      for (let k = 0; k < 5; k++) if (rnd() >= 0.25) airliner(b, -150 + k * 45, 230 + 19 * s, s, pick(TAILS, rnd));
    }
    controlTower(b, big ? 130 : 55, big ? 80 : 64, big ? 44 : 24, big ? 13 : 10);
    const cu = big ? 250 : 130, cv = big ? 80 : 62;
    b.blocks.push({ u: cu, v: cv, w: big ? 90 : 54, d: big ? 36 : 26, h: big ? 12 : 9, color: pick(['#9fb3c4', '#b9bec4'], rnd), roof: 'flat', windows: 'bands' }); // cargo shed
    b.paved.push({ u: cu, v: big ? 28 : 23, w: big ? 100 : 60, d: big ? 52 : 42 });
    for (let k = 0; k < (big ? 9 : 4); k++) dock(b, cu - (big ? 28 : 12) + k * 5.6, big ? 48 : 38, k < homeDocks(b) ? 2 : 1);
    b.paved.push({ u: tu, v: big ? 34 : 24, w: big ? 280 : 120, d: big ? 14 : 10 }); // the drop-off road
    if (big) stallRows(b, -345, -215, 3, 170); else stallRows(b, -190, -100, 3, 80);
    b.sign = { text: pick(['INTERNATIONAL AIRPORT', 'REGIONAL AIRPORT', 'SKYPORT'], rnd), bg: '#1e2a38', fg: '#ffffff' };
    return;
  }
  const rv = b.d - 50;
  b.blocks.push({ u: 0, v: rv, w: b.w - 40, d: 45, h: 0.1, color: '#3d4048', plain: true }); // the runway
  for (let u = -b.w / 2 + 50; u < b.w / 2 - 50; u += 30) b.blocks.push({ u, v: rv, w: 15, d: 0.9, h: 0.13, color: '#f4f2ec', plain: true }); // centre line
  for (const s of [-1, 1]) for (let k = 0; k < 6; k++) b.blocks.push({ u: s * (b.w / 2 - 34), v: rv - 15 + k * 6, w: 18, d: 2.4, h: 0.13, color: '#f4f2ec', plain: true }); // thresholds
  b.blocks.push({ u: 0, v: rv - 52, w: b.w - 100, d: 20, h: 0.1, color: '#55585f', plain: true }); // taxiway
  for (const u of [-b.w / 2 + 60, 0, b.w / 2 - 60]) b.blocks.push({ u, v: rv - 34, w: 20, d: 18, h: 0.1, color: '#55585f', plain: true });
  b.blocks.push({ u: -20, v: 118, w: 260, d: 52, h: 0.09, color: '#8d9198', plain: true }); // the apron
  b.blocks.push({ u: -20, v: 74, w: 180, d: 34, h: 12, color: '#d9dcdf', roof: 'flat', windows: 'curtain', glass: '#3d5a73' }); // terminal
  b.blocks.push({ u: -20, v: 74, w: 186, d: 38, h: 1.2, y0: 12, color: '#f4f2ec', plain: true });
  for (let k = 0; k < 5; k++) b.blocks.push({ u: -100 + k * 40, v: 98, w: 3.5, d: 14, h: 4, y0: 3, color: '#c9ccd0', plain: true }); // jet bridges
  // Airliners at the gates, noses to the terminal.
  for (let k = 0; k < 5; k++) {
    if (rnd() < 0.25) continue;
    const u = -100 + k * 40, tail = pick(TAILS, rnd);
    airliner(b, u, 124, 1, tail);
  }
  b.blocks.push({ u: 110, v: 70, w: 7, d: 7, h: 32, color: '#e3e5e8', plain: true }); // the control tower
  b.blocks.push({ u: 110, v: 70, w: 11, d: 11, h: 5, y0: 32, color: '#3d5a73', plain: true });
  b.blocks.push({ u: 110, v: 70, w: 12, d: 12, h: 0.8, y0: 37, color: '#e3e5e8', plain: true });
  b.blocks.push({ u: 190, v: 64, w: 76, d: 34, h: 11, color: pick(['#9fb3c4', '#b9bec4'], rnd), roof: 'flat', windows: 'bands' }); // cargo shed
  b.paved.push({ u: 190, v: 23, w: 80, d: 46 });
  for (let k = 0; k < 6; k++) dock(b, 172 + k * 5.6, 40, k < homeDocks(b) ? 2 : 1);
  b.paved.push({ u: -20, v: 26, w: 200, d: 12 }); // the drop-off road
  stallRows(b, -255, -120, 3, 92);
  b.sign = { text: pick(['INTERNATIONAL AIRPORT', 'REGIONAL AIRPORT', 'SKYPORT'], rnd), bg: '#1e2a38', fg: '#ffffff' };
}

/** Climbing frames on a playground: red, yellow, blue, green. */
const PLAY = ['#c0392b', '#f2b134', '#2c5aa0', '#2e8b57'];

/**
 * An elementary school: one storey of brick round a courtyard, a playground and a small field. A small one is a
 * village school, one classroom wing and a hall; a large one has a two-storey main wing, a side wing and a bigger gym.
 */
export function primaryLayout(b: Building, rnd: () => number): void {
  const brick = pick(['#b86b4a', '#c9a77c', '#a8553f', '#d4b896'], rnd);
  const z = sizeOf(b);
  if (z === 'tall') {
    // A city school: three storeys of classrooms with the playground on the roof, a gym beside, a tarmac yard behind
    // (downtown: no grass, no trees on the lot).
    const f = rnd() < 0.5 ? -1 : 1, H = 10.5;
    b.blocks.push({ u: -f * 6, v: 22.5, w: 36, d: 19, h: H, color: brick, roof: 'flat', windows: 'bands' });
    b.blocks.push({ u: -f * 6, v: 22.5, w: 30, d: 15, h: 0.08, y0: H, color: '#c49a6c', plain: true }); // the roof playground
    for (const su of [-1, 1]) b.blocks.push({ u: -f * 6 + su * 17.8, v: 22.5, w: 0.2, d: 19, h: 1.6, y0: H, color: '#8a8f96', plain: true }); // its railings
    PLAY.slice(0, 3).forEach((c, k) => b.blocks.push({ u: -f * 6 + (k - 1) * 8, v: 23.5, w: 2.5, d: 2.5, h: 2.4, y0: H, color: c, plain: true }));
    b.blocks.push({ u: f * 20, v: 23.5, w: 14, d: 21, h: 7, color: '#e3dccb', roof: 'flat', plain: true }); // the gym
    b.blocks.push({ u: -f * 6, v: 12.4, w: 8, d: 1.6, h: 0.3, y0: 3, color: '#2c5aa0', plain: true });
    b.blocks.push({ u: 0, v: 44.5, w: 50, d: 20, h: 0.06, color: '#7b7f86', plain: true }); // the yard
    for (const du of [-12, 12]) b.blocks.push({ u: du, v: 44.5, w: 14, d: 0.3, h: 0.08, color: '#f4f4f0', plain: true }); // its court lines
    const n = b.spaces.length;
    stallRows(b, -26, 26, 1, 8);
    parkCars(b, rnd, n, 0.5);
    b.sign = { text: `${pick(['MAPLE', 'LINCOLN', 'WASHINGTON', 'PINE HILL', 'RIVERSIDE'], rnd)} ELEMENTARY`, bg: '#2c5aa0', fg: '#ffffff' };
    return;
  }
  if (z !== 'medium') {
    const big = z === 'large', wu = big ? -12 : -6, wv = big ? 36 : 24, wd = big ? 12 : 11;
    b.blocks.push({ u: wu, v: wv, w: big ? 64 : 34, d: wd, h: big ? 8 : 4.6, color: brick, roof: 'flat' });
    if (big) b.blocks.push({ u: -38, v: 56, w: 12, d: 28, h: 4.6, color: brick, roof: 'flat' });
    b.blocks.push({ u: big ? 36 : 18, v: big ? 48 : 25, w: big ? 18 : 10, d: big ? 18 : 10, h: big ? 7 : 6.2, color: '#e3dccb', roof: 'flat', plain: true }); // the gym
    b.blocks.push({ u: wu, v: wv - wd / 2 - 0.6, w: big ? 8 : 6, d: 1.6, h: 0.3, y0: 3, color: '#2c5aa0', plain: true });
    b.blocks.push({ u: -8, v: big ? 88 : 44, w: big ? 40 : 26, d: big ? 22 : 14, h: 0.06, color: '#3f9c32', plain: true }); // the field
    b.blocks.push({ u: big ? 34 : 17, v: big ? 84 : 44, w: big ? 22 : 14, d: big ? 22 : 14, h: 0.06, color: '#c49a6c', plain: true }); // the playground
    const play = big ? [[28, 78], [40, 80], [30, 90], [40, 90]] : [[13, 40], [21, 47]];
    play.forEach(([u, v], k) => b.blocks.push({ u, v, w: 2.5, d: 2.5, h: 2.4, color: PLAY[k], plain: true }));
    const n = b.spaces.length;
    if (big) stallRows(b, -50, 50, 3, 22); else stallRows(b, -24, 24, 2, 15);
    parkCars(b, rnd, n, 0.5);
    b.trees = [];
    for (let u = -b.w / 2 + 5; u < b.w / 2 - 4; u += 12) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
    b.sign = { text: `${pick(['MAPLE', 'LINCOLN', 'WASHINGTON', 'PINE HILL', 'RIVERSIDE'], rnd)} ELEMENTARY`, bg: '#2c5aa0', fg: '#ffffff' };
    return;
  }
  b.blocks.push({ u: -10, v: 30, w: 46, d: 12, h: 4.6, color: brick, roof: 'flat' });
  b.blocks.push({ u: -27, v: 48, w: 12, d: 24, h: 4.6, color: brick, roof: 'flat' });
  b.blocks.push({ u: 8, v: 44, w: 14, d: 14, h: 7, color: '#e3dccb', roof: 'flat', plain: true }); // the gym
  b.blocks.push({ u: -10, v: 23.4, w: 8, d: 1.6, h: 0.3, y0: 3, color: '#2c5aa0', plain: true });
  b.blocks.push({ u: -6, v: 68, w: 26, d: 16, h: 0.06, color: '#3f9c32', plain: true }); // the field
  b.blocks.push({ u: 26, v: 64, w: 16, d: 16, h: 0.06, color: '#c49a6c', plain: true }); // the playground
  for (const [u, v, c] of [[22, 60, PLAY[0]], [30, 67, PLAY[1]], [24, 69, PLAY[2]]] as const) b.blocks.push({ u, v, w: 2.5, d: 2.5, h: 2.4, color: c, plain: true });
  const n = b.spaces.length;
  stallRows(b, -36, 36, 3, 20);
  parkCars(b, rnd, n, 0.5);
  b.trees = [];
  for (let u = -b.w / 2 + 5; u < b.w / 2 - 4; u += 12) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
  b.sign = { text: `${pick(['MAPLE', 'LINCOLN', 'WASHINGTON', 'PINE HILL', 'RIVERSIDE'], rnd)} ELEMENTARY`, bg: '#2c5aa0', fg: '#ffffff' };
}

/** A green quad with a path up the middle. */
function quad(b: Building, u: number, v: number, w: number, d: number): void {
  b.blocks.push({ u, v, w, d, h: 0.06, color: '#4fae3a', plain: true }); // the quad
  b.blocks.push({ u, v, w: 2, d, h: 0.08, color: '#d9cdb5', plain: true });
}

/**
 * A community college: three brick halls round a quad, a glass library, and a big car park. A small one is a
 * branch campus (one teaching block, one wing, a small library); a large one a campus of five halls round two
 * courts, a four-storey library and a playing field.
 */
export function collegeLayout(b: Building, rnd: () => number): void {
  const brick = pick(['#a8553f', '#9a6b52', '#c9a77c'], rnd);
  const z = sizeOf(b);
  if (z === 'tall') {
    // A city campus: a twelve-storey teaching tower on a two-storey podium, a glass library beside, and behind them
    // a second hall and a lecture block round a paved court (downtown: no quad, no trees on the lot).
    const f = rnd() < 0.5 ? -1 : 1, P = 8;
    b.blocks.push({ u: -f * 14, v: 40, w: 60, d: 30, h: P, color: brick, roof: 'flat', windows: 'bands' }); // podium
    b.blocks.push({ u: -f * 20, v: 42, w: 34, d: 24, h: 42, y0: P, color: brick, roof: 'flat', windows: 'bands' }); // the tower
    b.blocks.push({ u: -f * 20, v: 42, w: 34.4, d: 24.4, h: 1.2, y0: P + 42, color: '#e8e2d4', plain: true });
    b.blocks.push({ u: f * 34, v: 44, w: 24, d: 16, h: 7, color: '#8fb4c9', roof: 'flat', windows: 'curtain', glass: '#4f7fa8' }); // the library
    b.blocks.push({ u: -f * 14, v: 78, w: 60, d: 26, h: 10.5, color: brick, roof: 'flat', windows: 'bands' }); // the second hall
    b.blocks.push({ u: -f * 14, v: 78, w: 60.4, d: 26.4, h: 1.2, y0: 10.5, color: '#e8e2d4', plain: true });
    b.blocks.push({ u: f * 34, v: 76, w: 28, d: 38, h: 7, color: brick, roof: 'flat', windows: 'bands' }); // lecture theatres
    const n = b.spaces.length;
    stallRows(b, -50, 50, 1, 22);
    parkCars(b, rnd, n, 0.6);
    underground(b, 150, f * 34, 24); // (under the podium, the ramp by the library)
    b.sign = { text: `${pick(['VALLEY', 'COUNTY', 'LAKESIDE', 'TRI-CITY'], rnd)} COMMUNITY COLLEGE`, bg: '#5a2a3a', fg: '#f4e6cf' };
    return;
  }
  if (z !== 'medium') {
    const big = z === 'large';
    if (big) {
      b.blocks.push({ u: 10, v: 100, w: 90, d: 20, h: 17, color: brick, roof: 'flat' });
      for (const du of [-62, -30, 30, 62]) b.blocks.push({ u: 10 + du, v: 134, w: 16, d: 40, h: 10, color: brick, roof: 'flat' });
      b.blocks.push({ u: 10, v: 170, w: 44, d: 22, h: 13, color: '#8fb4c9', roof: 'flat', windows: 'curtain', glass: '#4f7fa8' });
      quad(b, 10, 134, 40, 30);
      b.blocks.push({ u: -82, v: 140, w: 24, d: 70, h: 0.06, color: '#3f9c32', plain: true }); // the playing field
    } else {
      b.blocks.push({ u: 8, v: 56, w: 50, d: 16, h: 13, color: brick, roof: 'flat' });
      b.blocks.push({ u: -12, v: 80, w: 14, d: 30, h: 10, color: brick, roof: 'flat' });
      b.blocks.push({ u: 13, v: 96, w: 24, d: 14, h: 7, color: '#8fb4c9', roof: 'flat', windows: 'curtain', glass: '#4f7fa8' });
      quad(b, 13, 78, 28, 18);
    }
    const n = b.spaces.length;
    if (big) stallRows(b, -98, 98, 3, 86); else stallRows(b, -54, 54, 3, 40);
    parkCars(b, rnd, n, 0.6);
    b.trees = [];
    for (let v = big ? 100 : 56; v < b.d - 4; v += 12) b.trees.push({ u: -b.w / 2 + 4, v, s: 1 + rnd() * 0.3 });
    b.sign = { text: `${pick(['VALLEY', 'COUNTY', 'LAKESIDE', 'TRI-CITY'], rnd)} COMMUNITY COLLEGE`, bg: '#5a2a3a', fg: '#f4e6cf' };
    return;
  }
  b.blocks.push({ u: 20, v: 74, w: 70, d: 18, h: 13, color: brick, roof: 'flat' });
  for (const s of [-1, 1]) b.blocks.push({ u: 20 + s * 30, v: 104, w: 16, d: 40, h: 10, color: brick, roof: 'flat' });
  b.blocks.push({ u: 20, v: 124, w: 34, d: 18, h: 9, color: '#8fb4c9', roof: 'flat', windows: 'curtain', glass: '#4f7fa8' });
  quad(b, 20, 102, 40, 24);
  const n = b.spaces.length;
  stallRows(b, -72, 70, 3, 60);
  parkCars(b, rnd, n, 0.6);
  b.trees = [];
  for (let v = 74; v < b.d - 4; v += 12) b.trees.push({ u: -b.w / 2 + 4, v, s: 1 + rnd() * 0.3 });
  b.sign = { text: `${pick(['VALLEY', 'COUNTY', 'LAKESIDE', 'TRI-CITY'], rnd)} COMMUNITY COLLEGE`, bg: '#5a2a3a', fg: '#f4e6cf' };
}

/** A farm: strips of crops running back from the road, a farmhouse, a red barn and a silo. */
export function farmLayout(b: Building, rnd: () => number): void {
  const crops = pick([['#7fae3a', '#6e9c30'], ['#d9b84a', '#c9a63a'], ['#5f8f3a', '#8fb84a'], ['#b8955a', '#a0804a']], rnd);
  const strips = Math.max(8, Math.round((b.w - 46) / 14)), sw = (b.w - 46) / strips; // (a bigger farm has more strips, not wider ones)
  for (let k = 0; k < strips; k++) b.blocks.push({ u: -b.w / 2 + 44 + sw * (k + 0.5), v: b.d / 2 + 2, w: sw - 0.6, d: b.d - 10, h: 0.25, color: crops[k % 2], plain: true });
  b.blocks.push({ u: -b.w / 2 + 14, v: 18, w: 12, d: 10, h: 6, color: pick(HOUSE_COLORS, rnd), roof: 'gable', rise: 2.6, roofColor: pick(keepsGlobal() ? ROOF_COLORS : REAL_ROOFS, rnd) });
  b.blocks.push({ u: -b.w / 2 + 16, v: 52, w: 16, d: 24, h: 8, color: '#b23a2c', roof: 'gable', rise: 4, roofColor: '#5b5d63' });
  b.blocks.push({ u: -b.w / 2 + 31, v: 44, w: 5, d: 5, h: 16, color: '#c8ccd2', plain: true });
  b.blocks.push({ u: -b.w / 2 + 31, v: 44, w: 5.2, d: 5.2, h: 1.5, y0: 16, color: '#9aa0a6', plain: true });
  b.paved.push({ u: -b.w / 2 + 28, v: 18, w: 6, d: 36, color: '#b9a98a' });
  b.spaces.push(localSpace(b, -b.w / 2 + 28, 10, 1), localSpace(b, -b.w / 2 + 28, 16, 1));
  // A farm truck takes the crops to market (see sim/supply.ts), from a gravel yard by the barn.
  b.paved.push({ u: -b.w / 2 + 37, v: 11, w: 10, d: 22, color: '#b9a98a' });
  dock(b, -b.w / 2 + 35, 12, 2);
  dock(b, -b.w / 2 + 39, 12, 1);
  b.trees = [{ u: -b.w / 2 + 4, v: 8, s: 1.1 }, { u: -b.w / 2 + 5, v: 32, s: 1 }];
}
