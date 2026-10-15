import { describe, expect, it } from 'vitest';
import { MAP_HALF, SIM_DT } from '../src/config';
import { TrafficSim } from '../src/sim/traffic';
import { APARTMENT_FORMS, isSchool, isUtility, TOWER_FORMS } from '../src/world/buildings';
import { buildRegion, DOWNTOWN, DOWNTOWN_DESIGN, rebuildDowntown } from '../src/world/region';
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
    // Every starting building is downtown (bar the utilities and schools, down the south avenue); the rest of the map is open land.
    for (const b of w.buildings.values()) if (!isUtility(b.kind) && !isSchool(b.kind)) expect(Math.hypot(b.ox - DOWNTOWN.x, b.oy - DOWNTOWN.y)).toBeLessThan(800);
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

  it('has a downtown that works on its own: the rush hour moves, and plenty of people walk', () => {
    const w = new World();
    buildRegion(w);
    // Offices are spread through the grid, the edge is a ring of stroads, and nothing inside is a back street.
    const inGrid = [...w.net.segs.values()].filter((s) => { const p = w.net.pointAt(s, 0.5); return p.x >= -950 && p.x <= -50 && Math.abs(p.y) <= 450; });
    expect(inGrid.some((s) => s.type === 'street')).toBe(false);
    expect(inGrid.filter((s) => s.type === 'stroad').length).toBeGreaterThanOrEqual(20);
    const towers = [...w.buildings.values()].filter((b) => b.kind === 'tower');
    expect(towers.filter((b) => Math.hypot(b.ox - DOWNTOWN.x, b.oy - DOWNTOWN.y) > 300).length).toBeGreaterThan(8);
    // Downtown shows one of every kind of tower and apartment block there is.
    const built = (kind: string) => new Set([...w.buildings.values()].filter((b) => b.kind === kind && b.form).map((b) => b.form!.join()));
    for (const f of TOWER_FORMS) expect(built('tower').has(f.join()), `tower ${f}`).toBe(true);
    for (const f of APARTMENT_FORMS) expect(built('apartments').has(f.join()), `apartments ${f}`).toBe(true);
    // The regional avenues come in three lanes each way.
    expect(w.net.nearestSeg({ x: -3000, y: 0 }, 5)!.seg.lanes).toBe(3);

    const sim = new TrafficSim();
    sim.setWorld(w.simData());
    // Half the apartment households keep no car.
    let households = 0;
    for (const b of w.buildings.values()) households += b.households;
    expect(sim.nCars).toBeLessThan(households * 0.62);
    expect(sim.nCars).toBeGreaterThan(households * 0.4);
    // 07:00 to 08:30, the worst of the rush: measured about 24 km/h, 28 over the whole morning (the first design crawled at 6 and never cleared).
    sim.gameTime = 7 * 3600;
    let sum = 0, n = 0;
    for (let k = 1; sim.gameTime < 8.5 * 3600; k++) { sim.step(SIM_DT); if (k % 600 === 0) { const s = sim.stats(); if (s.driving > 30) { sum += s.avgSpeed * 3.6; n++; } } }
    expect(sum / n).toBeGreaterThan(19);
    expect(sim.walked).toBeGreaterThan(200);
    expect(sim.stats().tripsToday).toBeGreaterThan(300);
  }, 30_000);

  it('can give a saved region the current downtown, leaving the rest alone', () => {
    const w = new World();
    buildRegion(w);
    const p = w.plots!;
    p.as('ann').claim(p.at({ x: -3750, y: 250 }));
    w.addRoad({ p0: { x: -3750, y: 0 }, p1: { x: -3750, y: 130 }, p2: { x: -3750, y: 270 }, p3: { x: -3750, y: 400 } }, 'street', 0);
    w.commit();
    w.subdivide(w.net.nearestSeg({ x: -3750, y: 200 }, 5)!.seg);
    w.commit();
    const suburb = [...w.buildings.values()].filter((b) => b.ox < -3000).length;
    const utilities = [...w.buildings.values()].filter((b) => isUtility(b.kind)).length;
    expect(suburb).toBeGreaterThan(10);
    w.downtownDesign = 1;
    expect(rebuildDowntown(w)).toBe(true);
    expect(w.downtownDesign).toBe(DOWNTOWN_DESIGN);
    expect([...w.buildings.values()].filter((b) => b.ox < -3000).length).toBe(suburb);
    expect([...w.buildings.values()].filter((b) => isUtility(b.kind)).length).toBe(utilities);
    expect([...w.buildings.values()].filter((b) => b.kind === 'tower').length).toBeGreaterThan(20);
    // The four avenues still join the ring, and a suburb's cars still reach the offices.
    for (const g of [{ x: -950, y: 0 }, { x: -50, y: 0 }, { x: -500, y: 450 }, { x: -500, y: -450 }]) expect(w.net.segsAt(w.net.nearestNode(g, 2)!.id).length).toBeGreaterThanOrEqual(3);
    const sim = new TrafficSim();
    sim.setWorld(w.simData());
    sim.gameTime = 6.5 * 3600;
    const far = sim.buildings.map((_, i) => i).filter((i) => sim.buildings[i].x < -3000);
    while (sim.gameTime < 9 * 3600) sim.step(SIM_DT);
    const P = new Float32Array(sim.n * 4);
    sim.writePositions(P);
    let arrived = 0;
    for (let i = 0; i < sim.nCars; i++) if (far.includes((sim as unknown as { home: Int32Array }).home[i]) && Math.hypot(P[i * 4] + 500, P[i * 4 + 2]) < 700) arrived++;
    expect(arrived).toBeGreaterThan(3);
    // Not while somebody holds land in it.
    p.as('bob').owner.set(p.at({ x: -700, y: 100 }), 'bob');
    expect(rebuildDowntown(w)).toBe(false);
  }, 30_000);
});
