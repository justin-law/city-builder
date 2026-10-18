import { describe, expect, it } from 'vitest';
import { fromSave, toSave } from '../src/world/save';
import { judge, playsOnNewYork, rate, scenarioById, scenarioView, SCENARIOS, type CityFacts } from '../src/world/scenarios';
import { World } from '../src/world/world';

const facts = (o: Partial<CityFacts> = {}): CityFacts => ({ households: 1000, jobs: 500, approval: 55, tripMin: 8, speedKmh: 40, cash: 0, desire: 60, tier: 0, highwayKm: 0, displaced: 0, ...o });

describe('scenarios', () => {
  it('rates each goal one to three stars, either way up', () => {
    const rush = scenarioById('sprawl-rush')!;
    const [growth, trip] = rush.goals;
    expect([5, 10, 30, 80].map((v) => rate(growth, v))).toEqual([0, 1, 2, 3]);
    expect([12, 9, 6, 5].map((v) => rate(trip, v))).toEqual([0, 1, 2, 3]); // (shorter trips are better)
    for (const s of SCENARIOS) for (const g of s.goals) expect(g.lower ? g.stars[0] >= g.stars[2] : g.stars[0] <= g.stars[2], `${s.id}: ${g.label}`).toBe(true);
  });

  it('judges once at the deadline, by the weakest goal, and keeps the result in the save', () => {
    const w = new World();
    const start = 8 * 3600, base = facts();
    w.scenario = { id: 'sprawl-rush', start, base };
    // Halfway: a live rating, nothing judged.
    const good = facts({ households: 1600, tripMin: 5, approval: 72 });
    expect(judge(w.scenario, good, start + 2 * 86400)).toBeNull();
    expect(scenarioView(w.scenario, good, start + 2 * 86400)).toMatchObject({ stars: 3, done: false, left: 3 * 86400 });
    // The deadline: households up 60% (3), trip fine (3), approval 52% (1): one star.
    const end = facts({ households: 1600, tripMin: 5, approval: 52 });
    expect(judge(w.scenario, end, start + 5 * 86400)).toBe(1);
    expect(judge(w.scenario, good, start + 6 * 86400)).toBeNull(); // judged once
    const v = scenarioView(w.scenario, good, start + 6 * 86400)!;
    expect(v).toMatchObject({ stars: 1, done: true, left: 0 });
    expect(v.goals.map((g) => g.stars)).toEqual([3, 3, 1]); // the figures at the deadline, not now
    const again = new World();
    fromSave(JSON.parse(JSON.stringify(toSave(w, 'sandbox', start))), again);
    expect(again.scenario).toEqual(w.scenario);
  });

  it("doesn't reward an empty map for short trips", () => {
    const blank = scenarioById('blank-start')!;
    const trip = blank.goals[1];
    expect(rate(trip, trip.figure(facts({ households: 0, tripMin: 0 }), facts()))).toBe(0);
    expect(rate(trip, trip.figure(facts({ households: 400, tripMin: 4 }), facts()))).toBe(3);
  });

  it('can be played on New York with all of Manhattan only where that makes sense', () => {
    expect(playsOnNewYork('blank')).toBe(true);
    expect(playsOnNewYork('region')).toBe(true);
    expect(playsOnNewYork('region', 'region-race')).toBe(true);
    // From nothing counts every household in the world: Manhattan's would win it on day one.
    expect(playsOnNewYork('blank', 'blank-start')).toBe(false);
    // Towns made for the region's map.
    for (const m of ['sandbox', 'model', 'moses', 'tutorial', 'nyc', 'online']) expect(playsOnNewYork(m)).toBe(false);
  });
});
