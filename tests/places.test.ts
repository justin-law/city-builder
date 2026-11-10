import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Pins } from '../server/pins';
import { Places } from '../server/places';
import { outlineZoom, OUTLINE_ZOOM_MAX, OUTLINE_ZOOM_MIN } from '../src/ui/placeOverlay';
import { areaName, mapTowns, METRO_NEAR, METRO_SHARE, peopleByWorld, placeScopes, stitchPlaces, type BookPin, type WorldReport } from '../src/world/placeBook';
import { BRIDGE_CELLS, GRACE_DAYS, JOIN_PER_HA, MIN_HOUSEHOLDS, outline, packMemory, PEOPLE_PER_HOUSEHOLD, peopleOf, STAY_PER_HA, surveyPlaces, unpackMemory, type PlaceBuilding, type PlaceMemory, type SurveyInput } from '../src/world/places';
import { cell, fromCell } from '../src/world/plane';
import { labelScale, labelStep, pickLabels } from '../src/world/settlements';

const HALF = 25000;
let nextId = 1;
/** A small lot whose middle is at (x, y). */
const lot = (x: number, y: number, households: number, jobs = 0, extra: Partial<PlaceBuilding> = {}): PlaceBuilding => ({ id: nextId++, ox: x, oy: y - 5, ux: 1, uy: 0, vx: 0, vy: 1, w: 10, d: 10, households, jobs, ...extra });
const survey = (o: Partial<SurveyInput> & Pick<SurveyInput, 'buildings'>) => surveyPlaces({ half: HALF, pins: [], day: 1, ...o });
/** A road's points, as placeRoads gives them: every 40 m. */
const along = (x0: number, y0: number, x1: number, y1: number) => { const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 40); return Array.from({ length: n + 1 }, (_, k) => ({ x: x0 + ((x1 - x0) * k) / n, y: y0 + ((y1 - y0) * k) / n })); };
const peopleIn = (r: ReturnType<typeof survey>['report']) => r.parts.reduce((s, p) => s + p.fig.households, 0);

