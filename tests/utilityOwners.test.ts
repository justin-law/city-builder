import { describe, expect, it } from 'vitest';
import { centreOf, isHome } from '../src/world/buildings';
import { allocate, townUtilityText, type Utility } from '../src/world/living';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

const towns = (o: Record<string, [number, number]>) => new Map(Object.entries(o).map(([who, [supply, demand]]) => [who, { supply, demand }]));

describe('allocate: a plant serves its owner first', () => {
  it('in a shortage, serves the owner in full and shares only the surplus', () => {
    const got = allocate(towns({ a: [6000, 4000], b: [0, 5000], '': [0, 2000] }));
    expect(got.get('a')).toEqual({ supply: 6000, demand: 4000, served: 4000, own: 4000 });
    // The 2000 a doesn't need is shared by the rest in proportion to what they are short.
    expect(got.get('b')!.served).toBeCloseTo(2000 * 5 / 7, 6);
    expect(got.get('')!.served).toBeCloseTo(2000 * 2 / 7, 6);
  });

  it("keeps an owner's plant for the owner even when the owner needs all of it", () => {
    const got = allocate(towns({ a: [3000, 5000], b: [0, 5000] }));
    expect(got.get('a')!.served).toBe(3000);
    expect(got.get('b')!.served).toBe(0);
  });

  it('serves everyone when there is enough to go round', () => {
    const got = allocate(towns({ a: [6000, 1000], b: [0, 3000], c: [1000, 2000], '': [500, 500] }));
    for (const t of got.values()) expect(t.served).toBeCloseTo(t.demand, 6);
  });

  it('puts plants on land nobody holds straight into the pool', () => {
    const got = allocate(towns({ '': [3000, 0], a: [0, 2000], b: [0, 2000] }));
    expect(got.get('a')!.served).toBe(1500);
    expect(got.get('b')!.served).toBe(1500);
  });

  it('hands out no more than there is, and all of it while anyone is short', () => {
    const got = allocate(towns({ a: [6000, 4000], b: [1200, 5000], c: [0, 800], '': [2500, 3000] }));
    const served = [...got.values()].reduce((s, t) => s + t.served, 0);
    expect(served).toBeCloseTo(Math.min(9700, 12800), 6);
  });
});

describe('in the shared region', () => {
  /** The region, a power plant and a home on p1's land, and a home far from it on p2's. */
  function region() {
    const w = new World();
    buildRegion(w);
    const plots = w.plots!, all = [...w.buildings.values()];
    const plant = all.find((b) => b.kind === 'power')!;
    const plantPlot = plots.at(centreOf(plant));
    const homes = all.filter((b) => isHome(b.kind) && b.households > 0);
    const near = homes.find((b) => plots.at(centreOf(b)) !== plantPlot)!;
    const far = homes.filter((b) => ![plantPlot, plots.at(centreOf(near))].includes(plots.at(centreOf(b))))
      .sort((x, y) => Math.hypot(y.ox - plant.ox, y.oy - plant.oy) - Math.hypot(x.ox - plant.ox, x.oy - plant.oy))[0];
    plots.owner.set(plantPlot, 'p1');
    plots.owner.set(plots.at(centreOf(near)), 'p1');
    plots.owner.set(plots.at(centreOf(far)), 'p2');
    return { w, L: w.living };
  }

  it('changes nothing while there is enough to go round', () => {
    const { L } = region();
    L.survey(new Map());
    for (const u of ['power', 'water', 'sewage', 'waste'] as Utility[]) {
      expect(L.coverage(u)).toBe(1);
      for (const who of ['p1', 'p2', '']) expect(L.coverage(u, who)).toBe(1);
    }
  });

  it("in a shortage, the plant's owner is served in full and the others share what is left", () => {
    const { w, L } = region();
    for (const b of [...w.buildings.values()]) if (b.households) b.households *= 2.2;
    L.survey(new Map());
    const region0 = L.coverage('power');
    expect(region0).toBeLessThan(0.9);
    expect(L.coverage('power', 'p1')).toBe(1);
    expect(L.coverage('power', 'p2')).toBeLessThan(region0);
    expect(L.coverage('power', '')).toBeCloseTo(L.coverage('power', 'p2'), 6);
    // The region's own figures are as they were: every unit still goes somewhere.
    expect(region0).toBeCloseTo(L.utilities.power.supply / L.utilities.power.demand, 6);
    const served = [...L.townUtilities.values()].reduce((s, t) => s + t.power.served, 0);
    expect(served).toBeCloseTo(L.utilities.power.supply, 3);
    // Water, from plants nobody owns, is shared alike.
    expect(L.coverage('water', 'p1')).toBeCloseTo(L.coverage('water', 'p2'), 6);
  });

  it("online, a player's browser shows their own town as the server counts it", () => {
    const { w, L } = region();
    for (const b of [...w.buildings.values()]) if (b.households) b.households *= 2.2;
    L.survey(new Map());
    const mine = JSON.parse(JSON.stringify(L.townUtilities.get('p2')));
    const books = JSON.parse(JSON.stringify({ utilities: L.utilities, education: L.education, mine }));
    const p2 = L.coverage('power', 'p2');
    w.plots!.as('p2');
    // The browser has only the buildings round the view.
    for (const b of [...w.buildings.values()]) if (b.kind === 'power') w.buildings.delete(b.id);
    L.hold(books);
    L.survey(new Map());
    expect(L.coverage('power', 'p2')).toBeCloseTo(p2, 6);
    expect(L.coverage('power', w.plots!.me)).toBeCloseTo(p2, 6);
  });
});

describe('what is yours and what is the region\'s', () => {
  it("says what a town's plants make, what it keeps and what it gives to or takes from the region", () => {
    const got = allocate(towns({ a: [6000, 4000], b: [1000, 3000], '': [0, 0] }));
    expect(got.get('a')).toEqual({ supply: 6000, demand: 4000, served: 4000, own: 4000 });
    expect(townUtilityText(got.get('a')!)).toBe('your town needs 4,000; your plants make 6,000, your town uses 4,000 of it; 2,000 spare goes to the region');
    expect(townUtilityText(got.get('b')!)).toBe("your town needs 3,000; your plants make 1,000, your town uses 1,000 of it; 2,000 comes from the region's pool");
    expect(townUtilityText(allocate(towns({ c: [0, 3000], d: [4000, 2000] })).get('c')!)).toBe("your town needs 3,000; you have no plants; 2,000 comes from the region's pool, 1,000 short");
  });

  it('shows your own figures and the region\'s in the Utilities key', async () => {
    const { fieldLegend } = await import('../src/ui/insight');
    const w = new World();
    buildRegion(w);
    const plots = w.plots!, plant = [...w.buildings.values()].find((b) => b.kind === 'power')!;
    plots.owner.set(plots.at(centreOf(plant)), 'p1');
    plots.as('p1');
    w.living.survey(new Map());
    const power = fieldLegend(w, 'utilities').rows.find((r) => r.label === 'Power')!.figure;
    expect(power).toMatch(/^You 100% <small>\(needs [\d,]+, makes [\d,]+, [\d,]+ to region\)<\/small><br>Region \d+% · [\d,]+ for [\d,]+$/);
  });
});
