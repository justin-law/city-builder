import type { Building } from '../buildings';
import { dock, HOUSE_COLORS, localSpace, parkCars, pick, ROOF_COLORS, stallRows, turbine } from '../layoutParts';

// ---- utilities beyond the first three, schools beyond the high school, and farms (see living.ts)

const SEWAGE_NAMES = ['WASTEWATER TREATMENT', 'CLEARWATER RECLAMATION', 'BACKSIDE CREEK WORKS', 'MUNICIPAL SANITATION'];

/** A sewage works: settling tanks, aeration lanes, two digesters and an office. */
export function sewageLayout(b: Building, rnd: () => number): void {
  for (const [u, v] of [[-26, 30], [-26, 60]]) {
    b.blocks.push({ u, v, w: 24, d: 24, h: 1.6, color: '#bdb6a8', plain: true });
    b.blocks.push({ u, v, w: 21.5, d: 21.5, h: 0.2, y0: 1.6, color: '#7d8a5c', plain: true });
    b.blocks.push({ u, v, w: 21.5, d: 0.5, h: 0.6, y0: 1.8, color: '#8d9198', plain: true }); // the scraper bridge
  }
  for (let k = 0; k < 3; k++) {
    b.blocks.push({ u: 8, v: 26 + k * 12, w: 30, d: 10, h: 1.2, color: '#c9c3b6', plain: true });
    b.blocks.push({ u: 8, v: 26 + k * 12, w: 28, d: 8, h: 0.2, y0: 1.2, color: '#8a7a52', plain: true });
  }
  for (const u of [32, 40]) {
    b.blocks.push({ u, v: 66, w: 7, d: 7, h: 9, color: '#c7ccd2', plain: true });
    b.blocks.push({ u, v: 66, w: 5, d: 5, h: 3, y0: 9, color: '#c7ccd2', plain: true });
  }
  b.blocks.push({ u: 30, v: 14, w: 16, d: 10, h: 4.2, color: pick(['#e3dccb', '#c9d3d8'], rnd), roof: 'flat' });
  b.paved.push({ u: 30, v: 5, w: 22, d: 8 });
  for (const u of [24, 27, 30, 33]) b.spaces.push(localSpace(b, u, 5, 1));
  b.trees = [];
  for (let u = -b.w / 2 + 6; u < b.w / 2 - 4; u += 12) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
  b.sign = { text: pick(SEWAGE_NAMES, rnd), bg: '#3d5a4a', fg: '#f4efe0' };
}


/** A wind farm: three turbines on a grass lot, a track to each, a small substation by the gate. */
export function windLayout(b: Building, rnd: () => number): void {
  [[-28, 36], [10, 70], [32, 30]].forEach(([u, v], k) => {
    b.blocks.push({ u, v: v / 2, w: 3.2, d: v, h: 0.05, color: '#b9b2a4', plain: true });
    turbine(b, u, v, rnd() * 2 + k);
  });
  b.blocks.push({ u: -36, v: 10, w: 12, d: 9, h: 0.07, color: '#9a968c', plain: true });
  for (const du of [-3, 0, 3]) b.blocks.push({ u: -36 + du, v: 10, w: 1.6, d: 1.6, h: 2.6, color: '#8d9198', plain: true });
  b.spaces.push(localSpace(b, -22, 6, 1), localSpace(b, -19, 6, 1));
  b.sign = { text: pick(['BREEZY ACRES WIND', 'TALL GRASS WIND FARM', 'NORTHWIND ENERGY'], rnd), bg: '#2f6fa8', fg: '#ffffff' };
}