describe('where a town stops', () => {
  it('counts people, by one constant', () => {
    expect(PEOPLE_PER_HOUSEHOLD).toBe(2.5);
    expect(peopleOf(100)).toBe(250);
  });

  it('makes houses 150 m apart one town, and 400 m apart two', () => {
    const at = (gap: number) => survey({ buildings: [lot(50, 50, 60), lot(50 + gap, 50, 60)] }).report.patches.length;
    expect(at(150)).toBe(1);
    expect(at(400)).toBe(2);
  });

  it('bridges a gap up to the closing, and no more', () => {
    // (squares 100 m across: a gap of as many squares as the closing reaches, each way)
    const span = (gapSquares: number) => survey({ buildings: [lot(50, 50, 60), lot(50 + (gapSquares + 1) * 100, 50, 60)] }).report.patches.length;
    expect(span(BRIDGE_CELLS * 2)).toBe(1);
    expect(span(BRIDGE_CELLS * 2 + 1)).toBe(2);
  });

  it('says a farmhouse is not a town, whatever is near', () => {
    expect(survey({ buildings: [lot(50, 50, MIN_HOUSEHOLDS - 1)] }).report.patches).toHaveLength(0);
    expect(survey({ buildings: [lot(50, 50, MIN_HOUSEHOLDS)] }).report.patches).toHaveLength(1);
  });

  it('counts a place too small to be a town towards the pin near it', () => {
    const { report } = survey({ buildings: [lot(50, 50, 10), lot(5000, 5000, 10)], pins: [{ id: 'a', x: 100, y: 100 }] });
    expect(report.parts).toEqual([]);
    expect(report.loose).toEqual({ a: 10 });
  });

  it('lets a bare highway join nothing, however close', () => {
    const buildings = () => [lot(50, 50, 60), lot(350, 50, 60)];
    const highway = { highway: true, pts: along(150, -500, 150, 500) };
    // (the same two towns join by themselves when nothing is between them)
    expect(survey({ buildings: buildings() }).report.patches).toHaveLength(1);
    expect(survey({ buildings: buildings(), roads: [highway] }).report.patches).toHaveLength(2);
    // Past the closing, a highway the whole way between them doesn't join them either.
    expect(survey({ buildings: [lot(50, 50, 60), lot(1050, 50, 60)], roads: [{ highway: true, pts: along(50, 50, 1050, 50) }] }).report.patches).toHaveLength(2);
  });

  it('lets a street across the highway join them', () => {
    const highway = { highway: true, pts: along(150, -500, 150, 500) };
    const street = { highway: false, pts: along(50, 50, 350, 50) };
    expect(survey({ buildings: [lot(50, 50, 60), lot(350, 50, 60)], roads: [highway, street] }).report.patches).toHaveLength(1);
  });

  it('does not bridge water, unless a street crosses it', () => {
    const river = (x: number) => x > 100 && x < 300, buildings = () => [lot(50, 50, 60), lot(350, 50, 60)];
    expect(survey({ buildings: buildings(), isWater: river }).report.patches).toHaveLength(2);
    expect(survey({ buildings: buildings(), isWater: river, roads: [{ highway: false, pts: along(50, 50, 350, 50) }] }).report.patches).toHaveLength(1);
  });

  it('does not join across a highway running on the diagonal', () => {
    const pts = along(-2000, -2000, 2000, 2000);
    expect(survey({ buildings: [lot(250, 50, 60), lot(50, 250, 60)], roads: [{ highway: true, pts }] }).report.patches).toHaveLength(2);
  });

  it('counts a street of houses, and leaves out a farm beside it', () => {
    // Seven houses to the hectare, on two streets of squares: a town, though it has fewer homes a hectare than the threshold's number.
    const street = Array.from({ length: 12 }, (_, k) => lot(50 + k * 100, 50, 7));
    const { report } = survey({ buildings: [...street, { ...lot(-700, 50, 0, 8), w: 140, d: 120 }] });
    expect(report.patches).toHaveLength(1);
    expect(report.parts[0].fig.households).toBe(84);
    expect(report.parts[0].fig.jobs).toBe(0);
    expect(survey({ buildings: [{ ...lot(50, 50, 0, 8), w: 140, d: 120 }] }).report.patches).toHaveLength(0);
  });

  it('gives a pin within 1 km the patch, and leaves one further off unnamed', () => {
    const buildings = () => [lot(50, 50, 60)];
    expect(survey({ buildings: buildings(), pins: [{ id: 'a', x: 900, y: 50 }] }).report.parts[0].pin).toBe('a');
    expect(survey({ buildings: buildings(), pins: [{ id: 'a', x: 1200, y: 50 }] }).report.parts[0].pin).toBeNull();
  });

  it('splits a patch with two pins by the nearest, and the shares add up to the patch', () => {
    const buildings = Array.from({ length: 20 }, (_, k) => lot(50 + k * 100, 50, 30, 5));
    const { report } = survey({ buildings, pins: [{ id: 'a', x: 50, y: 50 }, { id: 'b', x: 1950, y: 50 }] });
    expect(report.patches).toHaveLength(1);
    expect(report.parts.map((p) => p.pin).sort()).toEqual(['a', 'b']);
    expect(report.parts.map((p) => p.fig.households)).toEqual([300, 300]);
    expect(report.parts.reduce((s, p) => s + p.fig.jobs, 0)).toBe(100);
    expect(peopleIn(report)).toBe(600);
    expect(report.patches[0].households).toBe(600);
    const km2 = report.parts.reduce((s, p) => s + p.fig.km2, 0);
    expect(km2).toBeCloseTo(0.2, 2);
    for (const p of report.parts) expect(p.rings?.length).toBe(1);
  });

  it('holds a town to the land with no flicker from one house at the threshold', () => {
    // A square at the join threshold: in. A house less: still in, day after day. Below the lower one: out. And back only at the join threshold.
    const at = (n: number): PlaceBuilding[] => [lot(50, 50, 60), ...(n ? [lot(150, 50, 0, n)] : [])];
    const squares = (r: ReturnType<typeof survey>) => r.report.parts.reduce((s, p) => s + p.fig.km2, 0);
    let run = survey({ buildings: at(JOIN_PER_HA) });
    expect(squares(run)).toBeCloseTo(0.02, 3);
    for (let day = 2; day < 6; day++) {
      run = survey({ buildings: at(JOIN_PER_HA - 1), memory: run.memory, day });
      expect(squares(run)).toBeCloseTo(0.02, 3);
      run = survey({ buildings: at(JOIN_PER_HA), memory: run.memory, day });
      expect(squares(run)).toBeCloseTo(0.02, 3);
    }
    run = survey({ buildings: at(STAY_PER_HA), memory: run.memory, day: 7 });
    expect(squares(run)).toBeCloseTo(0.02, 3);
    run = survey({ buildings: at(STAY_PER_HA - 1), memory: run.memory, day: 8 });
    expect(squares(run)).toBeCloseTo(0.01, 3);
    run = survey({ buildings: at(JOIN_PER_HA - 1), memory: run.memory, day: 9 });
    expect(squares(run)).toBeCloseTo(0.01, 3);
  });

  it('keeps a part cut off from its town for three game days, then it has no name', () => {
    const left = () => lot(50, 50, 60), far = () => lot(5000, 50, 60), pins = [{ id: 'a', x: 50, y: 50 }];
    // One town. Then what joined them goes, and the other part is 5 km off.
    let run = survey({ buildings: [left(), far(), ...Array.from({ length: 49 }, (_, k) => lot(150 + k * 100, 50, 60))], pins, day: 10 });
    expect(run.report.parts).toHaveLength(1);
    const split = [left(), far()];
    const who = () => run.report.parts.find((p) => p.at.x > 1000);
    for (const day of [11, 12, 13]) {
      run = survey({ buildings: split, pins, day, memory: run.memory });
      expect(who()).toMatchObject({ pin: 'a', grace: true });
    }
    expect(day14(run, split, pins).parts.find((p) => p.at.x > 1000)?.pin).toBeNull();
    expect(GRACE_DAYS).toBe(3);
  });

  it('forgets the grace when the old town has gone', () => {
    const pins = [{ id: 'a', x: 50, y: 50 }], buildings = [lot(50, 50, 60), lot(150, 50, 60)];
    const run = survey({ buildings, pins, day: 1 });
    expect(survey({ buildings: [lot(150, 50, 60)], pins: [], day: 2, memory: run.memory }).report.parts[0].pin).toBeNull();
  });

  it('keeps what it remembers through the world file', () => {
    const run = survey({ buildings: [lot(50, 50, 60), lot(350, 50, 60)], pins: [{ id: 'a', x: 50, y: 50 }], day: 4 });
    const back = unpackMemory(JSON.parse(JSON.stringify(packMemory(run.memory))));
    expect([...back.mask].sort()).toEqual([...run.memory.mask].sort());
    expect([...back.credit].sort((a, b) => a[0] - b[0])).toEqual([...run.memory.credit].sort((a, b) => a[0] - b[0]));
  });

  it('figures income, happiness, commutes, jobs and who built it', () => {
    const a = lot(50, 50, 40, 10, { wealth: 0, desire: 50 }), b = lot(150, 50, 60, 0, { wealth: 2, desire: 100 });
    const { report } = survey({ buildings: [a, b], trips: new Map([[a.id, 600], [b.id, 1200]]), credit: (x) => (x === a ? 'ann' : undefined) });
    const f = report.parts[0].fig;
    expect(f.bands).toEqual([40, 0, 60]);
    expect(f.desire / f.households).toBe(80);
    expect(f.commute / f.commuters).toBe(960);
    expect(f.jobs).toBe(10);
    expect(f.builders).toEqual({ ann: 1 });
  });
});

