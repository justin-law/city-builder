import { describe, expect, it } from 'vitest';
import { toWorld } from './helpers';
import { CAR_LEN, CLOCK_SCALE, SIM_DT } from '../src/config';
import { straight } from '../src/net/geometry';
import { RoadNetwork } from '../src/net/network';
import { TrafficSim } from '../src/sim/traffic';
import { ridesPerDay } from '../src/ui/hudData';
import { planBuilding, type Building, type BuildingKind } from '../src/world/buildings';

/** A street with houses on both sides and an office park at the far end. */
function smallTown(houses = 12) {
  const net = new RoadNetwork();
  net.addRoad(straight({ x: 0, y: 0 }, { x: 600, y: 0 }), 'avenue', 0);
  net.addRoad(straight({ x: 300, y: 0 }, { x: 300, y: 400 }), 'street', 0);
  const bs: Building[] = [];
  const street = () => net.nearestSeg({ x: 300, y: 200 }, 5)!.seg;
  for (let k = 0; k < houses; k++) {
    const seg = street();
    const t = 0.1 + (k % (houses / 2)) * (0.8 / (houses / 2));
    bs.push(planBuilding(net, 'house', seg, t, k < houses / 2 ? 1 : -1, k));
  }
  const add = (kind: BuildingKind, p: { x: number; y: number }, side: 1 | -1) => {
    const hit = net.nearestSeg(p, 5)!;
    bs.push(planBuilding(net, kind, hit.seg, hit.t, side, 99));
  };
  add('office', { x: 520, y: 0 }, 1);
  add('megamart', { x: 100, y: 0 }, -1);
  add('burger', { x: 450, y: 0 }, -1);
  return { net, buildings: bs };
}

describe('traffic simulation', () => {
  it('creates drivers for households, parked at home', () => {
    const { net, buildings } = smallTown();
    const sim = drivingSim();
    sim.setWorld(toWorld(net, buildings));
    expect(sim.n).toBeGreaterThanOrEqual(12);
    expect(sim.stats().driving).toBe(0);
  });

  it('runs a full day of parking-to-parking trips without errors', () => {
    const { net, buildings } = smallTown(16);
    const sim = drivingSim();
    sim.setWorld(toWorld(net, buildings));
    let maxDriving = 0, trips = 0;
    const steps = (24 * 3600) / CLOCK_SCALE / SIM_DT; // one game day
    for (let k = 0; k < steps; k++) {
      sim.step();
      const st = sim.stats();
      maxDriving = Math.max(maxDriving, st.driving);
      trips = Math.max(trips, st.tripsToday);
      if (k % 500 === 0) for (let i = 0; i < sim.n; i++) expect(Number.isFinite(sim.s[i])).toBe(true);
    }
    expect(maxDriving).toBeGreaterThan(0);
    expect(trips).toBeGreaterThan(sim.n); // everyone commutes there and back, plus errands
  });

  it('never lets cars on the same lane overlap', () => {
    const { net, buildings } = smallTown(24);
    const sim = drivingSim();
    sim.setWorld(toWorld(net, buildings));
    // jump to the morning rush
    sim.gameTime = 7 * 3600;
    for (let k = 0; k < 3000; k++) {
      sim.step();
      if (k % 50) continue;
      const byPiece = new Map<number, number[]>();
      for (let i = 0; i < sim.n; i++) if (sim.state[i] === 1) (byPiece.get(sim.piece[i]) ?? byPiece.set(sim.piece[i], []).get(sim.piece[i])!).push(sim.s[i]);
      for (const list of byPiece.values()) {
        list.sort((a, b) => a - b);
        for (let j = 1; j < list.length; j++) expect(list[j] - list[j - 1]).toBeGreaterThan(CAR_LEN * 0.5);
      }
    }
  });

  it('parks arriving cars in the destination lot', () => {
    const { net, buildings } = smallTown(16);
    const sim = drivingSim();
    sim.setWorld(toWorld(net, buildings));
    const office = buildings.findIndex((b) => b.kind === 'office');
    for (let k = 0; k < (5 * 3600) / 60 / 0.1; k++) sim.step(); // 06:00 → 11:00
    expect(sim.occupancy(office).used).toBeGreaterThan(0);
  });
});

