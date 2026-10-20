import type { Building, BuildingKind } from '../buildings';
import { canopy, dock, localSpace, pick, stallRows, underground } from '../layoutParts';
import { sizeOf } from '../sizes';
import { SERVICE } from '../../sim/fleets';

// ---- emergency and civic services: each has bays for its own vehicles (see sim/fleets.ts)

/** How long the painted bay at a home dock is: a truck's, or the service vehicle's that lives there. */
export const bayLength = (kind: BuildingKind) => (SERVICE[kind] ? SERVICE[kind]!.len + 1.2 : 15);

/** The landfill's garbage trucks park beside the weighbridge. (Also given to landfills from older saves.) */
export function landfillDocks(b: Building): void {
  for (const u of [-24.5, -20.5, -16.5]) dock(b, u, 17, 2);
}

const POLICE_NAMES = ['POLICE DEPT.', 'METRO POLICE', 'COUNTY SHERIFF'], FIRE_NAMES = ['FIRE STATION 1', 'ENGINE CO. 7', 'FIRE & RESCUE'];
const HOSPITAL_NAMES = ['GENERAL HOSPITAL', 'ST. ELSEWHERE MEDICAL', 'MERCY REGIONAL'], CEMETERY_NAMES = ['EVERGREEN CEMETERY', 'ETERNAL REST', 'SHADY ACRES MEMORIAL'];

/** A police station: a two-storey block with a blue band, a garage wing, and patrol cars lined up out front. */
export function policeLayout(b: Building, rnd: () => number): void {
  if (sizeOf(b) === 'tall') return policeTall(b, rnd);
  if (sizeOf(b) !== 'medium') return policeSized(b, rnd, sizeOf(b) === 'large');
  const wall = ['#c9c2b2', '#b9a892', '#d5d8dc'][(rnd() * 3) | 0], flip = rnd() < 0.5 ? -1 : 1;
  b.blocks.push({ u: -flip * 9, v: 38, w: 34, d: 20, h: 8, color: wall, roof: 'flat', windows: 'bands', glass: '#3f5f86' });
  b.blocks.push({ u: -flip * 9, v: 38, w: 34.4, d: 20.4, h: 1, y0: 8, color: '#1f3f7a', plain: true });
  b.blocks.push({ u: flip * 18, v: 38, w: 16, d: 16, h: 5, color: wall, roof: 'flat', plain: true }); // garage
  for (const du of [-4, 4]) b.blocks.push({ u: flip * 18 + du, v: 29.9, w: 5.4, d: 0.2, h: 3.6, color: '#4a5260', plain: true });
  b.blocks.push({ u: -flip * 9, v: 26.5, w: 9, d: 3, h: 0.5, y0: 3.4, color: '#1f3f7a', plain: true }); // porch
  for (const du of [-3.8, 3.8]) b.blocks.push({ u: -flip * 9 + du, v: 25.4, w: 0.4, d: 0.4, h: 3.4, color: '#d8d8d2', plain: true });
  b.blocks.push({ u: -flip * 24, v: 24, w: 0.3, d: 0.3, h: 11, color: '#d8d8d2', plain: true }); // flagpole
  b.blocks.push({ u: -flip * 24 + 1.1, v: 24, w: 2, d: 0.1, h: 1.3, y0: 9.5, color: '#b8201c', plain: true });
  b.paved.push({ u: 0, v: 13, w: 56, d: 26 });
  for (let k = 0; k < 4; k++) dock(b, flip * (10 + k * 3.6), 15, 2);
  for (let k = 0; k < 6; k++) b.spaces.push(localSpace(b, -flip * (4 + k * 3), 9, 1));
  b.trees = [{ u: -flip * 26, v: 50, s: 1 }, { u: flip * 27, v: 50, s: 0.9 }];
  b.sign = { text: POLICE_NAMES[(rnd() * POLICE_NAMES.length) | 0], bg: '#1f3f7a', fg: '#ffffff' };
}

/**
 * A neighbourhood substation (small: two storeys, a one-door garage, two patrol cars) or a headquarters (large:
 * three storeys with a rear wing, a radio mast, a three-door motor pool and six cars).
 */