/** The survey of the day after: three grace days are up. */
function day14(run: ReturnType<typeof survey>, buildings: PlaceBuilding[], pins: { id: string; x: number; y: number }[]) {
  return surveyPlaces({ half: HALF, pins, day: 14, memory: run.memory as PlaceMemory, buildings }).report;
}

describe('outlines', () => {
  const area = (r: number[]) => { let a = 0; for (let k = 0; k < r.length; k += 2) { const e = (k + 2) % r.length; a += r[k] * r[e + 1] - r[e] * r[k + 1]; } return a / 2; };
  it('runs round a block of squares, anticlockwise', () => {
    const n = 500, half = 25000, cell2 = 100, block: number[] = [];
    for (let j = 100; j < 110; j++) for (let i = 100; i < 120; i++) block.push(j * n + i);
    const rings = outline(block, n, half, cell2);
    expect(rings).toHaveLength(1);
    expect(area(rings[0])).toBeGreaterThan(0.9 * 2000 * 1000);
  });
  it('goes clockwise round a hole', () => {
    const n = 500, half = 25000, cell2 = 100, block: number[] = [];
    for (let j = 100; j < 110; j++) for (let i = 100; i < 110; i++) if (!(i >= 104 && i < 106 && j >= 104 && j < 106)) block.push(j * n + i);
    const rings = outline(block, n, half, cell2).sort((a, b) => area(b) - area(a));
    expect(rings).toHaveLength(2);
    expect(area(rings[0])).toBeGreaterThan(0);
    expect(area(rings[1])).toBeLessThan(0);
  });
  it('lies on the border of the world where it reaches it', () => {
    const n = 500, half = 25000, cell2 = 100, block: number[] = [];
    for (let j = 100; j < 105; j++) for (let i = 495; i < 500; i++) block.push(j * n + i);
    const [ring] = outline(block, n, half, cell2);
    const xs = ring.filter((_, k) => k % 2 === 0);
    expect(Math.max(...xs)).toBe(half);
  });
});