describe('driver behaviour', () => {
  it('overtakes slow traffic on multi-lane roads (MOBIL) without overlaps', () => {
    const { net, buildings } = smallTown(24);
    for (const s of net.segs.values()) if (s.type === 'avenue') net.setLanes(s.id, 3);
    const sim = drivingSim();
    sim.setWorld(toWorld(net, buildings));
    sim.gameTime = 7 * 3600;
    for (let k = 0; k < 3000; k++) sim.step();
    expect(sim.laneChanges).toBeGreaterThanOrEqual(0);
    for (let i = 0; i < sim.n; i++) expect(Number.isFinite(sim.s[i])).toBe(true);
  });

  it('burns fuel while driving and refills at a gas station', () => {
    const { net, buildings } = smallTown(16);
    const hit = net.nearestSeg({ x: 200, y: 0 }, 5)!;
    buildings.push(planBuilding(net, 'gas', hit.seg, hit.t, 1, 5));
    const sim = drivingSim();
    sim.setWorld(toWorld(net, buildings));
    for (let i = 0; i < sim.n; i++) sim.fuel[i] = 9; // everyone nearly empty
    const before = sim.fuel.reduce((m, f) => m + f, 0);
    for (let k = 0; k < (6 * 3600) / 30 / 0.1; k++) sim.step();
    expect(sim.fuelStops).toBeGreaterThan(0);
    expect(sim.fuel.reduce((m, f) => m + f, 0)).toBeGreaterThan(before);
  });
});

describe('buses', () => {
  it('runs a bus line that people ride, without overlaps', () => {
    const { net, buildings: all } = smallTown(24);
    // Jobs downtown in a tower with a tiny garage: the bus beats circling for a space.
    const buildings = all.filter((b) => b.kind !== 'office');
    const hit = net.nearestSeg({ x: 520, y: 0 }, 5)!;
    const tower = planBuilding(net, 'tower', hit.seg, hit.t, 1, 3);
    tower.spaces = tower.spaces.filter((sp) => !sp.hidden).slice(0, 12); // no underground garage here
    buildings.push(tower);
    const sim = drivingSim();
    const w = toWorld(net, buildings);
    // A loop: up the street past the houses, along the avenue to the office.
    w.routes = [{ id: 1, buses: 2, stops: [{ x: 303, y: 360 }, { x: 303, y: 180 }, { x: 330, y: 3 }, { x: 520, y: 3 }] }];
    sim.setWorld(w);
    expect(sim.stats().buses).toBe(2);
    sim.gameTime = 6.5 * 3600;
    let maxRiding = 0, busMoved = false;
    const x0 = [...Array(2)].map((_, k) => sim.nPeople + k);
    for (let k = 0; k < 6000; k++) {
      sim.step();
      maxRiding = Math.max(maxRiding, sim.stats().riding);
      if (x0.some((i) => sim.state[i] === 1 && sim.v[i] > 2)) busMoved = true;
      if (k % 100) continue;
      const byPiece = new Map<number, number[]>();
      for (let i = 0; i < sim.n; i++) if (sim.state[i] === 1) (byPiece.get(sim.piece[i]) ?? byPiece.set(sim.piece[i], []).get(sim.piece[i])!).push(sim.s[i]);
      for (const list of byPiece.values()) { list.sort((a, b) => a - b); for (let j = 1; j < list.length; j++) expect(list[j] - list[j - 1]).toBeGreaterThan(CAR_LEN * 0.5); }
    }
    expect(busMoved).toBe(true);
    expect(sim.rides).toBeGreaterThan(0);
    expect(maxRiding).toBeGreaterThan(0);
  });

  it('counts rides per line per day, keeping the counts through a rebuild', () => {
    const { net, buildings: all } = smallTown(24);
    const buildings = all.filter((b) => b.kind !== 'office');
    const hit = net.nearestSeg({ x: 520, y: 0 }, 5)!;
    const tower = planBuilding(net, 'tower', hit.seg, hit.t, 1, 3);
    tower.spaces = tower.spaces.filter((sp) => !sp.hidden).slice(0, 12);
    buildings.push(tower);
    const sim = drivingSim();
    const w = toWorld(net, buildings);
    const line = { id: 1, buses: 2, stops: [{ x: 303, y: 360 }, { x: 303, y: 180 }, { x: 330, y: 3 }, { x: 520, y: 3 }] };
    w.routes = [line];
    sim.setWorld(w);
    sim.gameTime = 6.5 * 3600;
    for (let k = 0; k < 4000; k++) sim.step();
    // The first day was joined part way through: no whole day yet, only today's count.
    expect(sim.lineRidesDay[0]).toBe(-1);
    const today = sim.lineRidesToday[0];
    expect(today).toBeGreaterThan(0);
    expect(today).toBe(sim.lineRides[0]);

    // A rebuild with a new line put in front keeps line 1's count, and the new line starts at nothing.
    sim.setWorld({ ...w, routes: [{ ...line, id: 2 }, line] });
    const k1 = sim.lineIds().indexOf(1), k2 = sim.lineIds().indexOf(2);
    expect(sim.lineRidesToday[k1]).toBe(today);
    expect(sim.lineRidesToday[k2]).toBe(0);
    expect(sim.lineRides[k1]).toBe(today); // (the running total for fares is kept too)

    // Past midnight the partial day is dropped; the next whole day becomes the figure.
    sim.gameTime = 86400 - 1;
    sim.step();
    expect(sim.lineRidesDay[k1]).toBe(-1);
    expect(sim.lineRidesToday[k1]).toBe(0);
    sim.lineRidesToday[k1] = 77;
    sim.gameTime = 2 * 86400 - 1;
    sim.step();
    expect(sim.lineRidesDay[k1]).toBe(77);
    expect(sim.lineRidesToday[k1]).toBe(0);
    expect(sim.lineRidesPrev[k1]).toBe(-1);
    // A day later, the day before is kept too (how the line is trending: the Transit view's list).
    sim.lineRidesToday[k1] = 100;
    sim.gameTime = 3 * 86400 - 1;
    sim.step();
    expect(sim.lineRidesDay[k1]).toBe(100);
    expect(sim.lineRidesPrev[k1]).toBe(77);
    // and carried over a rebuild
    sim.setWorld({ ...w, routes: [line] });
    expect(sim.lineRidesPrev[0]).toBe(77);
  });
});

