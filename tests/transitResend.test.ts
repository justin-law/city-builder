import { describe, expect, it } from 'vitest';
import { toWorld } from './helpers';
import { straight } from '../src/net/geometry';
import { RoadNetwork } from '../src/net/network';
import { TrafficSim } from '../src/sim/traffic';
import { planBuilding, type Building } from '../src/world/buildings';

/** The world of transitRides.test.ts: houses up a street, a tower on the avenue, a bus line between them. */
function town(sameRoads: boolean) {
  const net = new RoadNetwork();
  net.addRoad(straight({ x: 0, y: 0 }, { x: 600, y: 0 }), 'avenue', 0);
  net.addRoad(straight({ x: 300, y: 0 }, { x: 300, y: 400 }), 'street', 0);
  const bs: Building[] = [];
  for (let k = 0; k < 24; k++) bs.push(planBuilding(net, 'house', net.nearestSeg({ x: 300, y: 200 }, 5)!.seg, 0.1 + (k % 12) * (0.8 / 12), k < 12 ? 1 : -1, k));
  const hit = net.nearestSeg({ x: 520, y: 0 }, 5)!;
  const tower = planBuilding(net, 'tower', hit.seg, hit.t, 1, 3);
  tower.spaces = tower.spaces.filter((sp) => !sp.hidden).slice(0, 12);
  bs.push(tower);
  // (with the network's version the simulation keeps its lane graph, as on the server; without it, it rebuilds it as after a road edit)
  return () => ({ ...toWorld(net, bs), netVersion: sameRoads ? net.version : undefined, routes: [{ id: 7, buses: 2, stops: [{ x: 303, y: 360 }, { x: 303, y: 180 }, { x: 330, y: 3 }, { x: 520, y: 3 }] }] });
}

describe('buses when the world is re-sent often (online, every few seconds)', () => {
  for (const sameRoads of [true, false]) {
    it(`drive on and carry riders to their stops (${sameRoads ? 'same roads' : 'roads rebuilt'})`, () => {
      const world = town(sameRoads), sim = new TrafficSim();
      sim.walking = false;
      sim.setWorld(world());
      sim.gameTime = 6.5 * 3600;
      // Re-sent every 3 s: a leg between two stops takes longer than that, so a bus sent back to the stop it last left never got there.
      for (let k = 1; k <= 6000; k++) { sim.step(); if (k % 30 === 0) sim.setWorld(world()); }
      expect(sim.lineRides[0]).toBeGreaterThan(10);
      expect(sim.lineRidesToday[0]).toBe(sim.lineRides[0]);
    });
  }
});
