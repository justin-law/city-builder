import { add, bez, dist, mul, right, tangent, type Cubic, type V2 } from '../net/geometry';
import type { RoadNetwork, RSeg } from '../net/network';
import { ROAD_TYPES } from '../net/roadTypes';

export type BuildingKind = 'house' | 'rowhouse' | 'apartments' | 'megamart' | 'office' | 'tower' | 'strip' | 'shops' | 'burger' | 'gas';

/** Homes of any kind. */
export const isHome = (k: BuildingKind) => k === 'house' || k === 'rowhouse' || k === 'apartments';

export interface Space {
  x: number;
  y: number;
  /** Heading of a parked car, radians. */
  a: number;
}

/** A box in the building's local frame: u along the road, v away from it. */
export interface Block {
  u: number;
  v: number;
  w: number;
  d: number;
  h: number;
  color: string;
  roof?: 'gable' | 'flat';
  /** Gable rise in metres (default 2.6). */
  rise?: number;
  /** Roof colour for gables (default: the house's roof marker). */
  roofColor?: string;
  /** No windows (garages, doors). */
  plain?: boolean;
  /** Height the block starts at (stacked tiers, rooftop equipment). */
  y0?: number;
  /** Window style: punched grid (default), continuous ribbon bands, or a glass curtain wall. */
  windows?: 'grid' | 'bands' | 'curtain';
  /** Window glass colour override. */
  glass?: string;
}

export interface Access {
  seg: number;
  t: number;
  /** +1 if the building is to the right of a→b, −1 if left. */
  side: 1 | -1;
  x: number;
  y: number;
}

export interface Building {
  id: number;
  kind: BuildingKind;
  /** Front-centre of the lot, at the road edge. */
  ox: number;
  oy: number;
  /** Unit vectors: u along the road, v into the lot. */
  ux: number;
  uy: number;
  vx: number;
  vy: number;
  w: number;
  d: number;
  access: Access | null;
  spaces: Space[];
  /** Drive-through lane, window first. */
  queue?: Space[];
  blocks: Block[];
  /** Yard trees in local coordinates (s = scale). */
  trees?: { u: number; v: number; s: number }[];
  /** Paved areas (parking, driveways) in local coordinates. */
  paved: { u: number; v: number; w: number; d: number; stalls?: boolean; color?: string; noApron?: boolean }[];
  households: number;
  jobs: number;
  sign?: { text: string; bg: string; fg: string };
}

interface KindInfo {
  name: string;
  w: number;
  d: number;
  jobs: number;
  households: number;
  cost: number;
  layout(b: Building, rnd: () => number): void;
}

// Suburban siding and shingles.
const HOUSE_COLORS = ['#fff4dc', '#ffe39a', '#ffffff', '#bfe3ff', '#ffd2b8', '#cdf0b8', '#f7c8e0', '#9ed8e8', '#ffeec8', '#e8e0ff'];
const ROOF_COLORS = ['#d8382c', '#2c6fd0', '#1f8a6a', '#7a3fb0', '#454b5a', '#c25a1c', '#2b4f8f'];
const FLOWERS = ['#ff3b6b', '#ffd21a', '#ff8c1a', '#c84bff', '#ff5fd0', '#ffffff'];
const DRIVEWAY = '#c9c3b6';

/** Downtown grows taller as the city grows (set by the growth model; 1 = a small town). */
let towerScale = 1;
export function setTowerScale(s: number): void {
  towerScale = Math.max(0.7, Math.min(2.2, s));
}

const GLASS_TONES = ['#4f8fbf', '#3aa1a8', '#6fb3d9', '#2f6f9f', '#5a9e7c', '#2e4a63'];
const STONE = ['#d9c7a3', '#c7a77a', '#e8e4dc', '#b08968', '#cdbfae', '#9c8a78'];
const ACCENTS = ['#d9b23a', '#c0392b', '#2c3e50', '#e8e4dc', '#1f8a6a'];

