import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { centreOf, KINDS, type BuildingKind } from '../src/world/buildings';
import { fade, FULL_SHARE, nearOf, PERK_CAP, PERKS, perksAt } from '../src/world/living';
import { World } from '../src/world/world';

describe('services and leisure make homes nicer', () => {
  const town = () => {
    const w = new World();
    w.addRoad(straight({ x: -1500, y: 300 }, { x: -100, y: 300 }), 'avenue', 0);
    const put = (kind: BuildingKind, x: number, side = 1) => { const p = w.planAt(kind, { x, y: 300 + side * 30 }, 5)!; expect(p?.ok, kind).toBe(true); w.place(p.b); return p.b; };
    return { w, put };
  };
  const quiet = { segVolume: new Map<number, number>(), avgTrip: 200 };

  it('a home scores more with a police station, a hospital and a park in reach', () => {
    const { w, put } = town();
    const home = put('house', -800, -1);
    w.living.hour(quiet);
    const before = home.desire!;
    put('police', -700); put('hospital', -500); put('park', -900);
    w.living.hour(quiet);
    expect(home.desire! - before).toBe(PERKS.police!.points + PERKS.hospital!.points + PERKS.park!.points);
    const parts = w.living.parts(home, quiet, nearOf(w.buildings.values()));
    expect([parts.services, parts.leisure]).toEqual([8, 5]);
  });

  it('only what is near enough counts, each group has a ceiling, and a stadium next door costs more than it gives', () => {
    const { w, put } = town();
    const home = put('house', -1400, -1), p = centreOf(home);
    put('park', -600); // 800 m off: too far for a park
    expect(perksAt(p, nearOf(w.buildings.values())).leisure).toBe(0);
    for (const k of ['police', 'fire', 'hospital', 'cemetery'] as BuildingKind[]) put(k, -1300 + ['police', 'fire', 'hospital', 'cemetery'].indexOf(k) * 150);
    expect(perksAt(p, nearOf(w.buildings.values())).services).toBe(PERK_CAP.services); // 3 + 3 + 5 + 1, capped at 10
    const s = town(), h2 = s.put('house', -800, -1);
    s.put('stadium', -800);
    const at = perksAt(centreOf(h2), nearOf(s.w.buildings.values()));
    expect(at.leisure).toBe(PERKS.stadium!.points + PERKS.stadium!.beside!.points);
    expect(at.leisure).toBeLessThan(0);
  });

  it('the service and leisure buildings stay inside their lots', () => {
    const { w } = town();
    for (const kind of (Object.keys(KINDS) as BuildingKind[]).filter((k) => PERKS[k])) for (const seed of [1, 2, 5]) {
      const b = w.planAt(kind, { x: -800, y: 330 }, seed)!.b;
      for (const k of b.blocks) {
        expect(Math.abs(k.u) + k.w / 2, `${kind} across`).toBeLessThanOrEqual(b.w / 2 + 0.6);
        expect(k.v + k.d / 2, `${kind} back`).toBeLessThanOrEqual(b.d + 0.6);
        expect(k.v - k.d / 2, `${kind} front`).toBeGreaterThanOrEqual(-0.6);
      }
    }
  });
});

describe('nearer is better', () => {
  it('a home gets all the points in the nearer half of the reach, then fewer, and none at the edge', () => {
    const r = PERKS.police!.within;
    expect(fade(r * 0.3, r)).toBe(1);
    expect(fade(r * FULL_SHARE, r)).toBe(1);
    expect(fade(r * 0.75, r)).toBeCloseTo(0.5);
    expect(fade(r, r)).toBe(0);
    expect(fade(r * 1.2, r)).toBe(0);
  });

  it('a park half way out of reach counts for half', () => {
    const w = new World();
    w.addRoad(straight({ x: -1500, y: 300 }, { x: -100, y: 300 }), 'avenue', 0);
    const home = w.planAt('house', { x: -1000, y: 270 }, 5)!.b;
    w.place(home);
    const park = w.planAt('park', { x: -1000 + PERKS.park!.within * 0.75, y: 330 }, 5)!.b;
    w.place(park);
    const d = Math.hypot(centreOf(park).x - centreOf(home).x, centreOf(park).y - centreOf(home).y);
    expect(perksAt(centreOf(home), nearOf(w.buildings.values())).leisure).toBeCloseTo(PERKS.park!.points * fade(d, PERKS.park!.within), 1);
    expect(perksAt(centreOf(home), nearOf(w.buildings.values())).leisure).toBeLessThan(PERKS.park!.points);
  });
});
