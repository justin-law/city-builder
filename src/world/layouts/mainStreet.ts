import type { Building } from '../buildings';
import { AWNINGS, BRICK, COPING, CORNICE, FRONT_DOORS, HOUSE_COLORS, ISLAND, localSpace, OFFICE_NAMES, REAL_ROOFS, REAL_WALLS, stallRows, underground, waterTank } from '../layoutParts';
import { styleKey } from '../regions';
import { corridorBalconies, pencilShops, regionalize, vendingMachines } from './regional';
import { hawkerCentre, pencilOffices, souk } from './regionalWork';
import { sizeOf } from '../sizes';

// ---- main street: corner shops, shopfronts, walk-ups and small offices

const SHOP_FRONTS = ['#d9c7a0', '#7a9c8e', '#c46d5e', '#e0b25a', '#6f7fa8', '#cdb9a0', '#8fa9c4', '#d98f6a'];
const UPPER_WINDOW = '#46597a', PATIO = '#d9cdb5', UMBRELLAS = ['#c0392b', '#1f6fb2', '#2e8b57', '#f2b134'];
const CORNER_NAMES: [string, string, string][] = [
  ['DAILY GRIND', '#5a3a26', '#f4e6cf'], ['CORNER GROCER', '#2e6b4f', '#f4efe0'], ['LUCKY NOODLE', '#b8322c', '#ffe9a8'], ['SCOOPS', '#f07ab0', '#ffffff'],
  ['THE HARDWARE STORE', '#c0392b', '#ffffff'], ['PAGE TURNER BOOKS', '#2f4f8f', '#f4efe0'], ['FRESH CUTS', '#20242c', '#ffd23f'],
];

/** Upper-floor windows on a block's street face (shops only get a shopfront band from the renderer). */
function upperWindows(b: Building, u: number, w: number, vFront: number, y: number): void {
  const n = Math.max(1, Math.floor(w / 3.2));
  for (let k = 0; k < n; k++) b.blocks.push({ u: u - w / 2 + (w / n) * (k + 0.5), v: vFront - 0.07, w: 1.4, d: 0.1, h: 1.5, y0: y, color: UPPER_WINDOW, plain: true });
}

/**
 * Small shops for a street, in one of five forms: a row of little shopfronts, shops with flats above,
 * a corner cafe with a patio, a neighbourhood market with its own few stalls, or a pair of standalone stores.
 */