/** Water tanks, plant rooms and antennas on a roof at height y over a w x d top. */
function rooftop(b: Building, rnd: () => number, u: number, v: number, w: number, d: number, y: number): void {
  if (rnd() < 0.7) b.blocks.push({ u: u + (rnd() - 0.5) * w * 0.4, v: v + (rnd() - 0.5) * d * 0.4, w: w * 0.35, d: d * 0.3, h: 3.5, y0: y, color: '#8d9096', plain: true });
  if (rnd() < 0.4) b.blocks.push({ u: u - w * 0.25, v: v + d * 0.25, w: 3.2, d: 3.2, h: 4, y0: y, color: '#8a5a3c', plain: true }); // water tank
  if (rnd() < 0.35) b.blocks.push({ u: u + w * 0.2, v: v - d * 0.2, w: 0.6, d: 0.6, h: 10 + rnd() * 12, y0: y, color: '#c8c8c0', plain: true }); // antenna
}

/**
 * A downtown tower in one of six styles: stepped setbacks, a slim slab, twin
 * towers on a podium, a spire, Art Deco stone with a crown, or a wide glass
 * box. Height (and jobs) grow with the city.
 */
function towerLayout(b: Building, rnd: () => number): void {
  const H = (45 + rnd() * 70) * towerScale * (rnd() < 0.15 ? 1.5 : 1);
  const glass = GLASS_TONES[(rnd() * GLASS_TONES.length) | 0], stone = STONE[(rnd() * STONE.length) | 0], accent = ACCENTS[(rnd() * ACCENTS.length) | 0];
  const style = (rnd() * 6) | 0;
  const cu = -6, cv = 24; // footprint centre, leaving a strip for the garage entrance
  switch (style) {
    case 0: { // stepped setbacks
      const h1 = H * 0.35, h2 = H * 0.35, h3 = H * 0.3;
      b.blocks.push({ u: cu, v: cv, w: 38, d: 34, h: h1, color: stone, roof: 'flat', glass });
      b.blocks.push({ u: cu, v: cv, w: 28, d: 26, h: h2, y0: h1, color: stone, roof: 'flat', glass });
      b.blocks.push({ u: cu, v: cv, w: 18, d: 17, h: h3, y0: h1 + h2, color: stone, roof: 'flat', glass });
      rooftop(b, rnd, cu, cv, 18, 17, H);
      break;
    }
    case 1: { // slim slab
      b.blocks.push({ u: cu, v: cv, w: 40, d: 15, h: H, color: '#e8e4dc', roof: 'flat', windows: 'bands', glass });
      b.blocks.push({ u: cu, v: cv, w: 41, d: 16, h: 2.5, y0: H, color: accent, plain: true });
      break;
    }
    case 2: { // twin towers on a podium
      b.blocks.push({ u: cu, v: cv, w: 42, d: 34, h: 12, color: stone, roof: 'flat', windows: 'bands', glass });
      b.blocks.push({ u: cu - 11, v: cv, w: 16, d: 16, h: H, y0: 12, color: glass, roof: 'flat', windows: 'curtain', glass: '#9fd0ee' });
      b.blocks.push({ u: cu + 11, v: cv, w: 16, d: 16, h: H * 0.8, y0: 12, color: glass, roof: 'flat', windows: 'curtain', glass: '#9fd0ee' });
      break;
    }
    case 3: { // spire
      b.blocks.push({ u: cu, v: cv, w: 26, d: 26, h: H, color: glass, roof: 'flat', windows: 'curtain', glass: '#a8dcf5' });
      b.blocks.push({ u: cu, v: cv, w: 16, d: 16, h: H * 0.12, y0: H, color: glass, roof: 'flat', windows: 'curtain', glass: '#a8dcf5' });
      b.blocks.push({ u: cu, v: cv, w: 1.4, d: 1.4, h: H * 0.3, y0: H * 1.12, color: '#e0e0e0', plain: true });
      break;
    }
    case 4: { // Art Deco: stone tiers and a crown
      b.blocks.push({ u: cu, v: cv, w: 34, d: 32, h: H * 0.55, color: stone, roof: 'flat' });
      b.blocks.push({ u: cu, v: cv, w: 24, d: 22, h: H * 0.3, y0: H * 0.55, color: stone, roof: 'flat' });
      b.blocks.push({ u: cu, v: cv, w: 14, d: 12, h: H * 0.12, y0: H * 0.85, color: accent, roof: 'flat', plain: true });
      b.blocks.push({ u: cu, v: cv, w: 2, d: 2, h: H * 0.15, y0: H * 0.97, color: accent, plain: true });
      break;
    }
    default: { // wide glass box
      const h = H * 0.7;
      b.blocks.push({ u: cu, v: cv, w: 40, d: 34, h, color: '#2e4a63', roof: 'flat', windows: 'curtain', glass });
      b.blocks.push({ u: cu, v: cv, w: 41, d: 35, h: 1.5, y0: h, color: '#c8ccd2', plain: true });
      rooftop(b, rnd, cu, cv, 40, 34, h + 1.5);
    }
  }
  // A cramped garage entrance: far fewer spaces than workers.
  b.paved.push({ u: 20, v: 25, w: 10, d: 44 });
  for (let k = 0; k < 12; k++) b.spaces.push(localSpace(b, 17.5 + (k % 2) * 5, 10 + Math.floor(k / 2) * 5.4, 0));
  b.jobs = Math.round(120 + H * 2.5);
}

