import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand } from '../src/online/commands';
import { centreOf, isHome } from '../src/world/buildings';
import { commutePoints } from '../src/world/living';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

describe('commute', () => {
  it('a few minutes on the road costs a little, not everything', () => {
    expect(commutePoints(120)).toBe(10);
    expect(commutePoints(400)).toBeCloseTo(0, 5);
    expect(commutePoints(470)).toBeGreaterThan(-5); // (a town 2 km from downtown in ordinary traffic)
    expect(commutePoints(2000)).toBe(-15);
  });

  it("in the shared region, a town's homes are scored on their own residents' trips", () => {
    const w = new World();
    buildRegion(w);
    const plot = w.plots!.at({ x: -3750, y: 250 });
    w.plots!.as('ann');
    expect(applyCommand(w, { t: 'claim', plot }).ok).toBe(true);
    expect(applyCommand(w, { t: 'road', c: straight({ x: -3980, y: 190 }, { x: -3520, y: 190 }), type: 'street', level: 0, bridge: 'auto' }).ok).toBe(true);
    expect(applyCommand(w, { t: 'subdivide', p: { x: -3750, y: 190 } }).ok).toBe(true);
    w.commit();
    const mine = [...w.buildings.values()].filter((b) => isHome(b.kind) && w.plots!.ownerAt(centreOf(b)) === 'ann');
    expect(mine.length).toBeGreaterThanOrEqual(10);
    // Ann's residents get to work in two minutes; the region as a whole takes ten.
    const homeTrips = new Map(mine.map((b) => [b.id, 120]));
    w.living.hour({ segVolume: new Map(), avgTrip: 600, homeTrips });
    const quick = mine[0].desire!;
    w.living.hour({ segVolume: new Map(), avgTrip: 600 });
    expect(quick - mine[0].desire!).toBeCloseTo(commutePoints(120) - commutePoints(600), 0);
  });
});

describe('subdivide on the edge of your land', () => {
  it('lines your side of a boundary street with houses, and leaves the neighbour side alone', () => {
    const w = new World();
    buildRegion(w);
    const plot = w.plots!.at({ x: -3750, y: 250 });
    w.plots!.as('ann');
    expect(applyCommand(w, { t: 'claim', plot }).ok).toBe(true);
    // Along the plot's east edge (x = -3500): the far side is a plot nobody holds.
    const r = applyCommand(w, { t: 'road', c: straight({ x: -3500, y: 60 }, { x: -3500, y: 440 }), type: 'street', level: 0, bridge: 'auto' });
    expect(r.ok, r.text).toBe(true);
    w.commit();
    const before = new Set(w.buildings.keys());
    const s = applyCommand(w, { t: 'subdivide', p: { x: -3500, y: 250 } });
    expect(s, s.text).toMatchObject({ ok: true });
    const built = [...w.buildings.values()].filter((b) => !before.has(b.id));
    expect(built.length).toBeGreaterThan(5);
    for (const b of built) expect(w.plots!.ownerAt(centreOf(b))).toBe('ann');
  });
});
