import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { neighbourOrigin, Registry, savePath, seamTolerance, seedRegistry, squareGap, squareOverlap, type ShardEntry } from '../server/registry';
import { fromLocal } from '../src/world/geo';
import { MAPS, type MapRecord } from '../src/world/maps';

const dirs: string[] = [];
const temp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'registry-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

/** A 40 km city at a place on Earth. */
const map = (id: string, lat: number, lon: number, half = 20000): MapRecord => ({ id, name: id.toUpperCase(), origin: { lat, lon }, onGlobe: true, scale: 1, half, downtown: { x: 0, y: 0 }, rings: { core: 700, inner: 2000 }, water: id, shared: 'none', sea: 'none' });
const entry = (m: MapRecord): ShardEntry => ({ id: m.id, name: m.name, map: m, save: savePath(m.id), outlines: `shards/${m.id}/outlines.json` });

describe('the registry', () => {
  it('keeps its cities in a file', () => {
    const d = temp();
    new Registry(d).add(entry(map('tokyo', 35.68, 139.69)));
    const again = new Registry(d);
    expect(again.list().map((e) => e.id)).toEqual(['tokyo']);
    expect(again.first?.save).toBe('shards/tokyo/region.json');
  });

  it('lists the cities on the globe, and only those', () => {
    const r = new Registry(temp());
    r.add(entry(map('tokyo', 35.68, 139.69)));
    r.add({ id: 'region', name: 'The Region', map: MAPS.region, save: savePath('region') });
    expect(r.cities()).toEqual([{ id: 'tokyo', name: 'TOKYO', lon: 139.69, lat: 35.68 }]);
  });

  it('refuses ids that would not make a safe folder name, and ids it has', () => {
    const r = new Registry(temp());
    r.add(entry(map('tokyo', 35.68, 139.69)));
    expect(() => r.add(entry(map('../evil', 0, 0)))).toThrow(/id/);
    expect(() => r.add(entry(map('Big City', 0, 0)))).toThrow(/id/);
    expect(() => r.add(entry(map('tokyo', 0, 0)))).toThrow(/already/);
  });

  it('refuses a map this build could not play', () => {
    const r = new Registry(temp());
    expect(() => r.add({ id: 'bad', name: 'Bad', map: { ...map('bad', 0, 0), half: 1e7 }, save: savePath('bad') })).toThrow(/cannot|not one/);
    expect(() => r.add({ id: 'nowater', name: 'No water', map: map('nowater', 0, 0), save: savePath('nowater') })).toThrow(/not one/); // (a water name with no outlines to go with it)
  });

  describe('spacing', () => {
    it('allows a city a long way off, and a made-up one anywhere', () => {
      const r = new Registry(temp());
      r.add(entry(map('tokyo', 35.68, 139.69)));
      expect(() => r.add(entry(map('sydney', -33.87, 151.21)))).not.toThrow();
      expect(() => r.add({ ...entry(map('fantasy', 35.68, 139.69)), map: { ...map('fantasy', 35.68, 139.69), onGlobe: false } })).not.toThrow();
    });

    it('refuses a square on top of another', () => {
      const r = new Registry(temp());
      r.add(entry(map('tokyo', 35.68, 139.69)));
      expect(() => r.add(entry(map('yokohama', 35.45, 139.64)))).toThrow(/too close.*overlap/);
    });

    it('measures the true gap between neighbours, at the map limit', () => {
      const a = map('a', 40.7, -74);
      // b's middle due east of a's, by a's own frame: two half widths and the gap.
      const at = (gap: number) => { const p = fromLocal(a.origin, { x: 40000 + gap, y: 0 }); return map('b', p.lat, p.lon); };
      for (const gap of [500, 5000, 30000]) expect(squareGap(a, at(gap))).toBeGreaterThan(gap - 200); // (a little less: b is turned, and its corner reaches out)
      for (const gap of [500, 5000, 30000]) expect(squareGap(a, at(gap))).toBeLessThan(gap + 1);
      expect(squareGap(a, at(-500))).toBe(0);
    });

    it('takes a city flush against any side of another, at any latitude', () => {
      for (const lat of [0, 20, 40.7, 60, 75, -40.7]) for (const side of ['north', 'south', 'east', 'west'] as const) {
        const a = map('a', lat, 10), r = new Registry(temp());
        r.add(entry(a));
        const p = neighbourOrigin(a, side);
        expect(() => r.add(entry(map('b', p.lat, p.lon)))).not.toThrow();
      }
    });

    it('fills a row and a column round one city', () => {
      const a = map('a', 40.7, -74), r = new Registry(temp());
      r.add(entry(a));
      for (const side of ['north', 'south', 'east', 'west'] as const) {
        const p = neighbourOrigin(a, side);
        r.add(entry(map(side, p.lat, p.lon)));
      }
      expect(r.list().length).toBe(5);
    });

    it('fits a neighbour of another size and scale', () => {
      const r = new Registry(temp());
      r.add({ id: 'nyc', name: 'New York', map: MAPS.nyc, save: savePath('nyc') });
      const p = neighbourOrigin(MAPS.nyc, 'east', 6000);
      expect(() => r.add(entry(map('small', p.lat, p.lon, 6000)))).not.toThrow();
    });

    it('refuses anything deeper than the seam needs', () => {
      const a = map('a', 40.7, -74), r = new Registry(temp());
      r.add(entry(a));
      const p = neighbourOrigin(a, 'east'), flush = map('b', p.lat, p.lon), allowed = seamTolerance(a, flush);
      // (the seam's overlap at New York's latitude: about a hundred metres at one end of a 40 km side)
      expect(squareOverlap(a, flush)).toBeGreaterThan(90);
      expect(squareOverlap(a, flush)).toBeLessThan(allowed);
      expect(allowed).toBeLessThan(120);
      const into = fromLocal(a.origin, { x: 40000 - 100, y: 0 });
      expect(() => r.add(entry(map('c', into.lat, into.lon)))).toThrow(/too close.*overlap/);
    });

    it('needs no tolerance due north, where the frames are not turned', () => {
      const a = map('a', 40.7, -74), p = neighbourOrigin(a, 'north'), b = map('b', p.lat, p.lon);
      expect(squareOverlap(a, b)).toBeLessThan(1);
      expect(seamTolerance(a, b)).toBeLessThan(2);
    });

    it('measures nothing between squares that are apart', () => {
      expect(squareOverlap(map('a', 35, 139), map('b', -33, 151))).toBe(0);
    });

    it('sees the turn of the frames at high latitude', () => {
      // At 75 N a's flat square and b's are turned by some degrees: side by side with a small gap, b's corner reaches over.
      const a = map('a', 75, 20), p = fromLocal(a.origin, { x: 40100, y: 0 }), b = map('b', p.lat, p.lon);
      expect(squareGap(a, b)).toBeLessThan(100);
    });

    it('gives the same answer either way round, and near the far side of the Earth', () => {
      const a = map('a', 10, 20), b = map('b', 10.3, 20.5), c = map('c', -10, -160);
      expect(squareGap(a, b)).toBeCloseTo(squareGap(b, a), -1);
      expect(squareGap(a, c)).toBeGreaterThan(1e7);
    });

    it('takes a map\'s scale into account', () => {
      // New York: 40 km of map at 0.8 is a 50 km square on the ground.
      const nyc = MAPS.nyc, p = fromLocal(nyc.origin, { x: 25000 + 20000 + 500, y: 0 });
      expect(squareGap(nyc, map('n', p.lat, p.lon))).toBeLessThan(600);
    });
  });
});

