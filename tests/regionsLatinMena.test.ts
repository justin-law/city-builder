import { afterEach, describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { buildingChunk } from '../src/render/buildingMesh';
import { speciesOf } from '../src/render/trees';
import { planBuilding, type Building, type BuildingKind } from '../src/world/buildings';
import { forceRegion, styleKey } from '../src/world/regions';
import { World } from '../src/world/world';

/** A street out past the inner ring (the outskirts: 70% of what is built there in the region's own styles). */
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
const tanks = (b: Building) => b.blocks.filter((k) => k.tank !== undefined);
const species = (r: 'latinAmerica' | 'mena') => [...new Set(Array.from({ length: 200 }, (_, i) => speciesOf(r, (i % 10) / 10, ((i * 37) % 100) / 100)))].sort();

describe('Latin America, and the Middle East and North Africa', () => {
  afterEach(() => { forceRegion(null); });

  it('Latin America: painted block houses to the street, flat roofs, a water tank on most, a storey going up with its rebar now and then', () => {
    forceRegion('latinAmerica');
    const houses = many('house').filter((b) => styleKey(b) === 'latinHouse');
    expect(houses.length).toBeGreaterThan(50);
    for (const b of houses) {
      const k = standing(b)[0];
      expect(k.roof).toBe('flat');
      expect(k.v - k.d / 2).toBeLessThan(0.5); // (built to the street)
      expect(tanks(b).length).toBeLessThanOrEqual(1);
    }
    const share = (f: (b: Building) => boolean) => houses.filter(f).length / houses.length;
    expect(share((b) => tanks(b).length > 0)).toBeGreaterThan(0.7);
    expect(share((b) => b.blocks.some((k) => (k.y0 ?? 0) > 2 && (k.color === '#9c9a94' || k.color === '#b0603f')))).toBeGreaterThan(0.25);
    expect(share((b) => b.blocks.some((k) => k.detail && k.w === 0.1 && k.h === 1.1))).toBeGreaterThan(0.1);
    // Terraces, walk-ups and shops: every roof flat, a tank here and there.
    for (const kind of ['rowhouse', 'walkup', 'storefront'] as const) {
      const built = many(kind, 60).filter((b) => styleKey(b)?.startsWith('latin'));
      expect(built.length, kind).toBeGreaterThan(20);
      for (const b of built) for (const k of standing(b)) expect(k.roof ?? 'flat').toBe('flat');
      expect(built.some((b) => tanks(b).length), kind).toBe(true);
    }
    const flats = many('apartments', 40).filter((b) => styleKey(b) === 'latinBlock');
    expect(flats.length).toBeGreaterThan(10);
    for (const b of flats) { expect(tanks(b).length).toBeGreaterThanOrEqual(2); expect(Math.max(...b.blocks.filter((k) => !k.plain).map((k) => (k.y0 ?? 0) + k.h))).toBeGreaterThanOrEqual(18); } // (in four forms: the variety check)
    expect(species('latinAmerica')).toEqual([0, 2, 7]);
  });

  it('the Middle East and North Africa: courtyard houses walled to the street, sand render, flat roofs with tanks, palms', () => {
    forceRegion('mena');
    const houses = many('house').filter((b) => styleKey(b) === 'courtyardHouse');
    expect(houses.length).toBeGreaterThan(50);
    // (courtyard houses, and since the variety check villas: a cube behind a wall and a gate, its upper floor back over a roof terrace)
    const villa = (b: Building) => b.blocks.some((k) => k.plain && k.y0 === 3.6 && k.h === 0.9);
    expect(houses.filter(villa).length / houses.length).toBeGreaterThan(0.25);
    expect(houses.filter(villa).length / houses.length).toBeLessThan(0.65);
    for (const b of houses) {
      for (const k of standing(b)) expect(k.roof).toBe('flat');
      if (villa(b)) { expect(b.blocks.some((k) => k.plain && k.h === 2.6 && k.v < 0.5)).toBe(true); continue; }
      expect(b.blocks.some((k) => k.plain && k.h === 2.8 && k.v < 0.5 && k.w > b.w - 1)).toBe(true); // (the wall to the street)
      expect(standing(b).every((k) => k.v - k.d / 2 > 5)).toBe(true); // (rooms behind a court)
    }
    expect(houses.some((b) => b.trees?.some((t) => t.palm))).toBe(true);
    for (const b of many('rowhouse', 60).filter((x) => styleKey(x) === 'menaRow')) for (const k of standing(b)) expect(k.roof ?? 'flat').toBe('flat');
    expect(many('apartments', 40).filter((b) => styleKey(b) === 'menaBlock').length).toBeGreaterThan(10);
    expect(species('mena')).toEqual([0, 4, 6, 7]);
  });

  it('each costs about what its kind did: within a fifth up close', () => {
    forceRegion(null);
    const kinds = ['house', 'rowhouse', 'walkup', 'apartments', 'storefront'] as const;
    // (apartments: against the period blocks, as when the region's was drawn; sampled more, since the apartment variety pass shares the picks)
    const global = Object.fromEntries(kinds.map((k) => [k, mean(many(k, k === 'apartments' ? 150 : 60).filter((b) => k !== 'apartments' || styleKey(b) === 'period').map(tris))]));
    for (const region of ['latinAmerica', 'mena'] as const) {
      forceRegion(region);
      const mine = region === 'mena' ? ['courtyardHouse', 'menaRow', 'menaWalkup', 'menaBlock', 'menaFront'] : ['latinHouse', 'latinRow', 'latinWalkup', 'latinBlock', 'latinFront'];
      for (const kind of kinds) {
        const local = many(kind, kind === 'apartments' ? 150 : 60).filter((b) => mine.includes(styleKey(b) ?? ''));
        expect(local.length, `${region} ${kind}`).toBeGreaterThan(20);
        expect(mean(local.map(tris)), `${region} ${kind}`).toBeLessThan(global[kind] * 1.2);
      }
    }
  });
});
