import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand } from '../src/online/commands';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

describe('town figures after a claim', () => {
  it("count the roads already on a plot as the new holder's, without waiting for a road to change", () => {
    const w = new World();
    buildRegion(w);
    w.addRoad(straight({ x: -3980, y: 190 }, { x: -3520, y: 190 }), 'street', 0);
    w.commit();
    const street = [...w.net.segs.values()].find((s) => s.type === 'street' && w.net.pointAt(s, 0.5).x < -3500)!;
    w.stats.measureFlow([{ seg: street.id, ratio: 0.5, cars: 4 }]);
    expect(w.stats.flowOf('ann')).toBeNull(); // (nobody's yet)
    w.plots!.as('ann');
    expect(applyCommand(w, { t: 'claim', plot: w.plots!.at({ x: -3750, y: 250 }) }).ok).toBe(true);
    w.stats.measureFlow([{ seg: street.id, ratio: 0.5, cars: 4 }]);
    expect(w.stats.flowOf('ann')).toBe(50);
  });
});

describe('commands from the wire', () => {
  it('turn away names that are only on the prototype, and leave the treasury alone', () => {
    const w = new World();
    buildRegion(w);
    w.plots!.as('ann');
    expect(applyCommand(w, { t: 'claim', plot: w.plots!.at({ x: -3750, y: 250 }) }).ok).toBe(true);
    const cash = w.plots!.cash;
    const odd = 'constructor' as never;
    expect(applyCommand(w, { t: 'road', c: straight({ x: -3980, y: 190 }, { x: -3520, y: 190 }), type: odd, level: 0, bridge: 'auto' }).ok).toBe(false);
    expect(applyCommand(w, { t: 'road', c: straight({ x: -3980, y: 190 }, { x: -3520, y: 190 }), type: 'street', level: 0, bridge: odd }).ok).toBe(false);
    expect(applyCommand(w, { t: 'place', kind: odd, p: { x: -3750, y: 220 } } as never).ok).toBe(false);
    expect(w.plots!.cash).toBe(cash);
  });
});

describe('growth changes', () => {
  it('are noticed when as many buildings go up as were knocked down', () => {
    const w = new World();
    w.addRoad(straight({ x: -600, y: 0 }, { x: 600, y: 0 }), 'avenue', 0);
    const a = w.planAt('house', { x: -300, y: 30 })!.b;
    w.place(a);
    w.commit();
    const before = w.buildingsKey();
    w.buildings.delete(a.id);
    w.place(w.planAt('house', { x: 300, y: 30 })!.b);
    expect(w.buildings.size).toBe(1);
    expect(w.buildingsKey()).not.toBe(before);
  });
});
