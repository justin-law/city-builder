import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { homeHappiness } from '../src/online/shared';
import { happyCardHtml } from '../src/ui/insight';
import { DESIRE_KEYS, SHORT_KEYS, unpackParts } from '../src/world/living';
import { placeScopes, stitchPlaces, type BookPin } from '../src/world/placeBook';
import { addFigures, noFigures, surveyPlaces, type PlaceBuilding } from '../src/world/places';
import { World } from '../src/world/world';

/**
 * Happiness on the shared world's cards: a home's own parts of desirability (Living.homeParts, sent by
 * homeHappiness), and a town's, added up household by household in the place survey.
 */
const quiet = { segVolume: new Map<number, number>(), avgTrip: 150 };

function town() {
  const w = new World();
  w.addRoad(straight({ x: -4000, y: 3200 }, { x: -1500, y: 3200 }), 'avenue', 0);
  const place = (kind: Parameters<World['planAt']>[0], x: number, y: number) => { const plan = w.planAt(kind, { x, y }); expect(plan?.ok).toBe(true); w.place(plan!.b); return plan!.b; };
  return { w, place };
}

describe("a home's happiness", () => {
  it('keeps each home\'s parts from the hour, adding up to its desirability', () => {
    const { w, place } = town();
    const homes = [-3600, -3570, -3540].map((x) => place('house', x, 3230));
    for (const b of homes) b.households = 1;
    w.living.hour(quiet);
    for (const b of homes) {
      const q = w.living.homeParts.get(b.id)!;
      expect(q).toHaveLength(DESIRE_KEYS.length + SHORT_KEYS.length);
      const parts = unpackParts(q, 0.1);
      expect(parts.base).toBe(62);
      const sum = Object.values(parts).reduce((a, x) => a + x, 0);
      expect(Math.abs(Math.max(0, Math.min(100, sum)) - b.desire!)).toBeLessThan(1.5); // (tenths, each rounded)
    }
  });

  it('sends a home its score and parts, and nothing for a shop or an empty home', () => {
    const { w, place } = town();
    const home = place('house', -3600, 3230), shop = place('storefront', -3300, 3230);
    home.households = 2;
    expect(homeHappiness(w, home).happy).toMatchObject({ score: home.desire ?? 60, why: null, wealthy: { band: 1 } }); // (not scored yet)
    w.living.hour(quiet);
    const h = homeHappiness(w, home).happy!;
    expect(h.score).toBe(home.desire);
    expect(h.why).toHaveLength(DESIRE_KEYS.length + SHORT_KEYS.length);
    expect(h.why![0]).toBe(62);
    expect(homeHappiness(w, shop)).toEqual({});
    home.households = 0;
    expect(homeHappiness(w, home)).toEqual({});
  });

  it('shows a factory upwind as the biggest drag', () => {
    const { w, place } = town();
    const home = place('house', -3600, 3230);
    home.households = 1;
    place('factory', -3780, 3140);
    w.living.hour(quiet);
    const h = homeHappiness(w, home).happy!;
    const html = happyCardHtml({ title: 'Household happiness', of: 'This home', score: h.score, why: h.why, open: true });
    expect(html).toContain('Household happiness');
    expect(html).toMatch(/Clean air <em>Biggest drag<\/em>/);
    expect(html).toContain('The <b>Pollution</b> layer shows'); // (the shared world's Layers, not Views)
    expect(html).toContain('<details class="sw-happy" open>');
  });

  it('says the breakdown is coming before the hour has scored it', () => {
    const html = happyCardHtml({ title: 'Town happiness', of: 'Ashford', score: 61, why: null, open: false });
    expect(html).toContain('<details class="sw-happy">');
    expect(html).toContain('once the hour has scored');
    expect(html).not.toContain('sw-hparts');
  });
});

describe("a town's happiness", () => {
  let id = 1;
  const lot = (x: number, households: number, desire: number): PlaceBuilding => ({ id: id++, ox: x, oy: 45, ux: 1, uy: 0, vx: 0, vy: 1, w: 10, d: 10, households, jobs: 0, desire });
  const tenths = (base: number, pollution: number) => DESIRE_KEYS.map((k) => (k === 'base' ? base : k === 'pollution' ? pollution : 0) * 10);

  it('averages its homes\' parts by household', () => {
    const a = lot(50, 60, 62), b = lot(150, 20, 22);
    const parts = new Map([[a.id, tenths(62, 0)], [b.id, tenths(62, -40)]]);
    const { report } = surveyPlaces({ half: 25000, pins: [{ id: 'p', x: 100, y: 50 }], day: 1, buildings: [a, b], parts });
    expect(report.parts).toHaveLength(1);
    const why = report.parts[0].fig.why!;
    expect(why[0]).toBe(80);
    expect(why[1]).toBeCloseTo(62 * 80);
    expect(why[2]).toBeCloseTo(-40 * 20);
    const pins: BookPin[] = [{ id: 'p', name: 'Ashford', lat: 0, lon: 0 }];
    const s = placeScopes(stitchPlaces([{ world: 'w', row: 3, col: 3, report }], pins), 'p', (x) => x)!;
    expect(s.town.happy).toBe(52); // (60 × 62 + 20 × 22) / 80
    expect(s.town.why![0]).toBe(62);
    expect(s.town.why![1]).toBe(-10); // −40 for a quarter of the households
  });

  it('has no breakdown from homes not scored yet, or reports from before it', () => {
    const { report } = surveyPlaces({ half: 25000, pins: [], day: 1, buildings: [lot(50, 60, 62)] });
    expect(report.parts[0].fig.why).toBeUndefined();
    const f = addFigures(noFigures(), report.parts[0].fig);
    expect(f.why).toBeUndefined();
    addFigures(f, { ...noFigures(), households: 5, why: [5, 300, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
    expect(f.why![0]).toBe(5);
    expect(f.why![1]).toBe(300);
  });
});
