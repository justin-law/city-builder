import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { centreOf } from '../src/world/buildings';
import { nearOf, WEALTHY_NEEDS, wealthyNeeds } from '../src/world/living';
import { homeHappiness } from '../src/online/shared';
import { wealthyHtml } from '../src/ui/insight';
import { World } from '../src/world/world';

const quiet = { segVolume: new Map<number, number>(), avgTrip: 150 };

/** The same quiet street as living.test.ts: four houses on a long avenue, and room for services across it. */
function town() {
  const w = new World();
  w.addRoad(straight({ x: -4000, y: 3200 }, { x: -1500, y: 3200 }), 'avenue', 0);
  const place = (kind: Parameters<World['planAt']>[0], x: number, y: number) => { const plan = w.planAt(kind, { x, y }); expect(plan?.ok, kind).toBe(true); w.place(plan!.b); return plan!.b; };
  const homes = [-3600, -3570, -3540, -3510].map((x) => place('house', x, 3230));
  return { w, place, homes };
}
/** Everything high-income households want, across the avenue from the houses. */
function services(place: ReturnType<typeof town>['place']) {
  return { police: place('police', -3800, 3170), fire: place('fire', -3740, 3170), school: place('school', -3640, 3170), park: place('park', -3540, 3170), hospital: place('hospital', -3420, 3170) };
}

describe('high-income households want their services', () => {
  it('stay middle income on a desirable street with nothing nearby', () => {
    const { w, homes } = town();
    for (let h = 0; h < 80; h++) w.living.hour(quiet);
    for (const b of homes) { expect(b.desire).toBeGreaterThan(68); expect(b.wealth).toBe(1); }
    const needs = wealthyNeeds(centreOf(homes[0]), nearOf(w.buildings.values()));
    expect(needs.map((n) => n.label)).toEqual(WEALTHY_NEEDS.map((n) => n.label));
    expect(needs.every((n) => !n.ok)).toBe(true);
  });

  it('move in once police, fire, a hospital, a school and a park are all close by', () => {
    const { w, place, homes } = town();
    services(place);
    for (let h = 0; h < 80; h++) w.living.hour(quiet);
    for (const b of homes) {
      expect(wealthyNeeds(centreOf(b), w.living.near!).filter((n) => !n.ok)).toEqual([]);
      expect(b.wealth).toBe(2);
    }
  });

  it('do not move in with one of them missing, but those already there stay', () => {
    const { w, place, homes } = town();
    const s = services(place);
    for (let h = 0; h < 80; h++) w.living.hour(quiet);
    w.removeBuilding(s.hospital.id);
    homes[0].wealth = 1; // (a home that had not yet gone up)
    for (let h = 0; h < 200; h++) w.living.hour(quiet);
    expect(homes[0].wealth).toBe(1);
    for (const b of homes.slice(1)) expect(b.wealth).toBe(2);
  });

  it('leave slowly, not all at once, when two or more go missing', () => {
    const { w, place, homes } = town();
    const many = Array.from({ length: 6 }, (_, k) => place('house', -3480 + k * 30, 3230));
    const all = [...homes, ...many], s = services(place);
    for (let h = 0; h < 80; h++) w.living.hour(quiet);
    for (const b of all) expect(b.wealth).toBe(2);
    w.removeBuilding(s.hospital.id); w.removeBuilding(s.police.id);
    for (let h = 0; h < 6; h++) w.living.hour(quiet);
    // (3% an hour: after six hours most are still there; a home that just got worse would go at 15%)
    expect(all.filter((b) => b.wealth === 2).length).toBeGreaterThanOrEqual(all.length / 2);
    for (let h = 0; h < 300; h++) w.living.hour(quiet);
    for (const b of all) expect(b.wealth).toBe(1); // (down to middle: their homes are still desirable)
  });

  it('tell the player on the home card what is missing', () => {
    const { w, place, homes } = town();
    place('police', -3800, 3170);
    w.living.hour(quiet);
    const card = homeHappiness(w, homes[0]).happy!;
    expect(card.wealthy.needs.find((n) => n.label === 'Police')!.ok).toBe(true);
    expect(card.wealthy.needs.find((n) => n.label === 'Hospital')!.ok).toBe(false);
    const html = wealthyHtml({ ...card.wealthy, desire: 80 });
    expect(html).toContain('✓ Police');
    expect(html).toContain('✗ Hospital');
    expect(html).toContain('Still needed: a fire station, a hospital, a school, a park.');
    expect(wealthyHtml({ band: 2, desire: 80, needs: WEALTHY_NEEDS.map((n, i) => ({ label: n.label, ok: i > 1 })) })).toContain('slowly moving out');
  });
});
