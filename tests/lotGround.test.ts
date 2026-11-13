import { describe, expect, it } from 'vitest';
import { cityLot, drawLotGround, GROUND_MATERIALS, groundEra, groundPatches, materialOf, setDryness } from '../src/render/lotGround';
import { MeshBuilder } from '../src/render/meshBuilder';
import { buildUrbanGround, interiorKind, UrbanGround } from '../src/render/urban';
import { localPoint, planBuildingFacing, type Building, type BuildingKind } from '../src/world/buildings';

const lot = (kind: BuildingKind, seed = 3, at = { x: 0, y: 0 }, out = { x: 0, y: 1 }) => planBuildingFacing(kind, at, out, null, seed);
/** A point of the world (y north) in the lot's own coordinates. */
const toLot = (b: Building, x: number, y: number) => ({ u: (x - b.ox) * b.ux + (y - b.oy) * b.uy, v: (x - b.ox) * b.vx + (y - b.oy) * b.vy });

describe('the ground of a city lot', () => {
  it('runs from the sidewalk to the building line, then a garden behind homes up to their parking', () => {
    for (let seed = 1; seed < 30; seed++) {
      const b = lot('walkup', seed), p = groundPatches(b);
      const front = Math.min(...b.blocks.filter((k) => (k.y0 ?? 0) === 0 && k.h >= 2.5 && Math.min(k.w, k.d) >= 1).map((k) => k.v - k.d / 2));
      const frontage = p.find((q) => q.kind === 'frontage')!;
      expect(frontage.v0).toBeLessThan(0); // (over the seam between the sidewalk and the lot)
      expect(frontage.v1).toBeCloseTo(front <= 3 ? Math.max(front, 0.05) : 1.2);
      expect(p.some((q) => q.kind === 'service' || q.kind === 'plaza')).toBe(false);
      const garden = p.find((q) => q.kind === 'garden' && q.v0 > front);
      for (const q of b.paved) if (garden && q.v > garden.v0) expect(garden.v1).toBeLessThanOrEqual(q.v - q.d / 2 + 1e-9);
    }
  });

  it('a plaza only where a tower stands back from the street; shops have a yard behind', () => {
    let plazas = 0;
    for (let seed = 1; seed < 40; seed++) {
      const t = groundPatches(lot('tower', seed));
      plazas += t.filter((q) => q.kind === 'plaza').length;
      expect(t.some((q) => q.kind === 'service')).toBe(true);
      for (const kind of ['apartments', 'walkup', 'rowhouse', 'shops', 'storefront'] as const) expect(groundPatches(lot(kind, seed)).some((q) => q.kind === 'plaza')).toBe(false);
      expect(groundPatches(lot('shops', seed)).some((q) => q.kind === 'service')).toBe(true);
    }
    expect(plazas).toBeGreaterThan(0);
  });

  it('only city lots have it: houses, farms and factories keep their grass and their own paving', () => {
    for (const kind of ['house', 'farm', 'factory', 'megamart', 'park'] as const) {
      expect(cityLot(lot(kind))).toBe(false);
      expect(groundPatches(lot(kind))).toEqual([]);
    }
  });

  it('stays inside the lot: no more paving spilling past its sides and back', () => {
    for (const kind of ['tower', 'apartments', 'shops', 'walkup', 'storefront', 'rowhouse', 'smalloffice'] as const) for (let seed = 1; seed < 12; seed++) {
      const b = lot(kind, seed, { x: 120, y: -40 }, { x: Math.SQRT1_2, y: Math.SQRT1_2 }), m = new MeshBuilder();
      drawLotGround(m, b, true, ['#3f7d2c']);
      const P = m.take().P;
      for (let i = 0; i < P.length; i += 3) {
        const q = toLot(b, P[i], -P[i + 2]);
        expect(Math.abs(q.u)).toBeLessThanOrEqual(b.w / 2 + 1e-4);
        expect(q.v).toBeGreaterThanOrEqual(-0.25 - 1e-4);
        // (a garden tree's crown may lean a little over its own wall)
        if (P[i + 1] < 1.5) expect(q.v).toBeLessThanOrEqual(b.d + 1e-4);
      }
    }
  });

  it('a few triangles a lot: flat patches up close, and only the patches from far away', () => {
    for (const kind of ['walkup', 'tower', 'storefront'] as const) {
      const b = lot(kind, 5), near = new MeshBuilder(), far = new MeshBuilder();
      drawLotGround(near, b, true, ['#3f7d2c']);
      drawLotGround(far, b, false, ['#3f7d2c']);
      expect(far.n / 9).toBeLessThanOrEqual(2 * groundPatches(b).length);
      expect(near.n / 9).toBeLessThanOrEqual(far.n / 9 + 60);
    }
  });

  it('dry places have gravel yards, and changing that counts as a new look for the cached lot meshes', () => {
    const era = groundEra();
    expect(materialOf('service')).toBe(GROUND_MATERIALS.serviceConcrete);
    setDryness(0.9);
    expect(materialOf('service')).toBe(GROUND_MATERIALS.gravel);
    expect(groundEra()).toBe(era + 1);
    setDryness(0.95); // (still dry: nothing to redraw)
    expect(groundEra()).toBe(era + 1);
    setDryness(0.1);
    expect(materialOf('service')).toBe(GROUND_MATERIALS.serviceConcrete);
    // Lawn and bare earth are the ground itself, coloured by the climate: nothing drawn.
    expect(materialOf('garden')).toBeNull();
  });
});

describe('the inside of a block', () => {
  it('is gardens where a third of the lots round it are homes, a plaza among towers, a yard otherwise', () => {
    expect(interiorKind(3, 1, 0)).toBe('garden');
    expect(interiorKind(4, 1, 0)).toBe('service');
    expect(interiorKind(4, 1, 2)).toBe('plaza');
    expect(interiorKind(2, 2, 2)).toBe('garden');
  });

  it("a shop row's yard is squared to its lots, back to back across the block", () => {
    // Two rows of shops back to back across a 100 m block, facing north and south.
    const shops: Building[] = [];
    for (let k = 0; k < 4; k++) {
      shops.push({ ...lot('storefront', k + 1, { x: k * 22, y: 0 }, { x: 0, y: 1 }), id: k + 1 });
      shops.push({ ...lot('storefront', k + 9, { x: k * 22, y: 100 }, { x: 0, y: -1 }), id: k + 9 });
    }
    const g = new UrbanGround();
    g.update(shops);
    expect([...g.kinds.values()].every((k) => k === 'service')).toBe(true);
    const mesh = buildUrbanGround(g), P = mesh.getAttribute('position').array as Float32Array;
    expect(P.length).toBeGreaterThan(0);
    // Every corner lies on a lot's side line (u = ±w/2) of one of the shops: no staircase of grid cells.
    for (let i = 0; i < P.length; i += 3) {
      const onSide = shops.some((b) => { const q = toLot(b, P[i], -P[i + 2]); return Math.abs(Math.abs(q.u) - b.w / 2) < 1e-3 && q.v >= b.d - 1e-3; });
      expect(onSide).toBe(true);
    }
    // ...and a home's own lot is never a yard.
    const home = { ...lot('walkup', 2, { x: 30, y: 50 }, { x: 1, y: 0 }), id: 99 };
    g.update([...shops, home]);
    const c = localPoint(home, 0, home.d / 2);
    expect(g.kinds.get((Math.floor(c.x / 8) + 4096) * 8192 + (Math.floor(c.y / 8) + 4096))).toBeUndefined();
  });
});
