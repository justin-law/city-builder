import { afterEach, describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { blocked, planBuilding } from '../src/world/buildings';
import { HILLS, hillHeight, setHills } from '../src/world/hills';
import { fromSave, toSave } from '../src/world/save';
import { isWater, setTerrain } from '../src/world/water';
import { World } from '../src/world/world';

afterEach(() => { setHills([]); setTerrain([]); }); // the hills and the water are one map for the whole process

describe('hills', () => {
  it('raises ground a step at a click, lowers it again, and keeps it in the save', () => {
    const w = new World();
    const p = { x: 3000, y: 3600 };
    const plan = w.hillPlan(p, 60, true);
    expect(plan).toHaveProperty('cost');
    w.shapeHill(p, 60, true);
    w.shapeHill(p, 60, true);
    expect(hillHeight(p.x, p.y)).toBeCloseTo(HILLS.step * 2, 0);
    expect(hillHeight(p.x + 70, p.y)).toBe(0); // only under the brush
    const save = JSON.parse(JSON.stringify(toSave(w, 'blank', 0)));
    w.shapeHill(p, 60, false);
    expect(hillHeight(p.x, p.y)).toBeCloseTo(HILLS.step, 0);
    setHills([]);
    expect(hillHeight(p.x, p.y)).toBe(0);
    expect(w.hillPlan(p, 60, false)).toEqual({ error: 'That is flat already.' });
    fromSave(save, new World());
    expect(hillHeight(p.x, p.y)).toBeCloseTo(HILLS.step * 2, 0);
  });

  it('keeps roads and lots off hills; a tunnel goes under, a high bridge over', () => {
    const w = new World();
    w.addRoad(straight({ x: 2000, y: 3600 }, { x: 2300, y: 3600 }), 'street', 0);
    expect(w.hillPlan({ x: 2150, y: 3610 }, 40, true)).toEqual({ error: 'A road is in the way.' });
    const p = { x: 3000, y: 3600 };
    for (let k = 0; k < 3; k++) w.shapeHill(p, 80, true);
    const across = straight({ x: 2800, y: 3600 }, { x: 3200, y: 3600 });
    expect(w.hillError(across, 0)).toMatch(/hill is in the way/);
    expect(w.hillError(across, -1)).toBeNull();
    expect(w.hillError(across, 4)).toBeNull(); // 32 m up, over an 18 m hill
    w.addRoad(straight({ x: 2950, y: 3500 }, { x: 3050, y: 3500 }), 'street', 0); // (a street on the hill's flank, for planning a lot)
    const seg = w.net.nearestSeg({ x: 3000, y: 3500 }, 5)!.seg;
    const lot = planBuilding(w.net, 'house', seg, 0.5, -1, 1); // the side towards the hill
    expect(blocked(w.net, lot, [])).toBe(true);
  });

  it('slopes a hill down to the shore: never into the water, and dug water takes the hill with it', () => {
    const w = new World();
    // A lake lies round (-1080, -960), about 175 m across the middle; raise a big hill on its bank.
    const p = { x: -1080 + 300, y: -960 };
    expect(w.hillPlan(p, 120, true)).toHaveProperty('cost');
    for (let k = 0; k < 4; k++) w.shapeHill(p, 120, true);
    expect(hillHeight(p.x, p.y)).toBeGreaterThan(15);
    for (let x = p.x - 200; x < p.x; x += 4) if (isWater(x, p.y)) expect(hillHeight(x, p.y)).toBe(0);
    expect(w.hillPlan({ x: -1080, y: -960 }, 40, true)).toMatchObject({ error: expect.stringMatching(/dry land/) });
    // Dig a pond into the hill's flank: no hill in it.
    w.terraform({ x: p.x + 60, y: p.y + 40 }, 20, false);
    expect(isWater(p.x + 60, p.y + 40)).toBe(true);
    expect(hillHeight(p.x + 60, p.y + 40)).toBe(0);
  });
});
