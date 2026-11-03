import { EARTH_RADIUS, fromLocal, toLocal, type LatLon } from '../../src/world/geo';
import { dome, HILLS, type HillStamp } from '../../src/world/hills';
import { boxAround, type Grid } from './elevation';

/**
 * Real ground as the game's hills. Three things about hills decide how:
 *  - nothing is built on a hill (above HILLS.flat), so ground at a region's low level has to come out exactly flat;
 *  - they stop at HILLS.maxH, so real relief is squeezed into that, the same way for every city;
 *  - they are a list of domes in a map's own frame, while the same place must be the same height from any city that
 *    has it, or neighbours would not meet at their shared edge.
 *
 * So the domes stand on one lattice fixed to the Earth, one size everywhere, and each dome's height depends only on its
 * place. A city takes every dome that reaches its square, including those standing just outside it: neighbours add up
 * the same domes along their edge. Each is raise-only, so no clamp in hills.ts can make the order matter.
 */

/** Real metres above the regional base that still come out flat. */
export const FLAT_BAND = 25;
/** How fast real relief is squeezed: the height closes on TOP with this many metres of it. */
const RELIEF = 1200;
/** Under HILLS.maxH: room for the player's own raising. */
const TOP = HILLS.maxH * 0.95;
/**
 * Metres of real ground between domes, and their radius. The spacing is set by the size of a cell: a 50 km cell of bare
 * mountains takes about 11000 domes at this spacing. The radius is not free: the sum of a flat sheet ripples, and at this
 * ratio by 0.3 percent (0.1 m on a 35 m hill), against 3 percent at a ratio of 1.45 and 20 percent at 1.1.
 */
export const LATTICE = 625, DOME = 1136;
/** How far out from a dome's middle ground has to be above flat for the dome to stand: a slope's foot may take the rim's last, low part. */
const FOOT = 0.6;
/** Hills ease to nothing this close to water (metres): real shores are low, whatever the coarse tiles say. */
const SHORE_NEAR = 24, SHORE_FAR = 300;
/** How far a generated stamp's water can matter, past its own reach. */
export const STAMP_REACH = DOME + SHORE_FAR;

const METRES_PER_DEGREE = (2 * Math.PI * EARTH_RADIUS) / 360;
const ROW = (LATTICE * Math.sqrt(3)) / 2;
/** A flat sheet of domes adds up to 1 with each of this height: a hexagon of lattice over the volume under a dome. */
const SHEET = (LATTICE * ROW) / (Math.PI * DOME * DOME * (0.5 - 2 / Math.PI ** 2));

/** The height in the game of ground with this much real relief. One curve for the whole Earth. */
export function groundHeight(relief: number): number {
  const x = relief - FLAT_BAND;
  return x <= 0 ? 0 : TOP * (1 - Math.exp(-x / RELIEF));
}

/** How much of a hill stands this far from water. */
export function shoreEase(d: number): number {
  const t = Math.max(0, Math.min(1, (d - SHORE_NEAR) / (SHORE_FAR - SHORE_NEAR)));
  return t * t * (3 - 2 * t);
}

/** The lattice's points whose domes reach a square of ground +-half metres. Rows of constant latitude; each row divides its circle whole. */
export function latticeAround(origin: LatLon, half: number): LatLon[] {
  const box = boxAround(origin, half + DOME + LATTICE), dLat = ROW / METRES_PER_DEGREE, out: LatLon[] = [];
  for (let j = Math.floor(box.south / dLat); j <= Math.ceil(box.north / dLat); j++) {
    const lat = j * dLat, per = Math.max(1, Math.round((360 * METRES_PER_DEGREE * Math.cos((lat * Math.PI) / 180)) / LATTICE)), dLon = 360 / per;
    const shift = j & 1 ? 0.5 : 0;
    for (let i = Math.floor(box.west / dLon) - 1; i <= Math.ceil(box.east / dLon) + 1; i++) {
      const p = { lat, lon: (i + shift) * dLon }, q = toLocal(origin, p);
      if (Math.hypot(Math.max(0, Math.abs(q.x) - half), Math.max(0, Math.abs(q.y) - half)) <= DOME) out.push(p);
    }
  }
  return out;
}

