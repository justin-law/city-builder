/** 2D vector & cubic Bézier helpers. y points north. */
export interface V2 {
  x: number;
  y: number;
}

export const add = (a: V2, b: V2): V2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: V2, b: V2): V2 => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a: V2, k: number): V2 => ({ x: a.x * k, y: a.y * k });
export const dot = (a: V2, b: V2) => a.x * b.x + a.y * b.y;
export const cross = (a: V2, b: V2) => a.x * b.y - a.y * b.x;
export const len = (a: V2) => Math.hypot(a.x, a.y);
export const dist = (a: V2, b: V2) => Math.hypot(a.x - b.x, a.y - b.y);
export const lerp = (a: V2, b: V2, t: number): V2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export const norm = (a: V2): V2 => {
  const l = Math.hypot(a.x, a.y) || 1;
  return { x: a.x / l, y: a.y / l };
};
/** Unit normal to the right of direction d (right-hand traffic drives on this side). */
export const right = (d: V2): V2 => ({ x: d.y, y: -d.x });

export interface Cubic {
  p0: V2;
  p1: V2;
  p2: V2;
  p3: V2;
}

export function straight(a: V2, b: V2): Cubic {
  return { p0: a, p1: lerp(a, b, 1 / 3), p2: lerp(a, b, 2 / 3), p3: b };
}

/** Whether c is a straight line drawn as one (its control points a third and two thirds of the way along, as straight() makes them). */
export function isStraight(c: Cubic): boolean {
  const tol = 0.01;
  return dist(c.p1, lerp(c.p0, c.p3, 1 / 3)) < tol && dist(c.p2, lerp(c.p0, c.p3, 2 / 3)) < tol;
}

/** A quadratic curve (one control point) expressed as a cubic. */
export function quadToCubic(a: V2, c: V2, b: V2): Cubic {
  return { p0: a, p1: lerp(a, c, 2 / 3), p2: lerp(b, c, 2 / 3), p3: b };
}

export function reverse(c: Cubic): Cubic {
  return { p0: c.p3, p1: c.p2, p2: c.p1, p3: c.p0 };
}

export function bez(c: Cubic, t: number): V2 {
  const u = 1 - t;
  const a = u * u * u, b = 3 * u * u * t, d = 3 * u * t * t, e = t * t * t;
  return { x: a * c.p0.x + b * c.p1.x + d * c.p2.x + e * c.p3.x, y: a * c.p0.y + b * c.p1.y + d * c.p2.y + e * c.p3.y };
}

/** Unit tangent at t (falls back to the chord for degenerate handles). */
export function tangent(c: Cubic, t: number): V2 {
  const u = 1 - t;
  const x = 3 * u * u * (c.p1.x - c.p0.x) + 6 * u * t * (c.p2.x - c.p1.x) + 3 * t * t * (c.p3.x - c.p2.x);
  const y = 3 * u * u * (c.p1.y - c.p0.y) + 6 * u * t * (c.p2.y - c.p1.y) + 3 * t * t * (c.p3.y - c.p2.y);
  if (Math.hypot(x, y) < 1e-6) return norm(sub(c.p3, c.p0));
  return norm({ x, y });
}

/** de Casteljau split at t. */
export function split(c: Cubic, t: number): [Cubic, Cubic] {
  const a = lerp(c.p0, c.p1, t), b = lerp(c.p1, c.p2, t), d = lerp(c.p2, c.p3, t);
  const e = lerp(a, b, t), f = lerp(b, d, t), g = lerp(e, f, t);
  return [{ p0: c.p0, p1: a, p2: e, p3: g }, { p0: g, p1: f, p2: d, p3: c.p3 }];
}

export function subCurve(c: Cubic, t0: number, t1: number): Cubic {
  if (t0 <= 0 && t1 >= 1) return c;
  const right1 = split(c, t0)[1];
  return split(right1, (t1 - t0) / (1 - t0))[0];
}

/** Arc-length table: cumulative length at uniform t samples. */
export function arcTable(c: Cubic, n = 64): Float64Array {
  const out = new Float64Array(n + 1);
  let prev = c.p0;
  for (let i = 1; i <= n; i++) {
    const p = bez(c, i / n);
    out[i] = out[i - 1] + dist(prev, p);
    prev = p;
  }
  return out;
}

export function cubicLength(c: Cubic): number {
  const t = arcTable(c, 32);
  return t[t.length - 1];
}

