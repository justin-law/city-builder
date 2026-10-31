import { describe, expect, it } from 'vitest';
import { toWorld } from './helpers';
import { straight } from '../src/net/geometry';
import { RoadNetwork } from '../src/net/network';
import { TrafficSim } from '../src/sim/traffic';
import { planBuilding, type Building } from '../src/world/buildings';
import { lineStats } from '../src/ui/lineStats';

/**
 * Households with no car used to be left out of the simulation altogether, so the people a bus or a train is for
 * never rode one (the region's downtown: 5,900 households, 2,800 people, its railway 2% full at the rush). Now the
 * ones within a walk of a line go about by it.
 */
function town() {
  const net = new RoadNetwork();
  net.addRoad(straight({ x: 0, y: 0 }, { x: 1600, y: 0 }), 'avenue', 0);
  net.addRoad(straight({ x: 300, y: 0 }, { x: 300, y: 400 }), 'street', 0);
  net.addRoad(straight({ x: 1500, y: 0 }, { x: 1500, y: 400 }), 'street', 0);
  const bs: Building[] = [];
  // 24 houses on the street by the line's first stop, and 12 on a street over a kilometre from any stop.
  for (let k = 0; k < 24; k++) bs.push(planBuilding(net, 'house', net.nearestSeg({ x: 300, y: 200 }, 5)!.seg, 0.1 + (k % 12) * (0.8 / 12), k < 12 ? 1 : -1, k));
  for (let k = 0; k < 12; k++) bs.push(planBuilding(net, 'house', net.nearestSeg({ x: 1500, y: 200 }, 5)!.seg, 0.1 + k * (0.8 / 12), 1, 100 + k));
  const hit = net.nearestSeg({ x: 520, y: 0 }, 5)!;
  const tower = planBuilding(net, 'tower', hit.seg, hit.t, 1, 3);
  tower.spaces = tower.spaces.filter((sp) => !sp.hidden).slice(0, 12);
  bs.push(tower);
  const w = toWorld(net, bs);
  // Half the houses by the line, and every house far from it, keep no car.
  w.buildings.forEach((b, k) => { if (b.kind === 'house' && (k % 2 === 0 || k >= 24)) b.cars = 0; });
  w.routes = [{ id: 7, buses: 2, stops: [{ x: 303, y: 360 }, { x: 303, y: 180 }, { x: 330, y: 3 }, { x: 520, y: 3 }] }];
  return { w, near: w.buildings.slice(0, 24).filter((b) => b.cars === 0).reduce((m, b) => m + b.households, 0) };
}

describe('households with no car', () => {
  it('ride the line when they live within a walk of it, and never drive or park', () => {
    const { w, near } = town();
    const sim = new TrafficSim();
    sim.walking = false;
    sim.setWorld(w);
    const riders = sim.nCars - sim.nDrivers;
    expect(near).toBeGreaterThan(0);
    expect(riders).toBe(near); // (the ones far from the line aren't there)
    expect(sim.stats().drivers).toBe(sim.nDrivers);
    expect(sim.stats().carless).toBe(riders);
    const usedAtStart = sim.spaceOcc.reduce((m, o) => m + (o >= 0 ? 1 : 0), 0);
    sim.gameTime = 6.5 * 3600;
    let rode = 0;
    for (let k = 0; k < 8000; k++) {
      sim.step();
      for (let i = sim.nDrivers; i < sim.nCars; i++) {
        expect(sim.state[i]).not.toBe(1); // (never DRIVING)
        if (sim.state[i] === 4) rode++;
      }
    }
    expect(rode).toBeGreaterThan(0);
    for (let i = sim.nDrivers; i < sim.nCars; i++) expect(sim.spaceOcc.indexOf(i)).toBe(-1);
    expect(usedAtStart).toBeGreaterThan(0);
  });

  it('are not simulated with no line in town (they would only ever get lifts)', () => {
    const { w } = town();
    w.routes = [];
    const sim = new TrafficSim();
    sim.setWorld(w);
    expect(sim.nCars).toBe(sim.nDrivers);
  });
});

describe("a line's busiest hour", () => {
  it('is what the Transit view shows, with the people aboard, rather than whoever happens to be aboard now', () => {
    const { w } = town();
    const sim = new TrafficSim();
    sim.walking = false;
    sim.setWorld(w);
    sim.gameTime = 6.5 * 3600;
    let peak = 0;
    for (let k = 0; k < 8000; k++) { sim.step(); peak = Math.max(peak, sim.lineLoads().onBoard[0]); }
    const busy = sim.lineBusiest()[0];
    expect(busy).toBeGreaterThan(0);
    expect(busy).toBeLessThanOrEqual(peak); // (an hour's average)
    const [row] = lineStats(w.routes!.map((r) => ({ ...r, name: 'Route 7', color: '#e33' })), new Map([[7, { day: -1, today: 5, onBoard: 0, busy }]]));
    expect(row.busiest).toBe(true);
    expect(row.aboard).toBe(Math.round(busy));
    expect(row.load).toBeCloseTo(busy / (2 * 60));
    // (from a server that doesn't send the busiest hour: now, as before)
    const [old] = lineStats(w.routes!.map((r) => ({ ...r, name: 'Route 7', color: '#e33' })), new Map([[7, { day: -1, today: 5, onBoard: 30 }]]));
    expect(old).toMatchObject({ busiest: false, aboard: 30 });
  });

  it('carries over to the next day, and across the world being re-sent', () => {
    const { w } = town();
    const sim = new TrafficSim();
    sim.walking = false;
    sim.setWorld(w);
    sim.gameTime = 6.5 * 3600;
    for (let k = 0; k < 8000; k++) sim.step();
    const today = sim.lineBusyToday[0];
    sim.setWorld(w);
    expect(sim.lineBusyToday[0]).toBe(today);
    expect(sim.lineBusyDay[0]).toBe(-1);
    // Past midnight: the day's busiest hour is yesterday's, and is still shown in the quiet small hours.
    sim.gameTime = 86400 - 60;
    for (let k = 0; k < 200; k++) sim.step();
    expect(sim.lineBusyDay[0]).toBeGreaterThanOrEqual(today);
    expect(sim.lineBusyToday[0]).toBeLessThan(sim.lineBusyDay[0]);
    expect(sim.lineBusiest()[0]).toBe(sim.lineBusyDay[0]);
  });
});
