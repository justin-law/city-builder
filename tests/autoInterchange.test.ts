import { describe, expect, it } from 'vitest';
import { straight, type V2 } from '../src/net/geometry';
import { planConnection } from '../src/world/autoInterchange';
import { World } from '../src/world/world';
import { checkScenario } from '../scripts/lab/check';
import { drySite, SCENARIOS } from '../scripts/lab/scenarios';

const P = (x: number, y: number): V2 => ({ x, y });

/**
 * The interchange lab as a test: every real-life layout in scripts/lab/scenarios.ts
 * is built with the Connect tool's planner and must come out with every movement
 * drivable, no dead ends, no kinks or steps where pieces join, no slope too steep
 * to climb, no two decks in the same place, and room to weave (scripts/lab/check.ts).
 */
describe('connections worked out from picked roads', () => {
  const site = drySite();
  for (const sc of SCENARIOS) {
    it(`${sc.name}: ${sc.about}`, () => {
      const r = checkScenario(sc, site);
      expect(r.problems, JSON.stringify(r.info)).toEqual([]);
    });
  }
  // The same layouts with two-lane ramps (the Ramps button, L): wider, so they have to fit and join just as cleanly.
  for (const sc of SCENARIOS.filter((x) => !x.refuse)) {
    it(`${sc.name}, two-lane ramps`, () => {
      const r = checkScenario(sc, site, 2);
      expect(r.problems, JSON.stringify(r.info)).toEqual([]);
    });
  }

  it('uses loops when flyovers would not all fit, and names (and maps) any movement left out', () => {
    // As on a player's map: one highway stops about 375 m past the crossing, too soon for a flyover to climb beside it.
    const o = site, Q = (x: number, y: number): V2 => ({ x: o.x + x, y: o.y + y });
    const w = new World();
    w.addRoad(straight(Q(-800, 0), Q(550, 0)), 'highway', 1);
    w.addRoad(straight(Q(0, 600), Q(0, -375)), 'highway', 2);
    const c = planConnection(w.net, [Q(-400, 0), Q(0, 350)]);
    if (typeof c === 'string') throw new Error(c);
    expect(c.failed).toEqual([]);
    expect(c.note).toMatch(/loops/);
    expect(c.plan.ramps.length).toBe(8);
    // Shorter still: some left turns fit neither way. They are named, and each has a path to draw.
    const w2 = new World();
    w2.addRoad(straight(Q(-800, 0), Q(800, 0)), 'highway', 1);
    w2.addRoad(straight(Q(0, 900), Q(0, -300)), 'highway', 2);
    const c2 = planConnection(w2.net, [Q(-500, 0), Q(0, 500)]);
    if (typeof c2 === 'string') throw new Error(c2);
    expect(c2.failed.length).toBeGreaterThan(0);
    for (const f of c2.failed) { expect(f.path.length).toBe(3); expect(f.name).toMatch(/^(east|west|north|south)bound to (east|west|north|south)bound$/); }
    expect(c2.skipped[0]).toContain(c2.failed[0].name);
  });

  it('says why when nothing can be built', () => {
    const w = new World();
    w.addRoad(straight(P(-800, 0), P(800, 0)), 'highway', 0);
    w.addRoad(straight(P(0, -800), P(0, 800)), 'avenue', 0); // (same height: a level crossing)
    w.addRoad(straight(P(-800, 300), P(800, 300)), 'street', 0);
    expect(planConnection(w.net, [P(-300, -11)])).toMatch(/other road/);
    expect(planConnection(w.net, [P(0, 500), P(300, 300)])).toMatch(/highway/);
    expect(planConnection(w.net, [P(-300, -11), P(0, 500)])).toMatch(/over or under/);
  });
});
