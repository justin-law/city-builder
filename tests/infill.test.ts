import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { blocked, planBuilding } from '../src/world/buildings';
import { fillGap, frontageOf } from '../src/world/infill';
import { World } from '../src/world/world';
import { setZone } from '../src/world/zoning';

/** A street with lots placed by hand at these distances along one side. */
function street(length: number, kind: 'house' | 'rowhouse' | 'shops', at: number[]) {
  const w = new World();
  w.addRoad(straight({ x: 2000, y: 3000 }, { x: 2000 + length, y: 3000 }), 'street', 0);
  w.commit();
  const seg = [...w.net.segs.values()][0], f = frontageOf(w.net, seg);
  for (const d of at) {
    const b = planBuilding(w.net, kind, seg, f.t0 + (f.t1 - f.t0) * (d / f.len), 1, 7);
    expect(blocked(w.net, b, w.buildings.values())).toBe(false);
    w.place(b);
  }
  w.commit();
  return { w, seg };
}

describe('infill', () => {
  it('leaves room for a full lot alone, and builds something narrower in a gap', () => {
    // Two houses with 14 m between them, and open road beyond.
    const { w, seg } = street(160, 'house', [30, 62]);
    setZone(seg, 1, 'res-low');
    const b = fillGap(w.net, seg, 1, 'res-low', 3, [...w.buildings.values()])!;
    expect(b.kind).toBe('house');
    expect(b.w).toBeLessThan(18); // a narrower house, in the gap
    expect(b.w).toBeGreaterThanOrEqual(12);
    expect(Math.abs(b.ox - 2046)).toBeLessThan(4);
    // The far side has nothing on it: every metre takes a standard house, so there is no gap to fill.
    expect(fillGap(w.net, seg, -1, 'res-low', 3, [...w.buildings.values()])).toBeNull();
  });

  it('puts walk-ups between terraces and shopfronts between shop rows', () => {
    const terraces = street(170, 'rowhouse', [30, 82]); // 22 m between the two
    const flat = fillGap(terraces.w.net, terraces.seg, 1, 'res-med', 5, [...terraces.w.buildings.values()])!;
    expect(flat.kind).toBe('walkup');
    expect(flat.w).toBeLessThan(30);
    expect(flat.households).toBeGreaterThan(1);
    const shops = street(170, 'shops', [34, 92]); // 18 m between the two
    const front = fillGap(shops.w.net, shops.seg, 1, 'commercial', 5, [...shops.w.buildings.values()])!;
    expect(front.kind).toBe('storefront');
    expect(front.w).toBeLessThanOrEqual(18);
    expect(front.jobs).toBeGreaterThan(0);
    // Offices and industry have nothing narrow: their gaps stay.
    expect(fillGap(shops.w.net, shops.seg, 1, 'office', 5, [...shops.w.buildings.values()])).toBeNull();
  });

  it('is how a zoned street gets finished as the city grows', () => {
    const { w, seg } = street(160, 'house', [30, 62]);
    setZone(seg, 1, 'res-low');
    w.growth.demand = { r: 1, c: 0, o: 0, i: 0 };
    const before = w.buildings.size;
    const b = w.growth.infill()!;
    expect(b.w).toBeLessThan(18);
    expect(w.buildings.size).toBe(before + 1);
    // No demand, no infill.
    w.growth.demand = { r: 0, c: 0, o: 0, i: 0 };
    expect(w.growth.infill()).toBeNull();
  });
});
