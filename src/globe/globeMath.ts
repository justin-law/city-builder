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

/** The same turn as `a` radians, brought within half a turn of none: unwinding it to north-up never goes the long way round. */
export function nearestTurn(a: number): number {
  const t = Math.PI * 2, r = a - Math.round(a / t) * t;
  return Object.is(r, -0) ? 0 : r;
}

/** The camera's middle never goes nearer a pole than this (degrees): the Earth's picture stops here, as Mercator's does. */
export const MAX_LAT = 85;

/** `v` turned about the unit axis `k` by `angle` radians (right-handed). */
export function turnedAbout(v: Vec3, k: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle), s = Math.sin(angle), kd = dot(k, v);
  const x: Vec3 = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]];
  return [v[0] * c + x[0] * s + k[0] * kd * (1 - c), v[1] * c + x[1] * s + k[1] * kd * (1 - c), v[2] * c + x[2] * s + k[2] * kd * (1 - c)];
}

/** The turn that takes unit vector `a` to `b` the short way: its axis and angle (angle 0: no turn). */
export function turnBetween(a: Vec3, b: Vec3): { axis: Vec3; angle: number } {
  const c: Vec3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], s = Math.hypot(c[0], c[1], c[2]);
  if (s < 1e-12) return { axis: [0, 1, 0], angle: 0 };
  return { axis: [c[0] / s, c[1] / s, c[2] / s], angle: Math.atan2(s, dot(a, b)) };
}

/** The heading (radians clockwise from north) at `dir` that puts the ground's direction `up` up on screen. */
export function headingFor(dir: Vec3, up: Vec3): number {
  const n: Vec3 = [-dir[1] * dir[0], 1 - dir[1] * dir[1], -dir[1] * dir[2]], e: Vec3 = [dir[2], 0, -dir[0]];
  return Math.atan2(dot(up, e) / (Math.hypot(e[0], e[2]) || 1), dot(up, n) / (Math.hypot(n[0], n[1], n[2]) || 1));
}

/**
 * The heading after the middle of the view moves from `from` to `to`. Low down the Earth keeps north where it was on screen; near a
 * pole north swings round fast as the middle moves, so there the screen's up is carried along with the ground instead (the view
 * doesn't spin as it goes round the pole), easing from one to the other between these latitudes.
 */
export const CARRY_LATS = [60, 80] as const;
export function carriedHeading(from: Vec3, to: Vec3, heading: number): number {
  const lat = Math.max(Math.abs(fromSphere(from).lat), Math.abs(fromSphere(to).lat)), w = hermite(CARRY_LATS[0], CARRY_LATS[1], lat);
  if (w <= 0) return heading;
  const t = turnBetween(from, to);
  if (t.angle === 0) return heading;
  const carried = headingFor(to, turnedAbout(screenUp(from, heading), t.axis, t.angle));
  return heading + w * nearestTurn(carried - heading);
}

/**
 * Where the middle of the view goes when it is asked to go to `to` from `from`, never past MAX_LAT: up against the limit it slides round
 * the pole, and a move that would cross over the pole stops at the limit on the way (rather than jumping round to the far side).
 */
export function keptOffPole(from: Vec3, to: Vec3): { dir: Vec3; limited: boolean } {
  const p = fromSphere(to);
  if (Math.abs(p.lat) <= MAX_LAT) return { dir: to, limited: false };
  const q = fromSphere(from), side = Math.sign(p.lat);
  if (Math.abs(q.lat) > MAX_LAT || Math.abs(nearestTurn((p.lon - q.lon) * RAD)) < Math.PI / 2) return { dir: toSphere({ lat: side * MAX_LAT, lon: p.lon }), limited: true };
  let lo = 0, hi = 1;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (Math.abs(fromSphere(slerp(from, to, mid)).lat) <= MAX_LAT) lo = mid; else hi = mid;
  }
  return { dir: slerp(from, to, lo), limited: true };
}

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
/** Pixels: dots closer to a tap than each other by less than this are in the same place, as far as a finger can tell. */
const SAME_SPOT = 3;

