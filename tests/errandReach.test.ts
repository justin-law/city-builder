import { describe, expect, it } from 'vitest';
import { SIM_DT } from '../src/config';
import { straight, type V2 } from '../src/net/geometry';
import { TrafficSim } from '../src/sim/traffic';
import { planBuilding, type BuildingKind } from '../src/world/buildings';
import { World } from '../src/world/world';
import { drySite } from '../scripts/lab/scenarios';

/** Homes and an office at one end of a long avenue, and the only burger bar `at` metres along it. Visits to it by 4 pm. */
function lunch(at: number): number {
  const o = drySite(1300), w = new World();
  const P = (x: number, y: number): V2 => ({ x: o.x + x, y: o.y + y });
  w.addRoad(straight(P(-1300, 0), P(1300, 0)), 'avenue', 0);
  w.addRoad(straight(P(-1200, 0), P(-1200, 600)), 'street', 0);
  const place = (kind: BuildingKind, x: number, y: number) => { const plan = w.planAt(kind, P(x, y), 3)!; expect(plan?.ok, kind).toBe(true); w.place(plan.b); return plan.b.id; };
  place('office', -1000, 60);
  const burger = place('burger', at, 30);
  const street = [...w.net.segs.values()].find((s) => s.type === 'street')!;
  for (const side of [1, -1] as const) for (let t = 0.1; t < 0.97; t += 0.045) w.place(planBuilding(w.net, 'house', street, t, side, Math.round(t * 100)));
  w.commit();
  const sim = new TrafficSim();
  sim.walking = false;
  sim.gameTime = 2 * 86400 + 5 * 3600;
  sim.setWorld(w.simData());
  const S = sim as unknown as { buildings: { id: number }[] };
  while (sim.gameTime < 2 * 86400 + 16 * 3600) sim.step(SIM_DT);
  return sim.visits[S.buildings.findIndex((b) => b.id === burger)];
}

describe('errands', () => {
  it('nobody drives 2 km for lunch: the burger bar down the road gets the trade, the one across the region none', () => {
    expect(lunch(-800)).toBeGreaterThan(0);
    expect(lunch(1200)).toBe(0);
  });
});
