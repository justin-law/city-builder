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
