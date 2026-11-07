import { describe, expect, it, vi } from 'vitest';
import { straight } from '../src/net/geometry';
import { FARM_NEEDS_WATER, farmWater, harvest } from '../src/world/living';
import { World } from '../src/world/world';
import { setZone, zoneNote } from '../src/world/zoning';

describe('farms without the water rule (FARM_NEEDS_WATER off)', () => {
  it('is off for now', () => expect(FARM_NEEDS_WATER).toBe(false));

  it('a farmer settles and harvests in full with no water works at all', () => {
    const w = new World();
    w.addRoad(straight({ x: -2600, y: -3500 }, { x: -2600, y: -2300 }), 'avenue', 0);
    w.commit();
    for (const s of w.net.segs.values()) setZone(s, 0, 'farm');
    vi.spyOn(w.living, 'coverage').mockReturnValue(0);
    vi.spyOn(w.living, 'coverageAt').mockReturnValue(0);
    const b = w.growth.addFarm(0);
    expect(b).toBeTruthy();
    expect(farmWater(w.living, { x: -2600, y: -3000 })).toBe(1);
    expect(harvest(farmWater(w.living, { x: -2600, y: -3000 }), 0)).toBe(1);
  });

  it('the farm zoning note leaves water out', () => {
    expect(zoneNote('farm')).toBe('Zoned for farms. Farmers come when the town wants more farms and the soil here is clean.');
  });
});