describe('a town across a border', () => {
  const c0 = cell(0, 0), c1 = cell(0, 1), h = c0.half, n = Math.floor((h * 2) / 100), sq = (h * 2) / n;
  /** A square's middle along the row, measured from the west of its world. */
  const inRow = (i: number) => -h + (i + 0.5) * sq;
  /** A street of squares, i from from to to-1, in a world. */
  const row = (from: number, to: number, y: number) => Array.from({ length: to - from }, (_, k) => lot(inRow(from + k), y, 30, 3, { wealth: (k % 3) as 0 | 1 | 2, desire: 70 }));
  const y0 = inRow(n / 2 | 0);
  const pinAt = (c: typeof c0, x: number, y: number): BookPin & { x: number; y: number } => ({ id: 'a', name: 'Ashby', ...fromCell(c, { x, y }), x, y });

  it('has the same figures as the same town inside one cell', () => {
    const pin = pinAt(c0, inRow(n - 5), y0);
    const one = surveyPlaces({ half: h, pins: [{ id: 'a', x: inRow(200), y: y0 }], day: 1, buildings: row(190, 210, y0) });
    const whole = stitchPlaces([{ world: 'w0', row: 0, col: 0, report: one.report }], [{ ...pin, id: 'a' }]).towns.get('a')!;

    const a = surveyPlaces({ half: h, pins: [{ id: 'a', x: pin.x, y: y0 }], day: 1, buildings: row(n - 10, n, y0) });
    // (the world next door sees the same pin, a little beyond its west border)
    const b = surveyPlaces({ half: h, pins: [{ id: 'a', x: pin.x - 2 * h, y: y0 }], day: 1, buildings: row(0, 10, y0) });
    const book = stitchPlaces([{ world: 'w0', row: 0, col: 0, report: a.report }, { world: 'w1', row: 0, col: 1, report: b.report }], [{ ...pin, id: 'a' }]);
    const split = book.towns.get('a')!;
    expect(book.areas.size).toBe(1);
    expect(split.own.households).toBe(whole.own.households);
    expect(split.own.jobs).toBe(whole.own.jobs);
    expect(split.own.km2).toBeCloseTo(whole.own.km2, 5);
    expect(split.own.desire).toBe(whole.own.desire);
    expect(split.own.bands.reduce((s, x) => s + x, 0)).toBe(whole.own.bands.reduce((s, x) => s + x, 0));
    expect(split.byWorld).toEqual({ w0: 300, w1: 300 });
  });

  it('does not lose a town neither world has enough of alone', () => {
    const pin = pinAt(c0, inRow(n - 1), y0);
    const a = surveyPlaces({ half: h, pins: [{ id: 'a', x: pin.x, y: y0 }], day: 1, buildings: row(n - 1, n, y0) });
    const b = surveyPlaces({ half: h, pins: [{ id: 'a', x: pin.x - 2 * h, y: y0 }], day: 1, buildings: row(0, 1, y0) });
    expect(a.report.patches).toHaveLength(1);
    const t = stitchPlaces([{ world: 'w0', row: 0, col: 0, report: a.report }, { world: 'w1', row: 0, col: 1, report: b.report }], [{ ...pin, id: 'a' }]);
    expect(t.towns.get('a')?.own.households).toBe(60);
  });

  it('keeps towns apart that come to the border at different places', () => {
    const a = surveyPlaces({ half: h, pins: [], day: 1, buildings: row(n - 5, n, y0) });
    const b = surveyPlaces({ half: h, pins: [], day: 1, buildings: row(0, 5, y0 + 2000) });
    expect(stitchPlaces([{ world: 'w0', row: 0, col: 0, report: a.report }, { world: 'w1', row: 0, col: 1, report: b.report }], []).areas.size).toBe(2);
  });

  it('gives a part to the pin across the border only if that town really reaches it', () => {
    // The pin is over the border, but its own side has nothing built at the border: the part here is unnamed.
    const pin = pinAt(c1, inRow(100), y0);
    const here = surveyPlaces({ half: h, pins: [{ id: 'a', x: pin.x + 2 * h, y: y0 }], day: 1, buildings: row(n - 10, n, y0) });
    expect(here.report.parts[0]).toMatchObject({ pin: 'a', across: true });
    const there = surveyPlaces({ half: h, pins: [{ id: 'a', x: pin.x, y: y0 }], day: 1, buildings: row(95, 105, y0) });
    const book = stitchPlaces([{ world: 'w0', row: 0, col: 0, report: here.report }, { world: 'w1', row: 0, col: 1, report: there.report }], [{ ...pin, id: 'a' }]);
    expect(book.towns.get('a')?.own.households).toBe(300);
    expect(book.areas.size).toBe(2);
  });

  it('leaves no line along the border inside a town that crosses it', () => {
    const pin = pinAt(c0, inRow(n - 5), y0);
    // (three squares deep: a town one square deep comes to a point at the border, with no side along it)
    const deep = (from: number, to: number) => [y0 - sq, y0, y0 + sq].flatMap((y) => row(from, to, y));
    const a = surveyPlaces({ half: h, pins: [{ id: 'a', x: pin.x, y: y0 }], day: 1, buildings: deep(n - 10, n) });
    const b = surveyPlaces({ half: h, pins: [{ id: 'a', x: pin.x - 2 * h, y: y0 }], day: 1, buildings: deep(0, 10) });
    const book = stitchPlaces([{ world: 'w0', row: 0, col: 0, report: a.report }, { world: 'w1', row: 0, col: 1, report: b.report }], [{ ...pin, id: 'a' }]);
    const s = placeScopes(book, 'a', (x) => x)!;
    expect(s.town.rings).toHaveLength(2);
    for (const r of s.town.rings) expect(r.seam?.length).toBeGreaterThan(0);
  });
});