function policeSized(b: Building, rnd: () => number, big: boolean): void {
  const wall = pick(['#c9c2b2', '#b9a892', '#d5d8dc'], rnd), flip = rnd() < 0.5 ? -1 : 1;
  const mu = -flip * (big ? 12 : 8), mv = big ? 46 : 28, mw = big ? 40 : 24, md = big ? 22 : 14, mh = big ? 11.5 : 7;
  const gu = flip * (big ? 25 : 15), gw = big ? 26 : 12, gd = big ? 20 : 12, front = mv - md / 2;
  b.blocks.push({ u: mu, v: mv, w: mw, d: md, h: mh, color: wall, roof: 'flat', windows: 'bands', glass: '#3f5f86' });
  b.blocks.push({ u: mu, v: mv, w: mw + 0.4, d: md + 0.4, h: 1, y0: mh, color: '#1f3f7a', plain: true });
  if (big) {
    b.blocks.push({ u: mu, v: 66, w: 26, d: 14, h: 7.5, color: wall, roof: 'flat', windows: 'bands', glass: '#3f5f86' }); // rear wing
    b.blocks.push({ u: mu - flip * 12, v: 50, w: 0.4, d: 0.4, h: 9, y0: mh + 1, color: '#9aa0a6', plain: true }); // radio mast
  }
  b.blocks.push({ u: gu, v: mv, w: gw, d: gd, h: 5, color: wall, roof: 'flat', plain: true }); // garage
  for (const du of big ? [-8, 0, 8] : [0]) b.blocks.push({ u: gu + du, v: mv - gd / 2 - 0.1, w: 5.4, d: 0.2, h: 3.6, color: '#4a5260', plain: true });
  const pw = big ? 11 : 7, py = big ? 3.6 : 3.2; // porch
  b.blocks.push({ u: mu, v: front - 1.5, w: pw, d: 3, h: 0.5, y0: py, color: '#1f3f7a', plain: true });
  for (const su of [-1, 1]) b.blocks.push({ u: mu + su * (pw / 2 - 0.7), v: front - 2.6, w: 0.4, d: 0.4, h: py, color: '#d8d8d2', plain: true });
  const fu = -flip * (big ? 36 : 20), fv = big ? 30 : 16, fh = big ? 13 : 9; // flagpole
  b.blocks.push({ u: fu, v: fv, w: 0.3, d: 0.3, h: fh, color: '#d8d8d2', plain: true });
  b.blocks.push({ u: fu + 1.1, v: fv, w: 2, d: 0.1, h: 1.3, y0: fh - 1.5, color: '#b8201c', plain: true });
  b.paved.push({ u: 0, v: front / 2 - 1, w: b.w - 2, d: front - 2 });
  for (let k = 0; k < (big ? 6 : 2); k++) dock(b, flip * ((big ? 8 : 10) + k * 3.6), big ? 18 : 11, 2);
  for (let k = 0; k < (big ? 12 : 4); k++) b.spaces.push(localSpace(b, -flip * ((big ? 4 : 3) + k * 3), big ? 9 : 7, 1));
  b.trees = big ? [{ u: -flip * 36, v: 68, s: 1 }, { u: flip * 26, v: 68, s: 0.9 }, { u: flip * 36, v: 66, s: 1.1 }] : [{ u: -flip * 19, v: 38, s: 1 }, { u: flip * 19, v: 38, s: 0.9 }];
  b.sign = { text: pick(POLICE_NAMES, rnd), bg: '#1f3f7a', fg: '#ffffff' };
}

/**
 * A downtown police headquarters (tall): six storeys of offices and cells on a small lot, a blue band under the
 * roof and a radio mast on it, a one-storey motor pool beside, three patrol cars at the kerb and the rest of
 * the fleet underground.
 */
function policeTall(b: Building, rnd: () => number): void {
  const wall = pick(['#c9c2b2', '#b9a892', '#d5d8dc'], rnd), flip = rnd() < 0.5 ? -1 : 1, H = 21;
  const tu = -flip * 7, tv = 26, tw = 22, td = 16;
  b.blocks.push({ u: tu, v: tv, w: tw, d: td, h: H, color: wall, roof: 'flat', windows: 'bands', glass: '#3f5f86' });
  b.blocks.push({ u: tu, v: tv, w: tw + 0.4, d: td + 0.4, h: 1.2, y0: H, color: '#1f3f7a', plain: true });
  b.blocks.push({ u: tu, v: tv - td / 2 - 0.2, w: tw + 0.4, d: 0.4, h: 1, y0: 3.6, color: '#1f3f7a', plain: true }); // the band over the door
  b.blocks.push({ u: tu + flip * 5, v: tv + 3, w: 6, d: 5, h: 2.5, y0: H, color: '#9aa0a6', plain: true }); // plant room
  b.blocks.push({ u: tu - flip * 6, v: tv + 4, w: 0.4, d: 0.4, h: 12, y0: H, color: '#9aa0a6', plain: true }); // radio mast
  b.blocks.push({ u: flip * 13.5, v: 28, w: 12, d: 14, h: 5, color: wall, roof: 'flat', plain: true }); // motor pool
  b.blocks.push({ u: flip * 13.5, v: 20.9, w: 5.4, d: 0.2, h: 3.6, color: '#4a5260', plain: true });
  b.blocks.push({ u: -flip * 19, v: 12, w: 0.3, d: 0.3, h: 10, color: '#d8d8d2', plain: true }); // flagpole
  b.blocks.push({ u: -flip * 19 + 1.1, v: 12, w: 2, d: 0.1, h: 1.3, y0: 8.5, color: '#b8201c', plain: true });
  b.paved.push({ u: 0, v: 8, w: b.w - 2, d: 15 });
  for (let k = 0; k < 3; k++) dock(b, flip * (10 + k * 3.6), 12, 2);
  for (let k = 0; k < 3; k++) b.spaces.push(localSpace(b, -flip * (4 + k * 3), 7, 1));
  underground(b, 8, flip * 13.5, 20); // (the motor pool's ramp)
  b.trees = [{ u: flip * 14, v: 37.5, s: 0.9 }];
  b.sign = { text: pick(POLICE_NAMES, rnd), bg: '#1f3f7a', fg: '#ffffff' };
}

