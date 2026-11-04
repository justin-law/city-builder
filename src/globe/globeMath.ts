import type { LatLon } from '../world/geo';

/**
 * The sums behind the globe, with nothing of three.js in them: where a place is on the sphere, and the path a camera
 * flies. The sphere has radius 1; places on the ground as metres are geo.ts's business.
 */
export type Vec3 = readonly [number, number, number];

const RAD = Math.PI / 180;

/** A place as a point on the sphere: as three.js wraps an equirectangular picture round a SphereGeometry (y north, longitude 0 on +x, east towards -z). */
export const EARTH_RADII_PER_METRE = 1 / 6371008.8;

export function toSphere(p: LatLon, r = 1): Vec3 {
  const lat = p.lat * RAD, lon = p.lon * RAD;
  return [r * Math.cos(lat) * Math.cos(lon), r * Math.sin(lat), -r * Math.cos(lat) * Math.sin(lon)];
}

/** And back. */
export function fromSphere(v: Vec3): LatLon {
  return { lat: Math.atan2(v[1], Math.hypot(v[0], v[2])) / RAD, lon: Math.atan2(-v[2], v[0]) / RAD };
}

export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v: Vec3): Vec3 => { const n = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / n, v[1] / n, v[2] / n]; };
/** The angle between two unit vectors (radians), good at very small angles and near opposite. */
const angleOf = (a: Vec3, b: Vec3) => {
  const c: Vec3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  return Math.atan2(Math.hypot(c[0], c[1], c[2]), dot(a, b));
};

/** The point a fraction t along the great circle from a to b (unit vectors). Exactly opposite points go by way of the pole. */
export function slerp(a: Vec3, b: Vec3, t: number): Vec3 {
  const w = angleOf(a, b);
  if (w < 1e-9) return a;
  if (Math.PI - w < 1e-6) {
    // (any great circle will do: the one through the pole, or if a is the pole, the one through longitude 0)
    const side = Math.abs(a[1]) > 0.99 ? ([1, 0, 0] as Vec3) : ([0, 1, 0] as Vec3);
    const k = dot(a, side), m = unit([side[0] - a[0] * k, side[1] - a[1] * k, side[2] - a[2] * k]);
    return [a[0] * Math.cos(t * Math.PI) + m[0] * Math.sin(t * Math.PI), a[1] * Math.cos(t * Math.PI) + m[1] * Math.sin(t * Math.PI), a[2] * Math.cos(t * Math.PI) + m[2] * Math.sin(t * Math.PI)];
  }
  const s = Math.sin(w), p = Math.sin((1 - t) * w) / s, q = Math.sin(t * w) / s;
  return unit([a[0] * p + b[0] * q, a[1] * p + b[1] * q, a[2] * p + b[2] * q]);
}

/** Slow out, slow in, with no jolt at either end. */
export function ease(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * x * (x * (x * 6 - 15) + 10);
}

/** Where the camera is: straight above `dir` (a unit vector), `alt` radii up, looking at the middle of the Earth. */
export interface Pose { dir: Vec3; alt: number }

/**
 * The camera a fraction t (0 to 1) of the way along a flight: round the great circle first, down towards the end, so
 * the place arrives in the middle of the screen before the camera drops to it. A flight from low down between far
 * places climbs on the way (and only then: from high up it just comes down).
 */
export function flyPose(from: Pose, to: Pose, t: number): Pose {
  const x = Math.max(0, Math.min(1, t));
  const dir = slerp(from.dir, to.dir, ease(x / 0.72));
  const e = ease((x - 0.2) / 0.8);
  const climb = Math.max(0, Math.min(2, angleOf(from.dir, to.dir) * 0.9) - Math.max(from.alt, to.alt));
  return { dir, alt: Math.exp(Math.log(from.alt) * (1 - e) + Math.log(to.alt) * e) + climb * Math.sin(Math.PI * x) ** 2 };
}

/** How high the camera has to be for the ground's half height on screen to be this many metres. */
export const altForHalfHeight = (metres: number, fovDeg: number) => (metres * EARTH_RADII_PER_METRE) / Math.tan((fovDeg * RAD) / 2);

/** How long a flight takes (ms): longer the further round the Earth it goes and the further down it drops. */
export function flyMs(from: Pose, to: Pose): number {
  return 1100 + 700 * (angleOf(from.dir, to.dir) / Math.PI) + 350 * Math.abs(Math.log(to.alt / from.alt));
}

/** Can a camera `alt` radii above `camDir` see this point on the sphere (or is it round the far side)? */
export const onNearSide = (dir: Vec3, camDir: Vec3, alt: number) => dot(dir, camDir) * (1 + alt) > 1;

/** Radians of Earth under one screen pixel at the middle of the view (a drag moves the ground with the finger). */
export const radPerPixel = (alt: number, fovDeg: number, heightPx: number) => (alt * 2 * Math.tan((fovDeg * RAD) / 2)) / Math.max(1, heightPx);

/** The height at which the whole Earth fills `fill` of the narrower side of the view. */
export function fitAlt(fovDeg: number, aspect: number, fill = 0.8): number {
  const half = (fovDeg * RAD) / 2, narrow = aspect < 1 ? Math.atan(Math.tan(half) * aspect) : half;
  // (the disc of the Earth seen from distance d has radius tan(asin(1 / d)) on a screen one tan(half) high)
  const k = Math.tan(narrow) * fill;
  return Math.sqrt(1 + 1 / (k * k)) - 1;
}

/** How big a city's dot is on screen (CSS pixels). */
export const DOT_PX = 10;

/** A dot on screen: its position, and how far right its name runs (a tap on the name counts). */
export interface Target { x: number; y: number; labelW?: number }

/** Which target a tap at (x, y) is on: the nearest within `radius` pixels (or on its name), else -1. */
export function pickTarget(targets: readonly (Target | null)[], x: number, y: number, radius: number): number {
  let best = -1, bestD = radius;
  targets.forEach((t, i) => {
    if (!t) return;
    const dx = x - t.x, dy = y - t.y;
    // (over its name: as good as a little way off the dot)
    const d = t.labelW && dx > 0 && dx < t.labelW + 12 && Math.abs(dy) < Math.max(14, radius * 0.6) ? Math.min(Math.hypot(dx, dy), radius * 0.9) : Math.hypot(dx, dy);
    if (d <= bestD) { best = i; bestD = d; }
  });
  return best;
}

/** The camera's up over this point when screen-up is `heading` radians clockwise from north. */
export function screenUp(dir: Vec3, heading: number): Vec3 {
  const nx = -dir[1] * dir[0], ny = 1 - dir[1] * dir[1], nz = -dir[1] * dir[2], nl = Math.hypot(nx, ny, nz) || 1, ex = dir[2], ez = -dir[0], el = Math.hypot(ex, ez) || 1;
  const co = Math.cos(heading) / nl, si = Math.sin(heading) / el;
  return [nx * co + ex * si, ny * co, nz * co + ez * si];
}

/**
 * How far (radians north and east) the middle of the view moves to go `dx`, `dy` pixels right and down on screen, with screen-up
 * `heading` radians clockwise from north. A drag is this for the opposite of how far the pointer went: the ground stays under it.
 */
export function screenToGround(dx: number, dy: number, radPerPx: number, heading: number): { north: number; east: number } {
  const co = Math.cos(heading), si = Math.sin(heading);
  return { north: (-dy * co - dx * si) * radPerPx, east: (dx * co - dy * si) * radPerPx };
}
