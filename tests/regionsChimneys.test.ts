import { afterEach, describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { buildingChunk } from '../src/render/buildingMesh';
import { CHIMNEY_LOOKS, chimneyBoxes, chimneyRegion } from '../src/render/chimneys';
import { planBuilding, type Building } from '../src/world/buildings';
import { forceRegion, REGIONS, styleKey, type RegionKey } from '../src/world/regions';
import { World } from '../src/world/world';

/** Chimneys by region: many in the north of Europe and the US Northeast, few in the Mediterranean and Oceania, rare or none in hot places and East Asia. */
function houses(region: RegionKey | null, n = 160): Building[] {
  forceRegion(region);
  const w = new World();
  w.addRoad(straight({ x: -4800, y: 0 }, { x: -3000, y: 0 }), 'street', 0);
  w.commit();
  const seg = [...w.net.segs.values()][0];
  return Array.from({ length: n }, (_, k) => planBuilding(w.net, 'house', seg, 0.5, 1, k + 1));
}
const stacks = (b: Building) => chimneyBoxes(b).filter((c) => c.w > 0.5 && c.h > 1).length + b.blocks.filter((k) => k.plain && k.w === 0.9 && k.d === 1.8).length;
const withChimney = (a: Building[]) => a.filter((b) => stacks(b) > 0 || chimneyBoxes(b).length > 0).length / a.length;
const tris = (b: Building) => buildingChunk(b).P.length / 9;
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;

describe('chimneys by region', () => {
  afterEach(() => { forceRegion(null); });

  it('has a look for every region', () => {
    for (const r of REGIONS) expect(CHIMNEY_LOOKS[r.key], r.key).toBeDefined();
  });

  it('puts chimneys on most houses in the north, few round the Mediterranean, almost none in hot places and East Asia', () => {
    for (const r of ['britishIsles', 'usNortheast', 'nordic', 'centralEurope', 'westernEurope', 'easternEurope'] as const) expect(withChimney(houses(r)), r).toBeGreaterThan(0.6);
    for (const r of ['mediterranean', 'oceania'] as const) { const s = withChimney(houses(r)); expect(s, r).toBeGreaterThan(0.1); expect(s, r).toBeLessThan(0.5); }
    for (const r of ['sunBelt', 'latinAmerica', 'mena', 'southAsia', 'china', 'japanKorea', 'southeastAsia', 'subSaharan'] as const) expect(withChimney(houses(r)), r).toBeLessThan(0.2);
    for (const r of ['mena', 'southAsia', 'southeastAsia'] as const) expect(withChimney(houses(r)), r).toBe(0);
  });

  it('gives Japanese houses at most a thin flue, never a brick stack', () => {
    const japan = houses('japanKorea').filter((b) => styleKey(b) === 'japanHouse');
    expect(japan.length).toBeGreaterThan(20);
    for (const b of japan) for (const c of chimneyBoxes(b)) expect(c.w).toBeLessThan(0.5);
  });

  it('builds stacks at both gable ends on many British houses, and never a second stack on a semi that drew its own', () => {
    const uk = houses('britishIsles', 240);
    expect(uk.filter((b) => stacks(b) >= 2).length).toBeGreaterThan(10);
    for (const b of uk.filter((x) => styleKey(x) === 'britishSemi')) {
      if (b.blocks.some((k) => k.plain && k.w === 0.9 && k.d === 1.8)) expect(chimneyBoxes(b)).toEqual([]);
    }
  });

  it('takes a house of a regional style by its style, wherever it stands', () => {
    const uk = houses('britishIsles').find((b) => styleKey(b) === 'britishSemi')!;
    forceRegion('mena');
    expect(chimneyRegion(uk)).toBe('britishIsles');
  });

  it('keeps houses within a fifth of their triangles before chimneys went by region (about 200 up close)', () => {
    for (const r of ['britishIsles', 'nordic', 'westernEurope', 'easternEurope', 'usNortheast'] as const) expect(mean(houses(r, 80).map(tris)), r).toBeLessThan(240);
  });
});
