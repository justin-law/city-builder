import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { isUtility, KINDS, type BuildingKind } from '../src/world/buildings';
import { LARGE_UTILITY_BONUS, SUPPLY, supplyMult, type Utility } from '../src/world/living';
import { sizesOf } from '../src/world/sizes';
import { UNLOCKS } from '../src/world/unlocks';
import { World } from '../src/world/world';
import { RATES } from '../src/world/economy';
import { SHARED_PLACE_COST } from '../src/online/shared';

/** The city-sized utilities, and large plants making much more than their footprint alone would say. */
const BIG: [BuildingKind, Utility, BuildingKind][] = [['nuclear', 'power', 'power'], ['watertreatment', 'water', 'waterworks'], ['sewageplant', 'sewage', 'sewage'], ['wastepark', 'waste', 'incinerator']];

describe('the city-sized utilities', () => {
  it('each makes five times or more what an ordinary plant does, for less per unit', () => {
    for (const [kind, u, small] of BIG) {
      expect(isUtility(kind)).toBe(true);
      expect(SUPPLY[kind]![u]! / SUPPLY[small]![u]!).toBeGreaterThanOrEqual(5);
      expect(KINDS[kind].cost / KINDS[small].cost).toBeLessThan(SUPPLY[kind]![u]! / SUPPLY[small]![u]!);
      expect(RATES.utility[kind]).toBeGreaterThan(0);
      expect(SHARED_PLACE_COST[kind]).toBeGreaterThan(0);
    }
  });

  it('come in one size, and open at the Town tier', () => {
    for (const [kind] of BIG) {
      expect(sizesOf(kind)).toEqual(['medium']);
      expect(UNLOCKS[`place:${kind}`]).toBeDefined();
    }
  });

  it('can be placed, and count toward the supply', () => {
    for (const [kind, u] of BIG) {
      const w = new World();
      w.addRoad(straight({ x: -1500, y: 0 }, { x: 1500, y: 0 }), 'avenue', 0);
      const plan = w.planAt(kind, { x: 0, y: 40 });
      expect(plan?.ok, kind).toBe(true);
      w.place(plan!.b);
      expect(plan!.b.blocks.length).toBeGreaterThan(5);
      w.living.survey(new Map());
      expect(w.living.utilities[u].supply).toBeCloseTo(SUPPLY[kind]![u]! * supplyMult(plan!.b), 6);
      expect(supplyMult(plan!.b)).toBeGreaterThan(0.8);
    }
  });
});

describe('large utilities', () => {
  it('make the bonus on top of their size, and small and medium ones are as they were', () => {
    expect(LARGE_UTILITY_BONUS).toBeGreaterThanOrEqual(2);
    expect(supplyMult({ kind: 'power', scale: 1.8, size: 'large' })).toBeCloseTo(1.8 * LARGE_UTILITY_BONUS, 6);
    expect(supplyMult({ kind: 'power', scale: 0.55, size: 'small' })).toBeCloseTo(0.55, 6);
    expect(supplyMult({ kind: 'waterworks', scale: 1 })).toBe(1);
    // Not for what isn't a utility (a data center's draw goes by its size alone).
    expect(supplyMult({ kind: 'datacenter', scale: 2, size: 'large' })).toBe(2);
  });

  it('a large plant placed in the world makes at least four times the standard one', () => {
    const w = new World();
    w.addRoad(straight({ x: -1500, y: 0 }, { x: 1500, y: 0 }), 'avenue', 0);
    const plan = w.planAt('power', { x: 0, y: 40 }, 0, true, 'large');
    expect(plan?.ok).toBe(true);
    w.place(plan!.b);
    w.living.survey(new Map());
    expect(w.living.utilities.power.supply).toBeGreaterThan(4 * SUPPLY.power!.power!);
  });
});
