import { describe, expect, it } from 'vitest';
import { MAP_HALF } from '../src/config';
import { boxDist, boxOf, CHUNK, chunkOf, chunksIn, chunksNear } from '../src/online/interest';
import { demandHtml, fieldLegend } from '../src/ui/insight';
import { densityGrid, densityPeople } from '../src/world/density';
import { census, demandWhy } from '../src/world/growth';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

/** Online, a browser has only the buildings near its view: the region's figures come from the server instead. */
describe("the region's figures, online", () => {
  it('works out demand the same from a census as from the buildings themselves', () => {
    const w = new World();
    buildRegion(w);
    const all = [...w.buildings.values()];
    expect(demandWhy(census(all), 900, true)).toEqual(demandWhy(all, 900, true));
  });

  it('shares out every home and job among the density bands', () => {
    const w = new World();
    buildRegion(w);
    const all = [...w.buildings.values()], people = all.reduce((n, b) => n + b.households + b.jobs, 0);
    expect(densityPeople(densityGrid(all, MAP_HALF)).reduce((a, b) => a + b, 0)).toBeCloseTo(people, 0);
  });

  it("keeps the density key, the region's income and the demand card the region's when most of it is out of view", () => {
    const w = new World();
    buildRegion(w);
    const all = [...w.buildings.values()], L = w.living;
    for (let h = 0; h < 2; h++) L.hour({ segVolume: new Map(), avgTrip: 150 });
    const summary = { bands: [...L.bands], desirability: L.desirability, density: densityPeople(densityGrid(all, MAP_HALF)), census: census(all) };
    const density = fieldLegend(w, 'density').note, demand = demandHtml(w, 900, w.growth.demand);
    // Zoomed in on a corner: a handful of the buildings.
    const b0 = all[0];
    for (const b of all) if (Math.hypot(b.ox - b0.ox, b.oy - b0.oy) > 300) w.buildings.delete(b.id);
    expect(w.buildings.size).toBeLessThan(all.length / 2);
    expect(fieldLegend(w, 'density').note).not.toBe(density); // (counting only those, as it used to)
    L.summary = summary;
    L.bands = summary.bands;
    expect(fieldLegend(w, 'density').note).toBe(density);
    expect(demandHtml(w, 900, w.growth.demand)).toBe(demand);
    const income = fieldLegend(w, 'income').rows.map((r) => r.figure).join();
    for (const n of summary.bands) if (n) expect(income).toContain(n.toLocaleString());
  });

  it('finds the chunks round a plot, and how far a building is from what a player sees', () => {
    const plot = { x0: 0, x1: 500, y0: 0, y1: 500 };
    const near = [...chunksIn(chunksNear(plot, 1500))];
    expect(near).toContain(chunkOf(250, 250));
    expect(near).toContain(chunkOf(-1400, 1900));
    expect(near).not.toContain(chunkOf(-2600, 250));
    const r = chunksNear(plot, 0), box = boxOf(r);
    expect(box.x0).toBeLessThanOrEqual(0);
    expect(box.x1).toBeGreaterThanOrEqual(500);
    expect(box.x1 - box.x0).toBe((r.i1 - r.i0 + 1) * CHUNK);
    expect(boxDist(plot, 250, 250)).toBe(0);
    expect(boxDist(plot, 800, 900)).toBeCloseTo(500);
  });
});
