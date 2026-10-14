import { describe, expect, it } from 'vitest';
import { SIM_DT } from '../src/config';
import { straight, type V2 } from '../src/net/geometry';
import { TrafficSim } from '../src/sim/traffic';
import { planBuilding, type BuildingKind } from '../src/world/buildings';
import { World } from '../src/world/world';
import { drySite } from '../scripts/lab/scenarios';

/** A street of homes, an office park to work at, and somewhere to go at the weekend. One day of it, from 5 am. */
function day(dow: number) {
  const o = drySite(1500), w = new World();
  const P = (x: number, y: number): V2 => ({ x: o.x + x, y: o.y + y });
  w.addRoad(straight(P(-900, 0), P(900, 0)), 'avenue', 0);
  w.addRoad(straight(P(-700, 0), P(-700, 600)), 'street', 0);
  const at = (kind: BuildingKind, x: number, side = 1) => { const plan = w.planAt(kind, P(x, side * 60), 3)!; expect(plan?.ok, kind).toBe(true); w.place(plan.b); return plan.b.id; };
  const ids = { office: at('office', -400), cinema: at('cinema', -200), stadium: at('stadium', 50), amusement: at('amusement', 300), park: at('park', 500), sports: at('sportsfield', 700), shops: at('strip', -300, -1) };
  const street = [...w.net.segs.values()].find((s) => s.type === 'street')!;
  for (const side of [1, -1] as const) for (let t = 0.1; t < 0.97; t += 0.045) w.place(planBuilding(w.net, 'house', street, t, side, Math.round(t * 100)));
  w.commit();
  const sim = new TrafficSim();
  sim.walking = false;
  sim.gameTime = dow * 86400 + 5 * 3600;
  sim.setWorld(w.simData());
  const S = sim as unknown as { state: Uint8Array; at: Int32Array; buildings: { id: number }[] };
  const index = (id: number) => S.buildings.findIndex((b) => b.id === id);
  let rush = 0, atGame = 0;
  for (let k = 0; k < (18 * 3600) / 15 / SIM_DT; k++) {
    sim.step(SIM_DT);
    const hod = (sim.gameTime % 86400) / 3600;
    if (Math.abs(hod - 10.5) < 0.01) { let n = 0; for (let i = 0; i < sim.nCars; i++) if (S.state[i] === 0 && S.at[i] === index(ids.office)) n++; rush = Math.max(rush, n); } // (at their desks by half past ten)
    if (Math.abs(hod - 15) < 0.01) { let n = 0; for (let i = 0; i < sim.nCars; i++) if (S.state[i] === 0 && S.at[i] === index(ids.stadium)) n++; atGame = Math.max(atGame, n); }
  }
  const visits = (id: number) => sim.visits[index(id)];
  return { cars: sim.nCars, rush, atGame, leisure: visits(ids.cinema) + visits(ids.stadium) + visits(ids.amusement) + visits(ids.park) + visits(ids.sports), each: [ids.cinema, ids.stadium, ids.amusement, ids.park, ids.sports].map(visits), failed: sim.stats().failedParking };
}

describe('weekends', () => {
  it('on a weekday people go to the office and nobody goes to the cinema or the game', () => {
    const d = day(2);
    expect(d.leisure).toBe(0);
    expect(d.rush).toBeGreaterThan(d.cars * 0.3);
  }, 120000);

  it('on a Saturday there is no rush hour: people go out instead, and the stadium fills for the game', () => {
    const wed = day(2), sat = day(5);
    expect(wed.rush).toBeGreaterThan(10);
    expect(sat.rush).toBe(0); // the office is shut
    expect(sat.leisure).toBeGreaterThan(sat.cars * 0.3);
    for (const n of sat.each) expect(n).toBeGreaterThan(0); // every kind of place gets somebody
    expect(sat.atGame).toBeGreaterThan(5); // in their seats at three o'clock
    expect(sat.failed).toBe(0);
  }, 240000);
});
