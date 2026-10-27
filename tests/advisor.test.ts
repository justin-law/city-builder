import { describe, expect, it } from 'vitest';
import { advise, Advisor, type Advice, type Readings } from '../src/ui/advisor';
import { kindOf } from '../src/ui/notices';
import { straight } from '../src/net/geometry';
import { World } from '../src/world/world';

const calm = (over: Partial<Readings> = {}): Readings => ({
  edgeRatio: null, edgeVol: null, edges: [], jNodes: null, jDelay: null, jQueue: null,
  mood: { approval: 60, parts: { commuters: 60, neighbourhoods: 60, business: 60, surroundings: 60 }, speedKmh: 40, nearHighway: 0, grief: 0, shops: 0, shopsEmpty: 0, shopsFull: 0 },
  cash: 1_000_000, rate: 100, ...over,
});

describe('advisor', () => {
  it('has nothing to say about an empty map', () => {
    expect(advise(new World(), calm())).toEqual([]);
  });

  it('does not call a wind farm, a solar farm or a park cut off for standing away from the roads', () => {
    const w = new World();
    w.place(w.planAt('wind', { x: -2600, y: -3000 })!.b);
    w.place(w.planAt('park', { x: -2300, y: -3000 })!.b);
    w.commit();
    expect(advise(w, calm()).map((a) => a.id)).not.toContain('access');
    w.zoningRules = 'classic'; // (where every building needs a road, one without is cut off)
    expect(advise(w, calm()).map((a) => a.id)).toContain('access');
  });

  it('notices an empty treasury and low approval, worst first', () => {
    const w = new World();
    const ids = advise(w, calm({ cash: -5, mood: { ...calm().mood, approval: 20 } })).map((a) => a.id);
    expect(ids).toEqual(['broke', 'approval']);
  });

  it('tells a problem once, says when it is solved, and keeps quiet if it comes straight back', () => {
    const told: string[] = [];
    const adv = new Advisor((type, e) => told.push(`${type}:${e.id}`), 1000);
    const a: Advice = { id: 'broke', topic: 'money', title: 'Broke', text: '' };
    adv.update([a], 0);
    adv.update([a], 100);
    adv.update([], 200);
    adv.update([a], 500); // (back within the quiet spell: not told, so never "solved" either)
    adv.update([], 600);
    adv.update([a], 5000);
    expect(told).toEqual(['advice:broke', 'solved:broke', 'advice:broke']);
  });
});

describe('advisor on desirability', () => {
  it("names the biggest drag on the town's desirability, with its number", () => {
    const w = new World();
    w.addRoad(straight({ x: -4000, y: 3200 }, { x: -1500, y: 3200 }), 'avenue', 0);
    for (let x = -3600; x < -2400; x += 30) { const plan = w.planAt('house', { x, y: 3230 }); if (plan?.ok) w.place(plan.b); }
    w.commit();
    const quiet = { segVolume: new Map<number, number>(), avgTrip: 150 };
    w.living.hour(quiet);
    expect(w.living.towns.get('')!.households).toBeGreaterThanOrEqual(40);
    expect(advise(w, calm()).find((x) => x.id === 'desire')?.text).toContain('too few shops and schools nearby: it costs the average home 12 points');
    for (let h = 0; h < 12; h++) w.living.hour({ ...quiet, avgTrip: 2000 }); // a quarter of an hour each way: -15 against a best of +10 (the commute is smoothed over the hours)
    const a = advise(w, calm()).find((x) => x.id === 'desire');
    expect(a?.text).toContain('the commute');
    expect(a?.text).toContain('25 points');
  });
});

describe('news kinds', () => {
  it('sorts news by its words', () => {
    expect(kindOf('Your town is now a Village! The region sends $50k and 10 influence.')).toBe('progress');
    expect(kindOf('Request met: $120k and 8 influence.')).toBe('progress');
    expect(kindOf('Day closed: deficit of $1,200. Upkeep alone was $900.')).toBe('money');
    expect(kindOf('Sam is here.')).toBe('people');
    expect(kindOf('People want to move here, but no frontage is zoned residential.')).toBe('city');
  });
});
