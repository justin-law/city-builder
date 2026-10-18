import { setZone } from '../src/world/zoning';
import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import type { SimStats } from '../src/sim/traffic';
import { Economy, RATES, roadCost } from '../src/world/economy';
import { World } from '../src/world/world';

const stats = (clock: number, metres = 0, over: Partial<SimStats> = {}): SimStats => ({
  clock, driving: 100, parked: 0, drivers: 100, tripsToday: 0, metres, hwMetres: 0, employed: 80, jobs: 100,
  avgTrip: 200, avgSpeed: 10, induced: 1, failedParking: 0, stepMs: 0, rides: 0, riding: 0, waiting: 0, taxis: 0, buses: 0, trucks: 0, ...over,
});

describe('economy', () => {
  it('prices roads by length, lanes, directions and height', () => {
    const c = straight({ x: 0, y: 0 }, { x: 1000, y: 0 });
    expect(roadCost(c, 'avenue', 0)).toBeCloseTo(1000 * 2 * 2 * 70, -2);
    expect(roadCost(c, 'ramp', 0)).toBeCloseTo(1000 * 1 * 1 * 120, -2);
    expect(roadCost(c, 'highway', 1)).toBeGreaterThan(roadCost(c, 'highway', 0));
  });

  it('refuses spending past the debt limit, and highways when approval is low', () => {
    const e = new Economy();
    e.cash = 100_000;
    expect(e.trySpend(500_000, 'construction')).toBeNull();
    expect(e.trySpend(1_000_000, 'construction')).toMatch(/bond/);
    e.approval = RATES.vetoApproval - 1;
    expect(e.trySpend(10, 'construction', true)).toMatch(/council/);
    expect(e.trySpend(10, 'construction', false)).toBeNull();
  });

  it('with unlimited money, spends nothing and never runs out, but still lists the cost and saves the option', () => {
    const e = new Economy();
    e.cash = 100_000;
    e.unlimited = true;
    expect(e.trySpend(50_000_000, 'construction')).toBeNull();
    expect(e.cash).toBe(100_000);
    expect(e.today.construction).toBe(50_000_000);
    const again = new Economy();
    again.load(e.save());
    expect(again.unlimited).toBe(true);
    again.unlimited = false;
    expect(again.trySpend(50_000_000, 'construction')).toMatch(/bond/);
  });

  it('collects taxes, charges upkeep and closes the day', () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 1000, y: 0 }), 'avenue', 0);
    const seg = [...w.net.segs.values()][0];
    w.subdivide(seg);
    const e = w.economy;
    const days: number[] = [];
    let hours = 0;
    e.onDay = () => days.push(1);
    e.onHour = () => hours++;
    const none = new Int32Array(0);
    const cash0 = e.cash;
    for (let t = 0; t <= 86400; t += 600) e.update(stats(6 * 3600 + t, t * 2), none, none, none, w.net, w.buildings, w.version);
    expect(days).toHaveLength(1);
    expect(hours).toBe(24);
    const y = e.yesterday!;
    expect(y.property).toBeGreaterThan(0);
    expect(y.fuel).toBeGreaterThan(0);
    expect(y.upkeep).toBeGreaterThan(0);
    // One full day of property tax and upkeep, give or take the partial days either side.
    const perDay = e.propertyPerDay(w.buildings.values()) - e.upkeepPerDay(w.net);
    expect(e.cash - cash0).toBeGreaterThan(perDay * 0.8);
  });

  it('remembers demolished homes in neighbourhood approval', () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 1000, y: 0 }), 'avenue', 0);
    w.subdivide([...w.net.segs.values()][0]);
    const none = new Int32Array(0);
    const run = () => { for (let t = 0; t < 4 * 3600; t += 600) w.economy.update(stats(7 * 3600 + t), none, none, none, w.net, w.buildings, w.version); };
    run();
    const before = w.economy.parts.neighbourhoods;
    for (const b of [...w.buildings.values()].slice(0, 12)) w.removeBuilding(b.id);
    w.economy.update(stats(7 * 3600 + 4 * 3600 + 600), none, none, none, w.net, w.buildings, w.version + 1);
    expect(w.economy.parts.neighbourhoods).toBeLessThan(before - 8);
  });

  it('follows how desirable homes are: their surroundings count for part of approval', () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 1000, y: 0 }), 'avenue', 0);
    w.subdivide([...w.net.segs.values()][0]);
    w.living.hour({ segVolume: new Map(), avgTrip: 150 });
    const homes = w.economy.homes!;
    expect(homes.desire).toBeGreaterThan(0);
    expect(homes.parts.pollution).toBeLessThanOrEqual(0);
    const none = new Int32Array(0);
    const run = (from: number) => { for (let t = 0; t < 12 * 3600; t += 600) w.economy.update(stats(from + t), none, none, none, w.net, w.buildings, w.version); };
    run(7 * 3600);
    expect(Math.abs(w.economy.parts.surroundings - homes.desire)).toBeLessThan(3);
    // Homes in a foul place: the surroundings part, and approval with it, go down.
    const approval = w.economy.approval;
    w.economy.homes = { ...homes, desire: 10 };
    run(19 * 3600);
    expect(w.economy.parts.surroundings).toBeLessThan(20);
    expect(w.economy.approval).toBeLessThan(approval);
  });
});

describe('growth', () => {
  it('builds homes when there are jobs, and slows down when voters are unhappy (traffic counts through approval)', () => {
    const grow = (approval: number, zoned = true) => {
      const w = new World();
      w.addRoad(straight({ x: -600, y: 0 }, { x: 600, y: 0 }), 'stroad', 0);
      w.addRoad(straight({ x: 0, y: -600 }, { x: 0, y: 600 }), 'avenue', 0);
      if (zoned) for (const s of w.net.segs.values()) if (s.type === 'avenue') setZone(s, 0, 'res-low');
      const plan = w.planAt('office', { x: 200, y: 60 });
      if (plan?.ok) w.place(plan.b);
      const n0 = w.buildings.size;
      for (let h = 7; h < 15; h++) w.growth.hour(h, { drivers: 0, employed: 0, approval, segVolume: new Map() }); // before the zoned land fills up
      return w.buildings.size - n0;
    };
    const free = grow(60), jammed = grow(10);
    expect(free).toBeGreaterThan(20);
    expect(jammed).toBeLessThan(free);
    expect(jammed).toBeGreaterThan(0); // unhappy voters slow growth, never stop it
    expect(grow(60, false)).toBe(0); // nothing grows on unzoned land
  });
});