/** A fire station: brick, two tall bay doors with the engines on the apron, a hose tower at the back. */
export function fireLayout(b: Building, rnd: () => number): void {
  if (sizeOf(b) === 'tall') return fireTall(b, rnd);
  if (sizeOf(b) !== 'medium') return fireSized(b, rnd, sizeOf(b) === 'large');
  const brick = ['#a8402f', '#b5553c', '#8e3a2f'][(rnd() * 3) | 0], flip = rnd() < 0.5 ? -1 : 1;
  b.blocks.push({ u: flip * 12, v: 36, w: 24, d: 22, h: 7, color: brick, roof: 'flat', plain: true }); // apparatus bay
  for (const du of [-5.5, 5.5]) {
    b.blocks.push({ u: flip * 12 + du, v: 24.9, w: 7, d: 0.2, h: 5, color: '#e9e4d8', plain: true });
    for (const y of [1.2, 2.4, 3.6]) b.blocks.push({ u: flip * 12 + du, v: 24.85, w: 6.4, d: 0.2, h: 0.7, y0: y, color: '#40566e', plain: true }); // glazed panels
  }
  b.blocks.push({ u: -flip * 13, v: 37, w: 22, d: 18, h: 8.2, color: brick, roof: 'flat', windows: 'bands' }); // quarters
  b.blocks.push({ u: -flip * 13, v: 37, w: 22.4, d: 18.4, h: 0.9, y0: 8.2, color: '#efe9da', plain: true });
  b.blocks.push({ u: -flip * 21, v: 46, w: 5, d: 5, h: 17, color: brick, plain: true }); // hose tower
  b.blocks.push({ u: -flip * 21, v: 46, w: 5.4, d: 5.4, h: 1, y0: 17, color: '#efe9da', plain: true });
  b.paved.push({ u: flip * 12, v: 12.5, w: 28, d: 25 });
  for (const du of [-5.5, 5.5]) dock(b, flip * 12 + du, 15, 2);
  b.paved.push({ u: -flip * 14, v: 9, w: 22, d: 16 });
  for (let k = 0; k < 6; k++) b.spaces.push(localSpace(b, -flip * (5 + k * 3), 8, 1));
  b.sign = { text: FIRE_NAMES[(rnd() * FIRE_NAMES.length) | 0], bg: '#b8201c', fg: '#ffffff' };
}

/**
 * A single-bay village station with one engine and two-storey quarters (small), or a four-bay headquarters
 * with three-storey offices, four engines and a drill tower over a training yard (large).
 */
