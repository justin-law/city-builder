import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { previewSize, setTowerScale, type Building } from '../src/world/buildings';
import { buildRegion } from '../src/world/region';
import { densityOf, isMass, modelName, sizeOf, sizesOf } from '../src/world/sizes';
import { setZone, zoneAllows } from '../src/world/zoning';
import { World } from '../src/world/world';

/** Height of a building's highest mass (not counting masts). */
const height = (b: Building) => Math.max(...b.blocks.filter(isMass).map((k) => (k.y0 ?? 0) + k.h));

describe('residential skyscrapers', () => {
  it('apartments come tall: a residential tower as high as the office skyscraper, high density, by name a tower', () => {
    setTowerScale(1);
    expect(sizesOf('apartments')).toContain('tall');
    expect(densityOf('apartments', 'tall')).toBe('high');
    expect(modelName('apartments', 'tall')).toBe('Residential tower');
    expect(zoneAllows('res-high', 'apartments', 'tall')).toBe(true);
    expect(zoneAllows('res-med', 'apartments', 'tall')).toBe(false);
    const seeds = [1, 2, 3, 4, 5, 6, 7, 8];
    const homes = seeds.map((s) => previewSize('apartments', 'tall', s)), offices = seeds.map((s) => previewSize('tower', 'large', s));
    const avg = (bs: Building[], f: (b: Building) => number) => bs.reduce((a, b) => a + f(b), 0) / bs.length;
    // (from mid-height up to as high as the office skyscraper: see the skyline test below)
    expect(Math.max(...homes.map(height))).toBeGreaterThan(avg(offices, height));
    expect(Math.min(...homes.map(height))).toBeGreaterThan(50);
    // Far taller than the high-rise, and it houses far more (residents follow floor area: see applyCapacity).
    const highRise = seeds.map((s) => previewSize('apartments', 'large', s));
    expect(avg(homes, height)).toBeGreaterThan(2 * avg(highRise, height));
    for (const b of homes) {
      expect(b.households).toBeGreaterThan(80);
      expect(b.jobs).toBe(0);
      // A balcony on the floors (flats, not offices), and the tower inside its lot, tight to it: no lawn, no garden.
      expect(b.blocks.filter((k) => k.plain && k.d === 1.2 && k.h < 0.3).length).toBeGreaterThan(24);
      expect(b.trees ?? []).toEqual([]);
      for (const k of b.blocks) {
        expect(Math.abs(k.u) + k.w / 2).toBeLessThanOrEqual(b.w / 2);
        expect(k.v - k.d / 2).toBeGreaterThanOrEqual(0);
        expect(k.v + k.d / 2).toBeLessThanOrEqual(b.d);
      }
      const base = b.blocks.filter(isMass).reduce((a, k) => (!k.y0 ? a + k.w * k.d : a), 0);
      expect(base / (b.w * b.d)).toBeGreaterThan(0.7);
    }
    // The same seed draws the same tower (online, every client lays it out alike).
    expect(previewSize('apartments', 'tall', 5)).toEqual(previewSize('apartments', 'tall', 5));
  });

  it('zoned high-density growth builds some residential towers once downtown has grown, and none in a small town', () => {
    const grow = (scale: number) => {
      const w = new World(), X0 = -1500, Y0 = -400, B = 150, n = 3;
      for (let k = 0; k <= n; k++) {
        w.addRoad(straight({ x: X0 + k * B, y: Y0 }, { x: X0 + k * B, y: Y0 + n * B }), 'avenue', 0);
        w.addRoad(straight({ x: X0, y: Y0 + k * B }, { x: X0 + n * B, y: Y0 + k * B }), 'avenue', 0);
      }
      w.commit();
      for (const s of w.net.segs.values()) setZone(s, 0, 'res-high');
      w.commit();
      for (let m = 0; m < 20;) { setTowerScale(scale); if (w.growth.placeCommercial('apartments')) { m = 0; w.commit(); } else m++; }
      return [...w.buildings.values()].filter((b) => b.kind === 'apartments');
    };
    const big = grow(1.4), tall = big.filter((b) => sizeOf(b) === 'tall');
    expect(tall.length).toBeGreaterThan(0);
    expect(tall.length).toBeLessThan(big.length / 2); // (most are still blocks of flats)
    expect(grow(0.8).filter((b) => sizeOf(b) === 'tall')).toEqual([]);
    setTowerScale(1);
  }, 30_000);

  it('the skyline steps down: zoned high-density buildings come in every height, with no big gap between tiers', () => {
    // What res-high and com-high grow (see placeCommercial): apartment blocks, residential towers, downtown towers.
    setTowerScale(1.3);
    const seeds = Array.from({ length: 120 }, (_, k) => k * 7919 + 3);
    const homes = [...seeds.map((s) => height(previewSize('apartments', 'medium', s))), ...seeds.map((s) => height(previewSize('apartments', 'tall', s)))];
    const offices = seeds.map((s) => height(previewSize('tower', 'medium', s))).filter((h) => h > 0);
    for (const [what, hs] of [['homes', homes], ['offices', offices]] as const) {
      const sorted = [...hs].sort((a, b) => a - b), top = sorted[Math.floor(sorted.length * 0.97)];
      let gap = 0;
      for (let k = 1; k < sorted.length && sorted[k] <= top; k++) if (sorted[k - 1] >= 20) gap = Math.max(gap, sorted[k] - sorted[k - 1]);
      expect(gap, `${what}: biggest step between heights`).toBeLessThan(20);
      expect(top, what).toBeGreaterThan(150);
    }
    setTowerScale(1);
  });

  it('online: a residential tower can be placed from the Build menu', () => {
    const w = new World();
    buildRegion(w);
    const run = (cmd: Command) => { w.plots!.as('ann'); const r = applyCommand(w, cmd); if (r.ok) w.commit(); return r; };
    run({ t: 'claim', plot: w.plots!.at({ x: -3750, y: 250 }) });
    expect(run({ t: 'road', c: straight({ x: -3980, y: 150 }, { x: -3520, y: 150 }), type: 'street', level: 0, bridge: 'auto' }).ok).toBe(true);
    w.plots!.cash = 50_000_000;
    const r = run({ t: 'place', kind: 'apartments', p: { x: -3750, y: 172 }, seed: 1, size: 'tall' });
    expect(r, r.text).toMatchObject({ ok: true });
    const b = [...w.buildings.values()].filter((o) => o.kind === 'apartments' && Math.hypot(o.ox + 3750, o.oy - 160) < 40)[0];
    expect(sizeOf(b)).toBe('tall');
    expect(height(b)).toBeGreaterThan(50);
  });
});
