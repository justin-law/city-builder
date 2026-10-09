import { add, bez, dist, mul, right, tangent, type Cubic, type V2 } from '../net/geometry';
import type { RoadNetwork, RSeg } from '../net/network';
import { ROAD_TYPES } from '../net/roadTypes';

export type BuildingKind = 'house' | 'rowhouse' | 'megamart' | 'office' | 'tower' | 'strip' | 'shops' | 'burger' | 'gas';

/** Homes of any kind. */
export const isHome = (k: BuildingKind) => k === 'house' || k === 'rowhouse';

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
  /** Paved areas (parking, driveways) in local coordinates. */
  paved: { u: number; v: number; w: number; d: number; stalls?: boolean }[];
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

const HOUSE_COLORS = ['#f2e3c9', '#e8d2c0', '#d9e4ec', '#f4f0e6', '#e6dcf0', '#dfe8d4', '#f6dcd2'];
const ROOF_COLORS = ['#8a5a44', '#5d6470', '#6e4b3a', '#4f5a4a', '#7a3e36'];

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
    name: 'House', w: 20, d: 32, jobs: 0, households: 1, cost: 0,
    layout(b, rnd) {
      const c = HOUSE_COLORS[(rnd() * HOUSE_COLORS.length) | 0], r = ROOF_COLORS[(rnd() * ROOF_COLORS.length) | 0];
      const side = rnd() < 0.5 ? -1 : 1;
      b.blocks.push({ u: -side * 2, v: 18, w: 12, d: 10, h: 4 + rnd() * 1.5, color: c, roof: 'gable' });
      b.blocks.push({ u: -side * 2, v: 18, w: 12.6, d: 10.6, h: 0.01, color: r });
      b.paved.push({ u: side * 6.5, v: 6.5, w: 3.4, d: 13 });
      b.spaces.push(localSpace(b, side * 6.5, 4, 1), localSpace(b, side * 6.5, 9.5, 1));
    },
  },
  rowhouse: {
    name: 'Rowhouses', w: 30, d: 26, jobs: 0, households: 3, cost: 0,
    layout(b, rnd) {
      // Three narrow brick houses sharing walls, two cars squeezed in behind.
      const bricks = ['#a4553f', '#b86a4b', '#8e4a3a', '#c07a5a', '#9c5d4a'];
      for (let k = 0; k < 3; k++) b.blocks.push({ u: -10 + k * 10, v: 8, w: 9.6, d: 11, h: 8 + rnd() * 3, color: bricks[(rnd() * bricks.length) | 0], roof: 'flat' });
      b.paved.push({ u: 0, v: 21, w: 26, d: 8 });
      for (const u of [-9, -3, 3, 9]) b.spaces.push(localSpace(b, u, 21, 1));
    },
  },
  tower: {
    name: 'Downtown Tower', w: 54, d: 50, jobs: 220, households: 0, cost: 0,
    layout(b, rnd) {
      const glass = ['#7f9fb5', '#9aa9b2', '#b7a98a', '#8a8f99'];
      b.blocks.push({ u: -9, v: 22, w: 30, d: 30, h: 36 + rnd() * 40, color: glass[(rnd() * glass.length) | 0], roof: 'flat' });
      // A cramped garage: far fewer spaces than workers.
      b.blocks.push({ u: 18, v: 30, w: 14, d: 34, h: 0.01, color: '#6b6e73' });
      for (let k = 0; k < 12; k++) b.spaces.push(localSpace(b, 15 + (k % 2) * 6, 16 + Math.floor(k / 2) * 5.4, 0));
    },
  },
  shops: {
    name: 'Main Street Shops', w: 40, d: 28, jobs: 20, households: 0, cost: 0,
    layout(b, rnd) {
      const fronts = ['#d9c7a0', '#7a9c8e', '#c46d5e', '#e0b25a', '#6f7fa8'];
      for (let k = 0; k < 4; k++) b.blocks.push({ u: -15 + k * 10, v: 9, w: 9.6, d: 12, h: 6 + rnd() * 4, color: fronts[(rnd() * fronts.length) | 0], roof: 'flat' });
      b.paved.push({ u: 0, v: 22, w: 36, d: 9 });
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