export function shopsLayout(b: Building, rnd: () => number): void {
  // (a region's own: a hawker centre, a souk; see layouts/regionalWork.ts)
  if (styleKey(b) === 'hawkerCentre') { hawkerCentre(b, rnd); return; }
  if (styleKey(b) === 'souk') { souk(b, rnd); return; }
  if (sizeOf(b) !== 'medium') return shopsSized(b, rnd);
  const pick = <T,>(a: T[]) => a[(rnd() * a.length) | 0];
  const awning = (u: number, w: number, v: number, y = 3) => b.blocks.push({ u, v: v - 0.9, w: w - 1, d: 1.8, h: 0.25, y0: y, color: pick(AWNINGS), plain: true });
  const rearParking = (v: number, us: number[]) => { b.paved.push({ u: 0, v, w: 36, d: 9, noApron: true }); for (const u of us) b.spaces.push(localSpace(b, u, v, 1)); };
  const style = (rnd() * 5) | 0;
  if (style === 0) { // the classic row
    for (let k = 0; k < 4; k++) b.blocks.push({ u: -15 + k * 10, v: 9, w: 9.6, d: 12, h: 6 + rnd() * 4, color: pick(SHOP_FRONTS), roof: 'flat' });
    rearParking(22, [-15, -9, -3, 3, 9, 15]);
  } else if (style === 1) { // shops with flats above: three taller fronts, cornices, windows upstairs
    for (let k = 0; k < 3; k++) {
      const u = -13 + k * 13, h = 9.5 + ((rnd() * 2) | 0) * 3.2, wall = pick(BRICK);
      b.blocks.push({ u, v: 9, w: 12.6, d: 12, h, color: wall, roof: 'flat' });
      b.blocks.push({ u, v: 9, w: 13, d: 12.4, h: 0.7, y0: h, color: pick(CORNICE), plain: true });
      for (let y = 4.6; y + 1.8 < h; y += 3.2) upperWindows(b, u, 12.6, 3, y);
      awning(u, 12.6, 3);
    }
    rearParking(22, [-15, -9, -3, 3, 9, 15]);
    b.jobs = 24;
  } else if (style === 2) { // corner cafe with a patio, and a neighbour
    const [name, bg, fg] = pick(CORNER_NAMES);
    b.blocks.push({ u: -10, v: 10, w: 17, d: 13, h: 5.2, color: pick(SHOP_FRONTS), roof: 'flat' });
    b.blocks.push({ u: -10, v: 10, w: 17.4, d: 13.4, h: 0.6, y0: 5.2, color: bg, plain: true });
    awning(-10, 17, 3.5);
    b.blocks.push({ u: 10, v: 9, w: 17, d: 11, h: 0.06, color: PATIO, plain: true }); // patio
    for (const [du, dv] of [[-5, -2.5], [0, -2.5], [5, -2.5], [-2.5, 2], [2.5, 2]]) {
      b.blocks.push({ u: 10 + du, v: 9 + dv, w: 1.1, d: 1.1, h: 0.8, color: '#6b4a2e', plain: true }); // table
      b.blocks.push({ u: 10 + du, v: 9 + dv, w: 0.14, d: 0.14, h: 1.6, y0: 0.8, color: '#c8c8c0', plain: true });
      b.blocks.push({ u: 10 + du, v: 9 + dv, w: 2.6, d: 2.6, h: 0.22, y0: 2.4, color: pick(UMBRELLAS), plain: true }); // umbrella
    }
    for (const dv of [-5.3, 5.3]) b.blocks.push({ u: 10, v: 9 + dv, w: 17, d: 0.5, h: 0.7, color: ISLAND, plain: true }); // hedges
    rearParking(22, [-15, -9, -3, 3, 9, 15]);
    b.jobs = 12;
    b.sign = { text: name, bg, fg };
  } else if (style === 3) { // neighbourhood market: one wide store set back behind a few stalls
    const [name, bg, fg] = pick(CORNER_NAMES);
    b.blocks.push({ u: 0, v: 19.5, w: 32, d: 13, h: 5.6, color: pick(['#f4f1ea', '#e8e2d0', '#d9c7a0']), roof: 'flat' });
    b.blocks.push({ u: 0, v: 19.5, w: 32.4, d: 13.4, h: 0.9, y0: 5.6, color: bg, plain: true });
    awning(0, 30, 13);
    for (const [u, c] of [[-11, '#e8842a'], [-8.5, '#c0392b'], [8.5, '#5b9a3a'], [11, '#f2c14e']] as const) b.blocks.push({ u, v: 11.8, w: 1.8, d: 1.1, h: 0.9, color: c, plain: true }); // produce bins
    b.paved.push({ u: 0, v: 5.5, w: 36, d: 11 });
    for (const u of [-13.5, -10.8, -8.1, -5.4, 5.4, 8.1, 10.8, 13.5]) b.spaces.push(localSpace(b, u, 5.6, 1));
    b.jobs = 16;
    b.sign = { text: name, bg, fg };
  } else { // two standalone stores with a shared lot between
    const [name, bg, fg] = pick(CORNER_NAMES);
    b.blocks.push({ u: -12.5, v: 10, w: 13, d: 14, h: 4.8, color: pick(SHOP_FRONTS), roof: 'hip', rise: 1.8, roofColor: pick(REAL_ROOFS) });
    b.blocks.push({ u: 12.5, v: 10, w: 13, d: 14, h: 5.4, color: pick(SHOP_FRONTS), roof: 'flat' });
    b.blocks.push({ u: 12.5, v: 10, w: 13.4, d: 14.4, h: 0.7, y0: 5.4, color: bg, plain: true });
    awning(12.5, 13, 3);
    b.paved.push({ u: 0, v: 13, w: 11, d: 26 });
    for (const v of [6, 11.4, 16.8, 22.2]) { b.spaces.push(localSpace(b, -2.8, v, 1)); b.spaces.push(localSpace(b, 2.8, v, 1)); }
    b.jobs = 14;
    b.sign = { text: name, bg, fg };
  }
}

/**
 * Shops at another size, in the same five forms (the style is the first draw, as at medium, so a seed keeps its
 * look): on a small lot three little single-storey fronts, two with a flat above, a cafe, a corner market or one
 * store; on a large one deeper fronts rising to three or four floors, a cafe with a neighbour, a grocer behind
 * its own car park, or three stores round a lot.
 */
