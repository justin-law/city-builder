import { describe, expect, it } from 'vitest';
import { SIM_DT } from '../src/config';
import { straight, type V2 } from '../src/net/geometry';
import { FLEETS, fleetOf } from '../src/sim/fleets';
import { TrafficSim } from '../src/sim/traffic';
import { planBuilding, type BuildingKind } from '../src/world/buildings';
import { migrate, toSave } from '../src/world/save';
import { World } from '../src/world/world';
import { drySite } from '../scripts/lab/scenarios';

describe('services', () => {
  it('each service has its own vehicles, and they go out on calls and come back', () => {
    const o = drySite(1500), w = new World();
    const P = (x: number, y: number): V2 => ({ x: o.x + x, y: o.y + y });
    w.addRoad(straight(P(-900, 0), P(900, 0)), 'avenue', 0);
    w.addRoad(straight(P(-600, 0), P(-600, 500)), 'street', 0);
    const at = (kind: BuildingKind, x: number, y: number, seed = 3) => {
      const plan = w.planAt(kind, P(x, y), seed)!;
      expect(plan?.ok, kind).toBe(true);
      w.place(plan.b);
    };
    at('police', -300, 40); at('fire', -200, 40); at('hospital', 0, 60); at('cemetery', 200, 60); at('landfill', 400, 60); at('office', 650, 60);
    const street = [...w.net.segs.values()].find((s) => s.type === 'street')!;
    for (const side of [1, -1] as const) for (let t = 0.12; t < 0.95; t += 0.06) w.place(planBuilding(w.net, 'house', street, t, side, Math.round(t * 100)));
    w.commit();
    const sim = new TrafficSim();
    sim.walking = false;
    sim.setWorld(w.simData());
    // Landfill 3 garbage trucks, police 4 cars, fire 2 engines, hospital 3 ambulances, cemetery 1 hearse; no haulage trucks.
    const ends = sim.fleetEnds, count = (k: number) => ends[k] - (k ? ends[k - 1] : 0);
    expect(FLEETS.slice(1, 7).map((_, k) => count(k + 1))).toEqual([0, 3, 4, 2, 3, 1]);
    const S = sim as unknown as { state: Uint8Array; at: Int32Array; home: Int32Array; vlen: Float32Array };
    expect(S.vlen[ends[1]]).toBe(9); // a garbage truck
    expect(S.vlen[ends[2]]).toBeCloseTo(4.9); // a patrol car
    sim.gameTime = 5 * 3600;
    const drove = new Set<number>(), away = new Set<number>();
    for (let k = 0; k < (19 * 3600) / 15 / SIM_DT; k++) {
      sim.step(SIM_DT);
      if (k % 10) continue;
      for (let i = sim.nCars; i < sim.nPeople; i++) {
        if (S.state[i] === 1) drove.add(i);
        else if (S.at[i] !== S.home[i]) away.add(fleetOf(ends, i)); // standing somewhere on a call
      }
    }
    expect(drove.size).toBe(13); // every one of them went out
    expect([...away].sort()).toEqual([2, 3, 4, 5, 6]);
    expect(sim.stats().failedParking).toBe(0); // (a call with nowhere to park is not a failed errand)
  }, 120000);

  it('a landfill from an older save gets its truck bays', () => {
    const w = new World();
    w.addRoad(straight({ x: -1300, y: 300 }, { x: -300, y: 300 }), 'avenue', 0);
    const plan = w.planAt('landfill', { x: -800, y: 330 }, 1)!;
    w.place(plan.b);
    const d = toSave(w, 'sandbox', 0);
    d.version = 3;
    d.buildings[0].spaces = d.buildings[0].spaces.filter((s) => !s.truck);
    migrate(d);
    expect(d.buildings[0].spaces.filter((s) => s.truck === 2).length).toBe(3);
  });
});
