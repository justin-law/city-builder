/**
 * How hard the terrain and planting brushes work, as a share of their full effect: the steps there are, each with
 * its name for shaping the ground and for planting. Full strength is the most any brush does (HILLS.step, HILLS.blend,
 * a planted cell's full count of plants); whatever is asked for is held to one of these steps.
 */
export const BRUSH_STRENGTHS = [
  { k: 0.25, name: 'Soft', plant: 'Sparse' },
  { k: 0.5, name: 'Medium', plant: 'Medium' },
  { k: 1, name: 'Strong', plant: 'Dense' },
] as const;

/** The step nearest what was asked for (anything that isn't a number: full strength, as a stamp without one is). */
export function strengthOf(k: unknown): number {
  if (typeof k !== 'number' || !Number.isFinite(k)) return 1;
  let best: number = BRUSH_STRENGTHS[0].k;
  for (const s of BRUSH_STRENGTHS) if (Math.abs(s.k - k) < Math.abs(best - k)) best = s.k;
  return best;
}