describe('putting the worlds together', () => {
  const pins: BookPin[] = [{ id: 'big', name: 'Bigton', lat: 0, lon: 0 }, { id: 'small', name: 'Smallby', lat: 0, lon: 0 }, { id: 'out', name: 'Outer', lat: 0, lon: 0 }];
  const world = (o: Partial<SurveyInput> & Pick<SurveyInput, 'buildings'>): WorldReport => ({ world: 'w', row: 3, col: 3, report: surveyPlaces({ half: HALF, pins: [], day: 1, ...o }).report });

  it('names a shared urban area biggest first', () => {
    expect(areaName(['Ashford'])).toBe('Ashford');
    expect(areaName(['Ashford', 'Bramley'])).toBe('Ashford–Bramley');
    expect(areaName(['Ashford', 'Bramley', 'Cliffe', 'Dun'])).toBe('Ashford and 3 others');
    expect(areaName([])).toBe('Unnamed place');
    const buildings = [...Array.from({ length: 12 }, (_, k) => lot(50 + k * 100, 50, 40)), ...Array.from({ length: 8 }, (_, k) => lot(1250 + k * 100, 50, 20))];
    const r = world({ buildings, pins: [{ id: 'big', x: 50, y: 50 }, { id: 'small', x: 1950, y: 50 }] });
    const book = stitchPlaces([r], pins);
    expect([...book.areas.values()].map((a) => a.name)).toEqual(['Bigton–Smallby']);
    expect(book.towns.get('big')!.area).toBe(book.towns.get('small')!.area);
  });

  it('puts an outlying town in the metro that takes a quarter of its workers, one level only', () => {
    const core = Array.from({ length: 20 }, (_, k) => lot(50 + k * 100, 50, 50, 20));
    const suburb = Array.from({ length: 4 }, (_, k) => lot(5050 + k * 100, 50, 20));
    const coreWork = core[0].id, homes = suburb.map((s) => s.id);
    const commutes = (share: number) => {
      const out: [number, number][] = [];
      for (let k = 0; k < 100; k++) out.push([homes[k % 4], k < share * 100 ? coreWork : homes[0]]);
      return out;
    };
    const run = (share: number) => stitchPlaces([world({ buildings: [...core, ...suburb], pins: [{ id: 'big', x: 50, y: 50 }, { id: 'out', x: 5050, y: 50 }], commutes: commutes(share) })], pins);
    expect(run(METRO_SHARE - 0.01).towns.get('out')!.metro).toBeNull();
    const yes = run(METRO_SHARE), out = yes.towns.get('out')!, big = yes.towns.get('big')!;
    expect(out.metro).toBe(big.area);
    expect(out.area).not.toBe(big.area);
    const s = placeScopes(yes, 'big', (x) => x)!;
    expect(s.metro.people).toBe(s.area.people + s.town.people * 0 + peopleOf(out.own.households));
    expect(s.metro.name).toBe('Bigton metro');
    const o = placeScopes(yes, 'out', (x) => x)!;
    expect(o.metro.of).toBe('Bigton');
    expect(o.town.people).toBe(peopleOf(80));
    // A town doesn't count as outlying to one smaller than itself.
    expect(big.metro).toBeNull();
  });

  it('puts a place with no name near a bigger town in its metro, whoever its workers work for', () => {
    const core = Array.from({ length: 20 }, (_, k) => lot(50 + k * 100, 50, 50));
    // (a place of its own: further from the core than the closing reaches, and nowhere near the pin)
    const run = (gap: number, homes = 20) => {
      const place = Array.from({ length: 4 }, (_, k) => lot(1950 + gap + k * 100, 50, homes));
      const book = stitchPlaces([world({ buildings: [...core, ...place], pins: [{ id: 'big', x: 50, y: 50 }] })], pins);
      return { book, s: placeScopes(book, 'big', (x) => x)! };
    };
    const near = run(METRO_NEAR - 500);
    expect(near.book.areas.size).toBe(2);
    expect(near.s.metro.towns).toBe(2);
    expect(near.s.metro.people).toBe(near.s.area.people + peopleOf(80));
    const far = run(METRO_NEAR + 500);
    expect(far.s.metro.towns).toBe(1);
    expect(far.s.metro.people).toBe(far.s.area.people);
    // (only into a bigger one: a place with no name bigger than the town nearby is not its suburb)
    const bigger = run(METRO_NEAR - 500, 300);
    expect(bigger.s.metro.towns).toBe(1);
  });

  it('adds a neighbourhood to its town, and keeps its own figures', () => {
    const buildings = Array.from({ length: 20 }, (_, k) => lot(50 + k * 100, 50, 30));
    const r = world({ buildings, pins: [{ id: 'big', x: 50, y: 50 }, { id: 'small', x: 1950, y: 50 }] });
    const merged = pins.map((p) => (p.id === 'small' ? { ...p, of: 'big' } : p));
    const book = stitchPlaces([r], merged);
    expect(book.towns.get('big')!.fig.households).toBe(600);
    expect(book.towns.get('big')!.own.households).toBe(300);
    expect(book.towns.get('small')!.own.households).toBe(300);
    const rows = peopleByWorld(book, ['w'], merged);
    expect(rows.get('big')).toEqual({ w: peopleOf(300), merged: peopleOf(300) });
    expect(rows.get('small')).toEqual({ w: peopleOf(300), merged: 0 });
    expect(book.areas.values().next().value!.name).toBe('Bigton');
  });

  it('sets a pin\'s size to its people, the sizes of those too small to be towns included', () => {
    const r = world({ buildings: [lot(50, 50, 60), lot(5000, 50, 10)], pins: [{ id: 'big', x: 50, y: 50 }, { id: 'small', x: 5000, y: 50 }] });
    const rows = peopleByWorld(stitchPlaces([r], pins), ['w'], pins);
    expect(rows.get('big')!.w).toBe(150);
    expect(rows.get('small')!.w).toBe(25);
    expect(rows.get('out')!.w).toBe(0);
  });
});

