import { afterEach, describe, expect, it } from 'vitest';
import type { V2 } from '../src/net/geometry';
import { Tools } from '../src/input/tools';
import { BRUSH, setTerrain, waterDepth } from '../src/world/water';
import { World } from '../src/world/world';

afterEach(() => setTerrain([])); // the water is one map for the whole process

describe('the water and land brushes', () => {
  it('dig deeper where it is water already, down to deep water', () => {
    const w = new World(), p = { x: 3000, y: 3600 };
    expect(waterDepth(p.x, p.y)).toBeLessThan(0);
    w.terraform(p, 24, false);
    const pond = waterDepth(p.x, p.y);
    expect(pond).toBeGreaterThan(0);
    expect(pond).toBeLessThan(28); // a new pond is shallow
    // Digging again in the middle of the pond (water all round) still digs.
    for (let k = 0; k < 3; k++) {
      expect(w.terraformPlan(p, 24, false)).toHaveProperty('cost');
      w.terraform(p, 24, false);
    }
    expect(waterDepth(p.x, p.y)).toBeGreaterThanOrEqual(28); // the deep channel's blue
    expect(waterDepth(p.x, p.y)).toBeLessThanOrEqual(BRUSH.deep);
    expect(waterDepth(p.x + 40, p.y)).toBeLessThan(0); // and no wider than the brush
    // Until it is as deep as water goes.
    for (let k = 0; k < 40 && !('error' in w.terraformPlan(p, 24, false)); k++) w.terraform(p, 24, false);
    expect(w.terraformPlan(p, 24, false)).toEqual({ error: 'That is as deep as water goes.' });
  });

  it('fill turns everything under it to grass, sandy banks with no water by them included', () => {
    const w = new World(), p = { x: 3000, y: 3600 };
    // A pond dug and filled in again leaves a ring of sandy bank with no water inside it.
    w.terraform(p, 12, false);
    w.terraform(p, 12, true);
    const ring = { x: p.x + 15, y: p.y };
    expect(waterDepth(ring.x, ring.y)).toBeLessThan(0);
    expect(waterDepth(ring.x, ring.y)).toBeGreaterThan(BRUSH.grass); // sand
    // Filling over it (all land, none of it water) still works, and it is all grass after.
    expect(w.terraformPlan(p, 24, true)).toHaveProperty('cost');
    w.terraform(p, 24, true);
    for (let a = 0; a < 8; a++) for (const d of [0, 8, 15, 22]) {
      const q = { x: p.x + d * Math.cos(a * Math.PI / 4), y: p.y + d * Math.sin(a * Math.PI / 4) };
      expect(waterDepth(q.x, q.y)).toBeLessThanOrEqual(BRUSH.grass);
    }
    expect(w.terraformPlan(p, 24, true)).toEqual({ error: 'That is dry land already.' });
  });

  it('a drag stamps evenly all along the way, however far the pointer jumps between moves', () => {
    const stamps: V2[] = [];
    const fake = { brush: 20, lastStamp: null as V2 | null, stampBrush: (q: V2) => stamps.push(q), spendDab: () => true };
    const paint = (p: V2) => (Tools.prototype as unknown as { paintTerrain(p: V2): void }).paintTerrain.call(fake, p);
    paint({ x: 0, y: 0 });
    paint({ x: 4, y: 0 }); // too close: nothing yet
    expect(stamps).toHaveLength(1);
    paint({ x: 205, y: 0 }); // one big jump
    expect(stamps).toHaveLength(21);
    for (let k = 1; k < stamps.length; k++) expect(stamps[k].x - stamps[k - 1].x).toBeCloseTo(10);
    paint({ x: 205, y: 100 }); // the next move carries on from the last stamp, not from the pointer
    const L = Math.hypot(5, 100);
    expect(stamps[21].x).toBeCloseTo(200 + 10 * 5 / L);
    expect(stamps[21].y).toBeCloseTo(10 * 100 / L);
  });
});