function shopsSized(b: Building, rnd: () => number): void {
  const pick = <T,>(a: T[]) => a[(rnd() * a.length) | 0];
  const big = sizeOf(b) === 'large', W = b.w, D = b.d;
  const awning = (u: number, w: number, v: number, y = 3) => b.blocks.push({ u, v: v - 0.9, w: w - 1, d: 1.8, h: 0.25, y0: y, color: pick(AWNINGS), plain: true });
  const fd = big ? 15 : 10, fv = (big ? 3 : 2.5) + fd / 2, front = fv - fd / 2, back = fv + fd / 2; // the fronts' depth, centre, street face and back
  // Parking behind across the lot: a row of four on a small lot, two rows of eight on a large one.
  const rearParking = () => {
    const d = D - back - 1.5, n = big ? 8 : 4;
    b.paved.push({ u: 0, v: back + 1 + d / 2, w: W - 2, d, noApron: true });
    for (const v of big ? [back + 5, back + 13] : [back + 1 + d / 2]) for (let k = 0; k < n; k++) b.spaces.push(localSpace(b, -W / 2 + 3 + ((W - 6) * k) / (n - 1), v, 1));
  };
  const style = (rnd() * 5) | 0;
  if (style === 0) { // the row: single storeys on a small lot, up to three floors on a large one
    const n = big ? 5 : 3, fw = (W - 2) / n;
    for (let k = 0; k < n; k++) {
      const u = -W / 2 + 1 + fw * (k + 0.5), h = big ? 6.4 + ((rnd() * 3) | 0) * 3.2 : 4.4 + rnd() * 2.4;
      b.blocks.push({ u, v: fv, w: fw - 0.4, d: fd, h, color: pick(SHOP_FRONTS), roof: 'flat' });
      for (let y = 4.6; y + 1.8 < h; y += 3.2) upperWindows(b, u, fw - 0.4, front, y);
    }
    rearParking();
  } else if (style === 1) { // shops with flats above: two fronts of two or three floors, or four of four or five
    const n = big ? 4 : 2, fw = (W - 1.4) / n;
    for (let k = 0; k < n; k++) {
      const u = -W / 2 + 0.7 + fw * (k + 0.5), h = (big ? 12.8 : 6.4) + ((rnd() * 2) | 0) * 3.2, wall = pick(BRICK);
      b.blocks.push({ u, v: fv, w: fw - 0.4, d: fd, h, color: wall, roof: 'flat' });
      b.blocks.push({ u, v: fv, w: fw, d: fd + 0.4, h: 0.7, y0: h, color: pick(CORNICE), plain: true });
      for (let y = 4.6; y + 1.8 < h; y += 3.2) upperWindows(b, u, fw - 0.4, front, y);
      awning(u, fw - 0.4, front);
    }
    rearParking();
  } else if (style === 2) { // corner cafe with a patio (and on a large lot a little shop beside it)
    const [name, bg, fg] = pick(CORNER_NAMES);
    const cw = big ? 18 : 14, pw = big ? 17 : 12.5, cu = -W / 2 + 1 + cw / 2, pu = cu + cw / 2 + 1 + pw / 2;
    b.blocks.push({ u: cu, v: fv, w: cw, d: fd, h: 5.2, color: pick(SHOP_FRONTS), roof: 'flat' });
    b.blocks.push({ u: cu, v: fv, w: cw + 0.4, d: fd + 0.4, h: 0.6, y0: 5.2, color: bg, plain: true });
    awning(cu, cw, front + 0.5);
    b.blocks.push({ u: pu, v: fv, w: pw, d: fd - 1, h: 0.06, color: PATIO, plain: true }); // patio
    const tables = big ? [[-5, -2.5], [0, -2.5], [5, -2.5], [-2.5, 2], [2.5, 2], [-5, 5], [5, 5]] : [[-3, -2], [3, -2], [0, 2]];
    for (const [du, dv] of tables) {
      b.blocks.push({ u: pu + du, v: fv + dv, w: 1.1, d: 1.1, h: 0.8, color: '#6b4a2e', plain: true }); // table
      b.blocks.push({ u: pu + du, v: fv + dv, w: 0.14, d: 0.14, h: 1.6, y0: 0.8, color: '#c8c8c0', plain: true });
      b.blocks.push({ u: pu + du, v: fv + dv, w: 2.6, d: 2.6, h: 0.22, y0: 2.4, color: pick(UMBRELLAS), plain: true }); // umbrella
    }
    for (const sv of [-1, 1]) b.blocks.push({ u: pu, v: fv + sv * (fd / 2 - 0.8), w: pw, d: 0.5, h: 0.7, color: ISLAND, plain: true }); // hedges
    if (big) { // the neighbour: one more little shop
      const nw = W / 2 - 1 - (pu + pw / 2 + 1), nu = W / 2 - 1 - nw / 2;
      b.blocks.push({ u: nu, v: fv, w: nw, d: fd, h: 4.6 + rnd(), color: pick(SHOP_FRONTS), roof: 'flat' });
      awning(nu, nw, front);
    }
    rearParking();
    b.sign = { text: name, bg, fg };
  } else if (style === 3) { // the market set back behind its stalls: a corner store, or a grocer with a car park
    const [name, bg, fg] = pick(CORNER_NAMES);
    const sd = big ? 15.5 : 9, sv = D - 0.3 - sd / 2, sf = sv - sd / 2, sw = W - (big ? 8 : 4);
    b.blocks.push({ u: 0, v: sv, w: sw, d: sd, h: big ? 6.4 : 5.2, color: pick(['#f4f1ea', '#e8e2d0', '#d9c7a0']), roof: 'flat' });
    b.blocks.push({ u: 0, v: sv, w: sw + 0.4, d: sd + 0.4, h: 0.9, y0: big ? 6.4 : 5.2, color: bg, plain: true });
    awning(0, sw - 2, sf);
    const bins = big ? [-15, -12.5, 12.5, 15] : [-9, -6.8, 6.8, 9];
    for (let k = 0; k < 4; k++) b.blocks.push({ u: bins[k], v: sf - 0.8, w: 1.8, d: 1.1, h: 0.9, color: ['#e8842a', '#c0392b', '#5b9a3a', '#f2c14e'][k], plain: true }); // produce bins
    if (big) stallRows(b, -W / 2 + 1, W / 2 - 1, 0.5, sf - 1.5);
    else {
      b.paved.push({ u: 0, v: (sf - 2.5) / 2, w: W - 2, d: sf - 2.5 });
      for (const u of [-12.2, -9.5, 9.5, 12.2]) b.spaces.push(localSpace(b, u, (sf - 2.5) / 2, 1));
    }
    b.sign = { text: name, bg, fg };
  } else { // standalone stores with a lot beside: one on a small lot, three on a large one
    const [name, bg, fg] = pick(CORNER_NAMES);
    const sd = big ? 15 : 13, sv = 2 + sd / 2, lu = big ? -7.5 : 5.5;
    const branded = (u: number) => {
      b.blocks.push({ u, v: sv, w: 13, d: sd, h: 5.4, color: pick(SHOP_FRONTS), roof: 'flat' });
      b.blocks.push({ u, v: sv, w: 13.4, d: sd + 0.4, h: 0.7, y0: 5.4, color: bg, plain: true });
      awning(u, 13, 2);
    };
    if (big) {
      b.blocks.push({ u: -20.5, v: sv, w: 13, d: sd, h: 4.8, color: pick(SHOP_FRONTS), roof: 'hip', rise: 1.8, roofColor: pick(REAL_ROOFS) });
      branded(5.5);
      b.blocks.push({ u: 20.5, v: sv, w: 13, d: sd, h: 4.6 + rnd() * 1.6, color: pick(SHOP_FRONTS), roof: 'hip', rise: 1.8, roofColor: pick(REAL_ROOFS) });
    } else {
      branded(-7.5);
      b.trees = [{ u: 12.5, v: 4, s: 0.8 }, { u: 12.5, v: 16, s: 0.8 }];
    }
    b.paved.push({ u: lu, v: D / 2, w: 11, d: D - 2 });
    for (let v = 5; v + 2.5 < D; v += 5.4) { b.spaces.push(localSpace(b, lu - 2.8, v, 1)); b.spaces.push(localSpace(b, lu + 2.8, v, 1)); }
    b.sign = { text: name, bg, fg };
  }
}