/** Mid-rise apartments: a slab or L-shaped block over a parking lot. */
function apartmentLayout(b: Building, rnd: () => number): void {
  const floors = 5 + ((rnd() * 7) | 0);
  const h = floors * 3.2 * Math.min(1.5, towerScale);
  const wall = ['#e8d9c0', '#d6e2e9', '#f1e7d0', '#c9b8a6', '#e3c9b8', '#cfd8c4'][(rnd() * 6) | 0];
  const trim = ['#c0392b', '#2c6fd0', '#1f8a6a', '#7a3fb0', '#d9b23a'][(rnd() * 5) | 0];
  b.blocks.push({ u: 0, v: 13, w: 40, d: 14, h, color: wall, roof: 'flat' });
  if (rnd() < 0.6) b.blocks.push({ u: 13, v: 26, w: 14, d: 16, h: h * 0.85, color: wall, roof: 'flat' }); // L wing
  b.blocks.push({ u: 0, v: 13, w: 41, d: 15, h: 1.2, y0: h, color: trim, plain: true }); // parapet
  stallRows(b, -21, 4, 22, 44);
  b.households = Math.round(floors * 6);
}
const TRIM = '#f4f2ec', GARAGE_DOOR = '#ece8dd', FRONT_DOORS = ['#6b3f2a', '#2f4a6b', '#7a2a2a', '#2e5a3e'];

/**
 * A suburban house: ranch, two-storey or split-level, usually with an attached
 * two-car garage and a double driveway. Narrow lots (around cul-de-sac bulbs)
 * get a smaller house with a single driveway.
 */
