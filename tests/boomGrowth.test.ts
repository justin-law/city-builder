import { describe, expect, it } from 'vitest';
import { GROWTH_PULSE, ONLINE_GROWTH } from '../src/config';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { centreOf } from '../src/world/buildings';
import { demandWhy } from '../src/world/growth';
import { buildRegion } from '../src/world/region';
import type { ZoneId } from '../src/world/zoning';
import { World } from '../src/world/world';

function run(w: World, player: string, cmd: Command) {
  w.plots!.as(player);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}

/** Ann's plot with a street of each zone, then `seconds` of the server's pulses: what is new on her land, by kind. */
function grow(boom: boolean, seconds: number) {
  const w = new World();
  buildRegion(w);
  w.unlocks = {};
  w.growth.boom = boom;
  run(w, 'ann', { t: 'claim', plot: w.plots!.at({ x: -3750, y: 250 }) });
  const zones: [number, ZoneId, 'street' | 'avenue'][] = [[-3900, 'res-low', 'street'], [-3750, 'com-low', 'avenue'], [-3600, 'industrial', 'avenue']];
  for (const [x, zone, type] of zones) {
    run(w, 'ann', { t: 'road', c: straight({ x, y: 0 }, { x, y: 450 }), type, level: 0, bridge: 'auto' });
    run(w, 'ann', { t: 'zone', p: { x: x + 8, y: 200 }, zone });
    run(w, 'ann', { t: 'zone', p: { x: x - 8, y: 200 }, zone });
  }
  const before = new Set(w.buildings.keys());
  const inp = { drivers: 0, employed: 0, approval: 20, segVolume: new Map<number, number>() };
  for (let t = GROWTH_PULSE; t <= seconds; t += GROWTH_PULSE) w.growth.pulse(inp, (ONLINE_GROWTH * GROWTH_PULSE) / 3600);
  const kinds: Record<string, number> = {};
  let n = 0;
  for (const b of w.buildings.values()) if (!before.has(b.id) && w.plots!.ownerAt(centreOf(b)) === 'ann') { kinds[b.kind] = (kinds[b.kind] ?? 0) + 1; n++; }
  return { w, n, kinds };
}

describe('the shared world is a sandbox (Growth.boom)', () => {
  it('keeps every demand meter full', () => {
    const { w } = grow(true, GROWTH_PULSE);
    expect(w.growth.demand).toEqual({ r: 1, c: 1, o: 1, i: 1 });
  }, 60000);

  it('fills homes, shops and industry faster than the old meters did, even with unhappy voters and no one to stock', () => {
    // Two pulses (about 26 real seconds): it was 10 new buildings (houses and a warehouse), now about 29 of every kind.
    const old = grow(false, 400), boom = grow(true, 400);
    expect(boom.n).toBeGreaterThanOrEqual(2 * Math.max(1, old.n));
    const shops = ['gas', 'burger', 'shops', 'storefront', 'strip'].reduce((s, k) => s + (boom.kinds[k] ?? 0), 0);
    expect(shops).toBeGreaterThan(0);
    expect((boom.kinds.warehouse ?? 0) + (boom.kinds.factory ?? 0)).toBeGreaterThan(0);
  }, 120000);

  it('builds a bounded amount each pulse', () => {
    const { w } = grow(true, 0);
    const inp = { drivers: 0, employed: 0, approval: 60, segVolume: new Map<number, number>() };
    const size = w.buildings.size;
    w.growth.pulse(inp, 100); // (a huge share: the caps still hold)
    // homes + shops + an employer + industry + a small office + town offices + a farm + infill + apartments
    expect(w.buildings.size - size).toBeLessThanOrEqual(10 + 2 + 1 + 2 + 1 + 5 + 1 + 1 + 1);
  }, 60000);

  it('leaves single player as it was: demand worked out from the city', () => {
    const w = new World();
    expect(w.growth.boom).toBe(false);
    w.growth.refreshDemand(500);
    expect(w.growth.demand).toEqual(demandWhy(w.buildings.values(), 500, false, w.living.education.workforce).demand);
    expect(w.growth.demand).not.toEqual({ r: 1, c: 1, o: 1, i: 1 });
  });
});
