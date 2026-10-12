import { describe, expect, it } from 'vitest';
import { CLOCK_SCALE, SIM_DT } from '../src/config';
import { straight } from '../src/net/geometry';
import { RoadNetwork } from '../src/net/network';
import { TrafficSim, TRUCK_LEN, type WorldData } from '../src/sim/traffic';
import { isIndustry, planBuilding, reattach, type Building, type BuildingKind } from '../src/world/buildings';
import { World } from '../src/world/world';
import { setZone, zoneOf } from '../src/world/zoning';

function toWorld(net: RoadNetwork, buildings: Building[]): WorldData {
  reattach(net, buildings);
  return {
    net: net.snapshot(),
    buildings: buildings.map((b) => ({ id: b.id, kind: b.kind, x: b.ox + b.vx * b.d / 2, y: b.oy + b.vy * b.d / 2, households: b.households, jobs: b.jobs, spaces: b.spaces, access: b.access })),
  };
}

describe('industry', () => {
  it('builds warehouses and factories on industrial frontage only, and keeps new homes away from them', () => {
    const w = new World();
    w.addRoad(straight({ x: -1300, y: 300 }, { x: -200, y: 300 }), 'avenue', 0); // clear of the river
    w.addRoad(straight({ x: -1300, y: -300 }, { x: -200, y: -300 }), 'avenue', 0);
    w.addRoad(straight({ x: -1300, y: 0 }, { x: -200, y: 0 }), 'avenue', 0);
    w.addRoad(straight({ x: -1300, y: -600 }, { x: -200, y: -600 }), 'avenue', 0);
    w.addRoad(straight({ x: -1400, y: 700 }, { x: -1400, y: -700 }), 'avenue', 0);
    for (const s of w.net.segs.values()) setZone(s, 0, Math.abs(w.net.pointAt(s, 0.5).y - 300) < 1 ? 'industrial' : 'res-med');
    for (let k = 0; k < 600; k++) w.growth.placeHome(); // enough households for industry to follow
    for (let h = 8; h < 8 + 24 * 4; h++) w.growth.hour(h, { drivers: 0, employed: 0, speed: 14, approval: 60, segVolume: new Map() });
    const industry = [...w.buildings.values()].filter((b) => isIndustry(b.kind));
    expect(industry.some((b) => b.kind === 'warehouse')).toBe(true);
    expect(industry.some((b) => b.kind === 'factory')).toBe(true);
    for (const b of w.buildings.values()) {
      const zone = zoneOf(w.net.segs.get(b.access!.seg)!, b.access!.side);
      expect(zone === 'industrial').toBe(isIndustry(b.kind));
    }
    expect(w.growth.demand.i).toBeLessThan(1);
  });

  it('bases trucks at their docks and sends them on deliveries; cars never park in a dock', () => {
    const net = new RoadNetwork();
    net.addRoad(straight({ x: 0, y: 0 }, { x: 900, y: 0 }), 'avenue', 0);
    net.addRoad(straight({ x: 450, y: 0 }, { x: 450, y: 400 }), 'street', 0);
    const bs: Building[] = [];
    const add = (kind: BuildingKind, p: { x: number; y: number }, side: 1 | -1, seed = 5) => {
      const hit = net.nearestSeg(p, 5)!;
      bs.push(planBuilding(net, kind, hit.seg, hit.t, side, seed));
    };
    add('warehouse', { x: 150, y: 0 }, 1);
    add('megamart', { x: 700, y: 0 }, -1);
    for (let k = 0; k < 8; k++) add('house', { x: 450, y: 120 + k * 30 }, k % 2 ? 1 : -1, k);
    const sim = new TrafficSim();
    sim.setWorld(toWorld(net, bs));

    const fleet = bs[0].spaces.filter((sp) => sp.truck === 2).length;
    expect(fleet).toBeGreaterThan(0);
    expect(sim.nPeople - sim.nCars).toBe(fleet);
    expect(sim.stats().trucks).toBe(fleet);
    expect(sim.stats().drivers).toBe(sim.nCars);

    // Space index -> is it a dock? (spaces are numbered building by building, in order)
    const dock: (1 | 2 | undefined)[] = bs.flatMap((b) => b.spaces.map((sp) => sp.truck));
    let drove = false, delivered = false;
    const steps = (16 * 3600) / CLOCK_SCALE / SIM_DT; // 06:00 to 22:00
    for (let k = 0; k < steps; k++) {
      sim.step();
      if (k % 20) continue;
      for (let i = 0; i < sim.nPeople; i++) {
        const truck = i >= sim.nCars;
        if (sim.state[i] === 1) { if (truck) drove = true; continue; }
        if (sim.space[i] < 0) continue;
        // Cars only ever hold car spaces; trucks only docks (their own at home, a visitor dock elsewhere).
        expect(!!dock[sim.space[i]]).toBe(truck);
        if (truck && sim.at[i] === 1) { expect(dock[sim.space[i]]).toBe(1); delivered = true; }
      }
    }
    expect(drove).toBe(true);
    expect(delivered).toBe(true);
    expect(TRUCK_LEN).toBeGreaterThan(10);
  });
});
