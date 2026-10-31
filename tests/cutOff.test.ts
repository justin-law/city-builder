import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand } from '../src/online/commands';
import { markHandPlaced } from '../src/online/shared';
import { CUT_OFF_HOURS } from '../src/world/growth';
import { buildRegion } from '../src/world/region';
import { fromSave, toSave, type SaveData } from '../src/world/save';
import { World } from '../src/world/world';
import { setZone } from '../src/world/zoning';

/**
 * What grew on zoned land and has had no road for a day comes down; what was placed by hand stands until bulldozed.
 */
const hours = (w: World, n: number, from = 8) => {
  const news: string[] = [];
  for (let h = from; h < from + n; h++) { news.push(...w.growth.hour(h, { drivers: 0, employed: 0, approval: 60, segVolume: new Map() })); w.commit(); }
  return news;
};
const A = { x: -1300, y: 300 }, B = { x: -200, y: 300 };

/** An avenue lined with houses grown on its zoning, and a park placed by hand beside it. */
function street(): { w: World; houses: number[]; park: number } {
  const w = new World();
  w.addRoad(straight(A, B), 'avenue', 0);
  w.commit();
  const plan = w.planAt('park', { x: -1250, y: 330 }, undefined, true, 'medium')!;
  expect(plan.ok).toBe(true);
  plan.b.handPlaced = true;
  w.place(plan.b);
  // (and a police station from before buildings placed by hand were marked so: never grown on zoning either)
  const police = w.planAt('police', { x: -1250, y: 270 }, undefined, true, 'medium')!;
  if (police.ok) w.place(police.b);
  for (const s of w.net.segs.values()) setZone(s, 0, 'res-low');
  for (let k = 0; k < 200; k++) w.growth.placeHome();
  w.commit();
  const houses = [...w.buildings.values()].filter((b) => b.kind === 'house').map((b) => b.id);
  expect(houses.length).toBeGreaterThan(5);
  return { w, houses, park: plan.b.id };
}
const cutOffRoad = (w: World) => { for (const s of [...w.net.segs.values()]) w.net.removeSeg(s.id); w.commit(); };

describe('buildings cut off from the roads', () => {
  it(`come down after ${CUT_OFF_HOURS} game hours with no road, if they grew on zoned land`, () => {
    const { w, houses, park } = street();
    const others = [...w.buildings.values()].filter((b) => b.kind !== 'house').map((b) => b.id);
    cutOffRoad(w);
    expect(w.buildings.get(houses[0])!.access).toBeNull();
    hours(w, CUT_OFF_HOURS - 1);
    expect(houses.every((id) => w.buildings.has(id))).toBe(true);
    expect(w.buildings.get(houses[0])!.cutOff).toBe(CUT_OFF_HOURS - 1);
    const news = hours(w, 1, 8 + CUT_OFF_HOURS - 1);
    expect(houses.some((id) => w.buildings.has(id))).toBe(false);
    expect(news.some((n) => /torn down/.test(n))).toBe(true);
    // What was placed by hand, and services nobody zones for, stand on, cut off.
    hours(w, 3 * CUT_OFF_HOURS, 100);
    expect(w.buildings.has(park)).toBe(true);
    expect(others.every((id) => w.buildings.has(id))).toBe(true);
  }, 60_000);

  it('stand if their road comes back in time, and start counting again from nothing', () => {
    const { w, houses } = street();
    cutOffRoad(w);
    hours(w, CUT_OFF_HOURS - 4);
    w.addRoad(straight(A, B), 'avenue', 0);
    w.commit();
    expect(w.buildings.get(houses[0])!.access).not.toBeNull();
    hours(w, 1, 50);
    expect(w.buildings.get(houses[0])!.cutOff).toBeUndefined();
    hours(w, 2 * CUT_OFF_HOURS, 60);
    expect(houses.every((id) => w.buildings.has(id))).toBe(true);
  }, 60_000);

  it('keep the count through a save and load', () => {
    const { w, houses } = street();
    cutOffRoad(w);
    hours(w, 10);
    const w2 = new World();
    fromSave(JSON.parse(JSON.stringify(toSave(w, 'sandbox', 0))) as SaveData, w2);
    expect(w2.buildings.get(houses[0])!.cutOff).toBe(10);
    hours(w2, CUT_OFF_HOURS - 10, 30);
    expect(houses.some((id) => w2.buildings.has(id))).toBe(false);
  }, 60_000);

  it('a shared world saved before buildings placed by hand were marked so has them marked on load, not a subdivision\'s houses', () => {
    const w = new World();
    buildRegion(w);
    w.plots!.sharedWorld = true;
    w.plots!.as('ann');
    const road = straight({ x: -3750, y: 0 }, { x: -3750, y: 300 });
    expect(applyCommand(w, { t: 'road', c: road, type: 'street', level: 0, bridge: 'auto' }).ok).toBe(true);
    w.commit();
    expect(applyCommand(w, { t: 'place', kind: 'shops', p: { x: -3725, y: 60 } }).ok).toBe(true);
    w.commit();
    expect(applyCommand(w, { t: 'subdivide', p: { x: -3750, y: 250 } }).ok).toBe(true);
    w.commit();
    const mine = [...w.buildings.values()].filter((b) => b.owner === 'ann');
    for (const b of mine) delete b.handPlaced;
    expect(markHandPlaced(w)).toBe(1);
    expect(mine.filter((b) => b.handPlaced).map((b) => b.kind)).toEqual(['shops']);
  }, 30_000);
});