/** Parameter t at which the arc length from the start equals s. */
export function tAtLength(table: Float64Array, s: number): number {
  const n = table.length - 1, total = table[n];
  if (s <= 0) return 0;
  if (s >= total) return 1;
  let lo = 0, hi = n;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (table[mid] < s) lo = mid;
    else hi = mid;
  }
  const f = (s - table[lo]) / (table[hi] - table[lo] || 1);
  return (lo + f) / n;
}

/** Closest point on the curve to p (coarse search then refinement). */
export function closest(c: Cubic, p: V2): { t: number; pt: V2; d: number } {
  let bestT = 0, bestD = Infinity;
  const n = 48;
  for (let i = 0; i <= n; i++) {
    const d = dist(bez(c, i / n), p);
    if (d < bestD) { bestD = d; bestT = i / n; }
  }
  let step = 1 / n;
  for (let k = 0; k < 12; k++) {
    step /= 2;
    for (const t of [bestT - step, bestT + step]) {
      if (t < 0 || t > 1) continue;
      const d = dist(bez(c, t), p);
      if (d < bestD) { bestD = d; bestT = t; }
    }
  }
  return { t: bestT, pt: bez(c, bestT), d: bestD };
}

/** Intersection of segments ab and cd as (t on ab, u on cd), or null. */
export function segIntersect(a: V2, b: V2, c: V2, d: V2): [number, number] | null {
  const r = sub(b, a), s = sub(d, c), den = cross(r, s);
  if (Math.abs(den) < 1e-9) return null;
  const t = cross(sub(c, a), s) / den, u = cross(sub(c, a), r) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [t, u] : null;
}

/** Crossings between two curves, as (t on a, t on b) pairs. */
export function curveIntersections(a: Cubic, b: Cubic, n = 40): [number, number][] {
  const pa: V2[] = [], pb: V2[] = [];
  for (let i = 0; i <= n; i++) { pa.push(bez(a, i / n)); pb.push(bez(b, i / n)); }
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const hit = segIntersect(pa[i], pa[i + 1], pb[j], pb[j + 1]);
      if (hit) out.push([(i + hit[0]) / n, (j + hit[1]) / n]);
    }
  }
  return out;
}

/** Shift a curve sideways by d (right is positive); exact for straight lines, close for gentle curves. */
export function offsetCubic(c: Cubic, d: number): Cubic {
  const n0 = right(tangent(c, 0)), n1 = right(tangent(c, 1));
  return { p0: add(c.p0, mul(n0, d)), p1: add(c.p1, mul(n0, d)), p2: add(c.p2, mul(n1, d)), p3: add(c.p3, mul(n1, d)) };
}

export const smoothstep = (t: number) => t * t * (3 - 2 * t);
export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** Smallest radius of curvature along a cubic (metres; Infinity if straight). */
export function minRadius(c: Cubic, n = 32): number {
  let r = Infinity;
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    const dx = 3 * u * u * (c.p1.x - c.p0.x) + 6 * u * t * (c.p2.x - c.p1.x) + 3 * t * t * (c.p3.x - c.p2.x);
    const dy = 3 * u * u * (c.p1.y - c.p0.y) + 6 * u * t * (c.p2.y - c.p1.y) + 3 * t * t * (c.p3.y - c.p2.y);
    const ax = 6 * u * (c.p2.x - 2 * c.p1.x + c.p0.x) + 6 * t * (c.p3.x - 2 * c.p2.x + c.p1.x);
    const ay = 6 * u * (c.p2.y - 2 * c.p1.y + c.p0.y) + 6 * t * (c.p3.y - 2 * c.p2.y + c.p1.y);
    const cross = Math.abs(dx * ay - dy * ax), sp = Math.hypot(dx, dy);
    if (cross > 1e-9) r = Math.min(r, (sp * sp * sp) / cross);
  }
  return r;
}

/** Split a cubic into pieces that each turn by at most maxTurn radians (for accurate offsetting). */
export function splitByTurn(c: Cubic, maxTurn = Math.PI / 6): Cubic[] {
  const a0 = tangent(c, 0), n = 16;
  let turn = 0, prev = a0;
  for (let i = 1; i <= n; i++) { const t = tangent(c, i / n); turn += Math.acos(Math.max(-1, Math.min(1, prev.x * t.x + prev.y * t.y))); prev = t; }
  const k = Math.max(1, Math.ceil(turn / maxTurn));
  const out: Cubic[] = [];
  let rest = c;
  for (let i = 0; i < k - 1; i++) {
    const [l, r] = split(rest, 1 / (k - i));
    out.push(l);
    rest = r;
  }
  out.push(rest);
  return out;
}
