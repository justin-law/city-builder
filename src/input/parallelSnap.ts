import type { V2 } from '../net/geometry';

/** How close (in degrees) a road being drawn has to come to a reference road's angle before it snaps to it. */
export const PARALLEL_TOL_DEG = 6;

export type RefSnap = { pt: V2; kind: 'parallel' | 'perpendicular' };

/**
 * Line a road from a toward end up with a reference direction (a road pointed at earlier): if it runs within tol
 * of parallel to it (either way), or of square to it, turn it onto that exact angle, keeping its length.
 * Null if it is not close to either.
 */
export function snapToRef(a: V2, end: V2, ref: V2, tol = (PARALLEL_TOL_DEG * Math.PI) / 180): RefSnap | null {
  const d = { x: end.x - a.x, y: end.y - a.y }, L = Math.hypot(d.x, d.y);
  if (L < 1e-6 || (!ref.x && !ref.y)) return null;
  const ang = Math.atan2(d.y, d.x), rel = ang - Math.atan2(ref.y, ref.x);
  const q = Math.round(rel / (Math.PI / 2)), off = Math.atan2(Math.sin(rel - q * (Math.PI / 2)), Math.cos(rel - q * (Math.PI / 2)));
  if (Math.abs(off) >= tol) return null;
  const snapped = ang - off;
  return { pt: { x: a.x + Math.cos(snapped) * L, y: a.y + Math.sin(snapped) * L }, kind: q % 2 ? 'perpendicular' : 'parallel' };
}