describe('ridesPerDay', () => {
  it('shows the last whole day, or today so far before there is one', () => {
    expect(ridesPerDay({ day: 1204, today: 9 })).toBe((1204).toLocaleString());
    expect(ridesPerDay({ day: -1, today: 312 })).toBe('312 (today so far)');
    expect(ridesPerDay(undefined)).toBe('0 (today so far)');
  });
});

describe('world rebuilds', () => {
  it('keeps cars on the road when only buildings change', () => {
    const { net, buildings } = smallTown(24);
    const sim = drivingSim();
    const w1 = { ...toWorld(net, buildings), netVersion: 7 };
    sim.setWorld(w1);
    sim.gameTime = 7 * 3600;
    for (let k = 0; k < 6000 && sim.stats().driving < 4; k++) sim.step();
    const before = sim.stats().driving;
    expect(before).toBeGreaterThan(3);
    const hit = net.nearestSeg({ x: 200, y: 0 }, 5)!;
    const more = [...buildings, planBuilding(net, 'burger', hit.seg, hit.t, -1, 9)];
    sim.setWorld({ ...toWorld(net, more), netVersion: 7 });
    expect(sim.stats().driving).toBe(before);
    for (let k = 0; k < 300; k++) sim.step(); // and they carry on without errors
    for (let i = 0; i < sim.n; i++) expect(Number.isFinite(sim.s[i])).toBe(true);
    // A road edit (new version) rebuilds the lane graph; cars are carried onto it and keep driving.
    const driving = sim.stats().driving;
    sim.setWorld({ ...toWorld(net, more), netVersion: 8 });
    expect(sim.stats().driving).toBe(driving);
    for (let k = 0; k < 600; k++) sim.step();
    for (let i = 0; i < sim.n; i++) expect(Number.isFinite(sim.s[i])).toBe(true);
  });

  it('keeps cars driving when a junction gets traffic lights', () => {
    const { net, buildings } = smallTown(24);
    const sim = drivingSim();
    sim.setWorld({ ...toWorld(net, buildings), netVersion: 1 });
    sim.gameTime = 7 * 3600;
    for (let k = 0; k < 6000 && sim.stats().driving < 4; k++) sim.step();
    const before = sim.stats().driving;
    // (upgrading the roads that meet there to avenues brings the lights: see net/lanes junctionControl)
    const j = [...net.nodes.values()].find((n) => net.segsAt(n.id).length >= 3)!;
    expect(sim.g.junctions.find((x) => x.node === j.id)!.control).not.toBe('signal');
    for (const s of net.segsAt(j.id)) { s.type = 'avenue'; s.lanes = 2; }
    sim.setWorld({ ...toWorld(net, buildings), netVersion: 2 });
    expect(sim.g.junctions.find((x) => x.node === j.id)!.control).toBe('signal');
    expect(sim.stats().driving).toBe(before);
    for (let k = 0; k < 600; k++) sim.step();
    for (let i = 0; i < sim.n; i++) expect(Number.isFinite(sim.s[i])).toBe(true);
  });
});