describe('the first start', () => {
  it('is a new New York on an empty server', () => {
    const d = temp(), r = new Registry(d);
    seedRegistry(r, d, 'nyc');
    expect(r.list().map((e) => [e.id, e.name, e.save])).toEqual([['nyc', 'New York', 'shards/nyc/region.json']]);
    expect(r.cities()[0].lat).toBeCloseTo(MAPS.nyc.origin.lat);
  });

  it('carries on an existing world, on its own map, and leaves the old file', () => {
    const d = temp(), r = new Registry(d), text = JSON.stringify({ save: { map: 'nyc', mapRecord: MAPS.nyc }, players: [] });
    fs.writeFileSync(path.join(d, 'region.json'), text);
    fs.writeFileSync(path.join(d, 'actions.log'), '{}\n');
    seedRegistry(r, d, 'region');
    expect(r.first?.id).toBe('nyc');
    expect(fs.readFileSync(path.join(d, 'shards/nyc/region.json'), 'utf8')).toBe(text);
    expect(fs.existsSync(path.join(d, 'shards/nyc/actions.log'))).toBe(true);
    expect(fs.readFileSync(path.join(d, 'region.json'), 'utf8')).toBe(text);
  });

  it('touches nothing when the registry has cities', () => {
    const d = temp(), r = new Registry(d);
    r.add(entry(map('tokyo', 35.68, 139.69)));
    fs.writeFileSync(path.join(d, 'region.json'), '{not read}');
    seedRegistry(r, d);
    expect(r.list().length).toBe(1);
  });

  it('stops rather than start afresh over a file it cannot read', () => {
    const d = temp(), r = new Registry(d);
    fs.writeFileSync(path.join(d, 'region.json'), '{not json');
    expect(() => seedRegistry(r, d)).toThrow();
    expect(r.list().length).toBe(0);
    expect(fs.existsSync(path.join(d, 'shards.json'))).toBe(false);
  });
});
