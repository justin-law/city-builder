import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyBlueprint } from '../src/online/blueprint';
import { applyCommand, type Command } from '../src/online/commands';
import { blueprintCost, energyCost } from '../src/online/shared';
import { centreOf } from '../src/world/buildings';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';
import { zoneOf } from '../src/world/zoning';

function run(w: World, player: string, cmd: Command) {
  w.plots!.as(player);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}
const road = (x0: number, y0: number, x1: number, y1: number, type: 'street' | 'avenue' = 'street'): Command => ({ t: 'road', c: straight({ x: x0, y: y0 }, { x: x1, y: y1 }), type, level: 0, bridge: 'auto' });

function sharedWorld(): World {
  const w = new World();
  buildRegion(w);
  w.plots!.sharedWorld = true;
  return w;
}

describe('blueprints in the shared world', () => {
  it('costs its pieces added up, and holds only the building tools', () => {
    const items: Command[] = [road(-3750, 0, -3750, 300), { t: 'zone', p: { x: -3735, y: 150 }, zone: 'res-low' }, { t: 'place', kind: 'park', p: { x: -3725, y: 250 } }];
    expect(blueprintCost(items)).toBe(3 + 1 + 2);
    expect(energyCost({ t: 'blueprint', items })).toBe(6);
    expect(blueprintCost([])).toBeNull();
    expect(blueprintCost([...items, { t: 'bulldoze', p: { x: 0, y: 0 } }])).toBeNull();
    expect(blueprintCost([{ t: 'route', stops: [{ x: 0, y: 0 }, { x: 10, y: 0 }] }])).toBeNull();
    expect(blueprintCost([{ t: 'blueprint', items }])).toBeNull();
    expect(blueprintCost('nonsense')).toBeNull();
  });

  it('builds roads, then zones and parks along them, in one go', () => {
    const w = sharedWorld();
    const segs = w.net.segs.size;
    const r = run(w, 'ann', { t: 'blueprint', items: [
      road(-3750, 0, -3750, 300),
      road(-3750, 150, -3600, 150),
      { t: 'zone', p: { x: -3735, y: 60 }, zone: 'res-low' },
      { t: 'place', kind: 'park', p: { x: -3675, y: 170 } },
    ] });
    expect(r.ok).toBe(true);
    expect(r.text).toMatch(/2 roads, 1 stretch zoned, 1 park/);
    expect(w.net.segs.size).toBeGreaterThan(segs);
    const s = w.net.nearestSeg({ x: -3750, y: 60 }, 4)!.seg;
    expect(s.owner).toBe('ann');
    expect(zoneOf(s, 1) ?? zoneOf(s, -1)).toBe('res-low');
    expect([...w.buildings.values()].some((b) => b.kind === 'park' && b.owner === 'ann')).toBe(true);
  });

  it('bulldozes your own work where it goes, but not what you placed by hand', () => {
    const w = sharedWorld();
    run(w, 'ann', road(-3750, 0, -3750, 300));
    run(w, 'ann', { t: 'subdivide', p: { x: -3750, y: 150 } });
    const house = [...w.buildings.values()].find((b) => b.kind === 'house' && b.owner === 'ann' && b.ox > -3750 && Math.abs(centreOf(b).y - 150) < 40)!;
    // A street right through a house of the subdivision: it makes way.
    const r = run(w, 'ann', { t: 'blueprint', items: [road(-3740, centreOf(house).y, -3600, centreOf(house).y)] });
    expect(r.ok).toBe(true);
    expect(r.text).toMatch(/building.? made way/);
    expect(w.buildings.has(house.id)).toBe(false);
    // A park placed by hand stays: the street is refused.
    const w2 = sharedWorld();
    run(w2, 'ann', road(-3750, 0, -3750, 300));
    run(w2, 'ann', { t: 'place', kind: 'park', p: { x: -3725, y: 150 } });
    const park = [...w2.buildings.values()].find((b) => b.kind === 'park' && b.owner === 'ann')!;
    const r2 = run(w2, 'ann', { t: 'blueprint', items: [road(-3800, centreOf(park).y, -3600, centreOf(park).y)] });
    expect(r2.ok).toBe(false);
    expect(r2.text).toMatch(/placed there by hand/);
    expect(w2.buildings.has(park.id)).toBe(true);
  });

  it('clears homes off frontage it zones for something else', () => {
    const w = sharedWorld();
    run(w, 'ann', road(-3750, 0, -3750, 300));
    run(w, 'ann', { t: 'zone', p: { x: -3735, y: 150 }, zone: 'res-low' });
    // A house the city grew on Ann's street (no owner of its own: it is hers, as the street is).
    const plan = w.planAt('house', { x: -3735, y: 150 }, 7, true)!;
    expect(plan.ok).toBe(true);
    w.place(plan.b);
    w.commit();
    const house = plan.b;
    expect(house.access).toBeTruthy();
    const r = run(w, 'ann', { t: 'blueprint', items: [{ t: 'zone', p: { x: -3735, y: 150 }, zone: 'com-low' }] });
    expect(r.ok).toBe(true);
    expect(w.buildings.has(house.id)).toBe(false);
    // The same zone again leaves what fits it standing.
    const plan2 = w.planAt('shops', { x: -3735, y: 150 }, 8, true)!;
    if (plan2.ok) {
      w.place(plan2.b);
      w.commit();
      expect(run(w, 'ann', { t: 'blueprint', items: [{ t: 'zone', p: { x: -3735, y: 60 }, zone: 'com-low' }] }).ok).toBe(true);
      expect(w.buildings.has(plan2.b.id)).toBe(true);
    }
  });

  it('is refused whole over someone else\'s work, and leaves everything as it was', () => {
    const w = sharedWorld();
    run(w, 'ann', road(-3750, 0, -3750, 300));
    run(w, 'bob', { t: 'place', kind: 'park', p: { x: -3725, y: 150 } });
    const park = [...w.buildings.values()].find((b) => b.owner === 'bob')!;
    const segs = w.net.segs.size, version = w.net.version, buildings = w.buildings.size;
    const r = run(w, 'ann', { t: 'blueprint', items: [road(-3600, 0, -3600, 300), road(-3800, centreOf(park).y, -3600, centreOf(park).y)] });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/Piece 2 of 2: .*someone else made.*Nothing was built/);
    expect(w.net.segs.size).toBe(segs);
    expect(w.net.version).toBeGreaterThan(version);
    expect(w.buildings.size).toBe(buildings);
    expect(w.net.nearestSeg({ x: -3600, y: 150 }, 4)).toBeNull();
    // A park over Bob's park is refused too.
    expect(run(w, 'ann', { t: 'blueprint', items: [{ t: 'place', kind: 'park', p: { x: -3725, y: 150 } }] }).ok).toBe(false);
    expect(w.buildings.has(park.id)).toBe(true);
  });

  it('previews every piece, marking the ones that cannot go', () => {
    const w = sharedWorld();
    w.plots!.as('ann');
    const out = applyBlueprint(w, [road(-3750, 0, -3750, 300), road(-3750, 0, -3750, 1300), { t: 'zone', p: { x: -3735, y: 150 }, zone: 'res-low' }], 'ann', { atomic: false });
    expect(out.failed.map((f) => f.k)).toEqual([1]);
    expect(out.failed[0].why).toMatch(/Too long/);
    expect(out.result.ok).toBe(true);
    expect(w.net.nearestSeg({ x: -3750, y: 150 }, 4)?.seg.owner).toBe('ann');
  });
});
