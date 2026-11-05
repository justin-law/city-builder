import { describe, expect, it } from 'vitest';
import { toWorld } from './helpers';
import { straight } from '../src/net/geometry';
import { RoadNetwork } from '../src/net/network';
import { TrafficSim, type WorldData } from '../src/sim/traffic';
import { UNSEEN, type Looker } from '../src/sim/unseenTraffic';
import { planBuilding, type Building } from '../src/world/buildings';

/** Houses at one end of a long avenue with cross streets, offices at the other: every commute crosses a few junctions. */
function commuterNet(): RoadNetwork {
  const net = new RoadNetwork();
  net.addRoad(straight({ x: 0, y: 0 }, { x: 2400, y: 0 }), 'avenue', 0);
  for (let x = 400; x <= 2000; x += 400) net.addRoad(straight({ x, y: -300 }, { x, y: 300 }), 'street', 0);
  return net;
}

function commuterBuildings(net: RoadNetwork): Building[] {
  const bs: Building[] = [];
  for (let k = 0; k < 30; k++) {
    const hit = net.nearestSeg({ x: 400, y: k % 2 ? 150 : -150 }, 5)!;
    bs.push(planBuilding(net, 'house', hit.seg, 0.1 + (k >> 1) * 0.05, k % 4 < 2 ? 1 : -1, k));
  }
  for (let k = 0; k < 4; k++) {
    const hit = net.nearestSeg({ x: 2000, y: k % 2 ? 150 : -150 }, 5)!;
    bs.push(planBuilding(net, 'office', hit.seg, 0.3 + (k >> 1) * 0.3, k < 2 ? 1 : -1, 100 + k));
  }
  return bs;
}

function commuterTown(): WorldData {
  const net = commuterNet();
  return toWorld(net, commuterBuildings(net));
}

function run(lookers: Looker[] | null, hours = 6, world = commuterTown()) {
  const sim = new TrafficSim();
  sim.walking = false;
  sim.setWorld(world);
  sim.gameTime = 86400 + 6 * 3600; // (a Tuesday morning)
  sim.setLookers(lookers);
  let trips = 0, was = 0, vol = 0;
  for (let k = 0; k < (hours * 3600) / 1.5; k++) {
    sim.step();
    const t = sim.stats().tripsToday;
    trips += t >= was ? t - was : t;
    was = t;
    if (k % 10 === 0) for (let e = 0; e < sim.edgeVol.length; e++) vol += sim.edgeVol[e];
  }
  return { sim, stats: sim.stats(), trips, vol };
}

/** A driving car's distance along its lane after each of the next `ticks` steps. */
function movesOver(sim: TrafficSim, ticks: number): { car: number; changes: number } {
  const car = sim.state.findIndex((st) => st === 1);
  let changes = 0, s = sim.s[car], p = sim.piece[car];
  for (let k = 0; k < ticks && sim.state[car] === 1; k++) {
    sim.step();
    if (sim.s[car] !== s || sim.piece[car] !== p) changes++;
    s = sim.s[car]; p = sim.piece[car];
  }
  return { car, changes };
}

