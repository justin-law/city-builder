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
const species = (r: 'subSaharan' | 'easternEurope') => [...new Set(Array.from({ length: 200 }, (_, i) => speciesOf(r, (i % 10) / 10, ((i * 37) % 100) / 100)))].sort();
const AFRICA = ['africaHouse', 'africaRow', 'africaWalkup', 'africaBlock', 'africaFront'], EAST = ['easternHouse', 'easternRow', 'easternWalkup', 'panelBlock', 'easternFront'];

describe('Sub-Saharan Africa, and Central and Eastern Europe', () => {
  afterEach(() => { forceRegion(null); });

  it('Sub-Saharan Africa: block houses under low iron roofs behind a compound wall and gate; colonial bungalows with verandahs now and then', () => {
    forceRegion('subSaharan');
    const houses = many('house').filter((b) => styleKey(b) === 'africaHouse');
    expect(houses.length).toBeGreaterThan(50);
    for (const b of houses) {
      // (or now and then a duplex under a flat roof behind a parapet: the variety check)
      expect(['hip', 'gable', 'flat']).toContain(standing(b)[0].roof);
      expect(b.blocks.some((k) => k.plain && k.h === 2.2 && k.v < 0.5)).toBe(true); // (the compound wall)
    }
    const colonial = houses.filter((b) => b.blocks.some((k) => k.plain && k.d === 2.6 && (k.y0 ?? 0) === 2.8)).length / houses.length;
    expect(colonial).toBeGreaterThan(0.15); expect(colonial).toBeLessThan(0.45);
    expect(species('subSaharan')).toEqual([0, 2, 5, 7]);
  });

  it('Central and Eastern Europe: cube houses under pyramid roofs or steep gables, baroque old towns under tall tiled roofs, panel blocks', () => {
    forceRegion('easternEurope');
    const houses = many('house').filter((b) => styleKey(b) === 'easternHouse');
    expect(houses.length).toBeGreaterThan(50);
    const cubes = houses.filter((b) => { const k = standing(b)[0]; return k.roof === 'hip' && k.w === k.d; });
    expect(cubes.length / houses.length).toBeGreaterThan(0.3);
    for (const b of houses) expect(standing(b)[0].rise).toBeGreaterThanOrEqual(3.4);
    for (const b of many('rowhouse', 60).filter((x) => styleKey(x) === 'easternRow')) for (const k of standing(b)) expect(k).toMatchObject({ roof: 'gable', rise: 4, tiles: true });
    const panels = many('apartments', 40).filter((b) => styleKey(b) === 'panelBlock');
    expect(panels.length).toBeGreaterThan(10);
    // (slabs of five or nine storeys, and now and then a point tower of twelve to sixteen: the variety check)
    const storeys = new Set(panels.map((b) => Math.round(standing(b)[0].h / 2.8)));
    expect(storeys.has(5) && storeys.has(9)).toBe(true);
    for (const n of storeys) expect([5, 9, 12, 13, 14, 15, 16]).toContain(n);
    expect(species('easternEurope')).toEqual([0, 1, 3]);
  });

  it('each costs about what its kind did: within a fifth up close', () => {
    forceRegion(null);
    const kinds = ['house', 'rowhouse', 'walkup', 'apartments', 'storefront'] as const;
    // (apartments: against the period blocks, as when the region's was drawn; sampled more, since the apartment variety pass shares the picks)
    const global = Object.fromEntries(kinds.map((k) => [k, mean(many(k, k === 'apartments' ? 150 : 60).filter((b) => k !== 'apartments' || styleKey(b) === 'period').map(tris))]));
    for (const [region, mine] of [['subSaharan', AFRICA], ['easternEurope', EAST]] as const) {
      forceRegion(region);
      for (const kind of kinds) {
        const local = many(kind, kind === 'apartments' ? 150 : 60).filter((b) => mine.includes(styleKey(b) ?? ''));
        expect(local.length, `${region} ${kind}`).toBeGreaterThan(20);
        expect(mean(local.map(tris)), `${region} ${kind}`).toBeLessThan(global[kind] * 1.2);
      }
    }
  });
});
