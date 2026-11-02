import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { fromLocal } from '../src/world/geo';
import { currentMap, isMapRecord, MAPS, mapId, registerWater, seaEntries, setMap, type MapRecord } from '../src/world/maps';
import { nycWater } from '../src/world/nyc';
import { type LonLatRing, waterFromOutlines } from '../src/world/outlines';
import { DOWNTOWN, RINGS, SHARED } from '../src/world/plots';
import { MAP_HALF } from '../src/config';
import { fromSave, parseSave, toSave } from '../src/world/save';
import { waterDepth } from '../src/world/water';
import { World } from '../src/world/world';

/** A new city by the sea: dry land to the west of the middle, at 1:1, far from New York. */
const OSLO: MapRecord = {
  id: 'oslo', name: 'Oslo', origin: { lat: 59.91, lon: 10.75 }, onGlobe: true, scale: 1, half: 4000,
  downtown: { x: -1000, y: 0 }, rings: { core: 300, inner: 800 }, water: 'oslo', shared: 'none', sea: 'none',
};
/** A closed outline from metres east and north of a map's middle. */
const ring = (m: Pick<MapRecord, 'origin' | 'scale'>, pts: [number, number][]): LonLatRing => pts.map(([x, y]) => { const p = fromLocal(m.origin, { x, y }, m.scale); return [p.lon, p.lat]; });

const sample = (s: ReturnType<typeof waterFromOutlines>, x: number, y: number) => s.grid(x, y, 1, 1, 1)[0];

describe('water from outlines', () => {
  const land = ring(OSLO, [[-6000, -6000], [0, -6000], [0, 6000], [-6000, 6000]]);

  it('is sea outside the land and land inside it, at the place on Earth the map is', () => {
    const s = waterFromOutlines(OSLO, { land: [land] });
    expect(sample(s, 2000, 0)).toBeGreaterThan(30); // (the sea, east of the shore)
    expect(sample(s, -2000, 0)).toBeLessThan(-30); // (well inland)
    expect(sample(s, -2000, 0)).toBeGreaterThanOrEqual(-60);
  });

  it('cuts water out of the land, and stands islands in it', () => {
    const lake = ring(OSLO, [[-3000, -600], [-1800, -600], [-1800, 600], [-3000, 600]]);
    const isle = ring(OSLO, [[-2600, -200], [-2200, -200], [-2200, 200], [-2600, 200]]);
    const s = waterFromOutlines(OSLO, { land: [land], water: [lake], islands: [isle] });
    expect(sample(s, -2800, 400)).toBeGreaterThan(30); // (in the lake)
    expect(sample(s, -2400, 0)).toBeLessThan(-30); // (on the island in it)
    expect(sample(s, -3500, 0)).toBeLessThan(-30); // (on the land beyond it)
    // Tiles agree with the coarse grid, and a tile all one thing is one number.
    const t = 4000 + -2800, tx = Math.floor(t / 512);
    expect(s.tile(tx, Math.floor((4000 + 400) / 512))).toBeInstanceOf(Float32Array);
    expect(typeof s.tile(0, 0)).toBe('number');
  });

  it('scales with the map: the same outline sits nearer the middle at 0.5', () => {
    const half: MapRecord = { ...OSLO, scale: 0.5 };
    // (an outline 2 km of real ground east of the middle: 2 km on a 1:1 map, 1 km at 0.5)
    const coast = ring(OSLO, [[-6000, -6000], [2000, -6000], [2000, 6000], [-6000, 6000]]);
    expect(sample(waterFromOutlines(OSLO, { land: [coast] }), 1500, 0)).toBeLessThan(0);
    expect(sample(waterFromOutlines(half, { land: [coast] }), 1500, 0)).toBeGreaterThan(0);
  });
});

describe('New York', () => {
  afterAll(() => { setMap('region'); });

  it('has exactly the water it always had', () => {
    setMap('nyc');
    // (a fixed picture of the coastline: if this changes, every city on New York has moved against its shore)
    const g = nycWater().grid(-20000, -20000, 64, 626, 626);
    const hash = createHash('sha256').update(new Uint8Array(g.buffer, g.byteOffset, g.byteLength)).digest('hex');
    expect(hash).toBe(GRID_HASH);
  });
});
const GRID_HASH = '85028e41e5a6f43d8c9c9fcebab8b53899942d6838149a8c87d6e368a8b7a8de';

