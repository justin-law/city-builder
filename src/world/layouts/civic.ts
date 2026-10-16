import type { Building, BuildingKind } from '../buildings';
import { canopy, dock, localSpace, stallRows } from '../layoutParts';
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

/** A fire station: brick, two tall bay doors with the engines on the apron, a hose tower at the back. */
export function fireLayout(b: Building, rnd: () => number): void {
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

/** A hospital: a ward tower with a helipad, a lower wing, and an emergency entrance under a red canopy where the ambulances wait. */
export function hospitalLayout(b: Building, rnd: () => number): void {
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

/** A cemetery: rows of headstones under trees, a small chapel by the gate, and the hearse waiting outside it. */
export function cemeteryLayout(b: Building, rnd: () => number): void {
  const stones = ['#c9c9c4', '#b5b3ac', '#dedcd4', '#9c9a94', '#8d8f93'], stone = ['#cfc8b8', '#b9b2a4', '#d9d2c2'][(rnd() * 3) | 0], flip = rnd() < 0.5 ? -1 : 1;
  b.blocks.push({ u: 0, v: 68, w: 104, d: 84, h: 0.06, color: '#6fae52', plain: true }); // lawn
  b.blocks.push({ u: 0, v: 68, w: 3, d: 84, h: 0.08, color: '#d9d2c2', plain: true }); // paths
  b.blocks.push({ u: 0, v: 68, w: 104, d: 3, h: 0.08, color: '#d9d2c2', plain: true });
  for (let v = 31; v < 108; v += 6.5) for (let u = -48; u <= 48; u += 4.2) {
    if (Math.abs(u) < 3 || Math.abs(v - 68) < 3.5 || rnd() < 0.14) continue;
    const kind = rnd();
    if (kind < 0.08) { // a cross
      b.blocks.push({ u, v, w: 0.3, d: 0.3, h: 1.9, color: '#e6e4dc', plain: true }, { u, v, w: 1.1, d: 0.3, h: 0.3, y0: 1.2, color: '#e6e4dc', plain: true });
    } else if (kind < 0.13) b.blocks.push({ u, v, w: 0.9, d: 0.9, h: 2.6 + rnd(), color: stones[(rnd() * stones.length) | 0], plain: true }); // an obelisk
    else b.blocks.push({ u, v, w: 1.1, d: 0.35, h: 0.8 + rnd() * 0.5, color: stones[(rnd() * stones.length) | 0], plain: true });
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
