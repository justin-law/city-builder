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
