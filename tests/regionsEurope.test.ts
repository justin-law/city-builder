import { afterEach, describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { buildingChunk, buildingParts } from '../src/render/buildingMesh';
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
const far = (b: Building) => buildingParts([b]).values().next().value!.lod!(1).getAttribute('position').count / 3;

describe('Europe: Western Europe, and the Low countries with Germany', () => {
  afterEach(() => { forceRegion(null); });

  it('Western Europe: pavillons under slate or tile hips with shutters, Haussmann blocks with slate mansards and long balconies', () => {
    forceRegion('westernEurope');
    const houses = many('house').filter((b) => styleKey(b) === 'westernHouse');
    expect(houses.length).toBeGreaterThan(60);
    for (const b of houses) expect(standing(b)[0]).toMatchObject({ roof: 'hip' });
    for (const b of houses) expect(standing(b)[0].shutters).toBeDefined();
    const blocks = many('apartments', 40).filter((b) => styleKey(b) === 'haussmann');
    expect(blocks.length).toBeGreaterThan(10);
    for (const b of blocks) {
      expect(b.blocks.some((k) => k.roof === 'mansard')).toBe(true);
      expect(b.blocks.filter((k) => k.detail && k.h < 0.1 && k.w > 10)).toHaveLength(2); // (the second floor's and the top's)
    }
    for (const b of many('walkup').filter((x) => styleKey(x) === 'westernWalkup')) expect(standing(b).every((k) => k.roof !== 'flat' || k.h < 6)).toBe(true);
  });

  it('the Low countries and Germany: steep red-tiled houses, half-timbered now and then; brick terraces with stepped gables to the street', () => {
    forceRegion('centralEurope');
    const houses = many('house').filter((b) => styleKey(b) === 'germanHouse');
    expect(houses.length).toBeGreaterThan(60);
    for (const b of houses) expect(standing(b)[0]).toMatchObject({ roof: 'gable', tiles: true });
    expect(houses.some((b) => standing(b)[0].timber)).toBe(true);
    expect(houses.some((b) => !standing(b)[0].timber)).toBe(true);
    const rows = many('rowhouse').filter((b) => styleKey(b) === 'dutchRow');
    for (const b of rows) for (const k of standing(b)) expect(k).toMatchObject({ roof: 'gable', ridge: 'v', stepped: true });
    // A stepped gable is drawn up close and is a plain roof from further off; half-timbering only up close.
    const row = rows[0], plain = { ...row, blocks: row.blocks.map((k) => ({ ...k, stepped: undefined })) };
    expect(tris(row)).toBeGreaterThan(tris(plain));
    expect(far(row)).toBe(far(plain));
    const timbered = houses.find((b) => standing(b)[0].timber)!, bare = { ...timbered, blocks: timbered.blocks.map((k) => ({ ...k, timber: undefined })) };
    expect(tris(timbered)).toBeGreaterThan(tris(bare));
    expect(far(timbered)).toBe(far(bare));
    expect([...new Set(Array.from({ length: 200 }, (_, i) => speciesOf('centralEurope', (i % 10) / 10, ((i * 37) % 100) / 100)))].sort()).toEqual([0, 1, 2]);
  });

  it('each costs about what its kind did: within a fifth up close', () => {
    forceRegion(null);
    const kinds = ['house', 'rowhouse', 'walkup', 'apartments', 'storefront'] as const;
    const global = Object.fromEntries(kinds.map((k) => [k, mean(many(k, 60).map(tris))]));
    for (const [region, mine] of [['westernEurope', ['westernHouse', 'westernRow', 'westernWalkup', 'haussmann', 'westernFront']], ['centralEurope', ['germanHouse', 'dutchRow', 'germanWalkup', 'germanBlock', 'dutchFront']]] as const) {
      forceRegion(region);
      for (const kind of kinds) {
        const local = many(kind, 60).filter((b) => (mine as readonly string[]).includes(styleKey(b) ?? ''));
        expect(local.length, `${region} ${kind}`).toBeGreaterThan(20);
        expect(mean(local.map(tris)), `${region} ${kind}`).toBeLessThan(global[kind] * 1.2);
      }
    }
  });
});
