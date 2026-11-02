import { describe, expect, it } from 'vitest';
import { toWorld } from './helpers';
import { straight } from '../src/net/geometry';
import { RoadNetwork } from '../src/net/network';
import { TrafficSim } from '../src/sim/traffic';
import { planBuilding, type Building } from '../src/world/buildings';

/**
 * An L of road: homes at the far end of one arm, a tower at the far end of the other, two lines that meet at the
 * corner. No one line reaches both, so the trip takes a change.
 */
function town(ids: [number, number] = [1, 2], extra = 0) {
  const net = new RoadNetwork();
  net.addRoad(straight({ x: 0, y: 0 }, { x: 1600, y: 0 }), 'avenue', 0);
  net.addRoad(straight({ x: 1600, y: 0 }, { x: 1600, y: 1600 }), 'avenue', 0);
  const bs: Building[] = [];
  for (let k = 0; k < 16; k++) bs.push(planBuilding(net, 'house', net.nearestSeg({ x: 100, y: 0 }, 5)!.seg, 0.01 + k * 0.008, k < 8 ? 1 : -1, k));
  const hit = net.nearestSeg({ x: 1600, y: 1500 }, 5)!;
  const tower = planBuilding(net, 'tower', hit.seg, hit.t, 1, 100);
  tower.spaces = tower.spaces.filter((sp) => !sp.hidden).slice(0, 4);
  bs.push(tower);
  for (let k = 0; k < extra; k++) bs.push(planBuilding(net, 'house', net.nearestSeg({ x: 900, y: 0 }, 5)!.seg, 0.45 + k * 0.01, 1, 200 + k));
  const world = () => {
    const w = toWorld(net, bs);
    w.routes = [
      { id: ids[0], buses: 3, stops: [{ x: 100, y: 3 }, { x: 800, y: 3 }, { x: 1590, y: 3 }] },
      { id: ids[1], buses: 3, stops: [{ x: 1597, y: 10 }, { x: 1597, y: 800 }, { x: 1597, y: 1500 }] },
    ];
    return w;
  };
  return { world, bs, net };
}

describe('changing lines', () => {
  it('takes a trip two lines make between them, riding both, and counts a ride on each', () => {
    const { world } = town();
    const sim = new TrafficSim();
    sim.walking = false;
    sim.setWorld(world());
    const home = sim.buildings.findIndex((b) => b.kind === 'house'), work = sim.buildings.findIndex((b) => b.kind === 'tower');
    const option = (sim as unknown as { transitOption(a: number, b: number): { line: number; next: { line: number } | null } | null }).transitOption.call(sim, home, work);
    expect(option?.next).not.toBeNull();
    expect(option!.line).not.toBe(option!.next!.line);

    sim.gameTime = 6.5 * 3600;
    const before = sim.stats().tripsToday;
    for (let k = 0; k < 12_000; k++) sim.step();
    // Both lines carried people, and what they did adds up: each change is a ride on the first line and then the second.
    expect(sim.lineRides[0]).toBeGreaterThan(0);
    expect(sim.lineRides[1]).toBeGreaterThan(0);
    expect(sim.stats().tripsToday).toBeGreaterThan(before);
    expect(sim.rides).toBeGreaterThan(0);
    expect(sim.lineRides[0] + sim.lineRides[1]).toBeGreaterThan(sim.rides);
    const loads = sim.lineLoads(), st = sim.stats();
    expect(loads.onBoard[0] + loads.onBoard[1]).toBe(st.riding);
    expect(loads.waiting[0] + loads.waiting[1]).toBe(st.waiting);
  });

  it('goes straight there when one line will do', () => {
    const { world } = town(undefined, 4);
    const sim = new TrafficSim();
    sim.setWorld(world());
    const home = sim.buildings.findIndex((b) => b.kind === 'house'), midway = sim.buildings.findIndex((b) => b.kind === 'house' && b.x > 700);
    const o = (sim as unknown as { transitOption(a: number, b: number): { next: unknown } | null }).transitOption.call(sim, home, midway);
    expect(o).not.toBeNull();
    expect(o!.next).toBeNull();
  });

  it('keeps a rider on their way to the second line when the world is re-sent', () => {
    const { world, bs, net } = town();
    const sim = new TrafficSim();
    sim.walking = false;
    sim.setWorld(world());
    sim.gameTime = 6.5 * 3600;
    let resent = false;
    for (let k = 0; k < 12_000; k++) {
      sim.step();
      // Everyone part-way: re-send the world while people are on the first line, bound for the second.
      if (!resent && k > 1500 && sim.stats().riding > 0) {
        bs.push(planBuilding(net, 'house', net.nearestSeg({ x: 700, y: 0 }, 5)!.seg, 0.4, 1, 77));
        sim.setWorld(world());
        resent = true;
      }
    }
    expect(resent).toBe(true);
    expect(sim.lineRides[1]).toBeGreaterThan(0);
    const loads = sim.lineLoads(), st = sim.stats();
    expect(loads.onBoard[0] + loads.onBoard[1]).toBe(st.riding);
  });
});