const PRACTICE_NAMES: [string, string, string][] = [
  ['DEWEY & HOWE, ATTORNEYS', '#20303c', '#e8d9a8'], ['BRIGHT SMILE DENTAL', '#2f8fa8', '#ffffff'], ['LEDGER & SONS CPA', '#2e4a63', '#f4efe0'],
  ['SPRAWL TITLE CO.', '#5a3a26', '#f4e6cf'], ['OAKMONT INSURANCE', '#2e6b4f', '#f4efe0'], ['PIXEL PUSHERS DESIGN', '#7a4a9a', '#ffffff'],
];

/**
 * Shopfronts for whatever frontage there is, from 10 m to 40 m: the building
 * that fills the gap between two bigger ones in a built-up street. It is as
 * many narrow fronts as fit (about one per 9 m), each its own height and
 * colour, shops below and flats above; a short one may be a single storey
 * under a tall sign. A deep lot has a yard behind for deliveries; a shallow
 * one is all building.
 */
export function storefrontLayout(b: Building, rnd: () => number): void {
  const z = sizeOf(b);
  const pick = <T,>(a: T[]) => a[(rnd() * a.length) | 0];
  const n = Math.max(1, Math.round(b.w / 9.5)), fw = (b.w - 0.2) / n; // (wall to wall with the next lot: see world/packing.ts)
  // (A large one is deeper, its fronts taller; a small one is all shop, one storey or one floor of flats above.)
  // (A sized one draws for the sign as the standard 20 m one would, so a seed keeps its look.)
  const deep = b.d >= 22, bd = deep ? (z === 'large' ? 14 : 12) : Math.max(8, b.d - (z === 'small' ? 6 : 4)), vc = 3 + bd / 2;
  const sign = z !== 'medium' ? rnd() < 0.3 : n <= 2 && rnd() < 0.3;
  for (let k = 0; k < n; k++) {
    const u = -b.w / 2 + 0.1 + fw * (k + 0.5);
    const h = sign ? 4.8 : z === 'large' ? 9.6 + ((rnd() * 3) | 0) * 3.2 : z === 'small' ? 4.2 + ((rnd() * 2) | 0) * 2.6 : 6.4 + ((rnd() * 4) | 0) * 3.2;
    b.blocks.push({ u, v: vc, w: fw - 0.15, d: bd, h, color: pick(rnd() < 0.55 ? BRICK : SHOP_FRONTS), roof: 'flat' });
    if (!sign && rnd() < (z === 'large' ? 1 : z === 'small' ? 0.4 : 0.6)) b.blocks.push({ u, v: vc, w: fw - 0.02, d: bd + 0.4, h: 0.6, y0: h - 0.8, color: pick(CORNICE), plain: true }); // (end to end with the next front's: overlapping, their faces would fight)
    for (let y = 4.6; y + 1.8 < h; y += 3.2) upperWindows(b, u, fw - 0.15, 3, y);
    b.blocks.push({ u, v: 2.2, w: fw - 1, d: 1.7, h: 0.25, y0: 3, color: pick(AWNINGS), plain: true });
  }
  if (sign) {
    const [name, bg, fg] = pick(CORNER_NAMES);
    b.blocks.push({ u: 0, v: 2.7, w: b.w - 1.4, d: 0.6, h: 2.2, y0: 4.6, color: bg, plain: true }); // (on the fronts, which stand at v 3: not in them, where its face would fight theirs)
    b.sign = { text: name, bg, fg };
  }
  if (z !== 'medium') { // (what a sized one holds is measured from its floors; its yard starts behind its deeper fronts)
    if (deep) {
      const yard = 4 + bd;
      b.paved.push({ u: 0, v: (yard + b.d) / 2, w: b.w - 2, d: b.d - yard - 1, noApron: true });
      for (let u = -b.w / 2 + 3; u <= b.w / 2 - 3; u += 3.2) b.spaces.push(localSpace(b, u, b.d - 4, 1));
    }
    underground(b, n * 2, 0, b.d - 2);
    regionalFront(b, rnd);
    return;
  }
  b.jobs = Math.round(n * (sign ? 3 : 4.5));
  // On a lot deeper than a shopfront needs, the stores run back in a lower wing (stock rooms, a workshop), leaving the yard behind.
  const yard = deep && b.d > 34 ? b.d - 12 : 15;
  if (yard > 15) b.blocks.push({ u: 0, v: (15 + yard) / 2, w: b.w - 1.6, d: yard - 15.4, h: 3.6 + ((rnd() * 2) | 0) * 3.2, color: pick(BRICK), roof: 'flat', plain: true });
  if (deep) {
    b.paved.push({ u: 0, v: (yard + b.d) / 2, w: b.w - 2, d: b.d - yard - 1, noApron: true });
    for (let u = -b.w / 2 + 3; u <= b.w / 2 - 3; u += 3.2) b.spaces.push(localSpace(b, u, b.d - 4, 1));
  }
  underground(b, n * 2, 0, b.d - 2); // (and the lane behind takes the rest)
  regionalFront(b, rnd);
}

