import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { centreOf, isShop } from '../src/world/buildings';
import { TIERS } from '../src/world/goals';
import { buildRegion } from '../src/world/region';
import { commandKey } from '../src/world/unlocks';
import { World } from '../src/world/world';

const VILLAGE = TIERS.findIndex((t) => t.name === 'Village');

describe('the road to Village', () => {
  it('a fresh suburban town gets there with only the tools it has before Village', () => {
    const w = new World();
    buildRegion(w);
    const run = (cmd: Command) => {
      // Every command must be one the town may use at its tier (the default unlock table, as online).
      expect(w.lockedFor('ann', commandKey(cmd)), JSON.stringify(cmd)).toBeNull();
      w.plots!.as('ann');
      const r = applyCommand(w, cmd);
      if (r.ok) w.commit();
      return r;
    };
    const plot = w.plots!.at({ x: -3750, y: 250 });
    expect(w.plots!.classOf(plot)).toBe('suburb');
    expect(run({ t: 'claim', plot }).ok).toBe(true);
    const street = (y: number) => run({ t: 'road', c: straight({ x: -3980, y }, { x: -3520, y }), type: 'street', level: 0, bridge: 'auto' });
    // Three streets of houses, and a fourth for jobs: shops (industry would do as well: any zone works on a street).
    for (const y of [70, 190, 310]) { expect(street(y).ok).toBe(true); expect(run({ t: 'subdivide', p: { x: -3750, y } }).ok).toBe(true); }
    expect(street(430).ok).toBe(true);
    expect(run({ t: 'zone', p: { x: -3750, y: 430 }, zone: 'commercial' })).toMatchObject({ ok: true });
    expect(run({ t: 'place', kind: 'burger', p: { x: -3600, y: 445 } }).ok).toBe(true); // (any business may face a street)

    // The jobs requirement says how to meet it, with the tools this town has.
    const jobsNeed = () => w.goals.view('ann').next!.needs.find((n) => n.label === 'Jobs');
    // Hamlet first (households only), then Village wants jobs.
    w.goals.hour(['ann'], () => {});
    expect(w.goals.tierOf('ann')).toBeGreaterThanOrEqual(1);
    expect(jobsNeed()?.hint).toMatch(/zone shops or industry along your streets/);

    // The developers fill the shop street over a few game hours.
    let drivers = 0;
    for (const b of w.buildings.values()) drivers += b.households * 1.3;
    const inp = { drivers, employed: drivers * 0.8, speed: 20 / 3.6, approval: 60, segVolume: new Map<number, number>() };
    for (let h = 0; h < 12 && w.stats.town('ann').jobs < TIERS[VILLAGE].jobs; h++) { w.growth.hour(8 + h, inp); for (let k = 0; k < 6; k++) w.growth.pulse(inp, 1 / 6); w.commit(); }
    const t = w.stats.town('ann');
    expect([...w.buildings.values()].some((b) => isShop(b.kind) && w.plots!.ownerAt(centreOf(b)) === 'ann')).toBe(true);
    expect(t.households).toBeGreaterThanOrEqual(TIERS[VILLAGE].households);
    expect(t.jobs).toBeGreaterThanOrEqual(TIERS[VILLAGE].jobs);
    w.goals.hour(['ann'], () => {});
    expect(w.goals.tierOf('ann')).toBeGreaterThanOrEqual(VILLAGE);
  });

  it("under 'classic' rules a suburban street takes only small shops, and no industry", () => {
    const w = new World();
    buildRegion(w);
    w.zoningRules = 'classic';
    const run = (cmd: Command) => { w.plots!.as('ann'); const r = applyCommand(w, cmd); if (r.ok) w.commit(); return r; };
    run({ t: 'claim', plot: w.plots!.at({ x: -3750, y: 250 }) });
    run({ t: 'road', c: straight({ x: -3980, y: 430 }, { x: -3520, y: 430 }), type: 'street', level: 0, bridge: 'auto' });
    expect(run({ t: 'zone', p: { x: -3750, y: 430 }, zone: 'commercial' }).ok).toBe(true);
    expect(run({ t: 'zone', p: { x: -3650, y: 430 }, zone: 'industrial' }).text).toMatch(/avenues and stroads/);
    expect(run({ t: 'place', kind: 'burger', p: { x: -3600, y: 445 } }).text).toMatch(/only small shops/);
    expect(w.goals.view('ann').next!.needs.find((n) => n.label === 'Households')).toBeTruthy();
  });
});