function houseLayout(b: Building, rnd: () => number): void {
  const wall = HOUSE_COLORS[(rnd() * HOUSE_COLORS.length) | 0], roof = ROOF_COLORS[(rnd() * ROOF_COLORS.length) | 0];
  const door = FRONT_DOORS[(rnd() * FRONT_DOORS.length) | 0];
  const gs = rnd() < 0.5 ? -1 : 1; // garage side
  const style = rnd(), narrow = b.w < 16;
  const setback = 7 + rnd() * 3;
  const md = 9 + rnd() * 2.5;
  b.blocks.push({ u: 0, v: 0, w: 0, d: 0, h: 0.01, color: roof }); // roof colour marker (no geometry)
  if (narrow) {
    const mw = b.w - 4;
    const h = style < 0.5 ? 3.4 : 6.2;
    b.blocks.push({ u: -gs * 1, v: setback + md / 2, w: mw, d: md, h, color: wall, roof: 'gable', rise: h > 5 ? 2.6 : 1.9 });
    b.blocks.push({ u: -gs * 1 + gs * mw * 0.15, v: setback - 0.06, w: 1.1, d: 0.12, h: 2.1, color: door, plain: true });
    const du = gs * (b.w / 2 - 1.8);
    b.paved.push({ u: du, v: setback / 2 + 2, w: 3, d: setback + 4, color: DRIVEWAY });
    b.spaces.push(localSpace(b, du, 3, 1), localSpace(b, du, 8.5, 1));
  } else {
    const ranch = style < 0.42, colonial = style >= 0.42 && style < 0.75;
    const mw = ranch ? 11 + rnd() : colonial ? 9.5 + rnd() : 10.5;
    const h = ranch ? 3.4 : colonial ? 6.4 : 4.8;
    const garage = rnd() < 0.85;
    const gw = 5.8, gd = 7;
    const total = mw + (garage ? gw : 0);
    const hu = -gs * (total / 2 - mw / 2), gu = gs * (total / 2 - gw / 2);
    b.blocks.push({ u: hu, v: setback + md / 2, w: mw, d: md, h, color: wall, roof: 'gable', rise: ranch ? 1.9 : 2.8 });
    if (style >= 0.75) b.blocks.push({ u: hu - gs * mw * 0.22, v: setback + md * 0.35, w: mw * 0.45, d: md * 0.7, h: 6.2, color: wall, roof: 'gable', rise: 2.2 }); // split-level wing
    b.blocks.push({ u: hu + gs * mw * 0.12, v: setback - 0.06, w: 1.1, d: 0.12, h: 2.1, color: door, plain: true });
    if (garage) {
      const gv = setback - 1 + gd / 2;
      b.blocks.push({ u: gu, v: gv, w: gw, d: gd, h: 3.1, color: wall, roof: 'gable', rise: 1.5, plain: true, roofColor: roof });
      b.blocks.push({ u: gu, v: gv - gd / 2 - 0.06, w: gw - 1.2, d: 0.12, h: 2.3, color: GARAGE_DOOR, plain: true });
      b.paved.push({ u: gu, v: (setback - 1) / 2, w: 5.2, d: setback - 1, color: DRIVEWAY });
      b.spaces.push(localSpace(b, gu - 1.3, 3.2, 1), localSpace(b, gu + 1.3, 3.2, 1));
    } else {
      const du = gs * (b.w / 2 - 2);
      b.paved.push({ u: du, v: setback / 2 + 3, w: 3, d: setback + 6, color: DRIVEWAY });
      b.spaces.push(localSpace(b, du, 3, 1), localSpace(b, du, 8.5, 1));
    }
    if (rnd() < 0.3) b.blocks.push({ u: hu, v: setback - 1.2, w: mw * 0.5, d: 2.2, h: 0.25, color: TRIM, plain: true }); // front porch
    // Flower beds along the front of the house.
    const fl = FLOWERS[(rnd() * FLOWERS.length) | 0];
    for (const k of [-0.3, 0.3]) if (rnd() < 0.75) b.blocks.push({ u: hu + k * mw, v: setback - 0.7, w: mw * 0.28, d: 1.1, h: 0.5, color: fl, plain: true });
  }
  b.trees = [];
  if (rnd() < 0.7) b.trees.push({ u: (rnd() - 0.5) * (b.w - 6), v: b.d - 4 - rnd() * 3, s: 0.8 + rnd() * 0.4 });
  if (rnd() < 0.3) b.trees.push({ u: -gs * (b.w / 2 - 2.5), v: 3.5, s: 0.6 + rnd() * 0.3 });
}

/** Rows of parking stalls filling a rectangle, cars nose-in, aisles between double rows. */
function stallRows(b: Building, u0: number, u1: number, v0: number, v1: number): void {
  const stallW = 2.7, stallD = 5.5, aisle = 7;
  b.paved.push({ u: (u0 + u1) / 2, v: (v0 + v1) / 2, w: u1 - u0, d: v1 - v0, stalls: true });
  let v = v0 + 1;
  let facing = 1;
  while (v + stallD <= v1 - 0.5) {
    for (let u = u0 + 1 + stallW / 2; u <= u1 - 1 - stallW / 2; u += stallW) {
      b.spaces.push(localSpace(b, u, v + stallD / 2, facing));
    }
    v += stallD;
    if (facing === 1) { v += aisle; facing = -1; } else facing = 1;
    if (facing === -1 && v + stallD > v1 - 0.5) break;
  }
}

function localPoint(b: Building, u: number, v: number): V2 {
  return { x: b.ox + b.ux * u + b.vx * v, y: b.oy + b.uy * u + b.vy * v };
}

/** A car position with an arbitrary heading (du, dv) in the lot frame. */
function laneSpot(b: Building, u: number, v: number, du: number, dv: number): Space {
  const p = localPoint(b, u, v);
  return { x: p.x, y: p.y, a: Math.atan2(b.uy * du + b.vy * dv, b.ux * du + b.vx * dv) };
}