/** A row of shopfronts in a pilot region (world/regions.ts): repainted, and roofed as there (see regional.ts). */
function regionalFront(b: Building, rnd: () => number): void {
  const style = styleKey(b);
  if (style && style !== 'mainStreet') regionalize(b, rnd, style);
  if (style === 'japanFront') { pencilShops(b, rnd); vendingMachines(b, rnd); }
}

/**
 * A walk-up apartment house for whatever frontage there is, from 12 m to 40 m:
 * three to six floors of brick, the other thing that fills a gap in a city
 * street. Three forms: a plain front with a cornice and a stoop, one with
 * bays, one with fire escapes. Wide ones are two or three houses in a row.
 */
export function walkupLayout(b: Building, rnd: () => number): void {
  const z = sizeOf(b);
  const pick = <T,>(a: T[]) => a[(rnd() * a.length) | 0];
  // In the US Northeast's cores (see regions.ts): a narrow one is now and then a triple-decker, three wooden flats one over
  // another; the brick ones have fire escapes on the street more often, and water tanks.
  const style = styleKey(b);
  if (style === 'tripleDecker') { tripleDecker(b, rnd); return; }
  const northeast = style === 'brickWalkup', regional = !!style && style !== 'walkup' && !northeast;
  const n = Math.max(1, Math.round(b.w / 14)), fw = (b.w - 0.2) / n; // (wall to wall with the next lot: see world/packing.ts)
  // A small one is a narrow house of two or three floors; a large one runs deeper and rises five or six.
  const bd = z === 'large' ? Math.min(17, b.d - 12) : z === 'small' ? Math.min(12, Math.max(9, b.d - 8)) : Math.min(14, Math.max(9, b.d - 9)), vc = 3.5 + bd / 2;
  let homes = 0;
  for (let k = 0; k < n; k++) {
    const u = -b.w / 2 + 0.1 + fw * (k + 0.5), floors = z === 'large' ? 5 + ((rnd() * 2) | 0) : z === 'small' ? 2 + ((rnd() * 2) | 0) : 3 + ((rnd() * 4) | 0), h = floors * 3.2, brick = pick(BRICK), form = (rnd() * 3) | 0;
    b.blocks.push({ u, v: vc, w: fw - 0.15, d: bd, h, color: brick, roof: 'flat' });
    b.blocks.push({ u, v: vc - bd / 2 - 0.3, w: fw - 0.02, d: 0.8, h: 1, y0: h - 0.7, color: pick(CORNICE), plain: true }); // (end to end with the next house's: overlapping, the two would fight)
    if (form === 1) for (const du of fw > 9 ? [-fw / 4, fw / 4] : [0]) b.blocks.push({ u: u + du, v: vc - bd / 2 - 0.7, w: Math.min(3.4, fw * 0.3), d: 1.4, h: h - 3.2, y0: 3.2, color: '#e9e2d3', roof: 'flat' }); // bays
    // A fire escape on the street face of the taller ones (the bays leave it no room).
    if (((form === 2 && !regional) || (northeast && form === 0 && rnd() < 0.5)) && h > 6.4) b.blocks.push({ u: u + fw * 0.2, v: vc - bd / 2 - 0.45, w: Math.min(3, fw * 0.3), d: 0.9, h: h - 6.4, y0: 3.4, color: '#33363b', plain: true, fireEscape: true });
    b.blocks.push({ u: u - fw * 0.2, v: vc - bd / 2 - 1.1, w: 2, d: 2.2, h: 1, color: '#b9b2a4', plain: true }); // the stoop
    if (rnd() < (northeast ? 0.55 : regional ? 0 : 0.4)) waterTank(b, u - 1, vc + 1, h, 2.6); // a roof tank
    homes += Math.max(2, Math.round((fw / 7) * floors * 0.7));
  }
  // On a deep lot the house runs back in a rear wing (more flats), leaving a yard behind.
  const back = vc + bd / 2, yard = b.d > 34 ? b.d - 12 : back;
  if (yard > back + 6) {
    const floors = 2 + ((rnd() * 2) | 0);
    b.blocks.push({ u: 0, v: (back + yard) / 2, w: b.w - 1.6, d: yard - back - 0.4, h: floors * 3.2, color: pick(BRICK), roof: 'flat' });
    homes += Math.max(1, Math.round(((b.w - 1.6) * (yard - back)) / 90 * floors * 0.5));
  }
  b.households = homes;
  if (regional) regionalize(b, rnd, style!);
  if (style === 'tubeHouse') pencilShops(b, rnd); // (Vietnam's tube houses: narrow, each its own height)
  if (style === 'japanWalkup') corridorBalconies(b);
  if (b.d >= 24) {
    b.paved.push({ u: 0, v: (yard + b.d) / 2 + 0.5, w: b.w - 2, d: b.d - yard - 1, noApron: true });
    for (let u = -b.w / 2 + 3; u <= b.w / 2 - 3; u += 3.2) b.spaces.push(localSpace(b, u, b.d - 4, 1));
  }
  underground(b, Math.ceil(homes * 0.6), 0, b.d - 2);
}