describe('traffic nobody is near', () => {
  const far: Looker[] = [{ x: 50_000, y: 50_000 }];
  const here: Looker[] = [{ x: 1200, y: 0 }];

  it('steps every tick near a player, every eighth tick away from them all', () => {
    for (const [lookers, atLeast, atMost] of [[here, 30, 40], [far, 3, 7], [[], 3, 7]] as const) {
      const sim = new TrafficSim();
      sim.walking = false;
      sim.setWorld(commuterTown());
      sim.gameTime = 86400 + 7.5 * 3600;
      sim.setLookers([...lookers]);
      for (let k = 0; k < 800 && sim.stats().driving < 5; k++) sim.step();
      for (let k = 0; k < 60; k++) sim.step();
      const { changes } = movesOver(sim, 40);
      expect(changes).toBeGreaterThanOrEqual(atLeast);
      expect(changes).toBeLessThanOrEqual(atMost);
    }
  });

  it('gets everyone there in the same time, with the same distance and trips to show for it', () => {
    const town = commuterTown(), full = run(null, 6, town), unseen = run(far, 6, town);
    expect(full.trips).toBeGreaterThan(20);
    expect(unseen.stats.driving).toBeLessThan(full.stats.driving + 10);
    expect(Math.abs(unseen.trips - full.trips) / full.trips).toBeLessThan(0.1);
    expect(Math.abs(unseen.stats.metres - full.stats.metres) / full.stats.metres).toBeLessThan(0.1);
    expect(Math.abs(unseen.stats.avgTrip - full.stats.avgTrip) / full.stats.avgTrip).toBeLessThan(0.15);
    // (and the roads read as just as busy, though each car is counted less often)
    expect(Math.abs(unseen.vol - full.vol) / full.vol).toBeLessThan(0.2);
  });

  it('comes out the same every time, given the same players', () => {
    const town = commuterTown(), a = run(far, 2, town), b = run(far, 2, town); // (building ids run on, so one town: they seed who drives)
    expect(b.stats.metres).toBe(a.stats.metres);
    expect(b.trips).toBe(a.trips);
    expect(Array.from(b.sim.s)).toEqual(Array.from(a.sim.s));
  });

  it('changes nothing until someone says who is looking', () => {
    const sim = new TrafficSim();
    sim.walking = false;
    sim.setWorld(commuterTown());
    sim.gameTime = 86400 + 7.5 * 3600;
    for (let k = 0; k < 800 && sim.stats().driving < 5; k++) sim.step();
    expect(movesOver(sim, 40).changes).toBeGreaterThanOrEqual(30);
  });

  it('takes a car up in full, without a jump, as a player comes near', () => {
    const { sim } = run(far, 1);
    const car = sim.state.findIndex((st) => st === 1);
    if (car < 0) return;
    sim.setLookers(here);
    sim.step();
    const before = sim.s[car], piece = sim.piece[car];
    sim.step();
    if (sim.piece[car] === piece && sim.state[car] === 1) expect(sim.s[car] - before).toBeLessThan(40 * 0.1 + 0.01); // (no more than one tick's driving)
  });

  it('forgets the routes it knew when the roads change', () => {
    const { sim } = run(far, 1);
    const net = new RoadNetwork();
    net.addRoad(straight({ x: 0, y: 0 }, { x: 2400, y: 0 }), 'avenue', 0);
    const hit = net.nearestSeg({ x: 300, y: 0 }, 5)!, hit2 = net.nearestSeg({ x: 2100, y: 0 }, 5)!;
    const bs = [planBuilding(net, 'house', hit.seg, 0.2, 1, 1), planBuilding(net, 'office', hit2.seg, 0.8, 1, 2)];
    sim.setWorld(toWorld(net, bs));
    for (let k = 0; k < 2000; k++) sim.step();
    for (let i = 0; i < sim.n; i++) if (sim.state[i] === 1) expect(sim.piece[i]).toBeLessThan(sim.g.pieces.length);
    expect(UNSEEN.every).toBe(8); // (the moves-every-eighth-tick figures above and the even-steps test in moveCar rest on this)
  });
  it('keeps each far car’s time when the world is rebuilt around it, as it is every few seconds online', () => {
    // (a house goes up every three seconds, at the far end of the avenue from the commute: every vehicle is renumbered)
    const drive = (lookers: Looker[] | null) => {
      const net = commuterNet(), bs = commuterBuildings(net), sim = new TrafficSim();
      sim.walking = false;
      sim.setWorld(toWorld(net, bs));
      sim.gameTime = 86400 + 7 * 3600;
      sim.setLookers(lookers);
      for (let k = 0; k < 6000; k++) {
        if (k % 30 === 29) {
          const hit = net.nearestSeg({ x: 2350, y: 0 }, 5)!;
          bs.unshift(planBuilding(net, 'house', hit.seg, 0.98 - (k / 30) * 0.0005, 1, 1000 + k));
          sim.setWorld(toWorld(net, bs));
        }
        sim.step();
      }
      return sim.stats().metres;
    };
    const full = drive(null), unseen = drive(far);
    expect(full).toBeGreaterThan(10_000);
    // (far cars fall behind by about 6% in this short morning anyway; one that lost its time at each rebuild would
    // lose a third of a second in every three, 12% more)
    expect(Math.abs(unseen - full) / full).toBeLessThan(0.12);
  });
});