function fireSized(b: Building, rnd: () => number, big: boolean): void {
  const brick = pick(['#a8402f', '#b5553c', '#8e3a2f'], rnd), flip = rnd() < 0.5 ? -1 : 1;
  const au = flip * (big ? 17 : 10), av = big ? 41 : 28, aw = big ? 40 : 14, ad = big ? 26 : 18, bays = big ? [-15, -5, 5, 15] : [0];
  b.blocks.push({ u: au, v: av, w: aw, d: ad, h: big ? 8 : 6.5, color: brick, roof: 'flat', plain: true }); // apparatus bay
  for (const du of bays) {
    b.blocks.push({ u: au + du, v: av - ad / 2 - 0.1, w: 7, d: 0.2, h: 5, color: '#e9e4d8', plain: true });
    for (const y of [1.2, 2.4, 3.6]) b.blocks.push({ u: au + du, v: av - ad / 2 - 0.15, w: 6.4, d: 0.2, h: 0.7, y0: y, color: '#40566e', plain: true }); // glazed panels
  }
  const qu = -flip * (big ? 21 : 10), qv = big ? 42 : 29, qw = big ? 30 : 17, qd = big ? 24 : 16, qh = big ? 11.5 : 7.4;
  b.blocks.push({ u: qu, v: qv, w: qw, d: qd, h: qh, color: brick, roof: 'flat', windows: 'bands' }); // quarters
  b.blocks.push({ u: qu, v: qv, w: qw + 0.4, d: qd + 0.4, h: 0.9, y0: qh, color: '#efe9da', plain: true });
  const tu = -flip * (big ? 31 : 17), tv = big ? 64 : 38, ts = big ? 5 : 4, th = big ? 22 : 13;
  b.blocks.push({ u: tu, v: tv, w: ts, d: ts, h: th, color: brick, plain: true }); // hose (or drill) tower
  b.blocks.push({ u: tu, v: tv, w: ts + 0.4, d: ts + 0.4, h: 1, y0: th, color: '#efe9da', plain: true });
  if (big) b.paved.push({ u: -flip * 20, v: 66, w: 34, d: 18 }); // training yard
  const apron = av - ad / 2 - 1;
  b.paved.push({ u: au, v: apron / 2, w: aw + 4, d: apron });
  for (const du of bays) dock(b, au + du, big ? 15 : 12, 2);
  b.paved.push(big ? { u: -flip * 22, v: 10, w: 32, d: 20 } : { u: -flip * 11, v: 8, w: 18, d: 14 });
  for (let k = 0; k < (big ? 9 : 4); k++) b.spaces.push(localSpace(b, -flip * ((big ? 9 : 5) + k * (big ? 3.2 : 3.4)), big ? 8 : 7, 1));
  if (big) b.trees = [{ u: flip * 10, v: 68, s: 1 }, { u: flip * 28, v: 70, s: 0.9 }];
  b.sign = { text: pick(FIRE_NAMES, rnd), bg: '#b8201c', fg: '#ffffff' };
}

/**
 * A city firehouse (tall): two engine bays and the watch room at street level, four storeys of offices,
 * quarters and the training floor over them, and the hose tower up the back corner.
 */
function fireTall(b: Building, rnd: () => number): void {
  const brick = pick(['#a8402f', '#b5553c', '#8e3a2f'], rnd), flip = rnd() < 0.5 ? -1 : 1;
  const bu = flip * 7, front = 13;
  b.blocks.push({ u: bu, v: 22, w: 22, d: 18, h: 7, color: brick, roof: 'flat', plain: true }); // apparatus bay
  for (const du of [-5.5, 5.5]) {
    b.blocks.push({ u: bu + du, v: front - 0.1, w: 7, d: 0.2, h: 5, color: '#e9e4d8', plain: true });
    for (const y of [1.2, 2.4, 3.6]) b.blocks.push({ u: bu + du, v: front - 0.15, w: 6.4, d: 0.2, h: 0.7, y0: y, color: '#40566e', plain: true }); // glazed panels
  }
  b.blocks.push({ u: -flip * 9, v: 22, w: 10, d: 18, h: 7, color: brick, roof: 'flat', windows: 'bands' }); // watch room and stairs
  b.blocks.push({ u: -flip * 1, v: 23, w: 26, d: 16, h: 14, y0: 7, color: brick, roof: 'flat', windows: 'bands' }); // the floors over them
  b.blocks.push({ u: -flip * 1, v: 23, w: 26.4, d: 16.4, h: 0.9, y0: 21, color: '#efe9da', plain: true });
  b.blocks.push({ u: bu, v: front - 0.3, w: 22.4, d: 0.6, h: 0.8, y0: 7, color: '#efe9da', plain: true }); // the cornice over the bays
  b.blocks.push({ u: -flip * 16, v: 34, w: 4.5, d: 4.5, h: 28, color: brick, plain: true }); // hose tower
  b.blocks.push({ u: -flip * 16, v: 34, w: 4.9, d: 4.9, h: 1, y0: 28, color: '#efe9da', plain: true });
  b.paved.push({ u: bu, v: front / 2, w: 26, d: front - 1 });
  for (const du of [-5.5, 5.5]) dock(b, bu + du, 8, 2);
  b.paved.push({ u: -flip * 13, v: 6, w: 12, d: 10 });
  for (let k = 0; k < 3; k++) b.spaces.push(localSpace(b, -flip * (9 + k * 3.2), 6, 1));
  b.sign = { text: pick(FIRE_NAMES, rnd), bg: '#b8201c', fg: '#ffffff' };
}

