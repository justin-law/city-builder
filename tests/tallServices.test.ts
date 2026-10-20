import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { centreOf, KINDS, previewSize, standardFor, type Building, type BuildingKind } from '../src/world/buildings';
import { nearOf, PERKS, perksAt, reachOf } from '../src/world/living';
import { buildRegion } from '../src/world/region';
import { densityOf, floorArea, isMass, modelName, sizeOf, sizesOf, storeys, TALL_KINDS } from '../src/world/sizes';
import { World } from '../src/world/world';

/** Top storey of a building's tallest mass (counting what it stands on). */
const topStorey = (b: Building) => Math.max(...b.blocks.filter(isMass).map((k) => Math.round((k.y0 ?? 0) / 3.5) + storeys(k)));

describe('tall services', () => {
  it('police, fire, hospitals and schools come tall: a smaller lot than the small one, more storeys, at least the standard floors', () => {
    expect(TALL_KINDS).toEqual(['police', 'fire', 'hospital', 'primary', 'school', 'college']);
    for (const kind of TALL_KINDS) for (const seed of [1, 7]) {
      const tall = previewSize(kind, 'tall', seed), small = previewSize(kind, 'small', seed), std = previewSize(kind, 'medium', seed);
      expect(tall.w * tall.d, `${kind} lot`).toBeLessThan(small.w * small.d);
      expect(topStorey(tall), `${kind} storeys`).toBeGreaterThan(Math.max(topStorey(std), topStorey(small)));
      // (capacity from the floor-area formula, as for every model: more floors than the standard building on average)
      expect(floorArea(tall), kind).toBeGreaterThan(standardFor(kind).measure);
      expect(tall.scale, kind).toBeGreaterThan(1);
      expect(tall.jobs, kind).toBeGreaterThan(KINDS[kind].jobs);
    }
  });

  it('a tall service has a smaller footprint than the standard one, but reaches at least as far: reach follows floors, not land', () => {
    for (const kind of TALL_KINDS) {
      const tall = previewSize(kind, 'tall', 7), std = previewSize(kind, 'medium', 7);
      expect(tall.w * tall.d, kind).toBeLessThan(std.w * std.d * 0.5);
      expect(reachOf(kind, tall.scale)!, kind).toBeGreaterThanOrEqual(reachOf(kind)!);
      // (police, fire and hospitals reach further the more they hold: the tall one further than the standard one)
      if (PERKS[kind]) expect(reachOf(kind, tall.scale)!, kind).toBeGreaterThan(reachOf(kind)!);
    }
    // A home just past a standard police station's reach is still within the tall one's.
    const w = new World();
    w.addRoad(straight({ x: -2000, y: 300 }, { x: 600, y: 300 }), 'avenue', 0);
    const plan = (size?: 'tall') => w.planAt('police', { x: -700, y: 330 }, 7, false, size)!.b;
    const tall = plan('tall'), std = plan(), at = centreOf(tall);
    const home = { x: at.x, y: at.y + PERKS.police!.within * 1.05 };
    expect(perksAt(home, nearOf([std])).services).toBe(0);
    expect(perksAt(home, nearOf([tall])).services).toBeGreaterThan(0);
  });

  it('the other models reach as they did: only the tall one is new', () => {
    for (const kind of TALL_KINDS) {
      expect(sizesOf(kind).slice(0, 3), kind).toEqual(['small', 'medium', 'large']);
      if (!PERKS[kind]) continue;
      for (const size of ['small', 'large'] as const) expect(reachOf(kind, previewSize(kind, size, 7).scale), `${kind} ${size}`).toBeCloseTo(PERKS[kind]!.within * Math.max(0.7, Math.min(1.5, Math.sqrt(previewSize(kind, size, 7).scale!))), 6);
    }
    for (const kind of ['park', 'cinema', 'cemetery', 'power', 'apartments'] as BuildingKind[]) expect(sizesOf(kind), kind).not.toContain('tall');
  });

  it('the Build menu lists it as the high-density model, a tower by name', () => {
    for (const kind of TALL_KINDS) {
      expect(densityOf(kind, 'tall'), kind).toBe('high');
      for (const size of ['small', 'medium', 'large'] as const) expect(densityOf(kind, size), `${kind} ${size}`).toBeNull();
      expect(modelName(kind, 'tall').toLowerCase(), kind).toContain('tower');
    }
  });

  it('online: a tall hospital can be built; a tall park cannot', () => {
    const w = new World();
    buildRegion(w);
    const run = (cmd: Command) => { w.plots!.as('ann'); const r = applyCommand(w, cmd); if (r.ok) w.commit(); return r; };
    run({ t: 'claim', plot: w.plots!.at({ x: -3750, y: 250 }) });
    expect(run({ t: 'road', c: straight({ x: -3980, y: 150 }, { x: -3520, y: 150 }), type: 'street', level: 0, bridge: 'auto' }).ok).toBe(true);
    w.plots!.cash = 50_000_000;
    expect(run({ t: 'place', kind: 'park', p: { x: -3750, y: 200 }, seed: 1, size: 'tall' })).toMatchObject({ ok: false });
    const r = run({ t: 'place', kind: 'hospital', p: { x: -3750, y: 200 }, seed: 1, size: 'tall' });
    expect(r, r.text).toMatchObject({ ok: true });
    const h = [...w.buildings.values()].find((b) => b.kind === 'hospital')!;
    expect(sizeOf(h)).toBe('tall');
    expect(r.text).toContain('hospital tower');
  });
});
