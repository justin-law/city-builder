import { describe, expect, it } from 'vitest';
import { toWorld } from './helpers';
import { straight } from '../src/net/geometry';
import { RoadNetwork } from '../src/net/network';
import { TrafficSim } from '../src/sim/traffic';
import { BUS_FLEET, TRAM_FLEET } from '../src/sim/fleets';
import { planBuilding, type Building } from '../src/world/buildings';
import { World } from '../src/world/world';
import { openLine, tramPath } from '../src/world/trams';

describe('trams', () => {
  it('lays track along the roads from stop to stop, round the loop', () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 600, y: 0 }), 'avenue', 0);
    w.addRoad(straight({ x: 300, y: 0 }, { x: 300, y: 400 }), 'street', 0);
    const stops = [{ x: 100, y: 0 }, { x: 300, y: 350 }, { x: 550, y: 0 }];
    const path = tramPath(w.net, stops);
    const len = path.reduce((m, p) => m + p.pts.reduce((a, q, k) => (k ? a + Math.hypot(q.x - p.pts[k - 1].x, q.y - p.pts[k - 1].y) : a), 0), 0);
    // 100 -> junction -> 350 up the street, back down and on to 550, then back along the avenue to 100. A tram goes on
    // from a stop the way it came in, so past each of these three stops it runs on to the dead end ahead, turns and
    // comes back: 50 m up the street, 50 m on along the avenue past 550, and 100 m on past 100.
    const turns = 2 * 50 + 2 * 50 + 2 * 100;
    expect(len).toBeGreaterThan(200 + 350 + 350 + 250 + 450 + turns - 5);
    expect(len).toBeLessThan(200 + 350 + 350 + 250 + 450 + turns + 5);
    const open = openLine(stops, true, w.net), bus = openLine(stops, false, w.net);
    expect(open.track).toBeGreaterThan(0);
    expect(open.cost).toBeGreaterThan(bus.cost);
  });

  it('runs trams as their own fleet, after the buses, and people ride them', () => {
    const net = new RoadNetwork();
    net.addRoad(straight({ x: 0, y: 0 }, { x: 600, y: 0 }), 'avenue', 0);
    net.addRoad(straight({ x: 300, y: 0 }, { x: 300, y: 400 }), 'street', 0);
    const bs: Building[] = [];
    for (let k = 0; k < 24; k++) bs.push(planBuilding(net, 'house', net.nearestSeg({ x: 300, y: 200 }, 5)!.seg, 0.1 + (k % 12) * (0.8 / 12), k < 12 ? 1 : -1, k));
    const hit = net.nearestSeg({ x: 520, y: 0 }, 5)!;
    const tower = planBuilding(net, 'tower', hit.seg, hit.t, 1, 3);
    tower.spaces = tower.spaces.filter((sp) => !sp.hidden).slice(0, 12);
    bs.push(tower);
    const sim = new TrafficSim();
    sim.walking = false;
    const w = toWorld(net, bs);
    const stops = [{ x: 303, y: 360 }, { x: 303, y: 180 }, { x: 330, y: 3 }, { x: 520, y: 3 }];
    w.routes = [{ id: 2, buses: 2, stops, tram: true }, { id: 1, buses: 1, stops }];
    sim.setWorld(w);
    const st = sim.stats();
    expect(st.buses).toBe(1);
    expect(st.trams).toBe(2);
    expect(sim.fleetEnds[BUS_FLEET] - sim.fleetEnds[BUS_FLEET - 1]).toBe(1);
    expect(sim.fleetEnds[TRAM_FLEET] - sim.fleetEnds[BUS_FLEET]).toBe(2);
    sim.gameTime = 6.5 * 3600;
    for (let k = 0; k < 6000; k++) sim.step();
    expect(sim.rides).toBeGreaterThan(0);
  });
});
