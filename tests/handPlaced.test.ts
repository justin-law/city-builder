import { afterAll, describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { centreOf, type Building, type BuildingKind } from '../src/world/buildings';
import { setMap } from '../src/world/maps';
import { buildNYC, buildRegion, MANHATTAN_STREET_BY_STREET, rebuildDowntown, restoreFirstManhattan } from '../src/world/region';
import { fromSave, toSave, type SaveData } from '../src/world/save';
import { World } from '../src/world/world';
import { setZone } from '../src/world/zoning';

/**
 * A building placed by hand from the Build menu stands until a player bulldozes it: nothing the simulation does
 * (developers buying out rezoned land, a downtown rebuilt), and no road, roundabout or interchange, takes it away.
 */
function run(w: World, player: string, cmd: Command) {
  w.plots!.as(player);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}
const road = (x0: number, y0: number, x1: number, y1: number): Command => ({ t: 'road', c: straight({ x: x0, y: y0 }, { x: x1, y: y1 }), type: 'street', level: 0, bridge: 'auto' });
const hour = (w: World, h: number, drivers = 0) => w.growth.hour(h, { drivers, employed: 0, approval: 60, segVolume: new Map() });

function sharedWorld(): World {
  const w = new World();
  buildRegion(w);
  w.plots!.sharedWorld = true;
  return w;
}
/** A region where Ann holds a plot with a street down it, and money to build. */
function regionWorld(): World {
  const w = new World();
  buildRegion(w);
  const p = w.plots!;
  p.as('ann');
  p.grant('ann', 500);
  p.pay('ann', 20_000_000);
  expect(applyCommand(w, { t: 'claim', plot: p.at({ x: -3750, y: 250 }) }).ok).toBe(true);
  expect(run(w, 'ann', road(-3750, 50, -3750, 450)).ok).toBe(true);
  return w;
}
const placed = (w: World, kind: BuildingKind, who: string) => [...w.buildings.values()].find((b) => b.kind === kind && b.handPlaced && (b.owner ?? who) === who);

describe('buildings placed by hand', () => {
  afterAll(() => { setMap('region'); });

  it('are marked as placed by hand when placed (shared world and region), and nothing else is', () => {
    const w = sharedWorld();
    run(w, 'ann', road(-3750, 0, -3750, 300));
    expect(run(w, 'ann', { t: 'place', kind: 'park', p: { x: -3725, y: 150 } }).ok).toBe(true);
    expect(placed(w, 'park', 'ann')).toBeDefined();
    expect(run(w, 'ann', { t: 'subdivide', p: { x: -3750, y: 250 } }).ok).toBe(true);
    expect([...w.buildings.values()].filter((b) => b.kind === 'house' && b.owner === 'ann').every((b) => !b.handPlaced)).toBe(true);
    const r = regionWorld();
    expect(run(r, 'ann', { t: 'place', kind: 'police', p: { x: -3725, y: 250 } }).ok).toBe(true);
    expect(placed(r, 'police', 'ann')).toBeDefined();
  }, 30_000);

  it('keep the mark through a save and load, and through what the server sends', () => {
    const w = sharedWorld();
    run(w, 'ann', road(-3750, 0, -3750, 300));
    run(w, 'ann', { t: 'place', kind: 'park', p: { x: -3725, y: 150 } });
    const park = placed(w, 'park', 'ann')!;
    const w2 = new World();
    fromSave(JSON.parse(JSON.stringify(toSave(w, 'region', 0))) as SaveData, w2);
    expect(w2.buildings.get(park.id)?.handPlaced).toBe(true);
    // (the server sends whole buildings to each player: see protocol.ts, 'world' add)
    expect((JSON.parse(JSON.stringify(park)) as Building).handPlaced).toBe(true);
  }, 30_000);

  it('are not bought out by developers when their frontage is rezoned', () => {
    const w = new World();
    w.addRoad(straight({ x: -1300, y: 300 }, { x: -200, y: 300 }), 'avenue', 0);
    w.addRoad(straight({ x: -1300, y: -300 }, { x: -200, y: -300 }), 'avenue', 0);
    w.commit();
    const main = [...w.net.segs.values()].find((s) => w.net.pointAt(s, 0.5).y > 0)!;
    // One house placed by hand (as the Build menu does), then the rest of the frontage grown as zoned.
    const plan = w.planAt('house', { x: -750, y: 320 }, undefined, true, 'medium')!;
    expect(plan.ok).toBe(true);
    plan.b.handPlaced = true;
    w.place(plan.b);
    const mine = plan.b;
    for (const s of w.net.segs.values()) setZone(s, 0, 'res-low');
    for (let k = 0; k < 400; k++) w.growth.placeHome();
    const side = mine.access!.side;
    const onMain = () => [...w.buildings.values()].filter((b) => b.access?.seg === main.id && b.access.side === side);
    const houses = onMain().filter((b) => b.kind === 'house').length;
    expect(houses).toBeGreaterThan(5);
    setZone(main, side, 'com-med');
    w.commit();
    expect(w.growth.misfit(mine)).toBeNull();
    const news: string[] = [];
    for (let h = 8; h < 8 + 24 * 3; h++) news.push(...hour(w, h, 300));
    expect(news.some((n) => /bought out/.test(n))).toBe(true);
    expect(onMain().filter((b) => b.kind === 'house').length).toBeLessThan(houses);
    expect(w.buildings.get(mine.id)).toBe(mine);
  }, 60_000);

  it('are not cleared by a blueprint that rezones their frontage, nor by a blueprint park over them', () => {
    const w = sharedWorld();
    run(w, 'ann', road(-3750, 0, -3750, 300));
    expect(run(w, 'ann', { t: 'zone', p: { x: -3735, y: 150 }, zone: 'res-low' }).ok).toBe(true);
    expect(run(w, 'ann', { t: 'place', kind: 'house', p: { x: -3735, y: 150 } }).ok).toBe(true);
    const house = placed(w, 'house', 'ann')!;
    const r = run(w, 'ann', { t: 'blueprint', items: [{ t: 'zone', p: { x: -3735, y: centreOf(house).y }, zone: 'industrial' }] });
    expect(r.ok, r.text).toBe(true);
    expect(w.buildings.has(house.id)).toBe(true);
    run(w, 'ann', { t: 'blueprint', items: [{ t: 'place', kind: 'park', p: centreOf(house) }] });
    expect(w.buildings.has(house.id)).toBe(true);
  }, 30_000);

  it('do not make way for another building placed over them in the shared world', () => {
    const w = sharedWorld();
    // (a stub of a street, about one lot long: nowhere to slide along to)
    run(w, 'ann', road(-3750, 0, -3750, 50));
    run(w, 'ann', { t: 'place', kind: 'park', p: { x: -3725, y: 25 } });
    const park = placed(w, 'park', 'ann')!;
    const r = run(w, 'ann', { t: 'place', kind: 'park', p: centreOf(park) });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/placed there by hand/);
    expect(w.buildings.has(park.id)).toBe(true);
    // (a guest's gives way to a signed-in player, as to their bulldozer: see sharedWorld.test.ts)
  }, 30_000);

  it('stop a road being built through them, in the shared world and the region', () => {
    const w = sharedWorld();
    run(w, 'ann', road(-3750, 0, -3750, 300));
    run(w, 'ann', { t: 'place', kind: 'park', p: { x: -3725, y: 150 } });
    const park = placed(w, 'park', 'ann')!, c = centreOf(park);
    const r = run(w, 'ann', road(-3800, c.y, -3600, c.y));
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/placed there by hand/);
    expect(w.buildings.has(park.id)).toBe(true);
    // (in a blueprint too)
    run(w, 'ann', { t: 'blueprint', items: [road(-3800, c.y, -3600, c.y)] });
    expect(w.buildings.has(park.id)).toBe(true);

    const g = regionWorld();
    expect(run(g, 'ann', { t: 'place', kind: 'police', p: { x: -3725, y: 250 } }).ok).toBe(true);
    const police = placed(g, 'police', 'ann')!, q = centreOf(police);
    const cash = g.plots!.cash;
    const t = run(g, 'ann', road(-3740, q.y, -3550, q.y));
    expect(t.ok).toBe(false);
    expect(t.text).toMatch(/placed there by hand/);
    expect(g.buildings.has(police.id)).toBe(true);
    expect(g.plots!.cash).toBe(cash);
  }, 60_000);

  it('stop a roundabout being built over them', () => {
    const w = new World();
    for (const [a, b] of [[{ x: -200, y: 0 }, { x: 0, y: 0 }], [{ x: 0, y: 0 }, { x: 200, y: 0 }], [{ x: 0, y: 0 }, { x: 0, y: 200 }]]) w.addRoad(straight(a, b), 'street', 0);
    w.commit();
    const j = w.junctionAt({ x: 0, y: 0 })!;
    // (the first lot by the junction that a large roundabout would take)
    let mine: Building | undefined;
    for (let k = 0; k < 12 && !mine; k++) {
      const p = w.planAt('house', { x: 20 + k * 5, y: 15 }, undefined, false, 'medium');
      if (!p?.ok) continue;
      w.place(p.b);
      if (w.roundaboutVictims(j.id, 2).includes(p.b)) mine = p.b; else w.buildings.delete(p.b.id);
    }
    expect(mine).toBeDefined();
    mine!.handPlaced = true;
    expect(w.makeRoundabout(j.id, 2)).toMatch(/placed there by hand/);
    expect(w.buildings.has(mine!.id)).toBe(true);
    // Without the mark, it would have been bought out.
    delete mine!.handPlaced;
    expect(w.makeRoundabout(j.id, 2)).toBeNull();
    expect(w.buildings.has(mine!.id)).toBe(false);
  });

  it('keep a saved region\'s downtown as it is rather than rebuild over them', () => {
    const w = new World();
    buildRegion(w);
    const b = [...w.buildings.values()].find((o) => Math.hypot(o.ox + 500, o.oy) < 300)!;
    b.handPlaced = true;
    const n = w.buildings.size;
    w.downtownDesign = 1;
    expect(rebuildDowntown(w)).toBe(false);
    expect(w.buildings.size).toBe(n);
    expect(w.buildings.get(b.id)).toBe(b);
  }, 30_000);

  it('keep Manhattan as it is rather than put the first one back over them', () => {
    setMap('nyc');
    const w = new World();
    buildNYC(w);
    w.manhattanDesign = MANHATTAN_STREET_BY_STREET;
    // (one of the shared buildings on the island, nobody's land)
    const b = [...w.buildings.values()].find((o) => o.kind === 'tower' && !w.plots!.ownerAt(centreOf(o)))!;
    b.handPlaced = true;
    const n = w.buildings.size;
    expect(restoreFirstManhattan(w)).toBe(false);
    expect(w.buildings.size).toBe(n);
    setMap('region');
  }, 60_000);

  it('still go when a player bulldozes them, in the shared world and the region', () => {
    const w = sharedWorld();
    run(w, 'ann', road(-3750, 0, -3750, 300));
    run(w, 'ann', { t: 'place', kind: 'park', p: { x: -3725, y: 150 } });
    const park = placed(w, 'park', 'ann')!;
    expect(run(w, 'bob', { t: 'bulldoze', p: centreOf(park) }).ok).toBe(false);
    expect(run(w, 'ann', { t: 'bulldoze', p: centreOf(park) }).ok).toBe(true);
    expect(w.buildings.has(park.id)).toBe(false);

    const g = regionWorld();
    run(g, 'ann', { t: 'place', kind: 'police', p: { x: -3725, y: 250 } });
    const police = placed(g, 'police', 'ann')!;
    expect(run(g, 'ann', { t: 'bulldoze', p: centreOf(police) }).ok).toBe(true);
    expect(g.buildings.has(police.id)).toBe(false);
  }, 60_000);

  it('stand when their road is bulldozed, cut off but not cleared', () => {
    const w = sharedWorld();
    run(w, 'ann', road(-3750, 0, -3750, 300));
    run(w, 'ann', { t: 'place', kind: 'park', p: { x: -3725, y: 150 } });
    const park = placed(w, 'park', 'ann')!;
    for (let k = 0; k < 10 && w.net.nearestSeg({ x: -3750, y: 150 }, 4); k++) run(w, 'ann', { t: 'bulldoze', p: { x: -3750, y: 150 } });
    expect(w.net.nearestSeg({ x: -3750, y: 150 }, 4)).toBeNull();
    for (let h = 8; h < 8 + 24; h++) hour(w, h);
    expect(w.buildings.has(park.id)).toBe(true);
  }, 60_000);
});
