import { describe, expect, it } from 'vitest';
import { SIM_DT } from '../src/config';
import { straight, type V2 } from '../src/net/geometry';
import { TrafficSim } from '../src/sim/traffic';
import { lotGap, planBuilding, type Building, type BuildingKind } from '../src/world/buildings';
import { World } from '../src/world/world';
import { drySite } from '../scripts/lab/scenarios';

/** An office on an avenue with few spaces of its own, a street of homes, and (perhaps) a car park beside the office. */
function town(withLot: boolean) {
  const o = drySite(1500), w = new World();
  const P = (x: number, y: number): V2 => ({ x: o.x + x, y: o.y + y });
  w.addRoad(straight(P(-900, 0), P(900, 0)), 'avenue', 0);
  w.addRoad(straight(P(-600, 0), P(-600, 600)), 'street', 0);
  const at = (kind: BuildingKind, x: number) => { const plan = w.planAt(kind, P(x, 30), 4)!; expect(plan?.ok, kind).toBe(true); w.place(plan.b); return plan.b; };
  const office = at('smalloffice', 200);
  let lot: Building | null = null;
  if (withLot) lot = at('parking', 200 + office.w / 2 + 20 + 3);
  const street = [...w.net.segs.values()].find((s) => s.type === 'street')!;
  for (const side of [1, -1] as const) for (let t = 0.08; t < 0.97; t += 0.035) w.place(planBuilding(w.net, 'house', street, t, side, Math.round(t * 100)));
  w.commit();
  return { w, office, lot };
}

describe('parking lots', () => {
  it('lays tarmac across to the building next door, and that building\'s visitors may use it', () => {
    const { w, office, lot } = town(true);
    expect(lotGap(lot!, office)).toBeLessThan(5);
    const pads = lot!.paved.filter((p) => p.noApron && p.u < -lot!.w / 2 + 2); // reaching out of its left side, towards the office
    expect(pads.length).toBe(1);
    expect(w.simData().buildings.find((b) => b.id === office.id)!.shares).toEqual([lot!.id]);
    // A building placed beside an existing car park lays the tarmac itself.
    const plan = w.planAt('storefront', { x: lot!.ox + lot!.ux * (lot!.w / 2 + 14), y: lot!.oy + lot!.uy * (lot!.w / 2 + 14) + 30 }, 2)!;
    if (plan.ok) { w.place(plan.b); expect(plan.b.paved.some((p) => p.noApron)).toBe(true); }
  });

  it('takes the cars an office has no room for', () => {
    const run = (withLot: boolean) => {
      const { w, office, lot } = town(withLot);
      const sim = new TrafficSim();
      sim.walking = false;
      sim.gameTime = 2 * 86400 + 6 * 3600; // a Wednesday
      sim.setWorld(w.simData());
      for (let k = 0; k < (5 * 3600) / 15 / SIM_DT; k++) sim.step(SIM_DT);
      const S = sim as unknown as { buildings: { id: number }[] };
      const index = (id: number) => S.buildings.findIndex((b) => b.id === id);
      return { failed: sim.stats().failedParking, inLot: lot ? sim.visits[index(lot.id)] : 0, spaces: office.spaces.length, jobs: office.jobs };
    };
    const without = run(false), withLot = run(true);
    expect(without.jobs).toBeGreaterThan(without.spaces); // more staff than spaces
    expect(withLot.inLot).toBeGreaterThan(0);
    expect(withLot.failed).toBeLessThan(without.failed);
  }, 200000);
});
