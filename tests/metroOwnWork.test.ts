import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { commandFootprint } from '../src/online/metroFootprint';
import { metroRefusal, metroRegions, MetroLock } from '../src/world/metroLock';
import { WorkNear, workIn, withoutOwn } from '../src/world/ownWork';
import { stitchPlaces } from '../src/world/placeBook';
import { surveyPlaces, type PlaceBuilding } from '../src/world/places';
import { cell, cellToPlane, fromCell, planeToCell } from '../src/world/plane';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

/**
 * Justin, 2026-11-20: "When I built a neighborhood and it connected to a nearby metro area I got locked out of building more in it
 * because the metro area was owned by someone else." Bob's neighbourhood grows up against Ann's town and his road joins hers: the
 * survey makes them one urban area, named by Ann's pin only, so the metro kept for Ann took in Bob's streets too. Bob keeps
 * building round his own work; Ann's part of the metro stays hers.
 */
describe('a neighbourhood that has grown into someone else\'s metro', () => {
  // Cell (3, 3)'s own metres, and a world whose empty land at X is that cell's x = 0.
  const c = cell(3, 3), X = -3600;
  let nextId = 1;
  const lot = (x: number, y: number): PlaceBuilding => ({ id: nextId++, ox: x, oy: y - 5, ux: 1, uy: 0, vx: 0, vy: 1, w: 10, d: 10, households: 4, jobs: 0 });
  // Ann's town, 700 m across, and Bob's neighbourhood right against its east side, 500 m across: one built-up patch.
  const lots: PlaceBuilding[] = [];
  for (let x = 50; x < 700; x += 100) for (let y = 50; y < 700; y += 100) lots.push(lot(x, y));
  for (let x = 750; x < 1200; x += 100) for (let y = 50; y < 700; y += 100) lots.push(lot(x, y));
  const { report } = surveyPlaces({ buildings: lots, half: c.half, pins: [{ id: 'ann-town', x: 300, y: 300 }], day: 1 });
  const book = stitchPlaces([{ world: 'w', row: 3, col: 3, report }], [{ id: 'ann-town', name: 'Annville', ...fromCell(c, { x: 300, y: 300 }) }]);
  const metros = metroRegions(book, new Map([['ann-town', { owner: 'ann', by: 'Ann' }]]));
  const toPlane = (p: { x: number; y: number }) => cellToPlane(c, { x: p.x - X, y: p.y });
  const toLocal = (q: { x: number; y: number }) => { const p = planeToCell(c, q); return { x: p.x + X, y: p.y }; };

  const road = (x0: number, y0: number, x1: number, y1: number): Command => ({ t: 'road', c: straight({ x: X + x0, y: y0 }, { x: X + x1, y: y1 }), type: 'street', level: 0, bridge: 'auto' });
  function run(w: World, player: string, cmd: Command) {
    w.plots!.as(player);
    const r = applyCommand(w, cmd);
    if (r.ok) w.commit();
    return r;
  }
  /** Ann's street and Bob's, built before the metro grew over them, and Bob's road joining his to hers. */
  function setup() {
    const w = new World();
    buildRegion(w);
    w.plots!.sharedWorld = true;
    for (const [who, cmd] of [['ann', road(300, 100, 300, 450)], ['bob', road(850, 100, 850, 450)], ['bob', road(1050, 100, 1050, 450)], ['bob', road(850, 450, 600, 450)], ['bob', road(600, 450, 300, 450)]] as const) {
      const r = run(w, who, cmd);
      expect(r.ok, r.text).toBe(true);
    }
    w.metroLock = new MetroLock(metros, toPlane);
    return w;
  }

  it('is one metro, kept for Ann, over Bob\'s streets too (how he was shut out)', () => {
    expect(metros).toHaveLength(1);
    expect(metros[0].owners).toEqual(['ann']);
    const lock = new MetroLock(metros, toPlane);
    expect(lock.at({ x: X + 950, y: 300 })).toHaveLength(1);
    expect(lock.at({ x: X + 300, y: 300 })).toHaveLength(1);
    // (with nothing to say who built what, that is all the lock knows)
    expect(lock.barring([{ x: X + 950, y: 300 }], 'bob')).not.toBeNull();
  });

  it('lets Bob go on building in his own neighbourhood', () => {
    const w = setup();
    const zoned = run(w, 'bob', { t: 'zone', p: { x: X + 865, y: 300 }, zone: 'res-low' });
    expect(zoned.ok, zoned.text).toBe(true);
    const between = run(w, 'bob', road(850, 300, 1050, 300));
    expect(between.ok, between.text).toBe(true);
    const lanes = run(w, 'bob', { t: 'lanes', p: { x: X + 1050, y: 200 }, d: 1 });
    expect(lanes.ok, lanes.text).toBe(true);
    const park = run(w, 'bob', { t: 'place', kind: 'park', p: { x: X + 1070, y: 380 } });
    expect(park.ok, park.text).toBe(true);
  });

  it('still keeps him out of Ann\'s part of it', () => {
    const w = setup(), segs = w.net.segs.size, refusal = metroRefusal(metros[0]);
    expect(run(w, 'bob', road(350, 150, 350, 400)).text).toBe(refusal);
    expect(run(w, 'bob', { t: 'place', kind: 'fire', p: { x: X + 280, y: 300 } }).text).toBe(refusal);
    // (nor can a road of his reach in from his side as far as hers)
    expect(run(w, 'bob', road(820, 250, 450, 250)).text).toBe(refusal);
    expect(w.net.segs.size).toBe(segs);
    // and Ann builds anywhere in her metro, as before
    expect(run(w, 'ann', road(500, 150, 500, 400)).ok).toBe(true);
    // (someone with no work there at all is kept out of all of it)
    expect(run(w, 'carl', road(950, 150, 950, 400)).text).toBe(refusal);
  });

  it('agrees in the browser: the check before sending, and the red wash', () => {
    const w = setup(), lock = new MetroLock(metros, toPlane), work = new WorkNear(workIn(w));
    const mine = commandFootprint(road(850, 300, 1050, 300)), hers = commandFootprint(road(350, 150, 350, 400));
    expect(lock.barring(mine, 'bob', work)).toBeNull();
    expect(lock.barring(hers, 'bob', work)).not.toBeNull();
    expect(lock.barring(mine, 'carl', work)).not.toBeNull();
    // The wash Bob sees leaves his streets out, and still covers Ann's.
    const washed = new MetroLock([withoutOwn(metros[0], 'bob', work, toPlane, toLocal)], toPlane);
    expect(washed.at({ x: X + 950, y: 300 })).toHaveLength(0);
    expect(washed.at({ x: X + 300, y: 300 })).toHaveLength(1);
    expect(washed.at({ x: X + 150, y: 150 })).toHaveLength(1);
  });
});
