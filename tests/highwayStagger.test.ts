import { describe, expect, it } from 'vitest';
import { straight, tangent } from '../src/net/geometry';
import { highwayUturns } from '../src/net/uturns';
import { World } from '../src/world/world';

/** A highway from x = 0 to 1000 whose westbound side (y > 0; side -1: the eastbound one) has been cut back by `short` metres at the east end. */
function staggered(short: number, side = 1) {
  const w = new World();
  w.addRoad(straight({ x: 0, y: 0 }, { x: 1000, y: 0 }), 'highway', 0);
  const tip = [...w.net.nodes.values()].find((n) => Math.abs(n.x - 1000) < 1 && n.y * side > 0)!;
  const seg = w.net.segsAt(tip.id)[0];
  if (short) w.net.removeSeg(w.bulldozePiece(seg, seg.a === tip.id ? 0 : 1).id);
  return w;
}
const deadEnds = (w: World) => [...w.net.nodes.values()].filter((n) => w.net.segsAt(n.id).length === 1);

describe('a highway whose carriageways end unevenly', () => {
  it('is still one open end: extending it joins both sides, without a kink', () => {
    const w = staggered(100);
    expect(deadEnds(w).map((n) => Math.round(n.x)).sort((a, b) => a - b)).toEqual([0, 0, 900, 1000]);
    // Both ends get one U-turn between them, and the far ends another.
    expect(highwayUturns(w.net.snapshot())).toHaveLength(2);
    // Carried on from the east end (clicking either carriageway's end, or between them).
    for (const [from, side] of [[{ x: 1000, y: 0 }, 1], [{ x: 900, y: 10 }, 1], [{ x: 1000, y: 0 }, -1]] as const) {
      const v = staggered(100, side);
      v.addRoad(straight(from, { x: 1800, y: 0 }), 'highway', 0);
      expect(deadEnds(v).map((n) => Math.round(n.x)).sort((a, b) => a - b)).toEqual([0, 0, 1800, 1800]);
      // Where the old carriageways meet the new ones, they carry straight on.
      for (const n of v.net.nodes.values()) {
        const at = v.net.segsAt(n.id);
        if (at.length !== 2) continue;
        const [inn, out] = at[0].b === n.id ? [at[0], at[1]] : [at[1], at[0]];
        const a = tangent(v.net.cubic(inn), 1), b = tangent(v.net.cubic(out), 0);
        const cos = (a.x * b.x + a.y * b.y) / (Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y));
        expect(cos).toBeGreaterThan(0.95);
      }
    }
  });
});
