import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { commandFootprint } from '../src/online/metroFootprint';
import { fillHoles, HOLE_SHARE, metroRefusal, metroRegions, MetroLock, rasterize, regionNearCell, regionRings, signedInOwners, solidRegion, THIN_BAND, type MetroRegion } from '../src/world/metroLock';
import { placeScopes, stitchPlaces } from '../src/world/placeBook';
import { surveyPlaces, type PlaceBuilding, type PlaceRoad } from '../src/world/places';
import { cell, cellToPlane, fromCell } from '../src/world/plane';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

/** A square ring, anticlockwise (land) or clockwise (a hole), x0, y0, x1, y1 ... */
const square = (x0: number, y0: number, x1: number, y1: number, hole = false) => (hole ? [x0, y0, x0, y1, x1, y1, x1, y0] : [x0, y0, x1, y0, x1, y1, x0, y1]);
/** A square band, `w` thick, round the square x0..x1, y0..y1 (its outside edge). */
const band = (x0: number, y0: number, x1: number, y1: number, w: number) => [square(x0, y0, x1, y1), square(x0 + w, y0 + w, x1 - w, y1 - w, true)];
/** Is this point in the region? */
const inside = (r: MetroRegion, x: number, y: number) => new MetroLock([r]).at({ x, y }).length > 0;
const region = (owners: string[], rings: number[][], name = 'Annville'): MetroRegion => ({ key: name, name, owners, by: owners.map((o) => o.toUpperCase()), ...solidRegion(rings)! });

