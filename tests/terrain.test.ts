import { afterEach, describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { MONEY } from '../src/world/plots';
import { buildRegion } from '../src/world/region';
import { fromSave, toSave } from '../src/world/save';
import { isWater, setTerrain, takeDirty, terrainStamps } from '../src/world/water';
import { World } from '../src/world/world';

afterEach(() => setTerrain([])); // the water is one map for the whole process

describe('terraforming', () => {
  it('fills water in and digs land out, for a price, and not under a road or a house', () => {
    const w = new World();
    // A lake lies round (-1080, -960).
    expect(isWater(-1080, -960)).toBe(true);
    const fill = w.terraformPlan({ x: -1080, y: -960 }, 30, true);
    expect(fill).toHaveProperty('cost');
    expect((fill as { cost: number }).cost).toBeGreaterThan(100_000);
    w.terraform({ x: -1080, y: -960 }, 30, true);
    expect(isWater(-1080, -960)).toBe(false);
    expect(isWater(-1080 + 60, -960)).toBe(true); // the rest of the lake is still there
    expect(w.terraformPlan({ x: -1080, y: -960 }, 20, true)).toEqual({ error: 'That is dry land already.' });
    expect(takeDirty().length).toBeGreaterThan(0); // the renderer is told where

    // A pond on dry land; not through a road.
    expect(isWater(3000, 3600)).toBe(false);
    w.terraform({ x: 3000, y: 3600 }, 24, false);
    expect(isWater(3000, 3600)).toBe(true);
    expect(isWater(3040, 3600)).toBe(false);
    w.addRoad(straight({ x: 2000, y: 3600 }, { x: 2300, y: 3600 }), 'street', 0);
    w.commit();
    expect(w.terraformPlan({ x: 2150, y: 3610 }, 24, false)).toEqual({ error: 'A road is in the way.' });
    w.subdivide(w.net.nearestSeg({ x: 2150, y: 3600 }, 5)!.seg);
    expect(w.terraformPlan({ x: 2150, y: 3650 }, 16, false)).toMatchObject({ error: expect.stringMatching(/in the way/) });

    // It is saved with the world, and comes back.
    const save = JSON.parse(JSON.stringify(toSave(w, 'blank', 0)));
    setTerrain([]);
    expect(isWater(3000, 3600)).toBe(false);
    fromSave(save, new World());
    expect(isWater(3000, 3600)).toBe(true);
    expect(isWater(-1080, -960)).toBe(false);
  });

  it('online: only on your own land, paid from your treasury, and undone with a refund', () => {
    const w = new World();
    buildRegion(w);
    const p = w.plots!;
    const run = (who: string, cmd: Command) => { p.as(who); return applyCommand(w, cmd); };
    run('ann', { t: 'claim', plot: p.at({ x: -3750, y: 250 }) });
    expect(run('ann', { t: 'terrain', p: { x: -3250, y: 250 }, r: 24, fill: false }).text).toMatch(/not your land/);
    expect(run('ann', { t: 'terrain', p: { x: -3510, y: 250 }, r: 24, fill: false }).text).toMatch(/not your land/); // the disc would spill over the border
    const dug = run('ann', { t: 'terrain', p: { x: -3750, y: 300 }, r: 24, fill: false });
    expect(dug).toMatchObject({ ok: true, terrain: true });
    expect(isWater(-3750, 300)).toBe(true);
    expect(p.cashOf('ann')).toBeLessThan(MONEY.start);
    p.as('ann');
    expect(dug.ok && dug.undo!()).toBeNull();
    expect(isWater(-3750, 300)).toBe(false);
    expect(p.cashOf('ann')).toBe(MONEY.start);
    expect(terrainStamps().length).toBe(0);
  });
});