/** A solar farm: rows of dark panels on legs, an inverter shed, a fence. */
export function solarLayout(b: Building, rnd: () => number): void {
  const rows = Math.floor((b.d - 22) / 7);
  for (let k = 0; k < rows; k++) {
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

/** A hydro station: a concrete dam along the back of the lot, holding back the river, a powerhouse and a switchyard. */
export function hydroLayout(b: Building, rnd: () => number): void {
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

/** A recycling centre: a big shed, bales of paper, plastic and metal, and skips for each. */
export function recyclingLayout(b: Building, rnd: () => number): void {
  b.blocks.push({ u: 10, v: 46, w: 54, d: 34, h: 11, color: pick(['#2e7d4f', '#3f6f9f', '#7a8b5a'], rnd), roof: 'gable', rise: 2.5, roofColor: '#c8ccd2', plain: true });
  const bales = ['#4f8fd0', '#e9ebec', '#c8443a', '#eebf3f', '#8d9198', '#b88a5a'];
  for (let k = 0; k < 18; k++) b.blocks.push({ u: -38 + (k % 6) * 3, v: 30 + Math.floor(k / 6) * 3, w: 2.4, d: 2.4, h: 1.6 + (k % 3) * 0.8, color: pick(bales, rnd), plain: true });
  for (let k = 0; k < 4; k++) b.blocks.push({ u: -36 + k * 6, v: 56, w: 5, d: 9, h: 2.2, color: ['#2e8b57', '#1f6fb2', '#f2b134', '#c0392b'][k], plain: true });
  b.paved.push({ u: 0, v: 14, w: b.w - 6, d: 24 });
  for (const u of [-30, -27, -24, -21]) b.spaces.push(localSpace(b, u, 8, 1));
  b.sign = { text: pick(['RE-CYCLE-O-RAMA', 'SECOND LIFE MATERIALS', 'ROUND AGAIN RECYCLING'], rnd), bg: '#2e8b57', fg: '#ffffff' };
}

/** A waste-to-energy plant: a tipping hall, a tall boiler house and one tall stack. Burns rubbish, makes a little power, and smoke. */
export function incineratorLayout(b: Building, rnd: () => number): void {
  b.blocks.push({ u: -16, v: 40, w: 40, d: 30, h: 14, color: pick(['#b9bec4', '#c9bfae', '#9fb3c4'], rnd), roof: 'flat', windows: 'bands', glass: '#5b6b7d' });
  b.blocks.push({ u: 18, v: 50, w: 26, d: 26, h: 30, color: '#d9d5cc', roof: 'flat', plain: true });
  b.blocks.push({ u: 36, v: 74, w: 5, d: 5, h: 72, color: '#d9d5cc', plain: true });
  b.blocks.push({ u: 36, v: 74, w: 5.3, d: 5.3, h: 3, y0: 62, color: '#c8443a', plain: true });
  b.blocks.push({ u: -16, v: 24.9, w: 26, d: 0.4, h: 6, color: '#5b626b', plain: true }); // the tipping bays' doors
  b.paved.push({ u: -16, v: 12, w: 40, d: 22 });
  for (const u of [24, 27, 30]) b.spaces.push(localSpace(b, u, 8, 1));
  b.sign = { text: pick(['BURNMORE ENERGY', 'ASHGROVE POWER', 'FURNACE HILL'], rnd), bg: '#4a4e5c', fg: '#ffb347' };
}

/**
 * A data center: two long windowless halls with banks of chillers on the roof, a glass entrance block, cooling
 * towers out the back, a row of backup generators and a substation. It draws a great deal of power and water,
 * and the warm water it lets out turns nearby rivers and lakes murky (see render/murkMesh.ts).
 */
export function datacenterLayout(b: Building, rnd: () => number): void {
  const shell = pick(['#e4e6e8', '#d9dcdf', '#e8e4dc'], rnd), trim = pick(['#2f6fa8', '#3a8f9a', '#5b6b7d'], rnd);
  const halls: [number, number][] = [[-24, 52], [30, 40]]; // (u, width) of each hall
  for (const [u, w] of halls) {
    b.blocks.push({ u, v: 56, w, d: 38, h: 11, color: shell, roof: 'flat', plain: true });
    b.blocks.push({ u, v: 36.8, w: w - 2, d: 0.4, h: 0.9, y0: 8.6, color: trim, plain: true }); // a coloured band along the front
    // Chillers on the roof, in rows, each a box with a dark fan on top.
    for (let cu = u - w / 2 + 4; cu <= u + w / 2 - 4; cu += 6) for (const cv of [44, 51, 58, 65]) {
      b.blocks.push({ u: cu, v: cv, w: 4.4, d: 4.4, h: 1.8, y0: 11, color: '#c9ccd0', plain: true });
      b.blocks.push({ u: cu, v: cv, w: 2.6, d: 2.6, h: 0.25, y0: 12.8, color: '#3d4048', plain: true });
    }
  }
  b.blocks.push({ u: -38, v: 25, w: 22, d: 12, h: 7, color: '#8fa7b8', roof: 'flat', windows: 'curtain', glass: '#3d5a73' }); // the entrance
  // Cooling towers out the back, steaming (see render/life.ts).
  for (const u of [-30, -12, 6]) {
    b.blocks.push({ u, v: 88, w: 12, d: 12, h: 13, color: '#cfd4d6', plain: true });
    b.blocks.push({ u, v: 88, w: 12.6, d: 12.6, h: 1.2, y0: 13, color: '#9aa0a6', plain: true });
    b.blocks.push({ u, v: 88, w: 7, d: 7, h: 0.3, y0: 14.2, color: '#3d4048', plain: true });
  }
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

/**
 * A mine: an open pit stepping down in terraces, spoil heaps behind it, a headframe over the shaft, a crusher
 * shed and ore bins with a conveyor between them, and a truck yard out front. It digs ore for the factories.
 */
export function mineLayout(b: Building, rnd: () => number): void {
  const pit: [number, number, string][] = [[78, 64, '#9a8a74'], [62, 50, '#86776a'], [46, 36, '#71655a'], [30, 22, '#5c534b'], [14, 10, '#463f39']];
  pit.forEach(([w, d, color], k) => b.blocks.push({ u: 22, v: 72, w, d, h: 0.1 + k * 0.03, color, plain: true }));
  for (const [u, v, s, h] of [[-46, 100, 18, 9], [-28, 108, 14, 6], [52, 108, 16, 7]]) b.blocks.push({ u, v, w: s, d: s * 0.8, h, color: pick(['#a8957a', '#9c8a70', '#b3a184'], rnd), roof: 'hip', rise: h * 0.6, roofColor: '#a8957a', plain: true });
  // The headframe: two legs, the cross head and its wheel, over the shaft.
  for (const du of [-2.5, 2.5]) b.blocks.push({ u: -40 + du, v: 66, w: 1, d: 1, h: 24, color: '#7a2f22', plain: true });
  b.blocks.push({ u: -40, v: 66, w: 7, d: 2, h: 2, y0: 24, color: '#7a2f22', plain: true });
  b.blocks.push({ u: -40, v: 66, w: 0.6, d: 5, h: 5, y0: 25, color: '#3d4048', plain: true });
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
 * and a stand of trees left behind it. It sends timber to the factories.
 */
export function forestryLayout(b: Building, rnd: () => number): void {
  const bark = ['#7a4e2d', '#8a5a36', '#6b4428'], sawn = ['#d9b98a', '#e3c79a', '#cfae7c'];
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

/**
 * A cargo port on the water: a quay along the back where the ships tie up, three gantry cranes reaching out over
 * the water, a yard of stacked containers, a transit shed, the ferry terminal for passengers with its car park,
 * and a truck gate out front. Ships come in from the open sea (see world/outside.ts).
 */
export function seaportLayout(b: Building, rnd: () => number): void {
  b.blocks.push({ u: 0, v: b.d - 7, w: b.w, d: 14, h: 1.2, color: '#bdb8ad', plain: true }); // the quay
  for (let k = 0; k < 9; k++) b.blocks.push({ u: -b.w / 2 + 10 + k * 20, v: b.d - 0.6, w: 1.6, d: 1.2, h: 1.8, color: '#3d4048', plain: true }); // bollards
  for (const u of [-40, 10, 60]) { // gantry cranes: legs, a deck, and the boom out over the water
    for (const du of [-7, 7]) for (const dv of [-8, 2]) b.blocks.push({ u: u + du, v: b.d - 10 + dv, w: 1.4, d: 1.4, h: 30, color: '#c8443a', plain: true });
    b.blocks.push({ u, v: b.d - 13, w: 17, d: 14, h: 3, y0: 30, color: '#c8443a', plain: true });
    b.blocks.push({ u, v: b.d + 6, w: 4, d: 46, h: 2, y0: 33, color: '#c8443a', plain: true });
    b.blocks.push({ u, v: b.d - 16, w: 5, d: 5, h: 3, y0: 33, color: '#e9ebec', plain: true }); // the cab
  }
  // The container yard: rows of stacks, one to three high.
  for (let row = 0; row < 5; row++) for (let k = 0; k < 9; k++) {
    if (rnd() < 0.15) continue;
    const high = 1 + ((rnd() * 3) | 0);
    for (let h = 0; h < high; h++) b.blocks.push({ u: -50 + k * 13, v: 62 + row * 11, w: 12, d: 2.5, h: 2.5, y0: h * 2.6, color: pick(CONTAINERS, rnd), plain: true });
  }
  b.blocks.push({ u: 72, v: 70, w: 30, d: 40, h: 10, color: pick(['#9fb3c4', '#c9bfae', '#b9bec4'], rnd), roof: 'gable', rise: 2.5, roofColor: '#7a7f87', windows: 'bands' }); // transit shed
  b.blocks.push({ u: -74, v: 52, w: 26, d: 18, h: 7, color: '#8fa7b8', roof: 'flat', windows: 'curtain', glass: '#3d5a73' }); // ferry terminal
  b.blocks.push({ u: -74, v: 94, w: 4, d: 66, h: 4, y0: 3, color: '#d9d5cc', plain: true }); // its covered walkway to the quay
  b.paved.push({ u: 30, v: 18, w: 110, d: 36 });
  for (let k = 0; k < 10; k++) dock(b, -16 + k * 5.6, 28, k < 4 ? 2 : 1);
  stallRows(b, -88, -40, 3, 40);
  b.sign = { text: pick(['PORT AUTHORITY', 'HARBOR TERMINAL', 'BAYSIDE CONTAINER PORT'], rnd), bg: '#1f3a5f', fg: '#ffffff' };
}

/**
 * A freight rail yard: sidings full of wagons, a locomotive or two, a gantry crane over the container tracks, a
 * station building with a platform for passengers, and a truck gate. Freight comes and goes by the rail line
 * that passes it (a railway or subway line with a station near the yard: see sim/supply.ts).
 */
export function railyardLayout(b: Building, rnd: () => number): void {
  const wagons = ['#7a3b2a', '#5b626b', '#2f5fa8', '#3f6f4a', '#8a5a36', '#c9bfae'];
  for (let k = 0; k < 5; k++) {
    const v = 52 + k * 11;
    b.blocks.push({ u: 0, v, w: b.w - 10, d: 3.6, h: 0.12, color: '#8f877a', plain: true }); // ballast
    for (const dv of [-0.72, 0.72]) b.blocks.push({ u: 0, v: v + dv, w: b.w - 10, d: 0.2, h: 0.24, color: '#55585f', plain: true });
    // A train standing on it: a locomotive and a string of wagons.
    let u = -b.w / 2 + 12 + rnd() * 30;
    const end = b.w / 2 - 12 - rnd() * 40;
    if (rnd() < 0.8) { b.blocks.push({ u: u + 9, v, w: 18, d: 3, h: 4.2, y0: 0.4, color: pick(['#c8443a', '#e3a02c', '#2f63b8'], rnd), roof: 'flat', plain: true }); u += 20; }
    for (; u < end; u += 15) b.blocks.push({ u: u + 7, v, w: 14, d: 2.9, h: 3.4, y0: 0.6, color: k === 4 ? pick(CONTAINERS, rnd) : pick(wagons, rnd), plain: true });
  }
  for (const du of [-6, 6]) for (const v of [46, 102]) b.blocks.push({ u: 40 + du, v, w: 1.4, d: 1.4, h: 18, color: '#e3a02c', plain: true }); // gantry
  b.blocks.push({ u: 40, v: 74, w: 14, d: 58, h: 2, y0: 18, color: '#e3a02c', plain: true });
  b.blocks.push({ u: -82, v: 30, w: 30, d: 14, h: 8, color: pick(['#b86b4a', '#c9a77c', '#a8553f'], rnd), roof: 'hip', rise: 3, roofColor: '#4a4f58' }); // the station
  b.blocks.push({ u: -60, v: 41, w: 60, d: 4, h: 0.9, color: '#c9c6bd', plain: true }); // platform
  b.blocks.push({ u: -60, v: 41, w: 52, d: 3, h: 0.3, y0: 3.6, color: '#3f6f9f', plain: true }); // its canopy
  for (let u = -84; u <= -36; u += 12) b.blocks.push({ u, v: 41, w: 0.3, d: 0.3, h: 3.6, color: '#3c4654', plain: true });
  b.paved.push({ u: 30, v: 16, w: 100, d: 30 });
  for (let k = 0; k < 8; k++) dock(b, -6 + k * 5.6, 25, k < 3 ? 2 : 1);
  stallRows(b, -106, -56, 3, 22);
  b.sign = { text: pick(['UNION FREIGHT YARD', 'CENTRAL RAIL TERMINAL', 'JUNCTION YARD'], rnd), bg: '#3a3f48', fg: '#f2b134' };
}

/**
 * An airport: a runway along the length of the lot with a taxiway beside it, an apron where airliners stand at
 * the terminal, a control tower, a cargo shed with docks for the trucks, and a long-stay car park. Planes come
 * in over the edge of the map (see render/freight.ts), and people drive here to fly away.
 */
export function airportLayout(b: Building, rnd: () => number): void {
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
  // Airliners at the gates, noses to the terminal: fuselage, wings, tailplane and fin in the airline's colour.
  for (let k = 0; k < 5; k++) {
    if (rnd() < 0.25) continue;
    const u = -100 + k * 40, tail = pick(['#c8443a', '#2f63b8', '#2f8a5b', '#e3a02c', '#1fa3a3'], rnd);
    b.blocks.push({ u, v: 124, w: 4, d: 38, h: 4, y0: 1.2, color: '#f4f2ec', roof: 'flat', plain: true });
    b.blocks.push({ u, v: 126, w: 36, d: 6, h: 0.6, y0: 2.6, color: '#e3e5e8', plain: true });
    b.blocks.push({ u, v: 140, w: 13, d: 3, h: 0.5, y0: 4.6, color: '#e3e5e8', plain: true });
    b.blocks.push({ u, v: 140, w: 0.6, d: 5, h: 6, y0: 5.2, color: tail, plain: true });
  }
  b.blocks.push({ u: 110, v: 70, w: 7, d: 7, h: 32, color: '#e3e5e8', plain: true }); // the control tower
  b.blocks.push({ u: 110, v: 70, w: 11, d: 11, h: 5, y0: 32, color: '#3d5a73', plain: true });
  b.blocks.push({ u: 110, v: 70, w: 12, d: 12, h: 0.8, y0: 37, color: '#e3e5e8', plain: true });
  b.blocks.push({ u: 190, v: 64, w: 76, d: 34, h: 11, color: pick(['#9fb3c4', '#b9bec4'], rnd), roof: 'flat', windows: 'bands' }); // cargo shed
  b.paved.push({ u: 190, v: 23, w: 80, d: 46 });
  for (let k = 0; k < 6; k++) dock(b, 172 + k * 5.6, 40, k < 2 ? 2 : 1);
  b.paved.push({ u: -20, v: 26, w: 200, d: 12 }); // the drop-off road
  stallRows(b, -255, -120, 3, 92);
  b.sign = { text: pick(['INTERNATIONAL AIRPORT', 'REGIONAL AIRPORT', 'SKYPORT'], rnd), bg: '#1e2a38', fg: '#ffffff' };
}

/** An elementary school: one storey of brick round a courtyard, a playground and a small field. */
export function primaryLayout(b: Building, rnd: () => number): void {
  const brick = pick(['#b86b4a', '#c9a77c', '#a8553f', '#d4b896'], rnd);
  b.blocks.push({ u: -10, v: 30, w: 46, d: 12, h: 4.6, color: brick, roof: 'flat' });
  b.blocks.push({ u: -27, v: 48, w: 12, d: 24, h: 4.6, color: brick, roof: 'flat' });
  b.blocks.push({ u: 8, v: 44, w: 14, d: 14, h: 7, color: '#e3dccb', roof: 'flat', plain: true }); // the gym
  b.blocks.push({ u: -10, v: 23.4, w: 8, d: 1.6, h: 0.3, y0: 3, color: '#2c5aa0', plain: true });
  b.blocks.push({ u: -6, v: 68, w: 26, d: 16, h: 0.06, color: '#3f9c32', plain: true }); // the field
  b.blocks.push({ u: 26, v: 64, w: 16, d: 16, h: 0.06, color: '#c49a6c', plain: true }); // the playground
  for (const [u, v, c] of [[22, 60, '#c0392b'], [30, 67, '#f2b134'], [24, 69, '#2c5aa0']] as const) b.blocks.push({ u, v, w: 2.5, d: 2.5, h: 2.4, color: c, plain: true });
  const n = b.spaces.length;
  stallRows(b, -36, 36, 3, 20);
  parkCars(b, rnd, n, 0.5);
  b.trees = [];
  for (let u = -b.w / 2 + 5; u < b.w / 2 - 4; u += 12) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
  b.sign = { text: `${pick(['MAPLE', 'LINCOLN', 'WASHINGTON', 'PINE HILL', 'RIVERSIDE'], rnd)} ELEMENTARY`, bg: '#2c5aa0', fg: '#ffffff' };
}

/** A community college: three brick halls round a quad, a glass library, and a big car park. */
export function collegeLayout(b: Building, rnd: () => number): void {
  const brick = pick(['#a8553f', '#9a6b52', '#c9a77c'], rnd);
  b.blocks.push({ u: 20, v: 74, w: 70, d: 18, h: 13, color: brick, roof: 'flat' });
  for (const s of [-1, 1]) b.blocks.push({ u: 20 + s * 30, v: 104, w: 16, d: 40, h: 10, color: brick, roof: 'flat' });
  b.blocks.push({ u: 20, v: 124, w: 34, d: 18, h: 9, color: '#8fb4c9', roof: 'flat', windows: 'curtain', glass: '#4f7fa8' });
  b.blocks.push({ u: 20, v: 102, w: 40, d: 24, h: 0.06, color: '#4fae3a', plain: true }); // the quad
  b.blocks.push({ u: 20, v: 102, w: 2, d: 24, h: 0.08, color: '#d9cdb5', plain: true });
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
  b.blocks.push({ u: -b.w / 2 + 14, v: 18, w: 12, d: 10, h: 6, color: pick(HOUSE_COLORS, rnd), roof: 'gable', rise: 2.6, roofColor: pick(ROOF_COLORS, rnd) });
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