/** A hospital: a ward tower with a helipad, a lower wing, and an emergency entrance under a red canopy where the ambulances wait. */
export function hospitalLayout(b: Building, rnd: () => number): void {
  if (sizeOf(b) === 'tall') return hospitalTall(b, rnd);
  if (sizeOf(b) !== 'medium') return hospitalSized(b, rnd, sizeOf(b) === 'large');
  const wall = ['#e8ecef', '#e6dfd0', '#dfe6e2'][(rnd() * 3) | 0], glass = ['#5b8fb5', '#4f9c94', '#6f86b8'][(rnd() * 3) | 0], H = 26 + ((rnd() * 3) | 0) * 4;
  b.blocks.push({ u: -18, v: 92, w: 60, d: 36, h: H, color: wall, roof: 'flat', windows: 'bands', glass });
  b.blocks.push({ u: -18, v: 92, w: 14, d: 14, h: 0.4, y0: H, color: '#4a5260', plain: true }); // helipad
  for (const [w, d] of [[1, 7], [5, 1]]) b.blocks.push({ u: -18, v: 92, w, d, h: 0.15, y0: H + 0.4, color: '#f4f4f0', plain: true });
  for (const du of [-2.5, 2.5]) b.blocks.push({ u: -18 + du, v: 92, w: 1, d: 7, h: 0.15, y0: H + 0.4, color: '#f4f4f0', plain: true });
  b.blocks.push({ u: -18, v: 73.8, w: 2.2, d: 0.3, h: 7, y0: H - 10, color: '#c8201c', plain: true }); // the cross on the front
  b.blocks.push({ u: -18, v: 73.8, w: 7, d: 0.3, h: 2.2, y0: H - 7.6, color: '#c8201c', plain: true });
  b.blocks.push({ u: 34, v: 90, w: 40, d: 32, h: 13, color: wall, roof: 'flat', windows: 'bands', glass });
  b.blocks.push({ u: 38, v: 66, w: 30, d: 16, h: 6, color: '#d3d9de', roof: 'flat' }); // emergency department
  b.blocks.push({ u: -18, v: 70, w: 22, d: 8, h: 5, color: '#d3d9de', roof: 'flat' }); // main entrance
  canopy(b, 38, 53, 24, 10, 4.6, '#c8201c');
  b.paved.push({ u: 38, v: 31, w: 40, d: 62 });
  for (const du of [-6, 0, 6]) dock(b, 38 + du, 40, 2);
  stallRows(b, -62, 14, 6, 62);
  b.trees = [...(b.trees ?? [])];
  for (let u = -56; u < 60; u += 16) b.trees.push({ u, v: 114, s: 0.9 + rnd() * 0.3 });
  b.sign = { text: HOSPITAL_NAMES[(rnd() * HOSPITAL_NAMES.length) | 0], bg: '#ffffff', fg: '#c8201c' };
}

/** A red cross on a wall facing the road at (u, v), centred at height y, `s` metres tall. */
function redCross(b: Building, u: number, v: number, y: number, s: number): void {
  b.blocks.push({ u, v, w: s * 0.31, d: 0.3, h: s, y0: y - s / 2, color: '#c8201c', plain: true }, { u, v, w: s, d: 0.3, h: s * 0.31, y0: y - s * 0.16, color: '#c8201c', plain: true });
}

/**
 * A community hospital (small: a three- or four-storey block, a low emergency wing, two ambulances, no
 * helipad) or a regional medical centre (large: two ward towers on a three-storey podium, a helipad on the
 * taller one, an outpatient wing, five ambulance bays and a big car park).
 */