/** Which target a tap at (x, y) is on: the nearest within `radius` pixels (or on its name), else -1. */
export function pickTarget(targets: readonly (Target | null)[], x: number, y: number, radius: number): number {
  let best = -1, bestD = radius;
  targets.forEach((t, i) => {
    if (!t) return;
    const dx = x - t.x, dy = y - t.y;
    // (over its name: as good as a little way off the dot)
    const d = t.labelW && dx > 0 && dx < t.labelW + 12 && Math.abs(dy) < Math.max(14, radius * 0.6) ? Math.min(Math.hypot(dx, dy), radius * 0.9) : Math.hypot(dx, dy);
    // (the list is biggest first: dots nearly on top of each other are the biggest's, whose name is the one showing)
    if (best < 0 ? d <= bestD : d < bestD - SAME_SPOT) { best = i; bestD = d; }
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

/** The point of the Earth under a screen position (null: past the edge of the disc), for a camera `alt` above `dir`. */
export function groundUnder(sx: number, sy: number, w: number, h: number, dir: Vec3, alt: number, heading: number, fovDeg: number): Vec3 | null {
  const up0 = screenUp(dir, heading), f: Vec3 = [-dir[0], -dir[1], -dir[2]], ul = Math.hypot(up0[0], up0[1], up0[2]) || 1, u: Vec3 = [up0[0] / ul, up0[1] / ul, up0[2] / ul];
  const r: Vec3 = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]];
  const tan = Math.tan((fovDeg * RAD) / 2), a = ((sx / w) * 2 - 1) * tan * (w / h), b = (1 - (sy / h) * 2) * tan;
  const rx = f[0] + r[0] * a + u[0] * b, ry = f[1] + r[1] * a + u[1] * b, rz = f[2] + r[2] * a + u[2] * b, rl = Math.hypot(rx, ry, rz) || 1;
  const d: Vec3 = [rx / rl, ry / rl, rz / rl], c = 1 + alt, ox = dir[0] * c, oy = dir[1] * c, oz = dir[2] * c;
  const m = d[0] * ox + d[1] * oy + d[2] * oz, disc = m * m - (c * c - 1);
  if (disc < 0) return null;
  const s = -m - Math.sqrt(disc);
  return [ox + d[0] * s, oy + d[1] * s, oz + d[2] * s];
}

/** Where a point (in radii, not necessarily on the sphere) is on screen, for the same camera as groundUnder's; null if it is behind the camera. */
export function screenOf(p: Vec3, w: number, h: number, dir: Vec3, alt: number, heading: number, fovDeg: number): { x: number; y: number } | null {
  const up0 = screenUp(dir, heading), f: Vec3 = [-dir[0], -dir[1], -dir[2]], ul = Math.hypot(up0[0], up0[1], up0[2]) || 1, u: Vec3 = [up0[0] / ul, up0[1] / ul, up0[2] / ul];
  const r: Vec3 = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]];
  const c = 1 + alt, d: Vec3 = [p[0] - dir[0] * c, p[1] - dir[1] * c, p[2] - dir[2] * c], z = dot(d, f);
  if (z <= 0) return null;
  const tan = Math.tan((fovDeg * RAD) / 2);
  return { x: ((dot(d, r) / z / (tan * (w / h)) + 1) / 2) * w, y: ((1 - dot(d, u) / z / tan) / 2) * h };
}

/**
 * Low down, the globe is drawn as the map draws the ground: flat, in Mercator, at the true scale of the ground in the middle of
 * the view. That is the map's picture to the pixel (its window's scale cancels out against its zoom), so at the handover nothing
 * moves. Going up, the picture comes round to the sphere over FLAT_SPAN times the height, everything on it alike: the tiles, the
 * cities' pictures, the roads, the dots and their names, and what is under a finger.
 */
export interface FlatFrame {
  /** The middle of the view on the sphere, and east and north there. */
  c: Vec3; e: Vec3; n: Vec3;
  /** Its longitude (radians), its Mercator northing, and the cosine of its latitude: the map's scale there. */
  lon: number; merc: number; cos: number;
}
/** From flat to round over this many times the height it is flat below. */
export const FLAT_SPAN = 6;
/** Radians from the middle of the view where the flat picture gives way to the sphere whatever the height: never on screen while it is flat (and round the far side, nothing is spread across the Earth). */
export const FLAT_REACH = [0.4, 0.8] as const;
const mercY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + lat / 2));
const hermite = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function flatFrame(dir: Vec3): FlatFrame {
  const g = fromSphere(dir), lat = g.lat * RAD, lon = g.lon * RAD, sl = Math.sin(lat), cl = Math.cos(lat), so = Math.sin(lon), co = Math.cos(lon);
  return { c: [cl * co, sl, -cl * so], e: [-so, 0, -co], n: [-sl * co, cl, sl * so], lon, merc: mercY(lat), cos: cl };
}

