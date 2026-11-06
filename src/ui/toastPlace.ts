/**
 * Where the toast goes so that no open menu or panel covers it, or is covered by it. It keeps the spot the CSS
 * gives it when that is clear; otherwise it moves to the nearest clear spot: above, below or beside whatever is
 * in the way, on the screen. With no clear spot at all (a phone with a sheet over most of it), the least covered.
 */
export interface Box { left: number; top: number; right: number; bottom: number }

/** Room left between the toast and a panel, and between the toast and the edge of the screen. */
export const TOAST_GAP = 8;

const overlap = (a: Box, b: Box): number =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

/** How far to move the toast from `at` (its box where the CSS puts it), in px: {dx: 0, dy: 0} when that spot is clear. */
export function placeToast(at: Box, panels: readonly Box[], view: { w: number; h: number }, gap = TOAST_GAP): { dx: number; dy: number } {
  const covered = (b: Box) => panels.reduce((s, p) => s + overlap(b, p), 0);
  if (!covered(at)) return { dx: 0, dy: 0 };
  const w = at.right - at.left, h = at.bottom - at.top;
  const clamp = (v: number, lo: number, hi: number) => (hi < lo ? lo : Math.min(hi, Math.max(lo, v)));
  const xs = [at.left], ys = [at.top];
  for (const p of panels) {
    xs.push(p.left - gap - w, p.right + gap);
    ys.push(p.top - gap - h, p.bottom + gap);
  }
  let best = { dx: 0, dy: 0 }, bestCover = Infinity, bestFar = Infinity;
  for (const x0 of xs) {
    const x = clamp(x0, gap, view.w - gap - w);
    for (const y0 of ys) {
      const y = clamp(y0, gap, view.h - gap - h);
      const dx = x - at.left, dy = y - at.top;
      const cover = covered({ left: x, top: y, right: x + w, bottom: y + h }), far = Math.hypot(dx, dy);
      if (cover < bestCover || (cover === bestCover && far < bestFar)) { best = { dx, dy }; bestCover = cover; bestFar = far; }
    }
  }
  return best;
}
