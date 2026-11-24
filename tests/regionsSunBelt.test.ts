import { afterEach, describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { buildingChunk } from '../src/render/buildingMesh';
import { speciesOf } from '../src/render/trees';
import { planBuilding, type Building, type BuildingKind } from '../src/world/buildings';
import { MAPS, setMap } from '../src/world/maps';
import { forceRegion, pickStyle, regionIdOf, styleById, styleKey } from '../src/world/regions';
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
const pools = (b: Building) => b.blocks.filter((k) => k.color === '#3fb8ea' && k.h === 0.08);

describe('the US Sun Belt', () => {
  afterEach(() => { forceRegion(null); setMap('region'); });

  it('ranch houses: one storey of stucco under a low tiled hip, a block-walled back yard with a pool more often than not, palms', () => {
    forceRegion('sunBelt');
    const ranches = many('house').filter((b) => styleKey(b) === 'ranch');
    expect(ranches.length).toBeGreaterThan(40);
    for (const b of ranches) {
      const k = standing(b)[0];
      expect(k).toMatchObject({ roof: 'hip', tiles: true, h: 3.4 });
      expect(b.trees?.some((t) => t.palm)).toBe(true);
    }
    const withPools = ranches.filter((b) => pools(b).length).length / ranches.length;
    expect(withPools).toBeGreaterThan(0.35); expect(withPools).toBeLessThan(0.75);
  });

  it('Pueblo revival only in the Southwest: flat-roofed adobe with its vigas, a walled court; Florida and Texas build ranches', () => {
    forceRegion('sunBelt'); // (no state known: both)
    const pueblos = many('house').filter((b) => styleKey(b) === 'pueblo');
    expect(pueblos.length).toBeGreaterThan(15);
    for (const b of pueblos) {
      expect(standing(b).every((k) => k.roof === 'flat')).toBe(true);
      expect(b.blocks.filter((k) => k.detail && k.w === 0.24).length).toBeGreaterThanOrEqual(3);
    }
    forceRegion(null);
    const { w, seg } = outskirts();
    for (const [division, any] of [['US-NM', true], ['US-FL', false], ['US-TX', false]] as const) {
      setMap({ ...MAPS.region, region: { id: regionIdOf('sunBelt'), country: 'US', division, from: 'survey' } });
      const keys = Array.from({ length: 150 }, (_, k) => styleById(pickStyle(planBuilding(w.net, 'house', seg, 0.5, 1, k + 1), 'house', k * 7 + 3))?.key);
      expect(keys.includes('pueblo'), division).toBe(any);
      expect(keys.includes('ranch'), division).toBe(true);
    }
  });

  it('garden apartments of three or four storeys round a pool; strip malls in stucco under tiled pent roofs, palms down the lot', () => {
    forceRegion('sunBelt');
    const courts = many('apartments', 40).filter((b) => styleKey(b) === 'gardenCourt');
    expect(courts.length).toBeGreaterThan(10);
    for (const b of courts) {
      expect(pools(b)).toHaveLength(1);
      expect([3, 4]).toContain(Math.round(Math.max(...standing(b).map((k) => k.h)) / 3.2)); // (the rest of a deep lot built on lower: lotfill.ts)
      for (const k of standing(b)) if (k.roof === 'hip' || k.roof === 'gable') expect(k.tiles).toBe(true);
    }
    const strips = many('strip', 30).filter((b) => styleKey(b) === 'sunStrip');
    expect(strips.length).toBeGreaterThan(8);
    for (const b of strips) {
      expect(b.blocks.some((k) => k.roof === 'hip' && k.plain && k.d === 2)).toBe(true);
      expect(b.trees!.length).toBeGreaterThan(4);
      expect(b.trees!.every((t) => t.palm)).toBe(true);
    }
    // Strip malls elsewhere are as they were, with a style of their own now (the global one).
    forceRegion('nordic');
    expect(new Set(many('strip', 20).map(styleKey))).toEqual(new Set(['stripMall']));
    expect([...new Set(Array.from({ length: 200 }, (_, i) => speciesOf('sunBelt', (i % 10) / 10, ((i * 37) % 100) / 100)))].sort()).toEqual([0, 1, 7]);
  });

  it('each costs about what its kind did: within a fifth up close', () => {
    forceRegion(null);
    const kinds = ['house', 'rowhouse', 'walkup', 'apartments', 'storefront', 'strip'] as const;
    // (apartments: against the period blocks, as when the region's was drawn; sampled more, since the apartment variety pass shares the picks)
    const global = Object.fromEntries(kinds.map((k) => [k, mean(many(k, k === 'apartments' ? 150 : 60).filter((b) => k !== 'apartments' || styleKey(b) === 'period').map(tris))]));
    const mine = ['ranch', 'pueblo', 'sunRow', 'sunWalkup', 'gardenCourt', 'sunFront', 'sunStrip'];
    forceRegion('sunBelt');
    for (const kind of kinds) {
      const local = many(kind, kind === 'apartments' ? 150 : 60).filter((b) => mine.includes(styleKey(b) ?? ''));
      expect(local.length, kind).toBeGreaterThan(20);
      expect(mean(local.map(tris)), kind).toBeLessThan(global[kind] * 1.2);
    }
  });
});
