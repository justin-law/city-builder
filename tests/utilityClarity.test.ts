import { describe, expect, it } from 'vitest';
import { plantInfo } from '../src/online/shared';
import { happyCardHtml, plantHtml, utilityBreakdown } from '../src/ui/insight';
import { centreOf, isHome } from '../src/world/buildings';
import { allocate, DESIRE_KEYS, plantUse, SHORT_KEYS, unpackShorts, type Utility } from '../src/world/living';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

/**
 * "Power, water, waste" is one part of happiness: these say which of the three is short (in the home's and the
 * town's breakdown), and what a plant makes against what its town and the region need (on its card).
 */
const shorts = (o: Partial<Record<Utility, number>>) => ({ power: 0, water: 0, waste: 0, sewage: 0, ...o });

describe('which utility is short', () => {
  it('names the short one, how short, and what to build', () => {
    const b = utilityBreakdown(shorts({ water: 18.4 }));
    expect(b.worst).toBe('water');
    expect(b.chips).toContain('Water <b>18% short</b>');
    expect(b.chips).toContain('Power OK');
    expect(b.chips).toContain('Waste OK');
    expect(b.fix).toMatch(/^<b>Water<\/b> is 18% short: build a waterworks, or for a city a water treatment plant\./);
  });

  it('puts the worst first when more than one is short, and has no fix when none is', () => {
    const b = utilityBreakdown(shorts({ power: 5, waste: 30 }));
    expect(b.worst).toBe('waste');
    expect(b.fix!.indexOf('Waste')).toBeLessThan(b.fix!.indexOf('Power'));
    expect(utilityBreakdown(shorts({ power: 0.3 })).fix).toBeNull();
  });

  it("shows it under Power, water, waste on a card, and tells you what to build when it's the biggest drag", () => {
    const why = [...DESIRE_KEYS.map((k) => (k === 'base' ? 62 : k === 'utilities' ? -14 : 0)), 40, 0, 0, 0];
    const html = happyCardHtml({ title: 'Town happiness', of: 'Ashford', score: 48, why, open: true });
    expect(html).toContain('<p class="sw-hutil">');
    expect(html).toContain('Power <b>40% short</b>');
    expect(html).toMatch(/Power, water, waste <em>Biggest drag<\/em>/);
    expect(html).toContain('<b>Power</b> is 40% short: build a power plant');
  });

  it('leaves the chips out for a report from before they were sent', () => {
    const why = DESIRE_KEYS.map((k) => (k === 'base' ? 62 : k === 'utilities' ? -14 : 0));
    expect(unpackShorts(why)).toBeNull();
    const html = happyCardHtml({ title: 'Town happiness', of: 'Ashford', score: 48, why, open: true });
    expect(html).not.toContain('sw-hutil');
    expect(html).toContain('Build another power plant, waterworks or landfill');
  });
});

describe("a plant's capacity", () => {
  it('counts what its own town uses first, then its share of the pool', () => {
    const towns = allocate(new Map(Object.entries({ a: { supply: 6000, demand: 4000 }, b: { supply: 0, demand: 1000 } })));
    const all = [...towns.values()], region = { supply: 6000, demand: 5000 };
    // a keeps 4000, puts 2000 in the pool, b takes 1000 of it: 5000 of the 6000 in use.
    expect(plantUse(6000, 'a', all, region, towns.get('a'))).toBeCloseTo(5000, 6);
    // Two plants of a's split it by size.
    expect(plantUse(1500, 'a', all, region, towns.get('a'))).toBeCloseTo(1250, 6);
    // Outside the shared region: the region's demand against supply.
    expect(plantUse(6000, undefined, [], { supply: 12000, demand: 3000 })).toBe(1500);
    expect(plantUse(6000, undefined, [], { supply: 6000, demand: 9000 })).toBe(6000);
  });

  it('is all in use in a shortage, and a plant on land nobody holds gets only the pool', () => {
    const towns = allocate(new Map(Object.entries({ '': { supply: 3000, demand: 0 }, a: { supply: 0, demand: 2000 }, b: { supply: 0, demand: 2000 } })));
    expect(plantUse(3000, '', [...towns.values()], { supply: 3000, demand: 4000 }, towns.get(''))).toBeCloseTo(3000, 6);
    const plenty = allocate(new Map(Object.entries({ '': { supply: 4000, demand: 0 }, a: { supply: 0, demand: 1000 } })));
    expect(plantUse(4000, '', [...plenty.values()], { supply: 4000, demand: 1000 }, plenty.get(''))).toBeCloseTo(1000, 6);
  });

  /** The region, its power plant on p1's land, and every home's households doubled and more, so power runs short. */
  function region(short: boolean) {
    const w = new World();
    buildRegion(w);
    const plots = w.plots!, plant = [...w.buildings.values()].find((b) => b.kind === 'power')!;
    plots.owner.set(plots.at(centreOf(plant)), 'p1');
    if (short) for (const b of [...w.buildings.values()]) if (b.households) b.households *= 2.2;
    return { w, plant };
  }

  it("sends a plant's card its output, what is in use, and its town's and the region's figures", () => {
    const { w, plant } = region(true);
    w.living.survey(new Map());
    const info = plantInfo(w, plant, 'p1').plant!;
    expect(info).toHaveLength(1);
    const p = info[0];
    expect(p.u).toBe('power');
    expect(p.serves).toBe('you');
    expect(p.makes).toBeGreaterThan(0);
    expect(p.used).toBeLessThanOrEqual(p.makes);
    expect(p.used).toBe(p.makes); // (a shortage: all of it is used)
    expect(p.town).not.toBeNull();
    expect(p.region.demand).toBeGreaterThan(p.region.supply);
    expect(plantInfo(w, plant, 'p2').plant![0].serves).toBe('other');
    const html = plantHtml(info, true);
    expect(html).toContain('Power capacity');
    expect(html).toMatch(/Power across the region<\/span><b>[\d,]+ made for [\d,]+ needed · [\d,]+ short/);
    // Nothing for a building that isn't a plant.
    const home = [...w.buildings.values()].find((b) => isHome(b.kind))!;
    expect(plantInfo(w, home, 'p1')).toEqual({});
  });

  it('packs how short each utility is after the parts of a home in a short town', () => {
    const { w } = region(true);
    w.living.hour({ segVolume: new Map(), avgTrip: 200 });
    const L = w.living, plots = w.plots!;
    let shortHome = false;
    for (const b of w.buildings.values()) {
      const q = L.homeParts.get(b.id);
      if (!q) continue;
      expect(q).toHaveLength(DESIRE_KEYS.length + SHORT_KEYS.length);
      const s = unpackShorts(q, 0.1)!;
      const who = plots.ownerAt(centreOf(b)) ?? '';
      expect(s.power).toBeCloseTo(100 * (1 - L.coverage('power', who)), 0);
      if (who !== 'p1' && s.power > 1) shortHome = true;
      if (who === 'p1') expect(s.power).toBe(0); // (its own plant serves it first)
    }
    expect(shortHome).toBe(true);
  });
});
