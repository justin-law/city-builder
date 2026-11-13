import type { Building, Space } from './buildings';
import type { V2 } from '../net/geometry';

// Pieces the building layouts share: loading docks, garages, car-park rows, canopies, and the palettes and names
// more than one kind uses (see buildings.ts).

/** A loading dock at lot position (u, v): the truck backs in, nose towards the road. */
export function dock(b: Building, u: number, v: number, kind: 1 | 2): void {
  b.spaces.push({ ...localSpace(b, u, v, -1), truck: kind });
}

/** n parking spaces underground (or inside a garage), entered at lot position (u, v). */
export function underground(b: Building, n: number, u: number, v: number): void {
  const sp = localSpace(b, u, v, 1);
  for (let k = 0; k < n; k++) b.spaces.push({ ...sp, hidden: true });
}

const PARKED = ['#d8d8d8', '#2a2a2e', '#f4f4f0', '#8a8f96', '#b83a32', '#2f4f8f', '#5a6470', '#e0d6c0'];

/** Static parked cars on a lot's stalls (or a garage deck at height y): pure scenery. */
export function parkCars(b: Building, rnd: () => number, from: number, fill: number, y = 0): void {
  for (let i = from; i < b.spaces.length; i++) {
    if (rnd() > fill) continue;
    const s = b.spaces[i];
    // Back into lot coordinates: spaces store world positions, blocks want (u, v).
    const dx = s.x - b.ox, dy = s.y - b.oy;
    const u = dx * b.ux + dy * b.uy, v = dx * b.vx + dy * b.vy;
    b.blocks.push({ u, v, w: 1.9, d: 4.4, h: 1.4, y0: y, color: PARKED[(rnd() * PARKED.length) | 0], plain: true });
  }
}

/** Rows of parking stalls filling a rectangle, cars nose-in, aisles between double rows. */
export const ISLAND = '#5d9e3c';

export function localPoint(b: Building, u: number, v: number): V2 {
  return { x: b.ox + b.ux * u + b.vx * v, y: b.oy + b.uy * u + b.vy * v };
}

/** A car position with an arbitrary heading (du, dv) in the lot frame. */
export function laneSpot(b: Building, u: number, v: number, du: number, dv: number): Space {
  const p = localPoint(b, u, v);
  return { x: p.x, y: p.y, a: Math.atan2(b.uy * du + b.vy * dv, b.ux * du + b.vx * dv) };
}

export function localSpace(b: Building, u: number, v: number, facing: number): Space {
  const p = localPoint(b, u, v);
  return { x: p.x, y: p.y, a: Math.atan2(b.vy * facing, b.vx * facing) };
}

export function stallRows(b: Building, u0: number, u1: number, v0: number, v1: number): void {
  const stallW = 2.7, stallD = 5.5, aisle = 7;
  b.paved.push({ u: (u0 + u1) / 2, v: (v0 + v1) / 2, w: u1 - u0, d: v1 - v0, stalls: true });
  const big = u1 - u0 > 30; // big lots get planted islands every ten stalls, as city codes require
  let v = v0 + 1;
  let facing = 1;
  while (v + stallD <= v1 - 0.5) {
    let k = 0;
    for (let u = u0 + 1 + stallW / 2; u <= u1 - 1 - stallW / 2; u += stallW, k++) {
      if (big && k % 11 === 5) {
        b.blocks.push({ u, v: v + stallD / 2, w: stallW - 0.3, d: stallD - 0.3, h: 0.25, color: ISLAND, plain: true });
        (b.trees ??= []).push({ u, v: v + stallD / 2, s: 0.8 });
        continue;
      }
      b.spaces.push(localSpace(b, u, v + stallD / 2, facing));
    }
    v += stallD;
    if (facing === 1) { v += aisle; facing = -1; } else facing = 1;
    if (facing === -1 && v + stallD > v1 - 0.5) break;
  }
}

/** Which of n looks a building with this seed gets: they come round in turn, so a town gets all of them. */
export const turn = (seed: number, n: number) => (((seed | 0) % n) + n) % n;