/** How flat the picture is at this height (1 flat, 0 round) when it is flat below `below` (0: never flat). */
export const flatness = (alt: number, below: number): number => (below > 0 ? 1 - ease(Math.log(alt / below) / Math.log(FLAT_SPAN)) : 0);

/** Where a point of the Earth (radii; off the sphere, its height is kept) is drawn, `flat` of the way from the sphere to the map's flat picture. The same sums as FLAT_GLSL (globeFlat.ts). */
export function onGlobe(p: Vec3, f: FlatFrame, flat: number): Vec3 {
  if (flat <= 0) return p;
  const r = Math.hypot(p[0], p[1], p[2]) || 1, u: Vec3 = [p[0] / r, p[1] / r, p[2] / r];
  const lat = Math.max(-1.5, Math.min(1.5, Math.asin(Math.max(-1, Math.min(1, u[1]))))), lon = Math.atan2(-u[2], u[0]);
  let dl = lon - f.lon;
  dl -= 2 * Math.PI * Math.round(dl / (2 * Math.PI));
  const x = dl * f.cos, y = (mercY(lat) - f.merc) * f.cos, k = flat * (1 - hermite(FLAT_REACH[0], FLAT_REACH[1], Math.acos(Math.max(-1, Math.min(1, dot(u, f.c))))));
  const q = [f.c[0] * r + f.e[0] * x + f.n[0] * y, f.c[1] * r + f.e[1] * x + f.n[1] * y, f.c[2] * r + f.e[2] * x + f.n[2] * y];
  return [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k, p[2] + (q[2] - p[2]) * k];
}

/**
 * The point of the Earth drawn under a screen position, when the picture is `flat` of the way to flat: the sphere's point there,
 * moved until where it is drawn is under the position (a few goes: the two pictures are never far apart where they can be seen).
 */
export function drawnUnder(sx: number, sy: number, w: number, h: number, dir: Vec3, alt: number, heading: number, fovDeg: number, flat: number): Vec3 | null {
  let p = groundUnder(sx, sy, w, h, dir, alt, heading, fovDeg);
  if (!p || flat <= 0) return p;
  const f = flatFrame(dir);
  let qx = sx, qy = sy;
  for (let i = 0; i < 6; i++) {
    const s = screenOf(onGlobe(p, f, flat), w, h, dir, alt, heading, fovDeg);
    if (!s) return p;
    const ex = sx - s.x, ey = sy - s.y;
    if (Math.abs(ex) + Math.abs(ey) < 1e-3) break;
    qx += ex; qy += ey;
    const next = groundUnder(qx, qy, w, h, dir, alt, heading, fovDeg);
    if (!next) break;
    p = next;
  }
  return p;
}

/** The middle of the view after turning the Earth so that the ground at `held` comes to where `at` is now: the camera turns the other way. */
export function grabbed(dir: Vec3, at: Vec3, held: Vec3): Vec3 {
  const ax = at[1] * held[2] - at[2] * held[1], ay = at[2] * held[0] - at[0] * held[2], az = at[0] * held[1] - at[1] * held[0], sin = Math.hypot(ax, ay, az), cos = at[0] * held[0] + at[1] * held[1] + at[2] * held[2];
  if (sin < 1e-12) return dir;
  const kx = ax / sin, ky = ay / sin, kz = az / sin, kd = kx * dir[0] + ky * dir[1] + kz * dir[2];
  // (Rodrigues: dir turned about k by the angle from at to held)
  const cx = ky * dir[2] - kz * dir[1], cy = kz * dir[0] - kx * dir[2], cz = kx * dir[1] - ky * dir[0];
  return unit([dir[0] * cos + cx * sin + kx * kd * (1 - cos), dir[1] * cos + cy * sin + ky * kd * (1 - cos), dir[2] * cos + cz * sin + kz * kd * (1 - cos)]);
}
