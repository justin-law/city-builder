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
    // (pavillons under hips; longères and chalets under gables: see regionsEarly.test.ts)
    expect(houses.filter((b) => standing(b)[0].roof === 'hip').length / houses.length).toBeGreaterThan(0.5);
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
    expect([...new Set(Array.from({ length: 200 }, (_, i) => speciesOf('centralEurope', (i % 10) / 10, ((i * 37) % 100) / 100)))].sort()).toEqual([0, 1, 2, 3]);
  });

  it('each costs about what its kind did: within a fifth up close', () => {
    forceRegion(null);
    const kinds = ['house', 'rowhouse', 'walkup', 'apartments', 'storefront'] as const;
    // (apartments: against the period blocks, as when the region's was drawn; sampled more, since the apartment variety pass shares the picks)
    const global = Object.fromEntries(kinds.map((k) => [k, mean(many(k, k === 'apartments' ? 150 : 60).filter((b) => k !== 'apartments' || styleKey(b) === 'period').map(tris))]));
    for (const [region, mine] of [['westernEurope', ['westernHouse', 'westernRow', 'westernWalkup', 'haussmann', 'westernFront']], ['centralEurope', ['germanHouse', 'dutchRow', 'germanWalkup', 'germanBlock', 'dutchFront']]] as const) {
      forceRegion(region);
      for (const kind of kinds) {
        const local = many(kind, kind === 'apartments' ? 150 : 60).filter((b) => (mine as readonly string[]).includes(styleKey(b) ?? ''));
        expect(local.length, `${region} ${kind}`).toBeGreaterThan(20);
        expect(mean(local.map(tris)), `${region} ${kind}`).toBeLessThan(global[kind] * 1.2);
      }
    }
  });
});

describe('the British Isles, and Japan and Korea', () => {
  afterEach(() => { forceRegion(null); });

  it('the British Isles: brick semis with bays and chimneys, terraces with bays, chimney pots and low front walls, mansion blocks', () => {
    forceRegion('britishIsles');
    const semis = many('house').filter((b) => styleKey(b) === 'britishSemi');
    expect(semis.length).toBeGreaterThan(60);
    for (const b of semis) { expect(['hip', 'gable']).toContain(standing(b)[0].roof); expect(b.blocks.some((k) => k.detail && k.h === 0.55)).toBe(true); } // (a cottage: a gable)
    const rows = many('rowhouse').filter((b) => styleKey(b) === 'britishRow');
    for (const b of rows) {
      const houses = standing(b);
      expect(b.blocks.filter((k) => k.detail && k.h === 0.55).length).toBe(houses.filter((k) => k.roof === 'gable').length); // (a stack and its pots to each)
      expect(b.blocks.filter((k) => k.plain && k.h === 3 && k.color === '#efe9dc')).toHaveLength(houses.length); // (a bay to each)
    }
    for (const b of many('apartments', 40).filter((x) => styleKey(x) === 'mansionBlock')) expect(b.blocks.some((k) => k.roof === 'hip')).toBe(true);
    expect([...new Set(Array.from({ length: 200 }, (_, i) => speciesOf('britishIsles', (i % 10) / 10, ((i * 37) % 100) / 100)))].sort()).toEqual([0, 1, 2]);
  });

  it('Japan and Korea: small houses close to the street under low tiled hips, walk-ups with corridor balconies, slab towers, pencil shops', () => {
    forceRegion('japanKorea');
    const houses = many('house').filter((b) => styleKey(b) === 'japanHouse');
    expect(houses.length).toBeGreaterThan(60);
    for (const b of houses) { const k = standing(b)[0]; if (k.roof !== 'flat') expect(k).toMatchObject({ roof: 'hip', tiles: true }); expect(k.v - k.d / 2).toBeLessThan(3); } // (a modern box: flat)
    for (const b of many('walkup').filter((x) => styleKey(x) === 'japanWalkup')) {
      const tall = standing(b).filter((k) => k.h >= 6.4);
      if (tall.length) expect(b.blocks.some((k) => k.detail && k.h === 0.09)).toBe(true);
    }
    const slabs = many('apartments', 40).filter((b) => styleKey(b) === 'apartmentSlab');
    expect(slabs.length).toBeGreaterThan(10);
    for (const b of slabs) expect(Math.max(...b.blocks.filter((k) => !k.plain).map((k) => (k.y0 ?? 0) + k.h))).toBeGreaterThanOrEqual(18); // (ten floors and up; a stepped mansion from six)
    const shops = many('storefront').filter((b) => styleKey(b) === 'japanFront');
    for (const b of shops) for (const k of standing(b)) expect(k.h).toBeGreaterThanOrEqual(6.4);
    expect([...new Set(Array.from({ length: 200 }, (_, i) => speciesOf('japanKorea', (i % 10) / 10, ((i * 37) % 100) / 100)))].sort()).toEqual([0, 1, 5]);
  });

  it('each costs about what its kind did: within a fifth up close', () => {
    forceRegion(null);
    const kinds = ['house', 'rowhouse', 'walkup', 'apartments', 'storefront'] as const;
    const global = Object.fromEntries(kinds.map((k) => [k, mean(many(k, k === 'apartments' ? 150 : 60).filter((b) => k !== 'apartments' || styleKey(b) === 'period').map(tris))]));
    for (const [region, mine] of [['britishIsles', ['britishSemi', 'britishRow', 'britishWalkup', 'mansionBlock', 'britishFront']], ['japanKorea', ['japanHouse', 'japanRow', 'japanWalkup', 'apartmentSlab', 'japanFront']]] as const) {
      forceRegion(region);
      for (const kind of kinds) {
        const local = many(kind, kind === 'apartments' ? 150 : 60).filter((b) => (mine as readonly string[]).includes(styleKey(b) ?? ''));
        expect(local.length, `${region} ${kind}`).toBeGreaterThan(20);
        expect(mean(local.map(tris)), `${region} ${kind}`).toBeLessThan(global[kind] * 1.2);
      }
    }
  });
});
