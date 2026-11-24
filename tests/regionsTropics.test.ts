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
const raised = (b: Building) => b.blocks.filter((k) => !k.plain && (k.y0 ?? 0) > 1);
const posts = (b: Building) => b.blocks.filter((k) => k.plain && k.w === 0.35 && k.d === 0.35);
const species = (r: 'southeastAsia' | 'oceania') => [...new Set(Array.from({ length: 200 }, (_, i) => speciesOf(r, (i % 10) / 10, ((i * 37) % 100) / 100)))].sort();
const SEA = ['stiltHouse', 'linkHouse', 'shophouse', 'tubeHouse', 'seaBlock', 'seaShopFlats', 'seaCondo', 'seaCorridor', 'seaFront'], OZ = ['queenslander', 'redBungalow', 'ozRow', 'ozWalkup', 'ozBlock', 'ozFront'];

describe('Southeast Asia, and Oceania', () => {
  afterEach(() => { forceRegion(null); });

  it('Southeast Asia: link houses in rows, and out in the villages houses raised on posts under steep gables, palms; shophouses under clay tiles; tube houses each its own height', () => {
    forceRegion('southeastAsia');
    const all = many('house'), houses = all.filter((b) => styleKey(b) === 'stiltHouse'), links = all.filter((b) => styleKey(b) === 'linkHouse');
    expect(links.length).toBeGreaterThan(houses.length); expect(houses.length).toBeGreaterThan(15);
    for (const b of links) expect(standing(b)[0]).toMatchObject({ roof: 'gable', tiles: true, h: 6.4 });
    for (const b of houses) {
      expect(raised(b)[0]).toMatchObject({ roof: 'gable', y0: 2.4 });
      expect(posts(b)).toHaveLength(4);
      expect(b.trees?.some((t) => t.palm)).toBe(true);
    }
    for (const b of many('rowhouse', 60).filter((x) => styleKey(x) === 'shophouse')) for (const k of standing(b)) expect(k).toMatchObject({ roof: 'gable', tiles: true });
    const tubes = many('walkup', 60).filter((b) => styleKey(b) === 'tubeHouse');
    expect(tubes.length).toBeGreaterThan(20);
    for (const b of tubes) for (const k of standing(b)) expect(k.roof).toBe('flat');
    expect(species('southeastAsia')).toEqual([0, 2, 7]);
  });

  it('Oceania: Queenslanders on stumps with a verandah, red-brick bungalows under terracotta, walk-ups of red brick', () => {
    forceRegion('oceania');
    const houses = many('house');
    const qs = houses.filter((b) => styleKey(b) === 'queenslander'), bungalows = houses.filter((b) => styleKey(b) === 'redBungalow');
    expect(qs.length).toBeGreaterThan(25); expect(bungalows.length).toBeGreaterThan(25);
    for (const b of qs) { expect(raised(b)[0]).toMatchObject({ roof: 'hip', y0: 1.8 }); expect(posts(b)).toHaveLength(4); }
    for (const b of bungalows) expect(standing(b)[0]).toMatchObject({ roof: 'hip', tiles: true, h: 3.2 });
    expect(many('apartments', 40).filter((b) => styleKey(b) === 'ozBlock').every((b) => !b.blocks.some((k) => k.tank !== undefined))).toBe(true);
    expect(species('oceania')).toEqual([0, 1, 2, 7]);
  });

  it('each costs about what its kind did: within a fifth up close', () => {
    forceRegion(null);
    const kinds = ['house', 'rowhouse', 'walkup', 'apartments', 'storefront'] as const;
    // (apartments: against the period blocks, as when the region's was drawn; sampled more, since the apartment variety pass shares the picks)
    const global = Object.fromEntries(kinds.map((k) => [k, mean(many(k, k === 'apartments' ? 150 : 60).filter((b) => k !== 'apartments' || styleKey(b) === 'period').map(tris))]));
    for (const [region, mine] of [['southeastAsia', SEA], ['oceania', OZ]] as const) {
      forceRegion(region);
      for (const kind of kinds) {
        const local = many(kind, kind === 'apartments' ? 150 : 60).filter((b) => mine.includes(styleKey(b) ?? ''));
        expect(local.length, `${region} ${kind}`).toBeGreaterThan(20);
        expect(mean(local.map(tris)), `${region} ${kind}`).toBeLessThan(global[kind] * 1.2);
      }
    }
  });
});
