import { afterEach, describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { buildingChunk } from '../src/render/buildingMesh';
import { speciesOf } from '../src/render/trees';
import { planBuilding, type Building, type BuildingKind } from '../src/world/buildings';
import { forceRegion, setStyleKeepOut, styleKey, type RegionKey } from '../src/world/regions';
import { World } from '../src/world/world';

/**
 * The regions built first (the pilot and step 3), brought up to the variety of the later ones: houses in more than one form, regional
 * fences, walls, balconies, awnings and signs, and yard trees of the region's own species.
 */
function outskirts() {
  const w = new World();
  w.addRoad(straight({ x: -4800, y: 0 }, { x: -3000, y: 0 }), 'street', 0);
  w.commit();
  return { w, seg: [...w.net.segs.values()][0] };
}
const many = (kind: BuildingKind, n = 120) => { const { w, seg } = outskirts(); return Array.from({ length: n }, (_, k) => planBuilding(w.net, kind, seg, 0.5, 1, k + 1)); };
const tris = (b: Building) => buildingChunk(b).P.length / 9;
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const standing = (b: Building) => b.blocks.filter((k) => (k.y0 ?? 0) === 0 && k.h >= 2.5 && !k.plain);
const share = (a: Building[], f: (b: Building) => boolean) => a.filter(f).length / a.length;
const of = (kind: BuildingKind, style: string, n = 120) => many(kind, n).filter((b) => styleKey(b) === style);

/** Each kind's regional styles cost within a fifth of what the kind costs anywhere (up close). */
function withinAFifth(region: RegionKey, mine: string[]): void {
  forceRegion(null);
  const kinds = ['house', 'rowhouse', 'walkup', 'apartments', 'storefront'] as const;
  // (apartments: against the period blocks, as when the region's was drawn; sampled more, since the apartment variety pass shares the picks)
    const global = Object.fromEntries(kinds.map((k) => [k, mean(many(k, k === 'apartments' ? 150 : 60).filter((b) => k !== 'apartments' || styleKey(b) === 'period').map(tris))]));
  forceRegion(region);
  for (const kind of kinds) {
    const local = many(kind, kind === 'apartments' ? 150 : 60).filter((b) => mine.includes(styleKey(b) ?? ''));
    if (!local.length) continue;
    expect(mean(local.map(tris)), `${region} ${kind}`).toBeLessThan(global[kind] * 1.2);
  }
}

describe('the first regions, filled out', () => {
  afterEach(() => { forceRegion(null); });

  it('Nordic: timber cottages, two-storey villas with glazed verandas, Danish brick bungalows; picket fences, flagpoles, birches', () => {
    forceRegion('nordic');
    const houses = of('house', 'nordicHouse', 200);
    const danish = share(houses, (b) => b.blocks.some((k) => k.color === '#3f6f2f' && k.h === 1.5)), veranda = share(houses, (b) => b.blocks.some((k) => k.glass === '#9fc3d6'));
    expect(danish).toBeGreaterThan(0.12); expect(veranda).toBeGreaterThan(0.12); expect(1 - danish - veranda).toBeGreaterThan(0.35);
    expect(share(houses, (b) => b.blocks.some((k) => k.detail && k.h === 8))).toBeGreaterThan(0.15); // (flagpoles)
    expect(share(houses, (b) => b.blocks.some((k) => k.plain && k.color === '#f2efe8' && k.h === 1 && k.v < 0.5))).toBeGreaterThan(0.4); // (picket fences)
    const sp = new Set(houses.flatMap((b) => (b.trees ?? []).map((t) => t.sp)));
    expect(sp.has('birch') && sp.has('conifer')).toBe(true);
    // Terraces with a canopy over each door; walk-ups as lamellhus now and then (a low gable and stacked balconies); shops' fascias.
    for (const b of of('rowhouse', 'nordicRow')) expect(b.blocks.filter((k) => k.h === 0.15 && k.y0 === 2.4).length).toBe(standing(b).length);
    const walkups = of('walkup', 'nordicWalkup');
    expect(walkups.some((b) => standing(b).some((k) => k.roof === 'gable' && k.rise === 1.8))).toBe(true);
    expect(walkups.some((b) => standing(b).some((k) => k.roof === 'mansard'))).toBe(true);
    for (const b of of('storefront', 'nordicFront')) expect(b.blocks.some((k) => k.plain && k.h === 0.6 && (k.y0 === 3 || k.y0 === 3.3))).toBe(true);
  });

  it('Mediterranean: stone farmhouses with pergolas, cypresses at the gate; iron balconies, solar heaters, awnings over the shops', () => {
    forceRegion('mediterranean');
    const houses = of('house', 'medHouse', 200);
    const farm = houses.filter((b) => standing(b)[0].roof === 'gable');
    expect(farm.length / houses.length).toBeGreaterThan(0.2); expect(farm.length / houses.length).toBeLessThan(0.45);
    for (const b of farm) expect(b.blocks.some((k) => k.color === '#7a5a3a' && k.y0 === 2.6)).toBe(true); // (the pergola)
    expect(share(houses, (b) => (b.trees ?? []).filter((t) => t.sp === 'cypress').length === 2)).toBeGreaterThan(0.3);
    for (const b of of('rowhouse', 'medRow')) expect(b.blocks.filter((k) => k.detail && k.color === '#3a3d42').length).toBeGreaterThan(0);
    const walkups = of('walkup', 'medWalkup', 200);
    expect(share(walkups, (b) => b.blocks.some((k) => k.color === '#2a3a52'))).toBeGreaterThan(0.1); // (solar heaters)
    expect(share(walkups, (b) => b.blocks.filter((k) => k.detail && k.h === 0.9).length > 1)).toBeGreaterThan(0.3); // (balconies up the front)
    for (const b of of('storefront', 'medFront')) expect(b.blocks.filter((k) => k.plain && ((k.d === 1.4 && k.y0 === 2.7) || (k.h === 0.25 && k.y0 === 3))).length).toBeGreaterThan(0);
  });

  it('Western Europe: pavillons, Breton longères with a dormer, chalets in Switzerland; iron gates, café awnings, balconies of iron', () => {
    forceRegion('westernEurope');
    const houses = of('house', 'westernHouse', 240), main = (b: Building) => standing(b)[0];
    const longere = houses.filter((b) => main(b).roof === 'gable' && main(b).rise === 4), chalets = houses.filter((b) => main(b).ridge === 'v');
    expect(longere.length / houses.length).toBeGreaterThan(0.12); expect(chalets.length / houses.length).toBeGreaterThan(0.05);
    for (const b of longere) expect(b.blocks.some((k) => k.plain && k.roof === 'gable' && k.y0 === 3.4)).toBe(true); // (the dormer)
    for (const b of chalets) expect(b.blocks.some((k) => k.detail && k.color === '#c8333a')).toBe(true); // (geraniums along the balcony)
    expect(share(houses.filter((b) => main(b).roof === 'hip'), (b) => b.blocks.some((k) => k.plain && k.d === 0.08 && k.h === 1.4))).toBe(1); // (the portail)
    for (const b of of('storefront', 'westernFront')) expect(b.blocks.some((k) => k.plain && ((k.d === 1.4 && k.y0 === 2.7) || (k.h === 0.25 && k.y0 === 3)))).toBe(true);
    expect(share(of('walkup', 'westernWalkup', 200), (b) => b.blocks.some((k) => k.detail && k.color === '#2f3236'))).toBeGreaterThan(0.25);
    const sp = new Set(Array.from({ length: 200 }, (_, i) => speciesOf('westernEurope', (i % 10) / 10, ((i * 37) % 100) / 100)));
    expect([...sp].sort()).toEqual([0, 1, 2]);
  });

  it('the Low countries and Germany: Dutch brick houses gable to the street, Austrian chalets, hedges; fascias over the shops', () => {
    forceRegion('centralEurope');
    const houses = of('house', 'germanHouse', 240), main = (b: Building) => standing(b)[0];
    const dutch = houses.filter((b) => main(b).ridge === 'v' && main(b).rise === 4.6), chalets = houses.filter((b) => main(b).ridge === 'v' && main(b).rise === 2.4);
    expect(dutch.length / houses.length).toBeGreaterThan(0.15); expect(chalets.length / houses.length).toBeGreaterThan(0.05);
    for (const b of dutch) expect(b.trees?.[0].sp).toBe('birch');
    for (const b of of('storefront', 'dutchFront')) expect(b.blocks.some((k) => k.plain && k.h === 0.6 && (k.y0 === 3 || k.y0 === 3.3))).toBe(true);
    for (const b of of('rowhouse', 'dutchRow').filter((x) => Math.min(...standing(x).map((k) => k.v - k.d / 2)) > 1.4)) expect(b.blocks.some((k) => k.color === '#3f6f2f')).toBe(true);
    expect([...new Set(Array.from({ length: 200 }, (_, i) => speciesOf('centralEurope', (i % 10) / 10, ((i * 37) % 100) / 100)))].sort()).toEqual([0, 1, 2, 3]);
  });

  it('the British Isles: semis in brick or pebbledash, bungalows, whitewashed cottages; coloured front doors, painted shop fascias', () => {
    forceRegion('britishIsles');
    const houses = of('house', 'britishSemi', 240), main = (b: Building) => standing(b)[0];
    const cottages = houses.filter((b) => main(b).roof === 'gable'), bungalows = houses.filter((b) => main(b).roof === 'hip' && main(b).h === 3);
    expect(cottages.length / houses.length).toBeGreaterThan(0.08); expect(bungalows.length / houses.length).toBeGreaterThan(0.15);
    for (const b of cottages) expect(b.blocks.filter((k) => k.detail && k.h === 0.55)).toHaveLength(2); // (a stack on each gable end)
    for (const b of houses) expect(b.blocks.some((k) => k.plain && k.h === 2.1 && k.d === 0.1)).toBe(true); // (the front door)
    for (const b of of('rowhouse', 'britishRow')) expect(b.blocks.filter((k) => k.plain && k.h === 2.1 && k.d === 0.1)).toHaveLength(standing(b).length);
    for (const b of of('storefront', 'britishFront')) expect(b.blocks.some((k) => k.plain && k.h === 0.6 && (k.y0 === 3 || k.y0 === 3.3))).toBe(true);
  });

  it('Japan and Korea: siding houses, modern boxes, old houses of dark boards with a hedge and a pine; vending machines by the shops', () => {
    forceRegion('japanKorea');
    const houses = of('house', 'japanHouse', 240), main = (b: Building) => standing(b)[0];
    const boxes = houses.filter((b) => main(b).roof === 'flat'), old = houses.filter((b) => main(b).rise === 2.6);
    expect(boxes.length / houses.length).toBeGreaterThan(0.12); expect(old.length / houses.length).toBeGreaterThan(0.12);
    for (const b of old) expect(b.trees?.[0].sp).toBe('conifer');
    expect(share(of('storefront', 'japanFront', 200), (b) => b.blocks.some((k) => k.detail && k.h === 1.8))).toBeGreaterThan(0.5);
    for (const b of of('rowhouse', 'japanRow')) expect(b.blocks.filter((k) => k.h === 0.15 && k.y0 === 2.4).length).toBe(standing(b).length);
  });

  it('the US Northeast: colonials, Capes with dormers, Victorians with porches; brick rows, court apartments, a brick main street; never on Manhattan', () => {
    forceRegion('usNortheast');
    const houses = of('house', 'neHouse', 240), main = (b: Building) => standing(b)[0];
    const capes = houses.filter((b) => main(b).h === 3.2), victorians = houses.filter((b) => main(b).ridge === 'v'), colonials = houses.filter((b) => main(b).h === 6);
    for (const f of [capes, victorians, colonials]) expect(f.length / houses.length).toBeGreaterThan(0.15);
    for (const b of capes) expect(b.blocks.filter((k) => k.plain && k.y0 === 3.4 && k.roof === 'gable')).toHaveLength(2); // (the dormers)
    for (const b of victorians) expect(b.blocks.some((k) => k.plain && k.d === 2.4 && k.y0 === 2.8)).toBe(true); // (the porch)
    for (const b of houses) expect(b.blocks.some((k) => k.plain && k.color === '#f2efe8' && k.h === 1 && k.d === 0.08)).toBe(true); // (the picket fence)
    const courts = of('apartments', 'neCourt', 60);
    expect(courts.length).toBeGreaterThan(20);
    for (const b of courts) { expect(standing(b)).toHaveLength(3); expect(b.blocks.some((k) => k.tank !== undefined)).toBe(true); }
    for (const b of of('storefront', 'neFront')) expect(b.blocks.some((k) => k.plain && ((k.d === 1.4 && k.y0 === 2.7) || (k.h === 0.25 && k.y0 === 3)))).toBe(true);
    expect(of('rowhouse', 'neRow').length).toBeGreaterThan(10);
    expect([...new Set(Array.from({ length: 200 }, (_, i) => speciesOf('usNortheast', (i % 10) / 10, ((i * 37) % 100) / 100)))].sort()).toEqual([0, 1, 3]);
    // Manhattan keeps what it was designed with: the newer styles keep off it (world/manhattan.ts sets the guard).
    setStyleKeepOut(() => true);
    try { for (const kind of ['rowhouse', 'apartments', 'storefront'] as const) for (const b of many(kind, 60)) expect(['neRow', 'neCourt', 'neFront']).not.toContain(styleKey(b)); }
    finally { setStyleKeepOut(null); }
  });

  it('each costs about what its kind did: within a fifth up close', () => {
    withinAFifth('nordic', ['nordicHouse', 'nordicRow', 'nordicWalkup', 'nordicBlock', 'nordicFront']);
    withinAFifth('mediterranean', ['medHouse', 'whiteCube', 'medRow', 'medWalkup', 'medBlock', 'medFront']);
    withinAFifth('westernEurope', ['westernHouse', 'westernRow', 'westernWalkup', 'haussmann', 'westernFront']);
    withinAFifth('centralEurope', ['germanHouse', 'dutchRow', 'germanWalkup', 'germanBlock', 'dutchFront']);
    withinAFifth('britishIsles', ['britishSemi', 'britishRow', 'britishWalkup', 'mansionBlock', 'britishFront']);
    withinAFifth('japanKorea', ['japanHouse', 'japanRow', 'japanWalkup', 'apartmentSlab', 'japanFront']);
    withinAFifth('usNortheast', ['neHouse', 'neRow', 'neCourt', 'neFront']); // (the brownstones and walk-ups as they always were: Manhattan's)
  });
});