function localSpace(b: Building, u: number, v: number, facing: number): Space {
  const p = localPoint(b, u, v);
  return { x: p.x, y: p.y, a: Math.atan2(b.vy * facing, b.vx * facing) };
}

export const KINDS: Record<BuildingKind, KindInfo> = {
  house: {
    name: 'House', w: 18, d: 32, jobs: 0, households: 1, cost: 0,
    layout: houseLayout,
  },
  rowhouse: {
    name: 'Rowhouses', w: 30, d: 26, jobs: 0, households: 3, cost: 0,
    layout(b, rnd) {
      // Three narrow brick houses sharing walls, two cars squeezed in behind.
      const bricks = ['#a4553f', '#b86a4b', '#8e4a3a', '#c07a5a', '#9c5d4a'];
      for (let k = 0; k < 3; k++) b.blocks.push({ u: -10 + k * 10, v: 8, w: 9.6, d: 11, h: 8 + rnd() * 3, color: bricks[(rnd() * bricks.length) | 0], roof: 'flat' });
      b.paved.push({ u: 0, v: 21, w: 26, d: 8, noApron: true });
      for (const u of [-9, -3, 3, 9]) b.spaces.push(localSpace(b, u, 21, 1));
    },
  },
  tower: {
    name: 'Downtown Tower', w: 54, d: 50, jobs: 220, households: 0, cost: 0,
    layout: towerLayout,
  },
  apartments: {
    name: 'Apartments', w: 46, d: 46, jobs: 0, households: 48, cost: 0,
    layout: apartmentLayout,
  },
  shops: {
    name: 'Main Street Shops', w: 40, d: 28, jobs: 20, households: 0, cost: 0,
    layout(b, rnd) {
      const fronts = ['#d9c7a0', '#7a9c8e', '#c46d5e', '#e0b25a', '#6f7fa8'];
      for (let k = 0; k < 4; k++) b.blocks.push({ u: -15 + k * 10, v: 9, w: 9.6, d: 12, h: 6 + rnd() * 4, color: fronts[(rnd() * fronts.length) | 0], roof: 'flat' });
      b.paved.push({ u: 0, v: 22, w: 36, d: 9, noApron: true });
      for (const u of [-15, -9, -3, 3, 9, 15]) b.spaces.push(localSpace(b, u, 22, 1));
    },
  },
  megamart: {
    name: 'MegaMart Supercenter', w: 170, d: 150, jobs: 160, households: 0, cost: 60000,
    layout(b) {
      b.blocks.push({ u: 0, v: 112, w: 120, d: 70, h: 11, color: '#2f63b8', roof: 'flat' });
      b.blocks.push({ u: 0, v: 76, w: 34, d: 4, h: 13, color: '#f4c430', roof: 'flat' });
      stallRows(b, -82, 82, 8, 74);
      b.sign = { text: 'MEGAMART', bg: '#2f63b8', fg: '#f4c430' };
    },
  },
  office: {
    name: 'Office Park', w: 130, d: 120, jobs: 380, households: 0, cost: 45000,
    layout(b) {
      b.blocks.push({ u: -30, v: 92, w: 40, d: 34, h: 26, color: '#8fb4c9', roof: 'flat' });
      b.blocks.push({ u: 30, v: 92, w: 40, d: 34, h: 18, color: '#9fc3d6', roof: 'flat' });
      stallRows(b, -62, 62, 8, 70);
      b.sign = { text: 'SYNERGY PARK', bg: '#20303c', fg: '#e8f2f8' };
    },
  },
  strip: {
    name: 'Strip-o-Rama', w: 120, d: 70, jobs: 60, households: 0, cost: 20000,
    layout(b) {
      const colors = ['#e05a47', '#f2b134', '#4a9b7f', '#8a63c9', '#e8e2d0'];
      for (let k = 0; k < 5; k++) b.blocks.push({ u: -46 + k * 23, v: 58, w: 22, d: 18, h: 6, color: colors[k], roof: 'flat' });
      stallRows(b, -58, 58, 6, 48);
      b.sign = { text: 'STRIP-O-RAMA', bg: '#e05a47', fg: '#fff6e0' };
    },
  },
  burger: {
    name: 'Burger Barn', w: 44, d: 46, jobs: 14, households: 0, cost: 9000,
    layout(b) {
      b.blocks.push({ u: 6, v: 30, w: 14, d: 11, h: 5, color: '#c9322c', roof: 'gable' });
      b.blocks.push({ u: 6, v: 30, w: 14.6, d: 11.6, h: 0.01, color: '#f2c14e' });
      b.paved.push({ u: 6, v: 30, w: 30, d: 26 });
      stallRows(b, -20, 20, 4, 18);
      // Drive-through: in on the left, round the back, out past the window on the right.
      b.queue = [
        laneSpot(b, 17, 27, 0, -1), laneSpot(b, 17, 34, 0, -1), laneSpot(b, 13, 40.5, 1, 0), laneSpot(b, 7, 40.5, 1, 0),
        laneSpot(b, 1, 40.5, 1, 0), laneSpot(b, -4.5, 37, 0, 1), laneSpot(b, -4.5, 31, 0, 1), laneSpot(b, -4.5, 25, 0, 1),
      ];
      b.sign = { text: 'BURGER BARN', bg: '#c9322c', fg: '#f2c14e' };
    },
  },
  gas: {
    name: 'Gulp Gas', w: 44, d: 40, jobs: 6, households: 0, cost: 8000,
    layout(b) {
      b.paved.push({ u: 0, v: 20, w: 42, d: 38 });
      b.blocks.push({ u: 0, v: 16, w: 24, d: 12, h: 0.6, color: '#1fa37a', roof: 'flat' }); // canopy (raised below)
      b.blocks.push({ u: 0, v: 33, w: 16, d: 8, h: 4, color: '#f2f2ee', roof: 'flat' });
      for (const u of [-8, 0, 8]) for (const v of [12, 20]) b.spaces.push(localSpace(b, u, v, 1));
      b.sign = { text: 'GULP GAS', bg: '#1fa37a', fg: '#ffffff' };
    },
  },
};

