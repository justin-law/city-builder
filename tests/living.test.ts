import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { Economy } from '../src/world/economy';
import { BAND_TAX, UTILITIES } from '../src/world/living';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

const quiet = { segVolume: new Map<number, number>(), avgTrip: 150 };

/** A long avenue well away from the river, with houses along its west end. */
function town() {
  const w = new World();
  w.addRoad(straight({ x: -4000, y: 3200 }, { x: -1500, y: 3200 }), 'avenue', 0);
  const place = (kind: Parameters<World['planAt']>[0], x: number, y: number) => { const plan = w.planAt(kind, { x, y }); expect(plan?.ok).toBe(true); w.place(plan!.b); return plan!.b; };
  const homes = [-3600, -3570, -3540, -3510].map((x) => place('house', x, 3230));
  return { w, place, homes };
}

describe('pollution', () => {
  it('spreads from a factory, further downwind (east) than upwind', () => {
    const { w, place } = town();
    expect(w.living.pollutionAt({ x: -2600, y: 3300 })).toBe(0);
    const f = place('factory', -2600, 3260);
    w.living.survey(new Map());
    const at = (dx: number) => w.living.pollutionAt({ x: f.ox + dx, y: f.oy + 50 });
    expect(at(0)).toBeGreaterThan(0.5);
    expect(at(600)).toBeGreaterThan(at(-600));
    expect(at(600)).toBeGreaterThan(0.05);
    expect(at(-900)).toBe(0);
    expect(w.living.pollutionAt({ x: -3600, y: 3230 })).toBe(0); // the houses, a kilometre upwind
  });
});

describe('desirability and income', () => {
  it('scores clean, quiet homes high and lets them fill with richer households, who pay more tax', () => {
    const { w, homes } = town();
    for (let h = 0; h < 80; h++) w.living.hour(quiet);
    for (const b of homes) { expect(b.desire).toBeGreaterThan(68); expect(b.wealth).toBe(2); }
    expect(w.living.bands[2]).toBe(homes.length);
    const e = new Economy();
    const rich = e.propertyPerDay(homes);
    for (const b of homes) b.wealth = 0;
    expect(e.propertyPerDay(homes) / rich).toBeCloseTo(BAND_TAX[0] / BAND_TAX[2], 5);
  });

  it('drives them out again when a factory opens upwind, a band at a time', () => {
    const { w, place, homes } = town();
    for (let h = 0; h < 80; h++) w.living.hour(quiet);
    place('factory', -3780, 3140); // across the avenue, just west (upwind) of the houses
    w.living.hour(quiet);
    for (const b of homes) expect(b.desire).toBeLessThan(42);
    expect(homes.some((b) => b.wealth === 2)).toBe(true); // nobody has moved yet... or only a few
    for (let h = 0; h < 120; h++) w.living.hour(quiet);
    for (const b of homes) expect(b.wealth).toBe(0);
  });

  it('marks homes down for traffic on their street and a long commute', () => {
    const { w, homes } = town();
    w.living.hour(quiet);
    const calm = homes[0].desire!;
    w.living.hour({ segVolume: new Map([[homes[0].access!.seg, 6]]), avgTrip: 450 });
    expect(homes[0].desire!).toBeLessThan(calm - 20);
  });
});

describe('utilities', () => {
  it('are taken as given outside the shared region', () => {
    const { w } = town();
    w.living.survey(new Map());
    expect(w.living.coverage()).toBe(1);
  });

  it('start out covering the region, fall short as it grows, and cost money to run', () => {
    const w = new World();
    buildRegion(w);
    const L = w.living;
    expect(L.coverage()).toBe(1);
    for (const u of ['power', 'water', 'waste'] as const) expect(L.utilities[u].supply).toBeGreaterThanOrEqual(UTILITIES[u].capacity);
    expect(w.economy.utilitiesPerDay(w.buildings.values())).toBeGreaterThan(10_000);
    const rate = w.growth.rate({ drivers: 0, employed: 0, speed: 14, approval: 60, segVolume: new Map() });
    // Double the city's needs without building any plants.
    for (const b of [...w.buildings.values()]) if (b.households) b.households *= 2.2;
    L.survey(new Map());
    expect(L.coverage()).toBeLessThan(0.75);
    expect(w.growth.rate({ drivers: 0, employed: 0, speed: 14, approval: 60, segVolume: new Map() })).toBeLessThan(rate);
    // Homes notice.
    const home = [...w.buildings.values()].find((b) => b.kind === 'apartments')!;
    L.hour(quiet);
    expect(L.parts(home, quiet, { shops: [], schools: [] }).utilities).toBeLessThan(-8);
  });
});
