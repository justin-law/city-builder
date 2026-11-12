import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { commandFootprint } from '../src/online/metroFootprint';
import { fillHoles, metroRefusal, metroRegions, MetroLock, rasterize, regionRings, solidRegion, type MetroRegion } from '../src/world/metroLock';
import { placeScopes, stitchPlaces } from '../src/world/placeBook';
import { surveyPlaces, type PlaceBuilding } from '../src/world/places';
import { cell, cellToPlane, fromCell } from '../src/world/plane';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

/** A square ring, anticlockwise (land) or clockwise (a hole), x0, y0, x1, y1 ... */
const square = (x0: number, y0: number, x1: number, y1: number, hole = false) => (hole ? [x0, y0, x0, y1, x1, y1, x1, y0] : [x0, y0, x1, y0, x1, y1, x0, y1]);
/** Is this point in the region? */
const inside = (r: MetroRegion, x: number, y: number) => new MetroLock([r]).at({ x, y }).length > 0;
const region = (owners: string[], rings: number[][], name = 'Annville'): MetroRegion => ({ key: name, name, owners, by: owners.map((o) => o.toUpperCase()), ...solidRegion(rings)! });

describe('metros made solid', () => {
  it('fills a hole all the way round, as a donut', () => {
    const g = rasterize([square(0, 0, 1000, 1000), square(300, 300, 700, 700, true)])!;
    const at = (x: number, y: number) => g.mask[Math.floor((y - g.y0) / g.step) * g.nx + Math.floor((x - g.x0) / g.step)];
    expect(at(500, 500)).toBe(0); // (the survey's outline has a hole there)
    expect(at(100, 500)).toBe(1);
    expect(fillHoles(g.mask, g.nx, g.ny)).toBeGreaterThan(0);
    expect(at(500, 500)).toBe(1);
    expect(at(-100, 500)).toBe(0);
  });

  it('leaves a bay open to the outside open, and rounds nothing off', () => {
    // A C: open on the east side.
    const c = [[0, 0, 1000, 0, 1000, 300, 300, 300, 300, 700, 1000, 700, 1000, 1000, 0, 1000]];
    const r = region(['ann'], c);
    expect(inside(r, 150, 500)).toBe(true);
    expect(inside(r, 600, 500)).toBe(false); // (the bay)
    expect(inside(r, 950, 500)).toBe(false); // (its mouth: no hull across it)
    // An L: its inner corner stays outside.
    const l = region(['ann'], [[0, 0, 1000, 0, 1000, 300, 300, 300, 300, 1000, 0, 1000]]);
    expect(inside(l, 800, 800)).toBe(false);
    expect(inside(l, 150, 800)).toBe(true);
  });

  it('fills a hole closed off only by squares touching at a corner', () => {
    // A ring of 100 m blocks, two of them meeting only corner to corner (as patches do, places.ts).
    const rings = [square(0, 0, 400, 100), square(0, 100, 100, 400), square(100, 300, 300, 400), square(300, 100, 400, 300)];
    const r = region(['ann'], rings);
    expect(inside(r, 200, 200)).toBe(true);
  });

  it('fills a hole made by two worlds\' outlines together (a ring of town across a border)', () => {
    // Two C shapes facing each other, each with no hole of its own.
    const west = [0, 0, 500, 0, 500, 200, 200, 200, 200, 800, 500, 800, 500, 1000, 0, 1000];
    const east = [500, 0, 1000, 0, 1000, 1000, 500, 1000, 500, 800, 800, 800, 800, 200, 500, 200];
    expect(inside(region(['ann'], [west, east]), 500, 500)).toBe(true);
  });

  it('draws the solid outline: one ring, no hole', () => {
    const r = region(['ann'], [square(0, 0, 1000, 1000), square(300, 300, 700, 700, true)]);
    const rings = regionRings(r);
    expect(rings).toHaveLength(1);
    const xs = rings[0].pts.filter((_, k) => k % 2 === 0);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(-50);
    expect(Math.max(...xs)).toBeLessThanOrEqual(1050);
  });
});

