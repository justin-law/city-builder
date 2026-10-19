import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { type BuildingKind, centreOf } from '../src/world/buildings';
import { DENSITY_BANDS, densityGrid, densityT, perHectare } from '../src/world/density';
import { World } from '../src/world/world';

const lot = (x: number, y: number, w: number, d: number, households: number, jobs = 0) => ({ ox: x, oy: y, ux: 1, uy: 0, vx: 0, vy: 1, w, d, households, jobs });

describe('the density view', () => {
  it('counts homes and jobs per hectare, and leaves empty land at zero', () => {
    const g = densityGrid([lot(50, 20, 40, 40, 30, 20)], 500);
    expect(g.n).toBe(10);
    const k = Math.floor((20 + 20 + 500) / 100) * g.n + Math.floor((50 + 500) / 100);
    expect(g.count[k]).toBeCloseTo(50);
    expect(perHectare(g, k)).toBeCloseTo(50);
    expect([...g.count].filter((c) => c > 0)).toHaveLength(1);
  });

  it('spreads a big lot over the cells it covers, keeping the total', () => {
    const g = densityGrid([lot(0, 0, 400, 200, 0, 80)], 1000);
    const lit = [...g.count].filter((c) => c > 0);
    expect(lit.length).toBe(8);
    expect(lit.reduce((a, b) => a + b, 0)).toBeCloseTo(80);
    for (const c of lit) expect(c).toBeCloseTo(10);
  });

  it('ramps from pale to deep, and bands from packed down to sparse', () => {
    expect(densityT(0)).toBe(0);
    expect(densityT(10)).toBeLessThan(densityT(100));
    expect(densityT(10000)).toBe(1);
    expect(DENSITY_BANDS.map((b) => b.min)).toEqual([...DENSITY_BANDS.map((b) => b.min)].sort((a, b) => b - a));
    expect(DENSITY_BANDS[DENSITY_BANDS.length - 1].min).toBe(0);
  });

  it('a block of flats packs more into a hectare than a house does, and nobody is lost', () => {
    const w = new World();
    w.addRoad(straight({ x: -1500, y: 300 }, { x: 0, y: 300 }), 'avenue', 0);
    const put = (kind: BuildingKind, x: number) => { const p = w.planAt(kind, { x, y: 330 }, 5)!; expect(p?.ok, kind).toBe(true); w.place(p.b); return p.b; };
    const house = put('house', -1200), flats = put('apartments', -400);
    const g = densityGrid(w.buildings.values(), 5000);
    const cellOf = (b: typeof house) => { const c = centreOf(b); return Math.floor((c.y + 5000) / 100) * g.n + Math.floor((c.x + 5000) / 100); };
    expect(perHectare(g, cellOf(flats))).toBeGreaterThan(perHectare(g, cellOf(house)));
    const total = [...g.count].reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(house.households + house.jobs + flats.households + flats.jobs, 3);
  });
});
