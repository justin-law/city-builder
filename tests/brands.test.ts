import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { blocked, brandOf, KINDS, type BuildingKind } from '../src/world/buildings';
import { buildDemoTown } from '../src/world/demo';
import { dealBrand } from '../src/world/growth';
import { World } from '../src/world/world';

describe('brands and looks', () => {
  it('supercenters, gas stations and fast food come in several brands, each a working building', () => {
    const w = new World();
    w.addRoad(straight({ x: -1300, y: 300 }, { x: -300, y: 300 }), 'avenue', 0);
    for (const [kind, n] of [['megamart', 4], ['gas', 4], ['burger', 5]] as [BuildingKind, number][]) {
      const names = new Set<string>();
      for (let seed = 0; seed < n; seed++) {
        const plan = w.planAt(kind, { x: -800, y: 330 }, seed)!;
        expect(plan.ok).toBe(true);
        const b = plan.b;
        expect(b.sign!.text).toBe(brandOf(kind, seed)); // the name the Build menu shows is the one that gets built
        names.add(b.sign!.text);
        expect(b.spaces.filter((s) => !s.truck).length).toBeGreaterThanOrEqual(kind === 'megamart' ? 150 : 6);
        if (kind === 'megamart') expect(b.spaces.filter((s) => s.truck).length).toBe(2);
        // Nothing sticks out of the lot.
        for (const k of b.blocks) { expect(Math.abs(k.u) + k.w / 2).toBeLessThanOrEqual(b.w / 2 + 0.5); expect(k.v + k.d / 2).toBeLessThanOrEqual(b.d + 0.5); expect(k.v - k.d / 2).toBeGreaterThanOrEqual(0); }
      }
      expect(names.size).toBe(n);
    }
    expect(brandOf('megamart', 1)).toMatch(/COSTLO/);
  });

  it('every kind of building can be planned by hand', () => {
    const w = new World();
    w.addRoad(straight({ x: -1300, y: 300 }, { x: -300, y: 300 }), 'avenue', 0);
    for (const kind of Object.keys(KINDS) as BuildingKind[]) {
      const plan = w.planAt(kind, { x: -800, y: 330 }, 7)!;
      expect(plan, kind).toBeTruthy();
      expect(blocked(w.net, plan.b, []), kind).toBe(false);
      expect(plan.b.blocks.length, kind).toBeGreaterThan(0);
    }
  });

  it('a supercenter offer names its chain, and that chain is the one that opens', () => {
    for (let n = 0, seen = new Set<string>(); n < 4; n++) {
      const w = new World();
      buildDemoTown(w);
      for (const b of [...w.buildings.values()]) if (b.kind === 'megamart') w.buildings.delete(b.id);
      for (const s of w.net.segs.values()) if (s.type === 'stroad' || s.type === 'avenue') s.zones = { l: 'commercial', r: 'commercial' };
      (w.growth as unknown as { rng: number }).rng = 1000 + n * 7919;
      if (!w.growth.offerDeal(10, 'megamart')) continue;
      const d = w.growth.deals[w.growth.deals.length - 1], chain = dealBrand(d);
      expect(d.text.startsWith(chain)).toBe(true);
      expect(chain).not.toMatch(/chain/);
      const b = w.growth.placeCommercial('megamart', d.at, 500, d.seed)!;
      expect(b.sign!.text).toBe(brandOf('megamart', d.seed!));
      expect(b.sign!.text.toLowerCase()).toBe(chain.toLowerCase());
      seen.add(chain);
      if (n === 3) expect(seen.size).toBeGreaterThan(1);
    }
  }, 60000);
});