/**
 * The height of the dome at a lattice point, in the game's metres: nothing if there is flat ground within most of its
 * reach, so flat ground stays flat but for a narrow band at a slope's foot, under the rim's last, low part.
 */
export function domeHeight(p: LatLon, relief: (p: LatLon) => number, shoreDistance: (p: LatLon) => number): number {
  const here = groundHeight(relief(p));
  if (here < HILLS.flat) return 0;
  for (let a = 0; a < 12; a++) {
    const q = fromLocal(p, { x: FOOT * DOME * Math.cos((a * Math.PI) / 6), y: FOOT * DOME * Math.sin((a * Math.PI) / 6) });
    if (groundHeight(relief(q)) < HILLS.flat) return 0;
  }
  return Math.round(here * shoreEase(shoreDistance(p)) * SHEET * 10) / 10;
}

/** The stamps of a map: `half` is real metres, and the stamps are in the map's own (`scale`). */
export function stampsFor(origin: LatLon, half: number, scale: number, relief: (p: LatLon) => number, shoreDistance: (p: LatLon) => number): HillStamp[] {
  const out: HillStamp[] = [];
  for (const p of latticeAround(origin, half)) {
    const h = domeHeight(p, relief, shoreDistance);
    if (h < 0.1) continue;
    const q = toLocal(origin, p, scale);
    out.push({ x: Math.round(q.x * 10) / 10, y: Math.round(q.y * 10) / 10, r: DOME * scale, h });
  }
  return out;
}

/** Stamps replayed on a grid, the way hills.ts presses them. */
export function replayStamps(stamps: readonly HillStamp[], n: number, step: number, half: number): Float32Array {
  const cur = new Float32Array(n * n);
  for (const s of stamps) {
    const i0 = Math.max(0, Math.floor((s.x - s.r + half) / step)), i1 = Math.min(n - 1, Math.ceil((s.x + s.r + half) / step));
    const j0 = Math.max(0, Math.floor((s.y - s.r + half) / step)), j1 = Math.min(n - 1, Math.ceil((s.y + s.r + half) / step));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = dome(Math.hypot(-half + i * step - s.x, -half + j * step - s.y), s.r);
      if (k > 0) cur[j * n + i] = Math.max(0, Math.min(HILLS.maxH, cur[j * n + i] + s.h * k));
    }
  }
  return cur;
}

/** Distance to the nearest of a set of line segments in a map's metres, past which it does not matter. */
export function segmentDistance(segments: readonly [number, number, number, number][], far: number): (x: number, y: number) => number {
  const CELL = Math.max(64, far), buckets = new Map<string, number[]>();
  segments.forEach((s, e) => {
    const i0 = Math.floor((Math.min(s[0], s[2]) - far) / CELL), i1 = Math.floor((Math.max(s[0], s[2]) + far) / CELL);
    const j0 = Math.floor((Math.min(s[1], s[3]) - far) / CELL), j1 = Math.floor((Math.max(s[1], s[3]) + far) / CELL);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = `${i},${j}`;
      (buckets.get(k) ?? buckets.set(k, []).get(k)!).push(e);
    }
  });
  return (x, y) => {
    let best = far;
    for (const e of buckets.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`) ?? []) {
      const [ax, ay, bx, by] = segments[e], dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
      const t = L > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0;
      best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
    }
    return best;
  };
}

/** About how many triangles the hill mesh draws for these heights: two for each 8 m cell of raised ground (render/hillMesh.ts). */
export function hillTriangles(heights: Grid['v'], step: number): number {
  let raised = 0;
  for (const h of heights) if (h >= 0.02) raised++;
  return Math.round(raised * (step / 8) ** 2 * 2);
}