describe('metros made solid', () => {
  it('fills a hole all the way round, as a donut', () => {
    const g = rasterize(band(0, 0, 1000, 1000, 300), 50)!;
    const at = (x: number, y: number) => new MetroLock([{ key: '', name: '', owners: [], by: [], ...g }]).at({ x, y }).length;
    expect(at(500, 500)).toBe(0); // (the survey's outline has a hole there)
    expect(at(100, 500)).toBe(1);
    expect(fillHoles(g.rows, g.nx)).toBeGreaterThan(0);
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

  it('fills a hole made by two worlds\' outlines together (a ring of town across a border)', () => {
    // Two C shapes facing each other, each with no hole of its own.
    const west = [0, 0, 500, 0, 500, 300, 300, 300, 300, 700, 500, 700, 500, 1000, 0, 1000];
    const east = [500, 0, 1000, 0, 1000, 1000, 500, 1000, 500, 700, 700, 700, 700, 300, 500, 300];
    expect(inside(region(['ann'], [west, east]), 500, 500)).toBe(true);
  });

  it('draws the solid outline: one ring, no hole', () => {
    const r = region(['ann'], band(0, 0, 1000, 1000, 300));
    const rings = regionRings(r);
    expect(rings).toHaveLength(1);
    const xs = rings[0].pts.filter((_, k) => k % 2 === 0);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(-50);
    expect(Math.max(...xs)).toBeLessThanOrEqual(1050);
  });
});

describe('what a metro can claim', () => {
  it('does not fill a hole behind a band too thin to close it', () => {
    // One street of houses deep (100 m) round 500 m of nothing: under 2 * THIN_BAND + 1 squares.
    expect(100).toBeLessThan((2 * THIN_BAND + 1) * 50);
    expect(inside(region(['ann'], band(0, 0, 700, 700, 100)), 350, 350)).toBe(false);
    // Two streets deep, round a smaller middle: a town round its park.
    expect(inside(region(['ann'], band(0, 0, 900, 900, 250)), 450, 450)).toBe(true);
  });

  it('does not let a big city claim land with a thin loop off it', () => {
    // A solid city 3 km across, and a loop 100 m thick off its east side round a square kilometre of nothing.
    const city = square(0, 0, 3000, 3000), loop = band(3000, 1000, 4200, 2200, 100);
    const r = region(['ann'], [city, ...loop]);
    expect(inside(r, 1500, 1500)).toBe(true);
    expect(inside(r, 3600, 1600)).toBe(false);
    // (the same loop built up thick enough is the city's)
    expect(inside(region(['ann'], [city, ...band(3000, 1000, 4200, 2200, 300)]), 3600, 1600)).toBe(true);
  });

  it('does not fill a hole much bigger than what is built round it', () => {
    // A band 300 m thick round 4.4 km of nothing: thick enough, but the hole is over three times what is built.
    const r = region(['ann'], band(0, 0, 5000, 5000, 300));
    expect(inside(r, 2500, 2500)).toBe(false);
    expect(inside(r, 150, 2500)).toBe(true);
    // (just under HOLE_SHARE of it, it is filled)
    const side = 3000, hole = Math.floor(Math.sqrt((HOLE_SHARE * side * side) / (1 + HOLE_SHARE)) / 50) * 50 - 50, w = (side - hole) / 2;
    expect(inside(region(['ann'], band(0, 0, side, side, w)), side / 2, side / 2)).toBe(true);
  });

  it('works for a city of any size, with a park in proportion', () => {
    // 300 km across with a park 100 km across in the middle: nothing caps how big a metro can be.
    const big = 300_000, park = 100_000, a = (big - park) / 2;
    const t0 = performance.now(), r = region(['ann'], band(0, 0, big, big, a));
    expect(performance.now() - t0).toBeLessThan(5000);
    expect(r.step).toBe(50);
    expect(inside(r, big / 2, big / 2)).toBe(true);
    expect(inside(r, -100, big / 2)).toBe(false);
    // Each world is sent only its part.
    const c = cell(0, 0), part = regionNearCell({ ...r, x0: r.x0 + c.x - big / 2, y0: r.y0 + c.y - big / 2 }, c, 500)!;
    expect(part.nx * part.ny).toBeLessThan(2.5e6);
    expect(new MetroLock([part]).at({ x: c.x, y: c.y })).toHaveLength(1);
    expect(regionRings(r).length).toBe(1);
  });
});

describe('a town round a park, from its buildings', () => {
  let nextId = 1;
  const lot = (x: number, y: number, households: number): PlaceBuilding => ({ id: nextId++, ox: x, oy: y - 5, ux: 1, uy: 0, vx: 0, vy: 1, w: 10, d: 10, households, jobs: 0 });
  // Houses on a ring of 100 m squares, 1.7 km across and 400 m deep, round an empty middle 900 m across: wider than the survey's closing bridges.
  const buildings: PlaceBuilding[] = [];
  for (let x = 50; x < 1700; x += 100) for (let y = 50; y < 1700; y += 100) if (x < 400 || x > 1300 || y < 400 || y > 1300) buildings.push(lot(x, y, 4));
  const c = cell(3, 3), pins = [{ id: 'p', name: 'Annville', ...fromCell(c, { x: 50, y: 50 }) }];
  const metrosOf = (bs: PlaceBuilding[], roads: PlaceRoad[] = []) => {
    const { report } = surveyPlaces({ buildings: bs, half: c.half, pins: [{ id: 'p', x: 50, y: 50 }], day: 1, roads });
    const book = stitchPlaces([{ world: 'w', row: 3, col: 3, report }], pins);
    return { report, book, metros: metroRegions(book, new Map([['p', { owner: 'ann', by: 'Ann' }]])) };
  };
  const { report, book, metros } = metrosOf(buildings);
  const atIn = (m: MetroRegion[]) => (x: number, y: number) => new MetroLock(m, (p) => cellToPlane(c, p)).at({ x, y });
  const at = atIn(metros);

  it('keeps a town only for its owners signed in to an account', () => {
    // Two names in one town: Ann's (an account) and Gus's (a guest).
    const two = [...pins, { id: 'q', name: 'Gusford', ...fromCell(c, { x: 1650, y: 1650 }) }];
    const { report: r2 } = surveyPlaces({ buildings, half: c.half, pins: [{ id: 'p', x: 50, y: 50 }, { id: 'q', x: 1650, y: 1650 }], day: 1 });
    const b2 = stitchPlaces([{ world: 'w', row: 3, col: 3, report: r2 }], two);
    const owners = [{ id: 'p', owner: 'ann', by: 'Ann' }, { id: 'q', owner: 'gus', by: 'Gus' }];
    const guests = new Set(['gus']), mixed = metroRegions(b2, signedInOwners(owners, (id) => guests.has(id)));
    expect(mixed).toHaveLength(1);
    expect(mixed[0].owners).toEqual(['ann']);
    const lock = new MetroLock(mixed, (p) => cellToPlane(c, p));
    expect(lock.barring([{ x: 850, y: 850 }], 'ann')).toBeNull();
    expect(lock.barring([{ x: 850, y: 850 }], 'gus')).not.toBeNull();
    // All guests: nothing kept.
    guests.add('ann');
    expect(metroRegions(b2, signedInOwners(owners, (id) => guests.has(id)))).toEqual([]);
  });

  it('has a hole in its survey, and none in its metro', () => {
    expect(report.patches).toHaveLength(1);
    expect(report.patches[0].rings.length).toBeGreaterThan(1);
    expect(metros).toHaveLength(1);
    expect(metros[0].owners).toEqual(['ann']);
    expect(at(850, 850)).toHaveLength(1);
    expect(at(150, 850)).toHaveLength(1);
    expect(at(2500, 850)).toHaveLength(0);
  });

  it('draws the card\'s metro solid', () => {
    const plain = placeScopes(book, 'p', (x) => x)!, solid = placeScopes(book, 'p', (x) => x, metros)!;
    expect(plain.metro.rings.length).toBeGreaterThan(1);
    expect(solid.metro.rings).toHaveLength(1);
    expect(solid.metro.people).toBe(plain.metro.people);
  });

  /** A road's points, every 40 m, as placeRoads gives them. */
  const along = (x0: number, y0: number, x1: number, y1: number) => { const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 40); return Array.from({ length: n + 1 }, (_, k) => ({ x: x0 + ((x1 - x0) * k) / n, y: y0 + ((y1 - y0) * k) / n })); };
  /** A square ring road, as streets. */
  const ringRoad = (x0: number, y0: number, x1: number, y1: number): PlaceRoad[] => [along(x0, y0, x1, y0), along(x1, y0, x1, y1), along(x1, y1, x0, y1), along(x0, y1, x0, y0)].map((pts) => ({ highway: false, pts }));

  it('claims nothing inside a ring road, however big', () => {
    // A small town in the corner, and a ring road 8 km round from it.
    const town = Array.from({ length: 30 }, (_, k) => lot(50 + (k % 6) * 100, 50 + Math.floor(k / 6) * 100, 4));
    const m = metrosOf(town, ringRoad(0, 0, 8000, 8000)).metros, here = atIn(m);
    expect(m).toHaveLength(1);
    expect(here(250, 250)).toHaveLength(1);
    expect(here(4000, 4000)).toHaveLength(0);
    expect(here(4000, 20)).toHaveLength(0);
  });

  it('claims nothing inside a ring of houses one lot deep', () => {
    // A house on every 100 m square of a ring road 3 km round, and nothing inside.
    const ring: PlaceBuilding[] = [];
    for (let k = 50; k < 3000; k += 100) ring.push(lot(k, 50, 4), lot(k, 2950, 4), lot(50, k, 4), lot(2950, k, 4));
    const m = metrosOf(ring, ringRoad(0, 0, 3000, 3000)).metros, here = atIn(m);
    expect(m).toHaveLength(1);
    expect(here(50, 1500)).toHaveLength(1);
    expect(here(1500, 1500)).toHaveLength(0);
    expect(here(400, 400)).toHaveLength(0);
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
  /**
   * The shared world, with a road of bob's already where ann's metro will be, a road of ann's (her town, at X + 150), and ann's metro
   * over them (the box x0 + 100 .. x0 + 500).
   */
  function setup(regions?: MetroRegion[], admins: string[] = []) {
    const w = new World();
    buildRegion(w);
    w.plots!.sharedWorld = true;
    expect(run(w, 'bob', road(X + 300, -50, X + 300, 150)).ok).toBe(true);
    expect(run(w, 'ann', road(X + 150, -50, X + 150, 350)).ok).toBe(true);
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
    // (by ann's road: her town's, not his)
    expect(run(w, 'bob', { t: 'zone', p: { x: X + 165, y: 250 }, zone: 'res-low' }).text).toBe(metroRefusal(ann));
    expect(run(w, 'bob', { t: 'place', kind: 'fire', p: { x: X + 130, y: 250 } }).text).toBe(metroRefusal(ann));
    expect(run(w, 'bob', { t: 'subdivide', p: { x: X + 150, y: 250 } }).text).toBe(metroRefusal(ann));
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
    // A metro of carl's starting just past the tap, under the back of that lot, and carl's road in it behind the lot.
    const back = Math.max(fire.ox, fire.ox + fire.vx * fire.d), carl = region(['carl'], [square(X + 745, -400, back + 300, 600)], 'Carlton');
    expect(back).toBeGreaterThan(X + 750);
    const carlRoad = run(w, 'carl', road(back + 20, -100, back + 20, 300));
    expect(carlRoad.ok, carlRoad.text).toBe(true);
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
    const { w } = setup();
    expect(run(w, 'ann', road(X + 200, 0, X + 200, 300)).ok).toBe(true);
    // (ann's road is ann's: bob may not touch it, metro or no metro)
    expect(run(w, 'bob', { t: 'bulldoze', p: { x: X + 200, y: 150 } }).ok).toBe(false);
    // bob's road from before stays his to take away
    const cleared = run(w, 'bob', { t: 'bulldoze', p: { x: X + 300, y: 50 } });
    expect(cleared.ok, cleared.text).toBe(true);
    // and, being his, to change (the land round a player's own work stays theirs: ownWork.ts)
    expect(run(w, 'bob', { t: 'lanes', p: { x: X + 300, y: 120 }, d: 1 }).ok).toBe(true);
    // but not ann's
    expect(run(w, 'bob', { t: 'lanes', p: { x: X + 150, y: 120 }, d: 1 }).ok).toBe(false);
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
