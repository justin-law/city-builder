import { describe, expect, it } from 'vitest';
import { Career } from '../src/world/career';
import { buildDemoTown } from '../src/world/demo';
import { fromSave, toSave, type SaveData } from '../src/world/save';
import { World } from '../src/world/world';

describe('save games', () => {
  it('round-trips a whole city through JSON', () => {
    const w = new World();
    buildDemoTown(w);
    w.addRoute([{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 5 }], 3);
    w.economy.cash = 1_234_567;
    w.economy.approval = 42;
    w.career = new Career(6 * 3600);
    w.career.ribbon(2.5);
    w.growth.offerDeal(10, 'megamart');
    const json = JSON.stringify(toSave(w, 'sandbox', 9 * 3600));
    const d = JSON.parse(json) as SaveData;

    const w2 = new World();
    fromSave(d, w2);
    expect(w2.net.segs.size).toBe(w.net.segs.size);
    expect(w2.net.nodes.size).toBe(w.net.nodes.size);
    expect(w2.buildings.size).toBe(w.buildings.size);
    expect(w2.routes).toHaveLength(1);
    expect(w2.economy.cash).toBe(1_234_567);
    expect(w2.economy.approval).toBe(42);
    expect(w2.career?.highwayKm).toBeCloseTo(2.5);
    expect(w2.growth.deals).toHaveLength(w.growth.deals.length);
    // The loaded world simulates, and new buildings get fresh ids.
    expect(w2.simData().buildings.length).toBe(w.buildings.size);
    const maxId = Math.max(...w2.buildings.keys());
    const plan = w2.planAt('burger', { x: -300, y: 40 });
    expect(plan!.b.id).toBeGreaterThan(maxId);
    // Edits after loading keep node/segment ids unique.
    const before = w2.net.segs.size;
    w2.net.addRoad({ p0: { x: -900, y: 900 }, p1: { x: -800, y: 900 }, p2: { x: -700, y: 900 }, p3: { x: -600, y: 900 } }, 'street', 0);
    expect(w2.net.segs.size).toBe(before + 1);
    expect(json.length).toBeLessThan(5_000_000);
  }, 20_000);
});
