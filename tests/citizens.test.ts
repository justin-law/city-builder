import { describe, expect, it } from 'vitest';
import { toWorld } from './helpers';
import { straight } from '../src/net/geometry';
import { RoadNetwork } from '../src/net/network';
import { citizenName, residentKey } from '../src/sim/citizens';
import { TrafficSim } from '../src/sim/traffic';
import { planBuilding, type Building } from '../src/world/buildings';

describe('named citizens', () => {
  it('names people from their key: the same name every time, one family name per household', () => {
    expect(citizenName('12:0:0')).toBe(citizenName('12:0:0'));
    expect(citizenName('12:0:0')!.split(' ')[1]).toBe(citizenName('12:0:1')!.split(' ')[1]);
    expect(citizenName('truck:4:0')).toBeNull();
  });

  it('follows a resident through the day', () => {
    const net = new RoadNetwork();
    net.addRoad(straight({ x: 0, y: 0 }, { x: 600, y: 0 }), 'avenue', 0);
    const seg = net.nearestSeg({ x: 300, y: 0 }, 5)!.seg;
    const bs: Building[] = [];
    for (let k = 0; k < 6; k++) bs.push(planBuilding(net, 'house', seg, 0.1 + k * 0.05, 1, k));
    bs.push(planBuilding(net, 'office', seg, 0.8, -1, 9));
    const sim = new TrafficSim();
    sim.walking = false;
    sim.setWorld(toWorld(net, bs));
    const key = residentKey(bs[0].id, 0);
    const start = sim.citizen(key)!;
    expect(start.name).toBe(citizenName(key));
    expect(start.home).toBe(bs[0].id);
    expect(start.doing).toBe('At home');
    sim.gameTime = 6.5 * 3600;
    const seen = new Set<string>();
    for (let k = 0; k < 4000; k++) { sim.step(); if (k % 50 === 0) seen.add(sim.citizen(key)!.doing); }
    expect([...seen].some((d) => /^Driving to/.test(d)) || sim.citizen(key)!.trips > 0).toBe(true);
    expect(sim.citizen('999:0:0')).toBeNull();
  });
});
