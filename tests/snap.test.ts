import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { lotCorners } from '../src/world/buildings';
import { World } from '../src/world/world';

describe('placing by hand', () => {
  it('snaps a lot flush against a neighbour along the same road, and only when close', () => {
    const w = new World();
    w.addRoad(straight({ x: 2000, y: 3600 }, { x: 2400, y: 3600 }), 'street', 0);
    w.commit();
    const first = w.planAt('shops', { x: 2150, y: 3620 }, 1, true)!;
    expect(first.ok).toBe(true);
    w.place(first.b);
    // Aim a little way past its edge: the new lot slides over to touch it.
    const edge = Math.max(...lotCorners(first.b).map((q) => q.x));
    const near = w.planAt('shops', { x: edge + first.b.w / 2 + 4, y: 3620 }, 2, true)!;
    expect(near.ok).toBe(true);
    expect(Math.min(...lotCorners(near.b).map((q) => q.x))).toBeCloseTo(edge, 0);
    // Without snapping (map builders), or far off, it stays where it was aimed.
    const free = w.planAt('shops', { x: edge + first.b.w / 2 + 4, y: 3620 }, 2)!;
    expect(Math.min(...lotCorners(free.b).map((q) => q.x))).toBeCloseTo(edge + 4, 0);
    const far = w.planAt('shops', { x: edge + first.b.w / 2 + 30, y: 3620 }, 2, true)!;
    expect(Math.min(...lotCorners(far.b).map((q) => q.x))).toBeCloseTo(edge + 30, 0);
  });
});
