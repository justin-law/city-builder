import { describe, expect, it } from 'vitest';
import { cubicLength, straight } from '../src/net/geometry';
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

/** Police, fire, a school, a park and a hospital across the avenue from the houses (what high-income households want). */
function services(place: ReturnType<typeof town>['place']) {
  for (const [kind, x] of [['police', -3800], ['fire', -3740], ['school', -3640], ['park', -3540], ['hospital', -3420]] as const) place(kind, x, 3170);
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
    const { w, place, homes } = town();
    services(place); // (high income also wants them: see wealthyNeeds.test.ts)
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
    services(place);
    for (let h = 0; h < 80; h++) w.living.hour(quiet);
    place('factory', -3700, 3260); place('factory', -3920, 3170); // two, just west (upwind) of the houses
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
    const seg = homes[0].access!.seg, len = cubicLength(w.net.cubic(w.net.segs.get(seg)!));
    const busy = { segVolume: new Map([[seg, (6 * len) / 100]]), avgTrip: 450 }; // six cars per 100 m
    w.living.hour(busy);
    const first = homes[0].desire!;
    expect(first).toBeLessThan(calm - 10); // the street's traffic at once; the commute is smoothed over the hours
    for (let h = 0; h < 12; h++) w.living.hour(busy);
    expect(homes[0].desire!).toBeLessThan(calm - 20);
    expect(homes[0].desire!).toBeLessThan(first);
  });

  it("doesn't swing with one hour's trips", () => {
    const { w, homes } = town();
    for (let h = 0; h < 12; h++) w.living.hour({ ...quiet, avgTrip: 300 });
    const steady = homes[0].desire!;
    w.living.hour({ ...quiet, avgTrip: 700 }); // (a late-evening hour of long trips)
    expect(steady - homes[0].desire!).toBeLessThan(6);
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
    const rate = w.growth.rate({ drivers: 0, employed: 0, approval: 60, segVolume: new Map() });
    // Double the city's needs without building any plants.
    for (const b of [...w.buildings.values()]) if (b.households) b.households *= 2.2;
    L.survey(new Map());
    expect(L.coverage()).toBeLessThan(0.75);
    expect(w.growth.rate({ drivers: 0, employed: 0, approval: 60, segVolume: new Map() })).toBeLessThan(rate);
    // Homes notice.
    const home = [...w.buildings.values()].find((b) => b.kind === 'apartments')!;
    L.hour(quiet);
    expect(L.parts(home, quiet, { shops: [], schools: [] }).utilities).toBeLessThan(-8);
  });
});

describe('online, the utilities and schooling', () => {
  it("stay the region's as the server counts them, whichever buildings are near the view", () => {
    const w = new World();
    buildRegion(w);
    const L = w.living;
    for (const b of [...w.buildings.values()]) if (b.households) b.households *= 1.6;
    L.survey(new Map());
    const books = JSON.parse(JSON.stringify({ utilities: L.utilities, education: L.education }));
    const region = L.coverage();
    expect(region).toBeLessThan(1);
    // A player zoomed in far from the plants: the server sends only the buildings near them.
    const [x, y] = [...w.buildings.values()].filter((b) => b.households > 0).map((b) => [b.ox, b.oy])[0];
    for (const b of [...w.buildings.values()]) if (Math.hypot(b.ox - x, b.oy - y) > 1500) w.buildings.delete(b.id);
    L.survey(new Map());
    expect(L.coverage()).not.toBeCloseTo(region, 3); // (counting only those, as it used to)
    L.hold(books);
    expect(L.coverage()).toBeCloseTo(region, 6);
    L.survey(new Map());
    expect(L.coverage()).toBeCloseTo(region, 6);
    expect(L.utilities.power).toEqual(books.utilities.power);
    expect(L.education).toEqual(books.education);
  });
});

describe('whose smog and whose traffic', () => {
  it('says whose pollution each patch of air mostly is', async () => {
    const { World } = await import('../src/world/world');
    const { straight } = await import('../src/net/geometry');
    const w = new World();
    w.addRoad(straight({ x: 2000, y: 3000 }, { x: 3200, y: 3000 }), 'avenue', 0);
    w.commit();
    // A factory at each end of the avenue, one on each side of x = 2600.
    for (const x of [2150, 3050]) { const plan = w.planAt('factory', { x, y: 3030 })!; expect(plan.ok).toBe(true); w.place(plan.b); }
    w.commit();
    const blame = { groups: 3, ofPoint: (p: { x: number }) => (p.x < 2600 ? 1 : 2) };
    w.living.survey(new Map(), blame);
    const L = w.living, at = (x: number, y: number) => Math.floor((y + 5000) / 100) * 100 + Math.floor((x + 5000) / 100);
    expect(L.whose![at(2200, 3080)]).toBe(1);
    expect(L.whose![at(3100, 3080)]).toBe(2);
    expect(L.pollutionAt({ x: 2200, y: 3080 })).toBeGreaterThan(0.1);
    // An ordinary survey (the hourly one) doesn't apportion anything.
    L.survey(new Map());
    expect(L.whose).toBeNull();
  });

  it('counts the cars on each road by the town they live in', async () => {
    const { World } = await import('../src/world/world');
    const { TrafficSim } = await import('../src/sim/traffic');
    const { buildRegion } = await import('../src/world/region');
    const w = new World();
    buildRegion(w);
    const sim = new TrafficSim();
    sim.setWorld(w.simData());
    sim.gameTime = 7.5 * 3600;
    for (let k = 0; k < 3000; k++) sim.step(0.1);
    // Two groups by where the car lives: west or east of the middle of downtown.
    const groupOf = Uint8Array.from(sim.buildings, (b) => (b.x < -500 ? 1 : 2));
    const out = new Float32Array(sim.g.edges.length * 3);
    sim.edgeOrigins(groupOf, 3, out);
    let west = 0, east = 0, none = 0;
    for (let e = 0; e < sim.g.edges.length; e++) { none += out[e * 3]; west += out[e * 3 + 1]; east += out[e * 3 + 2]; }
    expect(none).toBe(0);
    expect(west).toBeGreaterThan(10);
    expect(east).toBeGreaterThan(10);
    expect(west + east).toBeLessThanOrEqual(sim.stats().driving);
  }, 20_000);
});