function hospitalSized(b: Building, rnd: () => number, big: boolean): void {
  const wall = pick(['#e8ecef', '#e6dfd0', '#dfe6e2'], rnd), glass = pick(['#5b8fb5', '#4f9c94', '#6f86b8'], rnd);
  const ward = { color: wall, roof: 'flat' as const, windows: 'bands' as const, glass };
  if (!big) {
    const H = rnd() < 0.5 ? 10.5 : 14;
    b.blocks.push({ u: -14, v: 64, w: 46, d: 28, h: H, ...ward });
    b.blocks.push({ u: -20, v: 66, w: 8, d: 6, h: 2, y0: H, color: '#9aa0a6', plain: true }); // plant room
    redCross(b, -30, 49.8, H - 4, 5);
    b.blocks.push({ u: 28, v: 74, w: 28, d: 22, h: 7, ...ward });
    b.blocks.push({ u: 28, v: 55, w: 26, d: 16, h: 4.5, color: '#d3d9de', roof: 'flat' }); // emergency department
    b.blocks.push({ u: -14, v: 46, w: 18, d: 8, h: 4.5, color: '#d3d9de', roof: 'flat' }); // main entrance
    canopy(b, 28, 42, 18, 8, 4.2, '#c8201c');
    b.paved.push({ u: 28, v: 21, w: 32, d: 42 });
    for (const du of [-4, 4]) dock(b, 28 + du, 28, 2);
    stallRows(b, -47, 10, 4, 40);
    b.trees = [...(b.trees ?? [])];
    for (let u = -44; u < 46; u += 14) b.trees.push({ u, v: 87, s: 0.9 + rnd() * 0.3 });
  } else {
    const HA = 42 + ((rnd() * 3) | 0) * 3.5, HB = HA - 10.5, top = 10.5 + HA;
    b.blocks.push({ u: -22, v: 106, w: 108, d: 50, h: 10.5, ...ward }); // podium
    b.blocks.push({ u: -50, v: 108, w: 40, d: 30, h: HA, y0: 10.5, ...ward }); // ward towers
    b.blocks.push({ u: 4, v: 108, w: 36, d: 28, h: HB, y0: 10.5, ...ward });
    b.blocks.push({ u: -50, v: 108, w: 14, d: 14, h: 0.4, y0: top, color: '#4a5260', plain: true }); // helipad
    for (const [w, d] of [[1, 7], [5, 1]]) b.blocks.push({ u: -50, v: 108, w, d, h: 0.15, y0: top + 0.4, color: '#f4f4f0', plain: true });
    for (const du of [-2.5, 2.5]) b.blocks.push({ u: -50 + du, v: 108, w: 1, d: 7, h: 0.15, y0: top + 0.4, color: '#f4f4f0', plain: true });
    redCross(b, -50, 92.8, top - 6.5, 7);
    b.blocks.push({ u: 60, v: 132, w: 46, d: 40, h: 17.5, ...ward }); // outpatients and research
    b.blocks.push({ u: 60, v: 95, w: 40, d: 22, h: 6.5, color: '#d3d9de', roof: 'flat' }); // emergency department
    b.blocks.push({ u: -22, v: 77, w: 30, d: 8, h: 6, color: '#d3d9de', roof: 'flat' }); // main entrance
    canopy(b, 60, 78, 34, 10, 4.6, '#c8201c');
    b.paved.push({ u: 60, v: 36.5, w: 52, d: 73 });
    for (const du of [-12, -6, 0, 6, 12]) dock(b, 60 + du, 46, 2);
    stallRows(b, -86, 30, 6, 70);
    b.trees = [...(b.trees ?? [])];
    for (let k = 0; k < 8; k++) b.trees.push({ u: -82 + rnd() * 108, v: 137 + rnd() * 18, s: 0.9 + rnd() * 0.4 }); // the garden behind the podium
    for (let u = -84; u < 86; u += 16) b.trees.push({ u, v: 158, s: 0.9 + rnd() * 0.3 });
  }
  b.sign = { text: pick(HOSPITAL_NAMES, rnd), bg: '#ffffff', fg: '#c8201c' };
}

/**
 * A city hospital (tall): a three-storey podium of theatres and clinics filling most of a small lot, a sixteen-
 * storey ward tower on it with the helipad on top, the emergency department and its ambulance bays under a red
 * canopy at the front, and the car park under the podium.
 */
