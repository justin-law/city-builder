import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { planBuilding, type Building } from '../src/world/buildings';
import { buildingChunk } from '../src/render/buildingMesh';
import { World } from '../src/world/world';
import { forceRegion } from '../src/world/regions';

function street() {
  const w = new World();
  w.addRoad(straight({ x: -1500, y: 0 }, { x: -1200, y: 0 }), 'street', 0);
  w.commit();
  return { w, seg: [...w.net.segs.values()][0] };
}
const tris = (b: Building) => buildingChunk(b).P.length / 9;

describe('Northeast pieces, in the US Northeast and Midwest cores', () => {
  beforeAll(() => { forceRegion('usNortheast'); });
  afterAll(() => { forceRegion(null); });

  it('flat-roofed terraces are often brownstones: a raised base, a stoop and a cornice to every house', () => {
    const { w, seg } = street();
    let brown = 0;
    for (let seed = 1; seed < 60; seed++) {
      const b = planBuilding(w.net, 'rowhouse', seg, 0.5, 1, seed);
      const houses = b.blocks.filter((k) => k.h >= 2.5 && (k.y0 ?? 0) === 0);
      const stoops = b.blocks.filter((k) => k.detail && k.h < 2);
      if (!stoops.length) continue;
      brown++;
      expect(houses.every((k) => k.roof === 'flat')).toBe(true);
      expect(stoops.length).toBe(2 * houses.length);
      // (the houses themselves as they always were: three on the standard lot, as many households)
      expect(houses.map((k) => k.u)).toEqual([-10, 0, 10]);
      expect(b.households).toBe(3);
    }
    expect(brown).toBeGreaterThan(5);
  });

  it('narrow walk-ups are now and then triple-deckers: three flats, porches stacked down one side', () => {
    const { w, seg } = street();
    let triples = 0;
    for (let seed = 1; seed < 160; seed++) {
      const b = planBuilding(w.net, 'walkup', seg, 0.5, 1, seed, { w: 14, d: 30 });
      const porches = b.blocks.filter((k) => k.plain && k.d === 2.2 && k.h === 0.25);
      if (!porches.length) continue;
      triples++;
      expect(porches.map((k) => Math.round(k.y0! * 10) / 10)).toEqual([0.6, 3.8, 7]);
      expect(b.households).toBe(3);
      const house = b.blocks.find((k) => !k.plain)!;
      // (the drive down the side clears the house)
      expect(b.paved.every((p) => Math.abs(p.u - house.u) >= (p.w + house.w) / 2 - 0.01)).toBe(true);
    }
    expect(triples).toBeGreaterThan(10);
  });

  it('walk-ups have fire escapes and water tanks, drawn in detail only up close', () => {
    const { w, seg } = street();
    const all = Array.from({ length: 40 }, (_, k) => planBuilding(w.net, 'walkup', seg, 0.5, 1, k + 1, { w: 24, d: 30 }));
    const escapes = all.filter((b) => b.blocks.some((k) => k.fireEscape)), tanks = all.filter((b) => b.blocks.some((k) => k.tank !== undefined));
    expect(escapes.length).toBeGreaterThan(8);
    expect(tanks.length).toBeGreaterThan(15);
    // A fire escape and a tank cost a few dozen triangles up close, and nothing more than a box further off.
    for (const b of escapes.slice(0, 3)) {
      const plain = { ...b, blocks: b.blocks.filter((k) => !k.fireEscape) };
      expect(tris(b) - tris(plain)).toBeLessThan(60);
    }
  });
});

describe('Northeast pieces stay in the Northeast', () => {
  it('elsewhere (The Region: North America) no brownstones or triple-deckers, and fire escapes only on the old form', () => {
    const { w, seg } = street();
    for (let seed = 1; seed < 80; seed++) {
      const row = planBuilding(w.net, 'rowhouse', seg, 0.5, 1, seed), walk = planBuilding(w.net, 'walkup', seg, 0.5, 1, seed, { w: 14, d: 30 });
      expect(row.style).toBe(1);
      expect(walk.style).toBe(3);
      expect(row.blocks.some((k) => k.detail)).toBe(false);
      expect(walk.blocks.some((k) => k.d === 2.2 && k.h === 0.25)).toBe(false); // (no porches)
    }
  });
});