describe('a town round a park, from its buildings', () => {
  let nextId = 1;
  const lot = (x: number, y: number, households: number): PlaceBuilding => ({ id: nextId++, ox: x, oy: y - 5, ux: 1, uy: 0, vx: 0, vy: 1, w: 10, d: 10, households, jobs: 0 });
  // Houses on a ring of 100 m squares, 1.5 km across, round an empty middle 900 m across: wider than the survey's closing bridges.
  const buildings: PlaceBuilding[] = [];
  for (let x = 50; x < 1500; x += 100) for (let y = 50; y < 1500; y += 100) if (x < 300 || x > 1200 || y < 300 || y > 1200) buildings.push(lot(x, y, 4));
  const c = cell(3, 3), pins = [{ id: 'p', name: 'Annville', ...fromCell(c, { x: 50, y: 50 }) }];
  const { report } = surveyPlaces({ buildings, half: c.half, pins: [{ id: 'p', x: 50, y: 50 }], day: 1 });
  const book = stitchPlaces([{ world: 'w', row: 3, col: 3, report }], pins);
  const metros = metroRegions(book, new Map([['p', { owner: 'ann', by: 'Ann' }]]));
  const at = (x: number, y: number) => new MetroLock(metros, (p) => cellToPlane(c, p)).at({ x, y });

  it('has a hole in its survey, and none in its metro', () => {
    expect(report.patches).toHaveLength(1);
    expect(report.patches[0].rings.length).toBeGreaterThan(1);
    expect(metros).toHaveLength(1);
    expect(metros[0].owners).toEqual(['ann']);
    expect(at(750, 750)).toHaveLength(1);
    expect(at(150, 750)).toHaveLength(1);
    expect(at(2500, 750)).toHaveLength(0);
  });

  it('draws the card\'s metro solid', () => {
    const plain = placeScopes(book, 'p', (x) => x)!, solid = placeScopes(book, 'p', (x) => x, metros)!;
    expect(plain.metro.rings.length).toBeGreaterThan(1);
    expect(solid.metro.rings).toHaveLength(1);
    expect(solid.metro.people).toBe(plain.metro.people);
  });
});

