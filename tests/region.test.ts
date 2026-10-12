import { describe, expect, it } from 'vitest';
import { MAP_HALF } from '../src/config';
import { TrafficSim } from '../src/sim/traffic';
import { isUtility } from '../src/world/buildings';
import { buildRegion, DOWNTOWN } from '../src/world/region';
import { isWater } from '../src/world/water';
import { World } from '../src/world/world';

describe('the region map', () => {
  it('is 10 km across, with sea to the east and dry land under downtown', () => {
    expect(MAP_HALF).toBe(5000);
    expect(isWater(4900, 0)).toBe(true);
    expect(isWater(DOWNTOWN.x, DOWNTOWN.y)).toBe(false);
  });

  it('starts with a downtown, roads out to the edges, and traffic that runs', () => {
    const w = new World();
    buildRegion(w);
    const kinds = [...w.buildings.values()].map((b) => b.kind);
    expect(kinds.filter((k) => k === 'tower').length).toBeGreaterThan(20);
    expect(kinds.filter((k) => k === 'apartments').length).toBeGreaterThan(80);
    // Every starting building is downtown (bar the utilities, down the south avenue); the rest of the map is open land.
    for (const b of w.buildings.values()) if (!isUtility(b.kind)) expect(Math.hypot(b.ox - DOWNTOWN.x, b.oy - DOWNTOWN.y)).toBeLessThan(800);
    const xs = [...w.net.nodes.values()].map((n) => n.x), ys = [...w.net.nodes.values()].map((n) => n.y);
    expect(Math.min(...xs)).toBeLessThan(-4500);
    expect(Math.max(...xs)).toBeGreaterThan(4000);
    expect(Math.min(...ys)).toBeLessThan(-4500);
    expect(Math.max(...ys)).toBeGreaterThan(4000);
    expect([...w.net.segs.values()].some((s) => s.bridge)).toBe(true); // the east avenue crosses the river

    const sim = new TrafficSim();
    sim.setWorld(w.simData());
    sim.gameTime = 7.5 * 3600;
    let driving = 0;
    for (let k = 0; k < 1500; k++) { sim.step(); if (k % 100 === 0) driving = Math.max(driving, sim.stats().driving); }
    expect(driving).toBeGreaterThan(50);
  });
});