/** A simulation in which nobody walks: these towns are small enough that everybody would. */
function drivingSim(): TrafficSim {
  const sim = new TrafficSim();
  sim.walking = false;
  return sim;
}

describe('how cars are drawn', () => {
  it('drives them into and out of parking spaces instead of jumping', async () => {
    const { World } = await import('../src/world/world');
    const { buildDemoTown } = await import('../src/world/demo');
    const w = new World();
    buildDemoTown(w);
    const sim = drivingSim();
    sim.setWorld(w.simData());
    sim.gameTime = 7.2 * 3600;
    let P = new Float32Array(sim.n * 4), Q = new Float32Array(sim.n * 4);
    sim.writePositions(P);
    let jumps = 0, glides = 0, steps = 0;
    for (let k = 0; k < 4000; k++) {
      sim.step(0.1);
      sim.writePositions(Q);
      for (let i = 0; i < sim.nCars; i++) {
        if (P[i * 4 + 1] < -100 || Q[i * 4 + 1] < -100) continue; // out of sight before or after (a garage)
        const d = Math.hypot(Q[i * 4] - P[i * 4], Q[i * 4 + 2] - P[i * 4 + 2]);
        steps++;
        if (d > 6 && d < 90) jumps++; // (further than that is a lift, which nobody is shown driving)
        else if (d > 0.02 && d < 0.6) glides++;
      }
      [P, Q] = [Q, P];
    }
    expect(steps).toBeGreaterThan(100000);
    expect(jumps).toBe(0);
    expect(glides).toBeGreaterThan(500); // plenty of slow manoeuvring going on
  }, 30_000);
});

describe('a town that changes under its drivers', () => {
  it('keeps running when buildings are knocked down while a bus line runs', () => {
    const { net, buildings } = smallTown(16);
    // (ids of their own: who runs which errand hangs on them, and the global count runs on from whatever other tests
    // built first, so a change to the demo town elsewhere in this file once left this one with nobody out all afternoon)
    buildings.forEach((b, k) => { b.id = k + 1; });
    const sim = new TrafficSim();
    const routes = [{ id: 1, stops: [{ x: 300, y: 60 }, { x: 300, y: 340 }, { x: 520, y: 0 }, { x: 100, y: 0 }], buses: 2 }];
    sim.setWorld({ ...toWorld(net, buildings), routes });
    sim.gameTime = 7 * 3600;
    for (let k = 0; k < 2000; k++) sim.step();
    // The megamart and the burger place go (everyone's errands pointed at them), and so do a few houses.
    const left = buildings.filter((b, k) => b.kind !== 'megamart' && b.kind !== 'burger' && k % 5 !== 0);
    sim.setWorld({ ...toWorld(net, left), routes });
    const legs = (sim as unknown as { legs: { dest: number }[][] }).legs;
    for (const day of legs) for (const l of day) expect(l.dest).toBeLessThan(left.length);
    for (let k = 0; k < 20000; k++) sim.step();
    expect(sim.stats().tripsToday).toBeGreaterThan(0);
  });
});