function hospitalTall(b: Building, rnd: () => number): void {
  const wall = pick(['#e8ecef', '#e6dfd0', '#dfe6e2'], rnd), glass = pick(['#5b8fb5', '#4f9c94', '#6f86b8'], rnd);
  const ward = { color: wall, roof: 'flat' as const, windows: 'bands' as const, glass }, flip = rnd() < 0.5 ? -1 : 1;
  const P = 10.5, H = 56, top = P + H, tu = -flip * 10, tv = 44;
  b.blocks.push({ u: 0, v: 41, w: 76, d: 38, h: P, ...ward }); // podium
  b.blocks.push({ u: tu, v: tv, w: 44, d: 28, h: H, y0: P, ...ward }); // ward tower
  b.blocks.push({ u: tu + flip * 14, v: tv + 4, w: 8, d: 7, h: 3, y0: top, color: '#9aa0a6', plain: true }); // lift and plant room
  b.blocks.push({ u: tu - flip * 8, v: tv, w: 14, d: 14, h: 0.4, y0: top, color: '#4a5260', plain: true }); // helipad
  for (const [w, d] of [[1, 7], [5, 1]]) b.blocks.push({ u: tu - flip * 8, v: tv, w, d, h: 0.15, y0: top + 0.4, color: '#f4f4f0', plain: true });
  for (const du of [-2.5, 2.5]) b.blocks.push({ u: tu - flip * 8 + du, v: tv, w: 1, d: 7, h: 0.15, y0: top + 0.4, color: '#f4f4f0', plain: true });
  redCross(b, tu, tv - 14.2, top - 6, 7);
  b.blocks.push({ u: flip * 26, v: 17, w: 22, d: 10, h: 4.5, color: '#d3d9de', roof: 'flat' }); // emergency department
  canopy(b, flip * 26, 7, 18, 8, 4.2, '#c8201c');
  for (const du of [-5.5, 0, 5.5]) dock(b, flip * 26 + du, 7, 2);
  b.blocks.push({ u: tu, v: 20, w: 18, d: 4, h: 0.5, y0: 4, color: '#c8201c', plain: true }); // main entrance canopy
  b.paved.push({ u: 0, v: 10.5, w: b.w - 2, d: 20 });
  for (let k = 0; k < 6; k++) b.spaces.push(localSpace(b, -flip * (6 + k * 3), 7, 1));
  underground(b, 120, -flip * 40, 12); // (the car park under the podium)
  b.trees = [];
  for (let u = -b.w / 2 + 5; u < b.w / 2 - 4; u += 11) b.trees.push({ u, v: b.d - 2.5, s: 0.9 + rnd() * 0.3 });
  b.sign = { text: pick(HOSPITAL_NAMES, rnd), bg: '#ffffff', fg: '#c8201c' };
}

/** A cemetery: rows of headstones under trees, a small chapel by the gate, and the hearse waiting outside it. */
const STONES = ['#c9c9c4', '#b5b3ac', '#dedcd4', '#9c9a94', '#8d8f93'];

/** One grave marker at (u, v): mostly headstones, some crosses, the odd obelisk. */
function headstone(b: Building, rnd: () => number, u: number, v: number): void {
  const kind = rnd(), stones = STONES;
  if (kind < 0.08) { // a cross
    b.blocks.push({ u, v, w: 0.3, d: 0.3, h: 1.9, color: '#e6e4dc', plain: true }, { u, v, w: 1.1, d: 0.3, h: 0.3, y0: 1.2, color: '#e6e4dc', plain: true });
  } else if (kind < 0.13) b.blocks.push({ u, v, w: 0.9, d: 0.9, h: 2.6 + rnd(), color: stones[(rnd() * stones.length) | 0], plain: true }); // an obelisk
  else b.blocks.push({ u, v, w: 1.1, d: 0.35, h: 0.8 + rnd() * 0.5, color: stones[(rnd() * stones.length) | 0], plain: true });
}

/** The chapel by the gate at (u, v), `s` times the standard one, its bell tower on the front. */
function chapel(b: Building, u: number, v: number, s: number, stone: string): void {
  b.blocks.push({ u, v, w: 12 * s, d: 18 * s, h: 6.5 * s, color: stone, roof: 'gable', rise: 4.5 * s, roofColor: '#4a4f58' });
  b.blocks.push({ u, v: v - 9 * s + 1.5, w: 3.4 * s, d: 3.4 * s, h: 11 * s, color: stone, roof: 'hip', rise: 4 * s, roofColor: '#4a4f58', plain: true });
}