describe('building in someone else\'s metro', () => {
  const X = -3600;
  const road = (x0: number, y0: number, x1: number, y1: number): Command => ({ t: 'road', c: straight({ x: x0, y: y0 }, { x: x1, y: y1 }), type: 'street', level: 0, bridge: 'auto' });
  function run(w: World, player: string, cmd: Command) {
    w.plots!.as(player);
    const r = applyCommand(w, cmd);
    if (r.ok) w.commit();
    return r;
  }
  /** The shared world, with a road of bob's already where ann's metro will be, and ann's metro over it (the box x0 + 100 .. x0 + 500). */
  function setup(regions?: MetroRegion[], admins: string[] = []) {
    const w = new World();
    buildRegion(w);
    w.plots!.sharedWorld = true;
    expect(run(w, 'bob', road(X + 300, -50, X + 300, 150)).ok).toBe(true);
    const ann = region(['ann'], [square(X + 100, -100, X + 500, 400)]);
    w.metroLock = new MetroLock(regions ?? [ann], (p) => p, new Set(admins));
    return { w, ann };
  }

  it('turns away another player\'s road, zoning and building, and says whose it is', () => {
    const { w, ann } = setup();
    const segs = w.net.segs.size;
    const r = run(w, 'bob', road(X + 200, 0, X + 200, 300));
    expect(r.ok).toBe(false);
    expect(r.text).toBe(metroRefusal(ann));
    expect(r.text).toBe("That's inside Annville's metro area. Only ANN can build there.");
    expect(w.net.segs.size).toBe(segs);
    expect(run(w, 'bob', { t: 'zone', p: { x: X + 315, y: 50 }, zone: 'res-low' }).text).toBe(metroRefusal(ann));
    expect(run(w, 'bob', { t: 'place', kind: 'fire', p: { x: X + 340, y: 50 } }).text).toBe(metroRefusal(ann));
    expect(run(w, 'bob', { t: 'subdivide', p: { x: X + 300, y: 50 } }).text).toBe(metroRefusal(ann));
    expect(run(w, 'bob', { t: 'plants', kind: 'woods', r: 20, pts: [{ x: X + 200, y: 50 }] }).ok).toBe(false);
  });

  it('turns away a road from outside that would run into it, whole', () => {
    const { w } = setup();
    const segs = w.net.segs.size;
    expect(run(w, 'bob', road(X - 200, 200, X + 200, 200)).ok).toBe(false);
    // (a long stroke whose last piece goes in: none of it is built)
    const stroke: Command = { t: 'road', c: straight({ x: X - 600, y: 600 }, { x: X - 300, y: 600 }), then: [straight({ x: X - 300, y: 600 }, { x: X + 200, y: 300 })], type: 'street', level: 0, bridge: 'auto' };
    expect(run(w, 'bob', stroke).ok).toBe(false);
    expect(w.net.segs.size).toBe(segs);
    // (and stopping short of it is fine)
    expect(run(w, 'bob', road(X - 200, 200, X + 50, 200)).ok).toBe(true);
  });

  it('turns away a blueprint with any piece inside, whole', () => {
    const { w } = setup();
    const segs = w.net.segs.size;
    const r = run(w, 'bob', { t: 'blueprint', items: [road(X - 300, 700, X - 100, 700), road(X + 200, 0, X + 200, 300)] });
    expect(r.ok).toBe(false);
    expect(w.net.segs.size).toBe(segs);
  });

  it('turns away a building whose lot reaches in, though the tap was outside', () => {
    const { w } = setup([]);
    // (where a fire station by this road goes, with no metro)
    expect(run(w, 'ann', road(X + 700, -100, X + 700, 300)).ok).toBe(true);
    const before = new Set(w.buildings.keys());
    expect(run(w, 'ann', { t: 'place', kind: 'fire', p: { x: X + 740, y: 100 } }).ok).toBe(true);
    const fire = [...w.buildings.values()].find((b) => !before.has(b.id))!;
    w.plots!.as('ann');
    expect(applyCommand(w, { t: 'bulldoze', p: { x: fire.ox + fire.vx * fire.d * 0.5, y: fire.oy + fire.vy * fire.d * 0.5 } }).ok).toBe(true);
    w.commit();
    // A metro of carl's starting just past the tap, under the back of that lot.
    const back = Math.max(fire.ox, fire.ox + fire.vx * fire.d), carl = region(['carl'], [square(X + 745, -400, back + 300, 600)], 'Carlton');
    expect(back).toBeGreaterThan(X + 750);
    w.metroLock = new MetroLock([carl]);
    const n = w.buildings.size;
    const r = run(w, 'ann', { t: 'place', kind: 'fire', p: { x: X + 740, y: 100 } });
    expect(r.text).toBe(metroRefusal(carl));
    expect(w.buildings.size).toBe(n);
  });

  it('lets the owner build there, and an admin', () => {
    const { w } = setup(undefined, ['root']);
    expect(run(w, 'ann', road(X + 200, 0, X + 200, 300)).ok).toBe(true);
    expect(run(w, 'ann', { t: 'zone', p: { x: X + 215, y: 150 }, zone: 'res-low' }).ok).toBe(true);
    expect(run(w, 'root', road(X + 450, 0, X + 450, 300)).ok).toBe(true);
  });

  it('lets a player clear their own work there, and nothing more', () => {
    const { w, ann } = setup();
    expect(run(w, 'ann', road(X + 200, 0, X + 200, 300)).ok).toBe(true);
    // (ann's road is ann's: bob may not touch it, metro or no metro)
    expect(run(w, 'bob', { t: 'bulldoze', p: { x: X + 200, y: 150 } }).ok).toBe(false);
    // bob's road from before stays his to take away
    const cleared = run(w, 'bob', { t: 'bulldoze', p: { x: X + 300, y: 50 } });
    expect(cleared.ok, cleared.text).toBe(true);
    // but not to change
    expect(run(w, 'bob', { t: 'lanes', p: { x: X + 300, y: 120 }, d: 1 }).text).toBe(metroRefusal(ann));
  });

  it('lets a player join their own road that runs in from outside, outside', () => {
    const w = new World();
    buildRegion(w);
    w.plots!.sharedWorld = true;
    expect(run(w, 'bob', road(X - 140, 300, X + 240, 300)).ok).toBe(true);
    w.metroLock = new MetroLock([region(['ann'], [square(X + 100, -100, X + 500, 400)])]);
    // (a junction at X - 100: bob's old road is cut there, and the piece of it in ann's metro is a new piece, where it was)
    const r = run(w, 'bob', road(X - 100, 600, X - 100, 300));
    expect(r.ok, r.text).toBe(true);
    expect(run(w, 'bob', { t: 'zone', p: { x: X - 120, y: 315 }, zone: 'res-low' }).ok).toBe(true);
  });

  it('lets either owner build where two metros overlap, and neither into the other\'s', () => {
    const ann = region(['ann'], [square(X + 100, -100, X + 500, 400)], 'Annville');
    const bob = region(['bob'], [square(X + 400, -100, X + 900, 400)], 'Bobton');
    const { w } = setup([ann, bob]);
    // (in the overlap, x from 400 to 500)
    expect(run(w, 'ann', road(X + 430, 0, X + 430, 300)).ok).toBe(true);
    expect(run(w, 'bob', road(X + 470, 0, X + 470, 300)).ok).toBe(true);
    // (and each kept out of the other's own part)
    expect(run(w, 'bob', road(X + 150, 0, X + 150, 300)).text).toBe(metroRefusal(ann));
    expect(run(w, 'ann', road(X + 800, 0, X + 800, 300)).text).toBe(metroRefusal(bob));
    // (a third player out of both)
    expect(run(w, 'carl', road(X + 450, 350, X + 450, 380)).ok).toBe(false);
  });

  it('checks every place a command names, before it is sent', () => {
    const lock = new MetroLock([region(['ann'], [square(0, 0, 100, 100)])]);
    const across = commandFootprint({ t: 'road', c: straight({ x: -200, y: 50 }, { x: -10, y: 50 }), then: [straight({ x: -10, y: 50 }, { x: 20, y: 50 })], type: 'street', level: 0, bridge: 'auto' });
    expect(lock.barring(across, 'bob')).not.toBeNull();
    expect(lock.barring(across, 'ann')).toBeNull();
    expect(lock.barring(commandFootprint({ t: 'sculpt', mode: 'raise', r: 40, pts: [{ x: -20, y: 50 }] }), 'bob')).not.toBeNull();
    expect(lock.barring(commandFootprint({ t: 'sculpt', mode: 'raise', r: 10, pts: [{ x: -60, y: 50 }] }), 'bob')).toBeNull();
  });
});