describe('a world asleep', () => {
  it('keeps its last report through a restart of the front', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'places-'));
    try {
      const pins: BookPin[] = [{ id: 'a', name: 'Ashby', lat: 0, lon: 0 }], first = new Places(d);
      first.report('w', { row: 3, col: 3 }, surveyPlaces({ half: HALF, pins: [{ id: 'a', x: 50, y: 50 }], day: 1, buildings: [lot(50, 50, 60)] }).report);
      first.write();
      const again = new Places(d);
      expect(again.worlds()).toEqual(['w']);
      expect(again.book(pins).towns.get('a')?.own.households).toBe(60);
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });
});

describe('the Places map view', () => {
  const pins: BookPin[] = [{ id: 'b', name: 'Bow', lat: 0, lon: 0 }, { id: 'a', name: 'Ashby', lat: 0, lon: 0 }, { id: 'z', name: 'Empty', lat: 0, lon: 0 }, { id: 'n', name: 'Nook', lat: 0, lon: 0, of: 'a' }];
  const report = () => surveyPlaces({ half: HALF, day: 1, pins: [{ id: 'a', x: 50, y: 50 }, { id: 'n', x: 1950, y: 50 }, { id: 'b', x: 8000, y: 50 }, { id: 'z', x: -9000, y: 50 }],
    buildings: [...Array.from({ length: 20 }, (_, k) => lot(50 + k * 100, 50, 30)), lot(8000, 50, 60)] }).report;
  it('lists towns with land by id, so each keeps its colour, with a neighbourhood inside its town', () => {
    const list = mapTowns(stitchPlaces([{ world: 'w', row: 3, col: 3, report: report() }], pins), pins);
    expect(list.map((t) => t.name)).toEqual(['Ashby', 'Bow']);
    expect(list[0].people).toBe(peopleOf(600));
    expect(list[0].rings).toHaveLength(2);
    expect(list[1].rings).toHaveLength(1);
  });
  it('leaves out towns it wasn\'t asked about', () => {
    expect(mapTowns(stitchPlaces([{ world: 'w', row: 3, col: 3, report: report() }], pins), pins.filter((p) => p.id === 'b')).map((t) => t.name)).toEqual(['Bow']);
  });
});