/**
 * A triple-decker (see walkupLayout): a three-storey wooden house of three flats, painted, a flat roof under a
 * bracketed cornice, and porches stacked one over another down one side of the front, on posts, the stair up to
 * the first. Parking down the back. The porch rails and posts are only drawn up close.
 */
function tripleDecker(b: Building, rnd: () => number): void {
  const pick = <T,>(a: T[]) => a[(rnd() * a.length) | 0];
  const wall = rnd() < 0.5 ? pick(HOUSE_COLORS) : pick(['#c9b79a', '#9fb2a4', '#d8c7a2', '#b9a28a', '#a7b8c4']), trim = '#f2ede2';
  // (the house to one side of the lot, the drive down the other: su is the house's side, and its porches')
  const su = rnd() < 0.5 ? -1 : 1, du = -su * (b.w / 2 - 1.6), hu = su * 1.7;
  const w = Math.min(9.5, b.w - 3.8), d = Math.min(15, b.d - 9), front = 4.5, h = 9.6;
  b.blocks.push({ u: hu, v: front + d / 2, w, d, h, color: wall, roof: 'flat' });
  b.blocks.push({ u: hu, v: front + 0.2, w: w + 0.5, d: 1, h: 0.7, y0: h - 0.4, color: trim, plain: true }); // the cornice
  // Porches, one to a floor, on the side with the door, under a roof of their own.
  const pw = w * 0.55, pu = hu + su * (w / 2 - pw / 2), pv = front - 1.1;
  for (let f = 0; f < 3; f++) {
    const y = 0.6 + f * 3.2;
    b.blocks.push({ u: pu, v: pv, w: pw, d: 2.2, h: 0.25, y0: y, color: trim, plain: true });
    b.blocks.push({ u: pu, v: pv - 1.05, w: pw, d: 0.1, h: 0.9, y0: y + 0.25, color: trim, plain: true, detail: true }); // its rail
  }
  b.blocks.push({ u: pu, v: pv, w: pw + 0.2, d: 2.4, h: 0.2, y0: h - 0.2, color: trim, plain: true }); // the porch roof
  for (const e of [-1, 1]) b.blocks.push({ u: pu + e * (pw / 2 - 0.15), v: pv - 0.95, w: 0.25, d: 0.25, h: h - 0.6, y0: 0.6, color: trim, plain: true, detail: true }); // posts
  b.blocks.push({ u: pu - su * (pw / 2 + 0.6), v: pv - 0.4, w: 1.1, d: 1.6, h: 0.6, color: trim, plain: true }); // the steps
  b.households = 3;
  // The drive past the house to parking at the back.
  b.paved.push({ u: du, v: b.d / 2, w: 2.8, d: b.d - 0.5 });
  b.spaces.push(localSpace(b, du, b.d - 4, 1), localSpace(b, du, 2.8, 1));
  b.trees = rnd() < 0.6 ? [{ u: hu, v: Math.min(b.d - 3, front + d + 3), s: 0.8 }] : [];
}

/**
 * Small offices for a street or avenue, in one of four forms: a three-storey brick professional building,
 * a two-storey glass low-rise, a pair of houses turned into practices, or a walk-in clinic.
 */
