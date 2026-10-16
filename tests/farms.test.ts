import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { blocked, FARM_SIZES, farmScale, KINDS, planBuildingFacing } from '../src/world/buildings';
import { buildingTax } from '../src/world/economy';
import { waterDepth } from '../src/world/water';
import { World } from '../src/world/world';
import { setZone } from '../src/world/zoning';

/** A long avenue through open, dry country, zoned for farms on one side (`side`) or both (0). */
function countryside(side: 1 | -1 | 0 = 0) {
  const w = new World();
  w.addRoad(straight({ x: -2600, y: -3500 }, { x: -2600, y: -2300 }), 'avenue', 0);
  w.commit();
  for (const s of w.net.segs.values()) setZone(s, side, 'farm');
  return w;
}

describe('farms come in sizes', () => {
  it('open country gets the biggest farm: three times a smallholding each way, with jobs and income to match', () => {
    const w = countryside();
    const t0 = performance.now();
    const b = w.growth.addFarm(0)!;
    expect(performance.now() - t0).toBeLessThan(2000); // (growth tries the biggest first; still quick)
    expect(b).toBeTruthy();
    expect([b.w, b.d]).toEqual([FARM_SIZES[0].w, FARM_SIZES[0].d]);
    expect(FARM_SIZES[0].w / KINDS.farm.w).toBe(3);
    expect(farmScale(b)).toBeCloseTo(9, 0);
    expect(b.jobs).toBe(Math.round(KINDS.farm.jobs * farmScale(b)));
    const small = { ...b, w: KINDS.farm.w, d: KINDS.farm.d, harvest: 1 }, big = { ...b, harvest: 1 };
    expect(buildingTax(big as never) - buildingTax(small as never)).toBeGreaterThan(0);
    // The fields fill the lot: more strips, not wider ones.
    expect(b.blocks.filter((k) => k.h === 0.25).length).toBeGreaterThan(8);
  });

  it('where a road runs close behind, a smaller farm takes the land; the smallest is as before', () => {
    const w = countryside(1);
    // A street 150 m behind the farmland side: no room for a deep farm there.
    const probe = w.net.segs.values().next().value!, c = w.net.cubic(probe);
    const right = { x: c.p3.y - c.p0.y, y: -(c.p3.x - c.p0.x) }, l = Math.hypot(right.x, right.y);
    const off = (p: { x: number; y: number }, d: number) => ({ x: p.x + (right.x / l) * d, y: p.y + (right.y / l) * d });
    w.addRoad(straight(off(c.p0, 175), off(c.p3, 175)), 'street', 0);
    w.commit();
    for (const s of w.net.segs.values()) if (s.type === 'avenue') setZone(s, 1, 'farm');
    const b = w.growth.addFarm(0)!;
    expect(b).toBeTruthy();
    expect(b.d).toBeLessThan(FARM_SIZES[0].d);
    expect(blocked(w.net, b, [...w.buildings.values()].filter((o) => o.id !== b.id))).toBe(false);
    expect(FARM_SIZES.at(-1)).toEqual({ w: KINDS.farm.w, d: KINDS.farm.d }); // (the minimum is unchanged)
  });

  it('a big farm may not straddle water between its corners', () => {
    // Find a stretch of river narrower than a big farm, with dry land either side.
    let at: { x: number; y: number } | null = null;
    for (let y = -4000; y <= 4000 && !at; y += 50) for (let x = -4000; x < 4000; x += 5) {
      if (waterDepth(x, y) > 0 && waterDepth(x - 200, y) < -3 && waterDepth(x + 200, y) < -3) { at = { x, y }; break; }
    }
    expect(at).toBeTruthy();
    const w = new World();
    const farm = planBuildingFacing('farm', { x: at!.x - 210, y: at!.y - 100 }, { x: 1, y: 0 }, null, 1, 200);
    farm.d = 420; // (a lot running right across the river)
    expect(blocked(w.net, farm, [])).toBe(true);
  });
});
