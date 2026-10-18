import { describe, expect, it } from 'vitest';
import { toWorld } from './helpers';
import { straight } from '../src/net/geometry';
import { RoadNetwork } from '../src/net/network';
import { TrafficSim } from '../src/sim/traffic';
import { planBuilding, type Building } from '../src/world/buildings';
import { openLine } from '../src/world/trams';
import { World } from '../src/world/world';

/** Homes up a long street, and jobs in a tower 1.5 km away with little parking. */
function town() {
  const net = new RoadNetwork();
  net.addRoad(straight({ x: 0, y: 0 }, { x: 1600, y: 0 }), 'avenue', 0);
  net.addRoad(straight({ x: 100, y: 0 }, { x: 100, y: 600 }), 'street', 0);
  const bs: Building[] = [];
  const street = net.nearestSeg({ x: 100, y: 300 }, 5)!.seg;
  for (let k = 0; k < 40; k++) bs.push(planBuilding(net, 'house', street, 0.08 + (k % 20) * 0.045, k < 20 ? 1 : -1, k));
  const hit = net.nearestSeg({ x: 1500, y: 0 }, 5)!;
  const tower = planBuilding(net, 'tower', hit.seg, hit.t, 1, 3);
  tower.spaces = tower.spaces.filter((sp) => !sp.hidden).slice(0, 10);
  bs.push(tower);
  return { net, bs };
}

function morning(metro: boolean) {
  const { net, bs } = town();
  const w = toWorld(net, bs);
  const far = [{ x: 5000, y: 5000 }, { x: 5300, y: 5000 }];
  w.routes = [{ id: 1, buses: 3, metro: true, stops: metro ? [{ x: 130, y: 300 }, { x: 1500, y: 40 }] : far }];
  const sim = new TrafficSim();
  sim.walking = false;
  sim.setWorld(w);
  sim.gameTime = 6.5 * 3600;
  let driving = 0;
  for (let k = 0; k < 6000; k++) { sim.step(); if (k % 20 === 0) for (let i = 0; i < sim.nCars; i++) if (sim.state[i] === 1) driving++; }
  return { driving, rides: sim.rides, vehicles: sim.n - sim.nPeople };
}

describe('the subway', () => {
  it('runs no trains on the road, takes riders, and takes cars off the road', () => {
    const none = morning(false), sub = morning(true);
    expect(sub.vehicles).toBe(0); // (its trains are underground)
    expect(sub.rides).toBeGreaterThan(5);
    expect(none.rides).toBe(0);
    expect(sub.driving).toBeLessThan(none.driving * 0.8);
  });

  it('puts stations anywhere, and costs stations and tunnel as well as trains', () => {
    const w = new World();
    const r = w.addRoute([{ x: 0, y: 0 }, { x: 900, y: 0 }, { x: 900, y: 900 }], 2, false, true);
    expect(r.name).toMatch(/Subway/);
    expect(w.editStop(r, { x: 0, y: 900 }, true)).toBeNull(); // (no road needed)
    expect(r.stops).toHaveLength(4);
    expect(w.editStop(r, { x: 50, y: 880 }, true)).toMatch(/already a station/);
    const open = openLine(r.stops, 'metro');
    expect(open.cost).toBeGreaterThan(open.track);
    expect(open.track).toBeGreaterThan(0);
  });
});
