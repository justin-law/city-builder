import { afterEach, describe, expect, it } from 'vitest';
import { applyCommand, type Command } from '../src/online/commands';
import { FOLIAGE, foliageStamps, setFoliage } from '../src/world/foliage';
import { MONEY } from '../src/world/plots';
import { buildRegion } from '../src/world/region';
import { fromSave, toSave } from '../src/world/save';
import { World } from '../src/world/world';

afterEach(() => setFoliage([])); // the foliage is one list for the whole process

describe('foliage brush', () => {
  it('plants and clears discs, prices them by area, and keeps them in the save', () => {
    const w = new World();
    const p = { x: 3000, y: 3600 };
    const plan = w.foliagePlan(p, 40, 'woods');
    expect(plan).toEqual({ cost: Math.round(Math.PI * 40 * 40 * FOLIAGE.plantCost) });
    w.plantFoliage(p, 40, 'woods');
    w.plantFoliage({ x: 3020, y: 3600 }, 200, 'clear'); // (the brush is held to its largest size)
    expect(foliageStamps()).toEqual([{ x: 3000, y: 3600, r: 40, kind: 'woods' }, { x: 3020, y: 3600, r: FOLIAGE.maxR, kind: 'clear' }]);
    const save = JSON.parse(JSON.stringify(toSave(w, 'blank', 0)));
    setFoliage([]);
    expect(foliageStamps()).toEqual([]);
    fromSave(save, new World());
    expect(foliageStamps()).toHaveLength(2);
  });

  it('will not plant in the water or off the map', () => {
    const w = new World();
    expect(w.foliagePlan({ x: 4990, y: 0 }, 40, 'pines')).toHaveProperty('error');
    expect(w.foliagePlan({ x: 4800, y: 0 }, 40, 'pines')).toEqual({ error: 'Trees grow on land: fill the water in first.' }); // the sea lies east
  });

  it('online: only on your own land, paid from your treasury, and undone with a refund', () => {
    const w = new World();
    buildRegion(w);
    const p = w.plots!;
    const run = (who: string, cmd: Command) => { p.as(who); return applyCommand(w, cmd); };
    run('ann', { t: 'claim', plot: p.at({ x: -3750, y: 250 }) });
    expect(run('ann', { t: 'foliage', p: { x: -3250, y: 250 }, r: 24, kind: 'pines' }).text).toMatch(/not your land/);
    expect(run('ann', { t: 'foliage', p: { x: -3750, y: 300 }, r: 24, kind: 'cactus' as 'pines' }).ok).toBe(false);
    const planted = run('ann', { t: 'foliage', p: { x: -3750, y: 300 }, r: 24, kind: 'pines' });
    expect(planted).toMatchObject({ ok: true, terrain: true, foliage: true });
    expect(foliageStamps()).toHaveLength(1);
    expect(p.cashOf('ann')).toBeLessThan(MONEY.start);
    p.as('ann');
    expect(planted.ok && planted.undo!()).toBeNull();
    expect(foliageStamps()).toHaveLength(0);
    expect(p.cashOf('ann')).toBe(MONEY.start);
  });

  it('loads a save from before there was foliage', () => {
    const w = new World();
    w.plantFoliage({ x: 0, y: 0 }, 20, 'flowers');
    const save = JSON.parse(JSON.stringify(toSave(w, 'blank', 0)));
    delete save.world.foliage;
    fromSave(save, new World());
    expect(foliageStamps()).toEqual([]);
  });
});