export function smallOfficeLayout(b: Building, rnd: () => number): void {
  if (styleKey(b) === 'pencilOffices') { pencilOffices(b, rnd); return; } // (Japan's, Korea's, China's: layouts/regionalWork.ts)
  if (sizeOf(b) !== 'medium') return smallOfficeSized(b, rnd);
  const pick = <T,>(a: T[]) => a[(rnd() * a.length) | 0];
  const lotBehind = () => { stallRows(b, -18, 18, 18, 37.5); b.paved.push({ u: 16, v: 9, w: 5, d: 18 }); }; // parking behind, a drive down the side
  const style = (rnd() * 4) | 0;
  if (style === 0) { // brick professional building
    const [name, bg, fg] = pick(PRACTICE_NAMES);
    b.blocks.push({ u: -3, v: 10, w: 26, d: 13, h: 10.6, color: pick(BRICK), roof: 'flat' });
    b.blocks.push({ u: -3, v: 10, w: 26.4, d: 13.4, h: 0.8, y0: 10.6, color: pick(CORNICE), plain: true });
    b.blocks.push({ u: -3, v: 2.9, w: 5, d: 1.6, h: 0.3, y0: 3, color: bg, plain: true }); // entrance canopy
    lotBehind();
    b.jobs = 48;
    b.sign = { text: name, bg, fg };
  } else if (style === 1) { // glass low-rise
    const [name, bg, fg] = pick(OFFICE_NAMES);
    b.blocks.push({ u: -3, v: 10, w: 28, d: 13, h: 7.6, color: pick(['#9fc3d6', '#8fb4c9', '#b9d2de']), roof: 'flat', windows: 'bands', glass: '#4f7fa8' });
    b.blocks.push({ u: -3, v: 10, w: 28.5, d: 13.5, h: 0.5, y0: 7.6, color: '#c8ccd2', plain: true });
    b.blocks.push({ u: -3, v: 3.2, w: 6, d: 0.2, h: 3.1, color: '#34425c', plain: true }); // glazed entrance
    lotBehind();
    b.jobs = 40;
    b.sign = { text: name, bg, fg };
  } else if (style === 2) { // two houses turned into practices, each with a shingle out front
    for (const su of [-1, 1]) {
      const [, bg] = pick(PRACTICE_NAMES);
      b.blocks.push({ u: su * 10, v: 12, w: 13, d: 11, h: 6.2, color: pick(REAL_WALLS), roof: 'hip', rise: 2.4, roofColor: pick(REAL_ROOFS) });
      b.blocks.push({ u: su * 10, v: 6.44, w: 1.2, d: 0.12, h: 2.1, color: pick(FRONT_DOORS), plain: true });
      b.blocks.push({ u: su * 10, v: 3.2, w: 1.2, d: 6.4, h: 0.05, color: COPING, plain: true }); // front walk
      b.blocks.push({ u: su * 10 + 3, v: 2.2, w: 0.2, d: 0.2, h: 1.6, color: '#f4f0e6', plain: true }); // shingle post
      b.blocks.push({ u: su * 10 + 3, v: 2.2, w: 2, d: 0.14, h: 0.8, y0: 1.2, color: bg, plain: true });
    }
    b.paved.push({ u: 0, v: 12, w: 5, d: 24 });
    stallRows(b, -18, 18, 24, 37.5);
    b.trees = [{ u: -17, v: 3, s: 0.8 }, { u: 17, v: 3, s: 0.8 }];
    b.jobs = 14;
  } else { // walk-in clinic: one storey, a coloured band and a cross
    const band = pick(['#2f8fa8', '#c0392b', '#2e8b57']);
    b.blocks.push({ u: -2, v: 11, w: 30, d: 14, h: 4.8, color: '#f4f1ea', roof: 'flat' });
    b.blocks.push({ u: -2, v: 11, w: 30.4, d: 14.4, h: 0.8, y0: 3.9, color: band, plain: true });
    b.blocks.push({ u: -2, v: 2.6, w: 8, d: 3, h: 0.3, y0: 3.2, color: band, plain: true }); // drop-off canopy
    for (const du of [-3.5, 3.5]) b.blocks.push({ u: -2 + du, v: 1.4, w: 0.3, d: 0.3, h: 3.2, color: '#d8d8d2', plain: true });
    b.blocks.push({ u: 9, v: 3.9, w: 0.5, d: 0.12, h: 1.9, y0: 5.4, color: band, plain: true }); // a cross on the parapet
    b.blocks.push({ u: 9, v: 3.9, w: 1.9, d: 0.12, h: 0.5, y0: 6.1, color: band, plain: true });
    lotBehind();
    b.jobs = 30;
    b.sign = { text: pick(['URGENT-ISH CARE', 'WALK-IN CLINIC', 'FAMILY MEDICINE']), bg: band, fg: '#ffffff' };
  }
}

/**
 * Small offices at another size, in the same four forms (style first, as at medium): on a small lot a two-storey
 * brick or glass block, one house turned practice or a little clinic; on a large one a four-storey professional
 * building, a three-storey glass block, three houses, or a two-storey medical building. Parking behind to match.
 */