/** A canopy on four posts (a fuel court, a garden centre's shade). */
export function canopy(b: Building, u: number, v: number, w: number, d: number, y: number, color: string): void {
  b.blocks.push({ u, v, w, d, h: 1, y0: y, color, plain: true });
  for (const su of [-1, 1]) for (const sv of [-1, 1]) b.blocks.push({ u: u + su * (w / 2 - 0.8), v: v + sv * (d / 2 - 0.8), w: 0.5, d: 0.5, h: y, color: '#d8d8d2', plain: true });
}

export const pick = <T,>(a: readonly T[], rnd: () => number) => a[(rnd() * a.length) | 0];

/** One wind turbine at lot position (u, v): a tower, a nacelle, and three tapering blades facing the road. */
export function turbine(b: Building, u: number, v: number, turn: number): void {
  const hub = 58;
  b.blocks.push({ u, v, w: 7, d: 7, h: 0.08, color: '#a9a49a', plain: true }); // the gravel pad
  b.blocks.push({ u, v, w: 2.2, d: 2.2, h: hub, color: '#eef0f2', plain: true });
  b.blocks.push({ u, v: v + 1.5, w: 2.6, d: 7, h: 2.8, y0: hub - 1, color: '#e4e7ea', plain: true });
  for (let k = 0; k < 3; k++) {
    const a = Math.PI / 2 + turn + (k * 2 * Math.PI) / 3;
    for (let r = 2; r < 24; r += 2.2) {
      const t = 1.3 - r / 30;
      b.blocks.push({ u: u + Math.cos(a) * r, v: v - 2.3, w: t, d: 0.4, h: t, y0: hub + 0.4 + Math.sin(a) * r, color: '#f4f6f8', plain: true });
    }
  }
}

// Suburban siding and shingles.
export const HOUSE_COLORS = ['#fff4dc', '#ffe39a', '#ffffff', '#bfe3ff', '#ffd2b8', '#cdf0b8', '#f7c8e0', '#9ed8e8', '#ffeec8', '#e8e0ff'];

export const ROOF_COLORS = ['#d8382c', '#2c6fd0', '#1f8a6a', '#7a3fb0', '#454b5a', '#c25a1c', '#2b4f8f'];

export const BRICK = ['#a8553f', '#b86b4a', '#8e4a3a', '#c9a77c', '#d9cdb5', '#9a6b52', '#c4b49a'];

export const CORNICE = ['#e8e2d4', '#d9cdb5', '#5a5248', '#efe9dc'];

export const GARAGE_DOOR = '#ece8dd', FRONT_DOORS = ['#6b3f2a', '#2f4a6b', '#7a2a2a', '#2e5a3e'];

// Real suburbs (satellite views of Plano, Frisco): grey and brown shingle hip roofs, a few colourful ones.
export const REAL_ROOFS = ['#5d5a57', '#6e655c', '#4f4c4a', '#7a6a5a', '#5b5f66', '#8a7560', '#45494f'];

// Brick, stone and stucco: most Texas tract homes.
export const REAL_WALLS = ['#e6d2aa', '#c0674c', '#cf9468', '#f0e4c8', '#d4ccbd', '#f7f3ea', '#bccaa6', '#a8553f'];

export const FENCE = '#a9825a', POOL = '#3fb8ea', COPING = '#e8e2d4';

export const AWNINGS = ['#c0392b', '#1f6fb2', '#2e8b57', '#f2b134', '#6b3fa0', '#ffffff'];

export const BRIGHT = ['#e05a47', '#f2b134', '#3f8fd0', '#4a9b7f', '#8a63c9', '#f07ab0'];

export const OFFICE_NAMES: [string, string, string][] = [
  ['SYNERGY PARK', '#20303c', '#e8f2f8'], ['PARADIGM POINTE', '#2f4f8f', '#ffffff'], ['LEVERAGE CAMPUS', '#1f6a5a', '#eafff6'], ['CUBICLE COMMONS', '#4a4e5c', '#ffd23f'],
];
/** A rooftop water tank, s across, on legs 2 m tall, its legs standing on a roof at height y (see Block.tank). */
export function waterTank(b: Building, u: number, v: number, y: number, s = 3.2): void {
  b.blocks.push({ u, v, w: s, d: s, h: s * 1.1, y0: y + 2, color: '#8a5a3c', plain: true, tank: 2 });
}