let nextBuildingId = 1;

/** After loading a save: keep new ids clear of the loaded ones. */
export function setNextBuildingId(n: number): void {
  nextBuildingId = Math.max(nextBuildingId, n);
}

/** Plan a building facing road segment `seg` at parameter t, on the given side. */
export function planBuilding(net: RoadNetwork, kind: BuildingKind, seg: RSeg, t: number, side: 1 | -1, seed: number): Building {
  const info = KINDS[kind];
  const c = net.cubic(seg);
  const tg = tangent(c, t);
  const p = net.pointAt(seg, t);
  const n = mul(right(tg), side);
  const edge = net.halfWidth(seg) + 2;
  const o = add(p, mul(n, edge));
  const u = side === 1 ? { x: -tg.x, y: -tg.y } : tg; // u runs left-to-right when facing the lot
  const b: Building = {
    id: nextBuildingId++, kind, ox: o.x, oy: o.y, ux: u.x, uy: u.y, vx: n.x, vy: n.y, w: info.w, d: info.d,
    access: { seg: seg.id, t, side, x: p.x, y: p.y }, spaces: [], blocks: [], paved: [], households: info.households, jobs: info.jobs,
  };
  let s = seed;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  info.layout(b, rnd);
  return b;
}

/**
 * Plan a building whose front faces `out` from point `front` (used for pie
 * lots around a cul-de-sac bulb). `w` overrides the lot width.
 */
export function planBuildingFacing(kind: BuildingKind, front: V2, out: V2, access: Access, seed: number, w?: number): Building {
  const info = KINDS[kind];
  const u = { x: out.y, y: -out.x }; // u runs left-to-right when facing the lot
  const b: Building = {
    id: nextBuildingId++, kind, ox: front.x, oy: front.y, ux: u.x, uy: u.y, vx: out.x, vy: out.y, w: w ?? info.w, d: info.d,
    access, spaces: [], blocks: [], paved: [], households: info.households, jobs: info.jobs,
  };
  let s = seed;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  info.layout(b, rnd);
  return b;
}

/** Lot corners in world space. */
export function lotCorners(b: Building): V2[] {
  return [localPoint(b, -b.w / 2, 0), localPoint(b, b.w / 2, 0), localPoint(b, b.w / 2, b.d), localPoint(b, -b.w / 2, b.d)];
}

export { localPoint };

