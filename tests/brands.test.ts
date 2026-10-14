import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { blocked, brandOf, KINDS, type BuildingKind } from '../src/world/buildings';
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
});
