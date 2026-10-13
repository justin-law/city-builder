import type { V2 } from './geometry';

/**
 * How a road's height runs along it. Each node has a level; between two nodes
 * the road eases from one to the other. Where the same road simply carries on
 * through a node into its next piece it keeps its grade there, so a climb laid
 * out over several pieces is one even slope rather than a staircase of
 * eased steps. At a road's end, a junction or a crest it levels off.
 */

/** Cubic Hermite: from a to b over t = 0..1, with slopes ma and mb (per unit t). */
export function hermite(a: number, b: number, ma: number, mb: number, t: number): number {
  const t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * a + (t3 - 2 * t2 + t) * ma + (-2 * t3 + 3 * t2) * b + (t3 - t2) * mb;
}

/**
 * The grade (levels per metre) through a point where a road carries on: zero
 * at a crest or a dip, otherwise the harmonic mean of the grades either side,
 * which is smooth and never overshoots.
 */
export function throughGrade(before: number, here: number, after: number, lenBefore: number, lenAfter: number): number {
  const d1 = (here - before) / Math.max(1, lenBefore), d2 = (after - here) / Math.max(1, lenAfter);
  return d1 * d2 <= 0 ? 0 : (2 * d1 * d2) / (d1 + d2);
}

/** A quick length for a cubic (between its chord and its control polygon): good to a few percent for road curves. */
export function roughLength(p0: V2, p1: V2, p2: V2, p3: V2): number {
  const d = (a: V2, b: V2) => Math.hypot(a.x - b.x, a.y - b.y);
  return (d(p0, p3) + d(p0, p1) + d(p1, p2) + d(p2, p3)) / 2;
}

interface SegLike { id: number; a: number; b: number; type: string; c1: V2; c2: V2 }
interface NodeLike { x: number; y: number; level: number }

/**
 * The slopes (per unit t) of segment s at its two ends, given the segments at
 * each of its nodes. `oneWay`: is this a one-way road (then it only carries on
 * into a piece that runs the same way)?
 */
export function endSlopes<S extends SegLike>(s: S, node: (id: number) => NodeLike, segsAt: (id: number) => readonly S[], oneWay: boolean): [number, number] {
  const a = node(s.a), b = node(s.b), len = roughLength(a, s.c1, s.c2, b);
  const partner = (n: number): S | null => {
    let found: S | null = null;
    for (const o of segsAt(n)) {
      if (o.id === s.id || o.type !== s.type) continue;
      if (oneWay && (s.a === n ? o.b !== n : o.a !== n)) continue;
      if (found) return null; // a fork: no single way on
      found = o;
    }
    return found;
  };
  const far = (o: S, n: number) => { const q = node(o.a === n ? o.b : o.a); return { level: q.level, len: roughLength(node(o.a), o.c1, o.c2, node(o.b)) }; };
  const pa = partner(s.a), pb = partner(s.b);
  const fa = pa && far(pa, s.a), fb = pb && far(pb, s.b);
  return [
    fa ? throughGrade(fa.level, a.level, b.level, fa.len, len) * len : 0,
    fb ? throughGrade(a.level, b.level, fb.level, len, fb.len) * len : 0,
  ];
}
