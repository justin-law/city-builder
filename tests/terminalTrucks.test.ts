import { describe, expect, it } from 'vitest';
import { freightTown, measureTrucks } from './freightTown';
import { G, ORE, Supply, WARES } from '../src/sim/supply';
import type { SimBuilding } from '../src/sim/traffic';
import { terminalDocks, type BuildingKind } from '../src/world/buildings';
import { TERMINAL_TRUCKS } from '../src/world/layouts/outskirts';

const lot = (kinds: BuildingKind[]): SimBuilding[] => kinds.map((kind, k) => ({ id: k + 1, kind, x: k * 500, y: 0, households: 0, jobs: 10, spaces: [], access: null, linked: true }));

describe('freight terminals', () => {
  it("send their own trucks to collect exports when the town is short of nothing", () => {
    const s = new Supply();
    s.reset(lot(['mine', 'seaport']), () => true, [], 0);
    s.tick(8, 0); // (ore piling up at the mine; nobody in town wants any)
    for (let g = 0; g < G; g++) expect(s.shortage(g)).toBe(0);
    expect(s.job(1)).toMatchObject({ src: 1, dst: 2, g: ORE }); // the port's truck fetches the ore to ship it out
    // A place with only a little of something keeps it.
    const t = new Supply();
    t.reset(lot(['mine', 'seaport']), () => true, [], 0);
    t.tick(1, 0);
    expect(t.job(1)).toBeNull();
  });

  it('get cargo with every call, and haul it inland to the factories', () => {
    const s = new Supply();
    s.reset(lot(['seaport', 'factory']), () => true, [], 0);
    s.stock[1 * G + 0] = 9; // (a factory with all the raw materials it wants)
    expect(s.shortage(0)).toBe(0);
    s.tick(0.01, 12 * 3600); // (a ship calls)
    expect(s.totals.imports).toBeGreaterThan(10);
    s.stock[1 * G + 0] = 8; // (it has worked through some: not short, but with room)
    const j = s.job(0)!;
    expect(j).toMatchObject({ src: 1, dst: 2 });
    expect(j.g).not.toBe(WARES);
  });

  it('never pile baseline imports past their import line, and planes bring goods only', () => {
    const s = new Supply();
    s.reset(lot(['seaport', 'airport']), () => true, [], 0);
    for (let h = 0; h < 24 * 5; h++) s.tick(1, h * 3600);
    expect(s.calls.sea).toBeGreaterThan(10);
    for (let g = 0; g < G; g++) {
      expect(s.stock[0 * G + g]).toBeGreaterThan(0);
      expect(s.stock[0 * G + g]).toBeLessThanOrEqual(60 * 0.6 + 1e-6);
      expect(s.stock[1 * G + g]).toBeLessThanOrEqual(g === WARES ? 12 * 0.6 + 1e-6 : 0);
    }
    expect(s.stock[1 * G + WARES]).toBeGreaterThan(0);
  });

  it('are the busiest truck bases in town: the port first, then the yard', () => {
    const { rows } = measureTrucks(2);
    const of = (k: BuildingKind) => rows.filter((r) => r.kind === k);
    const port = of('seaport')[0], yard = of('railyard')[0], air = of('airport')[0];
    const busiest = Math.max(...[...of('warehouse'), ...of('factory'), ...of('mine')].map((r) => r.tripsPerDay));
    expect(port.trucks).toBe(8);
    expect(port.tripsPerDay).toBeGreaterThan(3 * busiest);
    expect(yard.tripsPerDay).toBeGreaterThan(busiest);
    expect(port.tripsPerDay).toBeGreaterThan(yard.tripsPerDay);
    expect(air.tripsPerDay).toBeGreaterThan(0);
  }, 120_000);

  it("give a terminal from an older save its new trucks, once", () => {
    const { bs } = freightTown();
    for (const kind of ['seaport', 'railyard', 'airport'] as const) {
      const b = bs.find((x) => x.kind === kind)!, docks = b.spaces.filter((sp) => sp.truck);
      expect(docks.filter((sp) => sp.truck === 2)).toHaveLength(TERMINAL_TRUCKS[kind]!.medium);
      docks.forEach((sp, k) => { sp.truck = k < 2 ? 2 : 1; }); // (as it was built before)
      expect(terminalDocks(b)).toBe(true);
      expect(docks.filter((sp) => sp.truck === 2)).toHaveLength(TERMINAL_TRUCKS[kind]!.medium);
      expect(docks.filter((sp) => sp.truck === 1).length).toBeGreaterThan(0); // (visiting trucks still have somewhere to go)
      expect(terminalDocks(b)).toBe(false);
    }
    expect(terminalDocks(bs.find((x) => x.kind === 'warehouse')!)).toBe(false);
  });
});
