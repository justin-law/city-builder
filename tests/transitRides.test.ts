import { describe, expect, it } from 'vitest';
import { toWorld } from './helpers';
import { straight } from '../src/net/geometry';
import { RoadNetwork } from '../src/net/network';
import { TrafficSim } from '../src/sim/traffic';
import { planBuilding, type Building } from '../src/world/buildings';

describe('rides on a line', () => {
  it('keeps counting when the world is re-sent (the city grew), instead of starting again from 0', () => {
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
    const world = () => { const w = toWorld(net, bs); w.routes = [{ id: 7, buses: 2, stops: [{ x: 303, y: 360 }, { x: 303, y: 180 }, { x: 330, y: 3 }, { x: 520, y: 3 }] }]; return w; };
    sim.setWorld(world());
    sim.gameTime = 6.5 * 3600;
    for (let k = 0; k < 6000; k++) sim.step();
    const before = sim.lineRides[0];
    expect(before).toBeGreaterThan(0);
    // Everyone riding is on board one of the line's buses, and everyone waiting at one of its stops.
    const loads = sim.lineLoads(), st = sim.stats();
    expect(loads.onBoard[0]).toBe(st.riding);
    expect(loads.waiting[0]).toBe(st.waiting);
    // A house goes up: the simulation is given the world again.
    bs.push(planBuilding(net, 'house', net.nearestSeg({ x: 100, y: 0 }, 5)!.seg, 0.2, 1, 77));
    sim.setWorld(world());
    expect(sim.lineIds()).toEqual([7]);
    expect(sim.lineRides[0]).toBeGreaterThanOrEqual(before);
  });

  it("keeps each line's rides a day across a restart (a deploy, a loaded game) instead of showing 0", () => {
    const net = new RoadNetwork();
    net.addRoad(straight({ x: 0, y: 0 }, { x: 600, y: 0 }), 'avenue', 0);
    net.addRoad(straight({ x: 300, y: 0 }, { x: 300, y: 400 }), 'street', 0);
    const bs: Building[] = [];
    for (let k = 0; k < 24; k++) bs.push(planBuilding(net, 'house', net.nearestSeg({ x: 300, y: 200 }, 5)!.seg, 0.1 + (k % 12) * (0.8 / 12), k < 12 ? 1 : -1, k));
    const hit = net.nearestSeg({ x: 520, y: 0 }, 5)!;
    const tower = planBuilding(net, 'tower', hit.seg, hit.t, 1, 3);
    tower.spaces = tower.spaces.filter((sp) => !sp.hidden).slice(0, 12);
    bs.push(tower);
    const world = () => { const w = toWorld(net, bs); w.routes = [{ id: 7, buses: 2, stops: [{ x: 303, y: 360 }, { x: 303, y: 180 }, { x: 330, y: 3 }, { x: 520, y: 3 }] }]; return w; };
    const sim = new TrafficSim();
    sim.walking = false;
    sim.setWorld(world());
    sim.gameTime = 6.5 * 3600;
    for (let k = 0; k < 6000; k++) sim.step();
    const today = sim.lineRidesToday[0];
    expect(today).toBeGreaterThan(0);
    const saved = sim.lineDays(), clock = sim.gameTime;
    expect(saved).toEqual([7, -1, today, -1, 0]);

    // The server: a new simulation, its clock and the lines' counts put back before it is first given the world.
    const back = new TrafficSim();
    back.walking = false;
    back.gameTime = clock;
    back.restoreLineDays(saved);
    back.setWorld(world());
    back.step();
    expect(back.lineRidesToday[0]).toBeGreaterThanOrEqual(today);
    expect(back.lineRidesDay[0]).toBe(-1);

    // A game loaded while playing alone: the worker has the old city's lines, then the clock, the counts and the world.
    const solo = new TrafficSim();
    solo.walking = false;
    solo.setWorld(world());
    solo.step();
    solo.gameTime = clock;
    solo.restoreLineDays([7, 40, today, 30, 1]);
    solo.setWorld(world());
    solo.step(); // (the clock moved to another day since the last step: not a midnight, which would empty today)
    expect(solo.lineRidesToday[0]).toBeGreaterThanOrEqual(today);
    expect(solo.lineRidesDay[0]).toBe(40);
    // And its midnight still rolls a whole day over.
    solo.gameTime = Math.ceil(clock / 86400) * 86400 - 1;
    const atMidnight = solo.lineRidesToday[0];
    solo.step(); solo.step();
    expect(solo.lineRidesDay[0]).toBe(atMidnight);
    expect(solo.lineRidesPrev[0]).toBe(40);
  });
});