/** True if the building's lot overlaps a road or another lot. */
export function blocked(net: RoadNetwork, b: Building, others: Iterable<Building>): boolean {
  const corners = lotCorners(b);
  const minX = Math.min(...corners.map((c) => c.x)), maxX = Math.max(...corners.map((c) => c.x));
  const minY = Math.min(...corners.map((c) => c.y)), maxY = Math.max(...corners.map((c) => c.y));
  for (const s of net.segs.values()) {
    const c = net.cubic(s), hw = net.halfWidth(s);
    const xs = [c.p0.x, c.p1.x, c.p2.x, c.p3.x], ys = [c.p0.y, c.p1.y, c.p2.y, c.p3.y];
    if (Math.max(...xs) + hw < minX || Math.min(...xs) - hw > maxX || Math.max(...ys) + hw < minY || Math.min(...ys) - hw > maxY) continue;
    if (roadOverLot(corners, curveSamples(c), hw)) return true;
  }
  for (const o of others) {
    if (dist({ x: o.ox + o.vx * o.d / 2, y: o.oy + o.vy * o.d / 2 }, { x: b.ox + b.vx * b.d / 2, y: b.oy + b.vy * b.d / 2 }) > (Math.hypot(o.w, o.d) + Math.hypot(b.w, b.d)) / 2) continue;
    if (rectsOverlap(corners, lotCorners(o))) return true;
  }
  return false;
}

/** Points every ~2 m along a curve. */
export function curveSamples(c: Cubic): V2[] {
  const n = Math.max(4, Math.ceil(dist(c.p0, c.p3) / 2) + Math.ceil((dist(c.p0, c.p1) + dist(c.p2, c.p3)) / 4));
  const out: V2[] = [];
  for (let i = 0; i <= n; i++) out.push(bez(c, i / n));
  return out;
}

/** Does a road (centreline samples, half width hw) cover part of a lot? A road just touching the lot front doesn't count. */
export function roadOverLot(corners: V2[], pts: V2[], hw: number): boolean {
  const reach = Math.max(0, hw - 1);
  for (const p of pts) {
    if (insideQuad(p, corners)) return true;
    for (let i = 0; i < 4; i++) {
      const a = corners[i], e = corners[(i + 1) % 4];
      const dx = e.x - a.x, dy = e.y - a.y, l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
      if (Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y) < reach) return true;
    }
  }
  return false;
}

function insideQuad(p: V2, q: V2[]): boolean {
  let inside = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
    if ((q[i].y > p.y) !== (q[j].y > p.y) && p.x < ((q[j].x - q[i].x) * (p.y - q[i].y)) / (q[j].y - q[i].y) + q[i].x) inside = !inside;
  }
  return inside;
}

/** Separating-axis test for two convex quads. */
function rectsOverlap(a: V2[], b: V2[]): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < 4; i++) {
      const p = poly[i], q = poly[(i + 1) % 4];
      const ax = { x: q.y - p.y, y: p.x - q.x };
      const proj = (pts: V2[]) => pts.map((v) => v.x * ax.x + v.y * ax.y);
      const pa = proj(a), pb = proj(b);
      if (Math.max(...pa) <= Math.min(...pb) + 0.01 || Math.max(...pb) <= Math.min(...pa) + 0.01) return false;
    }
  }
  return true;
}

/** Re-attach buildings to the road network after edits (segments may have been split or removed). */
export function reattach(net: RoadNetwork, buildings: Iterable<Building>): void {
  for (const b of buildings) {
    const a = b.access;
    if (a && net.segs.has(a.seg)) continue; // still attached to an unchanged road
    const probe = a ? { x: a.x, y: a.y } : localPoint(b, 0, -2);
    const hit = net.nearestSeg(probe, 3, (s) => ROAD_TYPES[s.type].access);
    if (!hit) { b.access = null; continue; }
    const c = net.cubic(hit.seg);
    const front = localPoint(b, 0, 5);
    const side: 1 | -1 = (right(tangent(c, hit.t)).x * (front.x - hit.pt.x) + right(tangent(c, hit.t)).y * (front.y - hit.pt.y)) >= 0 ? 1 : -1;
    b.access = { seg: hit.seg.id, t: hit.t, side, x: hit.pt.x, y: hit.pt.y };
  }
}