describe('a map as a record', () => {
  beforeEach(() => { setMap('region'); });
  afterAll(() => { setMap('region'); });

  it('survives being saved and sent as JSON, and each map knows its place', () => {
    for (const m of Object.values(MAPS)) {
      expect(isMapRecord(m)).toBe(true);
      expect(JSON.parse(JSON.stringify(m))).toEqual(m);
    }
    expect(MAPS.nyc).toMatchObject({ origin: { lat: 40.7, lon: -73.97 }, scale: 0.8, onGlobe: true, half: 20000 });
    expect(MAPS.region.onGlobe).toBe(false);
  });

  it('turns away a record this build could not play', () => {
    const bad: unknown[] = [null, 'nyc', { ...OSLO, half: 1e9 }, { ...OSLO, half: 0 }, { ...OSLO, scale: -1 }, { ...OSLO, origin: { lat: 95, lon: 0 } }, { ...OSLO, water: 'constructor' }, { ...OSLO, sea: 'atlantis' }, { ...OSLO, downtown: { x: NaN, y: 0 } }];
    registerWater('oslo', () => waterFromOutlines(OSLO, { land: [] }));
    expect(isMapRecord(OSLO)).toBe(true);
    for (const r of bad) expect(isMapRecord(r)).toBe(false);
    expect(() => setMap({ ...OSLO, water: 'atlantis' })).toThrow(/cannot play/);
    expect(() => setMap('atlantis')).toThrow(/cannot play/);
    expect(mapId()).toBe('region');
  });

  it('can be played without being listed: everything sized by the map follows, and a save brings it back', () => {
    const land = ring(OSLO, [[-6000, -6000], [0, -6000], [0, 6000], [-6000, 6000]]);
    registerWater('oslo', () => waterFromOutlines(OSLO, { land: [land] }));
    expect(setMap(OSLO)).toBe(true);
    expect(setMap({ ...OSLO })).toBe(false); // (the same map, as a server might send it again)
    expect(mapId()).toBe('oslo');
    expect(MAP_HALF).toBe(4000);
    expect(DOWNTOWN).toEqual({ x: -1000, y: 0 });
    expect(RINGS).toEqual({ core: 300, inner: 800 });
    expect(SHARED.lines).toEqual([]);
    expect(seaEntries()).toEqual([]);
    expect(waterDepth(2000, 0)).toBeGreaterThan(0);
    expect(waterDepth(-2000, 0)).toBeLessThan(0);

    const w = new World();
    w.commit();
    const text = JSON.stringify(toSave(w, 'blank', 0));
    setMap('nyc');
    fromSave(parseSave(text), new World());
    expect(currentMap()).toEqual(OSLO);
    expect(MAP_HALF).toBe(4000);
    expect(MAPS.oslo).toBeUndefined(); // (playing it lists nothing)
  });

  it('brings a save from before records up to date with its map, as it was', () => {
    for (const id of ['region', 'nyc']) {
      setMap(id);
      const w = new World();
      w.commit();
      const old = JSON.parse(JSON.stringify(toSave(w, 'blank', 0)));
      delete old.mapRecord;
      old.version = 9;
      setMap(id === 'nyc' ? 'region' : 'nyc');
      const back = parseSave(JSON.stringify(old));
      expect(back.mapRecord).toEqual(MAPS[id]);
      fromSave(back, new World());
      expect(mapId()).toBe(id);
      expect(MAP_HALF).toBe(MAPS[id].half);
    }
  });

  it('will not take a save whose record is for another map, or broken', () => {
    const w = new World();
    w.commit();
    const d = toSave(w, 'blank', 0);
    expect(() => parseSave(JSON.stringify({ ...d, map: 'atlantis', mapRecord: { ...OSLO, id: 'atlantis', water: 'none-such' } }))).toThrow(/map this build does not know/);
    expect(parseSave(JSON.stringify({ ...d, mapRecord: { half: 1e12 } })).map).toBe('region'); // (a known id still loads, by its id)
  });
});