function smallOfficeSized(b: Building, rnd: () => number): void {
  const pick = <T,>(a: T[]) => a[(rnd() * a.length) | 0];
  const big = sizeOf(b) === 'large', W = b.w, D = b.d;
  const fd = big ? 16 : 11, fv = (big ? 3 : 2.5) + fd / 2, front = fv - fd / 2, back = fv + fd / 2; // the building's depth, centre, front and back
  const lotBehind = () => { stallRows(b, -W / 2 + 1, W / 2 - 1, back + 2, D - 0.5); b.paved.push({ u: W / 2 - 3.5, v: (back + 2) / 2, w: 5, d: back + 2 }); };
  const bw = big ? 36 : 20, bu = -W / 2 + 1 + bw / 2; // the main block, left of the drive
  const style = (rnd() * 4) | 0;
  if (style === 0) { // brick professional building
    const [name, bg, fg] = pick(PRACTICE_NAMES), h = big ? 14.2 : 7.2;
    b.blocks.push({ u: bu, v: fv, w: bw, d: fd, h, color: pick(BRICK), roof: 'flat' });
    b.blocks.push({ u: bu, v: fv, w: bw + 0.4, d: fd + 0.4, h: 0.8, y0: h, color: pick(CORNICE), plain: true });
    b.blocks.push({ u: bu, v: front - 0.6, w: big ? 7 : 4, d: 1.2, h: 0.3, y0: 3, color: bg, plain: true }); // entrance canopy
    lotBehind();
    b.sign = { text: name, bg, fg };
  } else if (style === 1) { // glass block: two floors, or three
    const [name, bg, fg] = pick(OFFICE_NAMES), h = big ? 11.2 : 7.6, gw = bw + 2;
    b.blocks.push({ u: bu + 1, v: fv, w: gw, d: fd, h, color: pick(['#9fc3d6', '#8fb4c9', '#b9d2de']), roof: 'flat', windows: 'bands', glass: '#4f7fa8' });
    b.blocks.push({ u: bu + 1, v: fv, w: gw + 0.4, d: fd + 0.4, h: 0.5, y0: h, color: '#c8ccd2', plain: true });
    b.blocks.push({ u: bu + 1, v: front - 0.2, w: big ? 8 : 5, d: 0.2, h: 3.1, color: '#34425c', plain: true }); // glazed entrance
    lotBehind();
    b.sign = { text: name, bg, fg };
  } else if (style === 2) { // houses turned into practices: one, or three with drives between
    const us = big ? [-W / 2 + 7.5, 0, W / 2 - 7.5] : [-W / 2 + 8.5], hv = big ? 14 : 9, hf = hv - 5.5;
    for (const u of us) {
      const [, bg] = pick(PRACTICE_NAMES);
      b.blocks.push({ u, v: hv, w: 13, d: 11, h: 6.2, color: pick(REAL_WALLS), roof: 'hip', rise: 2.4, roofColor: pick(REAL_ROOFS) });
      b.blocks.push({ u, v: hf - 0.06, w: 1.2, d: 0.12, h: 2.1, color: pick(FRONT_DOORS), plain: true });
      b.blocks.push({ u, v: hf / 2, w: 1.2, d: hf, h: 0.05, color: COPING, plain: true }); // front walk
      b.blocks.push({ u: u + 3, v: Math.min(2.2, hf - 1), w: 0.2, d: 0.2, h: 1.6, color: '#f4f0e6', plain: true }); // shingle post
      b.blocks.push({ u: u + 3, v: Math.min(2.2, hf - 1), w: 2, d: 0.14, h: 0.8, y0: 1.2, color: bg, plain: true });
    }
    const top = hv + 7.5; // the lot behind the houses, the drive in from the street
    b.paved.push({ u: big ? (us[0] + us[1]) / 2 : W / 2 - 3.5, v: top / 2, w: 5, d: top });
    stallRows(b, -W / 2 + 1, W / 2 - 1, top, D - 0.5);
    b.trees = big ? [{ u: W / 2 - 1.5, v: 3, s: 0.8 }, { u: 10, v: 3, s: 0.8 }] : [{ u: 4.5, v: 3, s: 0.8 }];
  } else { // a clinic: one storey, or a two-storey medical building; a coloured band and a cross either way
    const band = pick(['#2f8fa8', '#c0392b', '#2e8b57']), h = big ? 8 : 4.8, cw = big ? 34 : 22, cu = -W / 2 + 1 + cw / 2;
    b.blocks.push({ u: cu, v: fv, w: cw, d: fd, h, color: '#f4f1ea', roof: 'flat' });
    b.blocks.push({ u: cu, v: fv, w: cw + 0.4, d: fd + 0.4, h: 0.8, y0: h - 0.9, color: band, plain: true });
    b.blocks.push({ u: cu, v: front - 1, w: big ? 10 : 6, d: 2, h: 0.3, y0: 3.2, color: band, plain: true }); // drop-off canopy
    for (const du of big ? [-4.5, 4.5] : [-2.5, 2.5]) b.blocks.push({ u: cu + du, v: front - 1.6, w: 0.3, d: 0.3, h: 3.2, color: '#d8d8d2', plain: true });
    const xu = cu + cw / 2 - 3;
    b.blocks.push({ u: xu, v: front + 0.4, w: 0.5, d: 0.12, h: 1.9, y0: h + 0.6, color: band, plain: true }); // a cross on the parapet
    b.blocks.push({ u: xu, v: front + 0.4, w: 1.9, d: 0.12, h: 0.5, y0: h + 1.3, color: band, plain: true });
    lotBehind();
    b.sign = { text: pick(['URGENT-ISH CARE', 'WALK-IN CLINIC', 'FAMILY MEDICINE']), bg: band, fg: '#ffffff' };
  }
}