export function cemeteryLayout(b: Building, rnd: () => number): void {
  if (sizeOf(b) !== 'medium') return cemeterySized(b, rnd, sizeOf(b) === 'large');
  const stone = ['#cfc8b8', '#b9b2a4', '#d9d2c2'][(rnd() * 3) | 0], flip = rnd() < 0.5 ? -1 : 1;
  b.blocks.push({ u: 0, v: 68, w: 104, d: 84, h: 0.06, color: '#6fae52', plain: true }); // lawn
  b.blocks.push({ u: 0, v: 68, w: 3, d: 84, h: 0.08, color: '#d9d2c2', plain: true }); // paths
  b.blocks.push({ u: 0, v: 68, w: 104, d: 3, h: 0.08, color: '#d9d2c2', plain: true });
  for (let v = 31; v < 108; v += 6.5) for (let u = -48; u <= 48; u += 4.2) {
    if (Math.abs(u) < 3 || Math.abs(v - 68) < 3.5 || rnd() < 0.14) continue;
    headstone(b, rnd, u, v);
  }
  b.blocks.push({ u: flip * 30, v: 14, w: 12, d: 18, h: 6.5, color: stone, roof: 'gable', rise: 4.5, roofColor: '#4a4f58' }); // chapel
  b.blocks.push({ u: flip * 30, v: 6.5, w: 3.4, d: 3.4, h: 11, color: stone, roof: 'hip', rise: 4, roofColor: '#4a4f58', plain: true });
  for (const su of [-1, 1]) b.blocks.push({ u: su * 5, v: 25.4, w: 1.4, d: 1.4, h: 3, color: stone, plain: true }); // gate posts
  b.paved.push({ u: -flip * 4, v: 12, w: 46, d: 24 });
  dock(b, flip * 16, 12, 2);
  for (let k = 0; k < 8; k++) b.spaces.push(localSpace(b, -flip * (2 + k * 3), 9, 1));
  b.trees = [];
  for (let k = 0; k < 16; k++) b.trees.push({ u: -46 + rnd() * 92, v: 32 + rnd() * 74, s: 0.9 + rnd() * 0.5 });
  b.sign = { text: CEMETERY_NAMES[(rnd() * CEMETERY_NAMES.length) | 0], bg: '#2f4a3a', fg: '#f4efe0' };
}

/**
 * A churchyard (small: one path, a little chapel, one hearse) or a memorial park (large: three paths, a
 * mausoleum where they cross the middle walk, a bigger chapel, two hearses): rows of graves over whatever lot it has.
 */
function cemeterySized(b: Building, rnd: () => number, big: boolean): void {
  const stone = pick(['#cfc8b8', '#b9b2a4', '#d9d2c2'], rnd), flip = rnd() < 0.5 ? -1 : 1;
  const hw = b.w / 2 - 3, v0 = big ? 32 : 22, v1 = b.d - 2, vm = (v0 + v1) / 2, lanes = big ? [-hw / 2, 0, hw / 2] : [0];
  b.blocks.push({ u: 0, v: vm, w: hw * 2, d: v1 - v0, h: 0.06, color: '#6fae52', plain: true }); // lawn
  for (const u of lanes) b.blocks.push({ u, v: vm, w: 3, d: v1 - v0, h: 0.08, color: '#d9d2c2', plain: true }); // paths
  b.blocks.push({ u: 0, v: vm, w: hw * 2, d: 3, h: 0.08, color: '#d9d2c2', plain: true });
  for (let v = v0 + 5; v < v1 - 2; v += 6.5) for (let u = -hw + 4; u <= hw - 4; u += 4.2) {
    if (lanes.some((l) => Math.abs(u - l) < 3) || Math.abs(v - vm) < 3.5 || (big && Math.abs(u) < 10 && Math.abs(v - vm) < 9) || rnd() < 0.14) continue;
    headstone(b, rnd, u, v);
  }
  if (big) { // the mausoleum, on a plinth, columns along its front
    b.blocks.push({ u: 0, v: vm, w: 13, d: 10, h: 0.6, color: stone, plain: true }, { u: 0, v: vm, w: 9, d: 7, h: 4.5, y0: 0.6, color: stone, roof: 'gable', rise: 2, roofColor: '#4a4f58' });
    for (const du of [-3.6, -1.2, 1.2, 3.6]) b.blocks.push({ u: du, v: vm - 4.3, w: 0.5, d: 0.5, h: 4, y0: 0.6, color: '#e6e4dc', plain: true });
  }
  chapel(b, flip * (big ? 44 : 22), big ? 16 : 11, big ? 1.15 : 0.85, stone);
  for (const su of [-1, 1]) b.blocks.push({ u: su * 5, v: v0 - 0.6, w: 1.4, d: 1.4, h: 3, color: stone, plain: true }); // gate posts
  b.paved.push(big ? { u: -flip * 8, v: 14, w: 66, d: 28 } : { u: -flip * 3, v: 10, w: 36, d: 20 });
  for (const u of big ? [16, 20.5] : [12]) dock(b, flip * u, big ? 14 : 10, 2);
  for (let k = 0; k < (big ? 12 : 5); k++) b.spaces.push(localSpace(b, -flip * (2 + k * 3), big ? 9 : 8, 1));
  b.trees = [];
  for (let k = 0; k < Math.round((hw * 2 - 8) * (v1 - v0 - 6) / 425); k++) b.trees.push({ u: -hw + 6 + rnd() * (hw * 2 - 12), v: v0 + 6 + rnd() * (v1 - v0 - 12), s: 0.9 + rnd() * 0.5 });
  b.sign = { text: pick(CEMETERY_NAMES, rnd), bg: '#2f4a3a', fg: '#f4efe0' };
}
