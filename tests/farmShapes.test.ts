import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { FARM_SIZES, FLEXIBLE, planBuilding } from '../src/world/buildings';
import { World } from '../src/world/world';

const TOL = 0.5;

describe('farm shapes', () => {
  it('sizes run biggest first, and include long-and-shallow and narrow-and-deep lots', () => {
    const areas = FARM_SIZES.map((s) => s.w * s.d);
    for (let i = 1; i < areas.length; i++) expect(areas[i]).toBeLessThanOrEqual(areas[i - 1]);
    expect(FARM_SIZES.some((s) => s.w / s.d >= 3)).toBe(true);
    expect(FARM_SIZES.some((s) => s.d / s.w >= 2.5)).toBe(true);
  });

  it('every size is within the flexible bounds of a farm', () => {
    const f = FLEXIBLE.farm!;
    for (const s of FARM_SIZES) {
      expect(s.w).toBeGreaterThanOrEqual(f.minW);
      expect(s.w).toBeLessThanOrEqual(f.maxW);
      expect(s.d).toBeGreaterThanOrEqual(f.minD);
      expect(s.d).toBeLessThanOrEqual(f.maxD!);
    }
  });

  it('a farm planned at each size takes that lot, and its layout stays on it', () => {
    const w = new World();
    w.addRoad(straight({ x: -2600, y: -3500 }, { x: -2600, y: -2300 }), 'avenue', 0);
    w.commit();
    const seg = w.net.segs.values().next().value!;
    for (const s of FARM_SIZES) {
      for (const seed of [1, 7, 42]) {
        const b = planBuilding(w.net, 'farm', seg, 0.5, 1, seed, s);
        expect([b.w, b.d]).toEqual([s.w, s.d]);
        const inside = (u: number, v: number, hw: number, hd: number) => {
          expect(hw).toBeGreaterThan(0);
          expect(hd).toBeGreaterThan(0);
          expect(u - hw).toBeGreaterThanOrEqual(-b.w / 2 - TOL);
          expect(u + hw).toBeLessThanOrEqual(b.w / 2 + TOL);
          expect(v - hd).toBeGreaterThanOrEqual(-TOL);
          expect(v + hd).toBeLessThanOrEqual(b.d + TOL);
        };
        for (const k of [...b.blocks, ...b.paved]) inside(k.u, k.v, k.w / 2, k.d / 2);
        // Spaces are in world coordinates: bring them back onto the lot.
        for (const p of b.spaces) {
          const dx = p.x - b.ox, dy = p.y - b.oy;
          const u = dx * b.ux + dy * b.uy, v = dx * b.vx + dy * b.vy;
          expect(Math.abs(u)).toBeLessThanOrEqual(b.w / 2 + TOL);
          expect(v).toBeGreaterThanOrEqual(-TOL);
          expect(v).toBeLessThanOrEqual(b.d + TOL);
        }
        for (const t of b.trees ?? []) inside(t.u, t.v, 0.01, 0.01);
      }
    }
  });
});
