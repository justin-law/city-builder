import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand } from '../src/online/commands';
import { centreOf, isHome } from '../src/world/buildings';
import { streetTrafficPoints } from '../src/world/living';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

/** A region with Ann's plot lined with houses along one street. */
function annsStreet(): { w: World; homes: ReturnType<World['buildings']['get']>[] } {
  const w = new World();
  buildRegion(w);
  const plot = w.plots!.at({ x: -3750, y: 250 });
  w.plots!.as('ann');
  expect(applyCommand(w, { t: 'claim', plot }).ok).toBe(true);
  expect(applyCommand(w, { t: 'road', c: straight({ x: -3980, y: 190 }, { x: -3520, y: 190 }), type: 'street', level: 0, bridge: 'auto' }).ok).toBe(true);
  expect(applyCommand(w, { t: 'subdivide', p: { x: -3750, y: 190 } }).ok).toBe(true);
  w.commit();
  const homes = [...w.buildings.values()].filter((b) => isHome(b.kind) && w.plots!.ownerAt(centreOf(b)) === 'ann');
  return { w, homes };
}

describe('street traffic', () => {
  it('is counted per 100 m of street, with the same ceiling', () => {
    expect(streetTrafficPoints(0, 200)).toBeCloseTo(0, 5);
    expect(streetTrafficPoints(4, 100)).toBe(-8);
    expect(streetTrafficPoints(8, 400)).toBe(-4); // twice the cars on four times the street
    expect(streetTrafficPoints(100, 100)).toBe(-14);
    expect(streetTrafficPoints(2, 10)).toBe(streetTrafficPoints(2, 50)); // stubs count as 50 m
  });
});

describe("a town's desirability", () => {
  it('is the average household, not the average building', () => {
    const { w, homes } = annsStreet();
    expect(homes.length).toBeGreaterThanOrEqual(4);
    for (const b of homes) { b!.desire = 40; b!.households = 1; }
    homes[0]!.desire = 90; homes[0]!.households = homes.length - 1; // one big block of flats as full as all the rest together
    expect(w.stats.town('ann').desire).toBe(65);
  });
});
