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
const species = (r: 'southAsia' | 'china') => [...new Set(Array.from({ length: 200 }, (_, i) => speciesOf(r, (i % 10) / 10, ((i * 37) % 100) / 100)))].sort();

describe('South Asia, and China', () => {
  afterEach(() => { forceRegion(null); });

  it('South Asia: painted houses of two or three storeys behind a low wall, balconies, a stair cabin and a tank on the flat roof', () => {
    forceRegion('southAsia');
    const houses = many('house').filter((b) => styleKey(b) === 'southAsiaHouse');
    expect(houses.length).toBeGreaterThan(50);
    for (const b of houses) {
      const k = standing(b)[0], upper = b.blocks.find((x) => !x.plain && x.y0 === 3.1), top = upper ? 3.1 + upper.h : k.h;
      expect(k.roof).toBe('flat');
      expect([2, 3]).toContain(Math.round(top / 3.1));
      // (a balcony at each upper floor; or the upper floors reach out over the front instead, the variety check)
      if (upper) expect(upper.v - upper.d / 2).toBeLessThan(k.v - k.d / 2);
      else expect(b.blocks.filter((x) => x.detail && x.h === 0.9)).toHaveLength(Math.round(k.h / 3.1) - 1);
      expect(b.blocks.some((x) => x.plain && x.w === 3 && x.h === 2.4)).toBe(true); // (the stair's cabin)
    }
    expect(houses.filter((b) => b.blocks.some((x) => x.tank !== undefined)).length / houses.length).toBeGreaterThan(0.75);
    expect(many('apartments', 40).filter((b) => styleKey(b) === 'southAsiaBlock').length).toBeGreaterThan(10);
    expect(species('southAsia')).toEqual([0, 2, 7]);
  });

  it('China: white-tiled houses with blue glass behind a wall and a red gate, grey-brick lanes under tiled gables, point towers on a podium', () => {
    forceRegion('china');
    const houses = many('house').filter((b) => styleKey(b) === 'chinaHouse');
    expect(houses.length).toBeGreaterThan(50);
    for (const b of houses) { const k = standing(b)[0]; expect(k.glass).toBe('#4f86c6'); if (k.roof !== 'flat') expect(k).toMatchObject({ roof: 'hip', tiles: true }); } // (a third under a hip of tiles)
    expect(houses.filter((b) => standing(b)[0].roof === 'hip').length / houses.length).toBeGreaterThan(0.15);
    expect(houses.some((b) => b.blocks.some((k) => k.roof === 'hip' && k.tiles))).toBe(true); // (a pavilion on the roof, now and then)
    for (const b of many('rowhouse', 60).filter((x) => styleKey(x) === 'chinaRow')) for (const k of standing(b)) expect(k).toMatchObject({ roof: 'gable', tiles: true });
    const towers = many('apartments', 40).filter((b) => styleKey(b) === 'chinaTowers');
    expect(towers.length).toBeGreaterThan(10);
    for (const b of towers) expect(Math.max(...standing(b).map((k) => k.h))).toBeGreaterThanOrEqual(45);
    const shops = many('storefront', 60).filter((b) => styleKey(b) === 'chinaFront');
    expect(shops.some((b) => b.blocks.some((k) => k.plain && k.w === 0.25 && k.d === 0.7))).toBe(true); // (sign blades)
    expect(species('china')).toEqual([0, 1, 2]);
  });

  it('each costs about what its kind did: within a fifth up close', () => {
    forceRegion(null);
    const kinds = ['house', 'rowhouse', 'walkup', 'apartments', 'storefront'] as const;
    // (apartments: against the period blocks, as when the region's was drawn; sampled more, since the apartment variety pass shares the picks)
    const global = Object.fromEntries(kinds.map((k) => [k, mean(many(k, k === 'apartments' ? 150 : 60).filter((b) => k !== 'apartments' || styleKey(b) === 'period').map(tris))]));
    for (const region of ['southAsia', 'china'] as const) {
      forceRegion(region);
      for (const kind of kinds) {
        const local = many(kind, kind === 'apartments' ? 150 : 60).filter((b) => styleKey(b)?.startsWith(region));
        expect(local.length, `${region} ${kind}`).toBeGreaterThan(20);
        expect(mean(local.map(tris)), `${region} ${kind}`).toBeLessThan(global[kind] * 1.2);
      }
    }
  });
});