describe('showing an outline', () => {
  it('leaves the zoom alone when the town can be seen', () => {
    expect(outlineZoom(1500, 900)).toBe(1500);
    expect(outlineZoom(1500, 500)).toBe(1500);
  });
  it('goes out for one too big to fit, as far as it may', () => {
    expect(outlineZoom(1500, 4000)).toBe(4000);
    expect(outlineZoom(1500, 60000)).toBe(OUTLINE_ZOOM_MAX);
  });
  it('comes in on one that would be a speck, but not so close that names go', () => {
    expect(outlineZoom(30000, 900)).toBe(900);
    expect(outlineZoom(30000, 100)).toBe(OUTLINE_ZOOM_MIN);
  });
});

describe('names on the globe', () => {
  it('are drawn bigger for more people, in a few steps', () => {
    expect([0, 999, 1000, 9999, 10000, 99999, 100000, 5000000].map(labelStep)).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
    for (const s of [1, 2, 3]) expect(labelScale(s)).toBeGreaterThan(labelScale(s - 1));
  });
  it('take the room of their size when choosing which fit', () => {
    const big = { name: 'Bigtown', x: 0, y: 0 }, small = { name: 'Small', x: 90, y: 0 };
    const list = [big, small], spot = (c: { x: number; y: number }) => ({ x: c.x, y: c.y });
    expect(pickLabels(list, spot, 8)).toHaveLength(2);
    expect(pickLabels(list, spot, 8, (c) => (c === big ? labelScale(3) : 1)).map((c) => c.item.name)).toEqual(['Bigtown']);
  });
  it('take the height of their size too, and no budget is changed by it', () => {
    const list = Array.from({ length: 30 }, (_, k) => ({ name: `P${k}`, y: k * 26 }));
    expect(pickLabels(list, (c) => ({ x: 0, y: c.y }), 8, () => 1)).toHaveLength(8);
    expect(pickLabels(list, (c) => ({ x: 0, y: c.y }), 8, () => labelScale(3)).map((c) => c.item.name).slice(0, 2)).toEqual(['P0', 'P2']);
  });
});

