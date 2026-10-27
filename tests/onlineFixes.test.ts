import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { plotsOnSharedRoads } from '../src/world/plots';
import { buildRegion } from '../src/world/region';
import { Treasury } from '../src/world/treasury';
import { World } from '../src/world/world';

const region = () => {
  const w = new World();
  buildRegion(w);
  const as = (who: string, cmd: Command) => { w.plots!.as(who); w.plots!.grant(who, 1000); const r = applyCommand(w, cmd); if (r.ok) w.commit(); return r; };
  return { w, as };
};

describe('online land rules (playtest fixes)', () => {
  it('refuses a plot id that is not a whole number on the map', () => {
    const { w, as } = region();
    const real = w.plots!.at({ x: -3750, y: 250 });
    expect(w.plots!.claimError(real)).toBeNull();
    expect(as('ann', { t: 'claim', plot: real }).ok).toBe(true);
    // (the next plot east, beside hers, as text: once taken it would be a key no map lookup finds)
    expect(as('ann', { t: 'claim', plot: String(real + 1) as unknown as number }).ok).toBe(false);
    expect(as('ann', { t: 'claim', plot: 1e9 }).ok).toBe(false);
    expect([...w.plots!.owner.keys()]).toEqual([real]);
  });

  it("won't give downtown away as anyone's free first plot", () => {
    const { w, as } = region();
    w.plots!.as('ann');
    const core = [...plotsOnSharedRoads()].find((k) => w.plots!.classOf(k) === 'core')!;
    expect(core).toBeDefined();
    expect(as('ann', { t: 'claim', plot: core }).text).toMatch(/can't be downtown/);
    expect(as('ann', { t: 'claim', plot: w.plots!.at({ x: -3750, y: 250 }) }).ok).toBe(true);
  });

  it("doesn't let a street reach into a neighbour's plot", () => {
    const { as, w } = region();
    // Ann holds x -4000..-3500, Bob the plot east of it (x -3500..-3000), both by the avenue at y = 0.
    expect(as('ann', { t: 'claim', plot: w.plots!.at({ x: -3750, y: 250 }) }).ok).toBe(true);
    expect(as('bob', { t: 'claim', plot: w.plots!.at({ x: -3250, y: 250 }) }).ok).toBe(true);
    // A street 10 m into Bob's side of the border: within Ann's 15 m reach of her own land, but Bob's.
    const r = as('ann', { t: 'road', c: straight({ x: -3490, y: 100 }, { x: -3490, y: 450 }), type: 'street', level: 0, bridge: 'auto' });
    expect(r.ok).toBe(false);
    const pad = as('ann', { t: 'road', c: straight({ x: -3900, y: 40 }, { x: -3900, y: 400 }), type: 'street', level: 0, bridge: 'auto' });
    expect(pad.ok).toBe(true);
  });

  it("bills a highway's upkeep to whoever built it, not the mayor whose land it crosses", () => {
    const { w, as } = region();
    expect(as('bob', { t: 'claim', plot: w.plots!.at({ x: -3750, y: -250 }) }).ok).toBe(true);
    const t = new Treasury(w);
    t.step(700, 1, new Set(['bob']));
    const before = t.flowOf('bob').upkeep;
    const ids = w.addRoad(straight({ x: -3990, y: -300 }, { x: -3510, y: -300 }), 'highway', 0);
    for (const id of ids) { const s = w.net.segs.get(id); if (s) s.owner = 'ann'; }
    for (const s of w.net.segs.values()) if (s.type === 'highway' && !s.owner && Math.abs(w.net.pointAt(s, 0.5).y + 300) < 30) s.owner = 'ann';
    w.commit();
    t.step(700, 1, new Set(['bob', 'ann']));
    expect(t.flowOf('bob').upkeep).toBeCloseTo(before, 0);
    expect(t.flowOf('ann').upkeep).toBeGreaterThan(0);
  });
});
