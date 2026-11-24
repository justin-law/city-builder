import { afterEach, describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { buildingChunk, buildingParts } from '../src/render/buildingMesh';
import { speciesOf, tintOf } from '../src/render/trees';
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

describe('the pilot regions: Nordic and the Mediterranean', () => {
  afterEach(() => { forceRegion(null); });

  it('Nordic: painted timber houses under steep dark gables, terraces too; walk-ups and shopfronts under mansards; city blocks with mansards', () => {
    forceRegion('nordic');
    const houses = many('house').filter((b) => styleKey(b) === 'nordicHouse');
    expect(houses.length).toBeGreaterThan(60);
    // (a funkis box under a flat roof now and then: the variety check)
    const funkis = houses.filter((b) => standing(b)[0].roof === 'flat');
    expect(funkis.length / houses.length).toBeLessThan(0.35);
    for (const b of houses) { const main = standing(b)[0]; if (main.roof === 'flat') continue; expect(main.roof).toBe('gable'); expect(main.rise).toBeGreaterThan(3); }
    const rows = many('rowhouse').filter((b) => styleKey(b) === 'nordicRow');
    for (const b of rows) for (const k of standing(b)) expect(k.roof).toBe('gable');
    const walkups = many('walkup').filter((b) => styleKey(b) === 'nordicWalkup');
    expect(walkups.some((b) => standing(b).some((k) => k.roof === 'mansard'))).toBe(true);
    expect(walkups.every((b) => !b.blocks.some((k) => k.tank !== undefined || k.fireEscape))).toBe(true); // (no New York tanks or fire escapes)
    const blocks = many('apartments', 40).filter((b) => styleKey(b) === 'nordicBlock');
    expect(blocks.length).toBeGreaterThan(10);
    for (const b of blocks) expect(b.blocks.some((k) => k.roof === 'mansard')).toBe(true);
  });

  it('Mediterranean: stucco houses under clay tiles with shutters, whitewashed cubes now and then, tiled terraces, shuttered city blocks', () => {
    forceRegion('mediterranean');
    const houses = many('house');
    const tiled = houses.filter((b) => styleKey(b) === 'medHouse'), cubes = houses.filter((b) => styleKey(b) === 'whiteCube');
    expect(tiled.length).toBeGreaterThan(40);
    expect(cubes.length).toBeGreaterThan(10);
    for (const b of tiled) { const main = standing(b)[0]; expect(main.tiles).toBe(true); expect(['hip', 'gable']).toContain(main.roof); expect(main.shutters).toBeDefined(); } // (a farmhouse: a gable)
    for (const b of cubes) expect(standing(b).every((k) => k.roof === undefined && k.color === '#f6f4ee')).toBe(true);
    for (const b of many('rowhouse').filter((x) => styleKey(x) === 'medRow')) for (const k of standing(b)) expect(k).toMatchObject({ roof: 'gable', tiles: true });
    // (the city block, shuttered under tiles; or the concrete block with a balcony along every floor, the variety check)
    for (const b of many('apartments', 40).filter((x) => styleKey(x) === 'medBlock')) expect(b.blocks.some((k) => k.roof === 'hip' && k.tiles && k.shutters) || b.blocks.some((k) => k.detail && k.h === 0.1)).toBe(true);
  });

  it('a regional building costs about what its kind did: within a fifth up close', () => {
    for (const region of ['nordic', 'mediterranean']) {
      forceRegion(null);
      // (apartments: against the period blocks, as when the region's was drawn; sampled more, since the apartment variety pass shares the picks)
    const global = Object.fromEntries((['house', 'rowhouse', 'walkup', 'apartments', 'storefront'] as const).map((k) => [k, mean(many(k, k === 'apartments' ? 150 : 60).filter((b) => k !== 'apartments' || styleKey(b) === 'period').map(tris))]));
      forceRegion(region);
      for (const kind of ['house', 'rowhouse', 'walkup', 'apartments', 'storefront'] as const) {
        const local = many(kind, kind === 'apartments' ? 150 : 60).filter((b) => styleKey(b)?.startsWith(region === 'nordic' ? 'nordic' : 'med') || styleKey(b) === 'whiteCube');
        expect(mean(local.map(tris)), `${region} ${kind}`).toBeLessThan(global[kind] * 1.2);
      }
    }
  });

  it('tile courses and shutters only up close; a mansard near and far', () => {
    forceRegion('mediterranean');
    const b = many('house').find((x) => styleKey(x) === 'medHouse')!;
    const plain = { ...b, blocks: b.blocks.map((k) => ({ ...k, tiles: undefined, shutters: undefined })) };
    expect(tris(b) - tris(plain)).toBeGreaterThanOrEqual(16); // (four courses up each long slope)
    const far = (x: Building) => buildingParts([x]).values().next().value!.lod!(1).getAttribute('position').count / 3;
    expect(far(b)).toBe(far(plain)); // (neither from further off)
    forceRegion('nordic');
    const block = many('apartments', 40).find((x) => styleKey(x) === 'nordicBlock')!;
    expect(far(block)).toBeGreaterThan(0);
  });

  it("the wild trees: spruce, pine and birch in the north, umbrella pines, cypresses and olives round the Mediterranean, today's elsewhere", () => {
    const kinds = (r: Parameters<typeof speciesOf>[0]) => new Set(Array.from({ length: 200 }, (_, i) => speciesOf(r, (i % 10) / 10, ((i * 37) % 100) / 100)));
    expect([...kinds('nordic')].sort()).toEqual([0, 1, 3]);
    expect([...kinds('mediterranean')].sort()).toEqual([0, 4, 5, 6]);
    expect([...kinds('northAmerica')].sort()).toEqual([0, 1, 2]);
    // Crowns take the climate's colour: as they were in a temperate place, browner where it is dry, darker in the boreal north.
    const t = tintOf({ dryness: 0.1, warmth: 0.55 })!;
    expect(t.r).toBeCloseTo(1); expect(t.g).toBeCloseTo(1);
    expect(tintOf({ dryness: 0.9, warmth: 0.8 })!.r).toBeGreaterThan(1.2);
    expect(tintOf({ dryness: 0.1, warmth: 0.3 })!.g).toBeLessThan(1);
    expect(tintOf(null)).toBeNull();
  });
});