describe('merging two towns', () => {
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
  const setUp = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-'));
    dirs.push(d);
    const p = new Pins(d), add = (o: { id: string; name: string; guest: boolean }, name: string, lat: number) => { const x = p.add(o, name, { lat, lon: 0 }); if (typeof x === 'string') throw new Error(x); return x; };
    const ann = { id: 'ann', name: 'Ann', guest: false }, bob = { id: 'bob', name: 'Bob', guest: false };
    const big = add(ann, 'Bigton', 0), small = add(bob, 'Smallby', 1);
    p.tallied(new Map([[big.id, { w: 500 }], [small.id, { w: 100 }]]));
    return { d, p, big, small };
  };

  it('never happens until the other owner says yes, however long it waits', () => {
    const { d, p, big, small } = setUp();
    expect(p.offerMerge('bob', big.id, small.id, true)).toMatch(/owner of the bigger/);
    expect(p.offerMerge('ann', big.id, small.id, false)).toMatch(/not grown together/);
    expect(p.offerMerge('ann', big.id, small.id, true)).toBe('offered');
    expect(p.get(small.id)!.of).toBeUndefined();
    // Time passing, a restart: still only an offer.
    const later = new Pins(d);
    expect(later.get(small.id)!.of).toBeUndefined();
    expect(later.offerOn(small.id)).toBe(big.id);
    expect(later.offersFor('bob').map((x) => x.name)).toEqual(['Smallby']);
    // Nobody else can say yes for them, the offerer included.
    expect(later.answerMerge('ann', small.id, true)).toMatch(/Only the owner/);
    expect(later.get(small.id)!.of).toBeUndefined();
    expect(later.answerMerge('bob', small.id, true)).toBe(true);
    expect(later.get(small.id)!.of).toBe(big.id);
    expect(later.offerOn(small.id)).toBeNull();
  });

  it('lets the other owner say no, and the offerer take it back', () => {
    const { p, big, small } = setUp();
    p.offerMerge('ann', big.id, small.id, true);
    expect(p.answerMerge('bob', small.id, false)).toBe(false);
    expect(p.get(small.id)!.of).toBeUndefined();
    p.offerMerge('ann', big.id, small.id, true);
    expect(p.withdrawMerge('bob', small.id)).toBe(false);
    expect(p.withdrawMerge('ann', small.id)).toBe(true);
    expect(p.offerOn(small.id)).toBeNull();
  });

  it('can be undone by either owner while they touch', () => {
    const { p, big, small } = setUp();
    p.offerMerge('ann', big.id, small.id, true);
    p.answerMerge('bob', small.id, true);
    expect(p.undoMerge('zed', small.id, true)).toMatch(/Only their owners/);
    expect(p.undoMerge('ann', small.id, false)).toMatch(/no longer touches/);
    expect(p.undoMerge('bob', small.id, true)).toBe(true);
    expect(p.get(small.id)!.of).toBeUndefined();
    p.offerMerge('ann', big.id, small.id, true);
    p.answerMerge('bob', small.id, true);
    expect(p.undoMerge('ann', small.id, true)).toBe(true);
  });

  it('needs no asking when one owner has both, and frees neighbourhoods when a town goes', () => {
    const { p, big } = setUp(), ann = { id: 'ann', name: 'Ann', guest: false }, own = p.add(ann, 'Thirdly', { lat: 2, lon: 0 });
    if (typeof own === 'string') throw new Error(own);
    expect(p.offerMerge('ann', big.id, own.id, true)).toBe('merged');
    expect(p.get(own.id)!.of).toBe(big.id);
    p.remove(big.id);
    expect(p.get(own.id)!.of).toBeUndefined();
  });
});
