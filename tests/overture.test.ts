import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { boxAround } from '../server/terrain/elevation';
import { generateTerrain, OVERPASS_URLS } from '../server/terrain/generate';
import type { LonLat, RawWater } from '../server/terrain/osm';
import { coastFromLand, overtureBoxes, overtureFiles, overtureWater, type OvertureWaterRow } from '../server/terrain/overture';
import { fromLocal } from '../src/world/geo';
import { CELL, nearestCell } from '../src/world/grid';

const dirs: string[] = [];
function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'overture-'));
  dirs.push(d);
  return d;
}
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

const BOX = { west: 10, east: 11, south: 40, north: 41 };
const signed = (r: readonly LonLat[]) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
const poly = (...rings: LonLat[][]) => ({ type: 'Polygon', coordinates: rings.map((r) => [...r, r[0]]) });
const row = (geometry: object, tags: OvertureWaterRow['tags'], is_intermittent = false): OvertureWaterRow => ({ geom: JSON.stringify(geometry), tags, is_intermittent });

describe('Overture land as coastlines', () => {
  // Land in the south of the box, cut along the box's west, south and east sides: only the wavy north edge is coast.
  const south: LonLat[] = [[10, 40], [11, 40], [11, 40.5], [10.6, 40.55], [10.3, 40.45], [10, 40.5]];

  it('keeps only the coast, not where the land was cut to the box, with the land on its left', () => {
    const coast = coastFromLand(poly(south), BOX);
    expect(coast).toEqual([[[11, 40.5], [10.6, 40.55], [10.3, 40.45], [10, 40.5]]]);
    // (heading west with the land to the south: on the left)
  });

  it('turns rings drawn the other way round', () => {
    expect(coastFromLand(poly([...south].reverse()), BOX)).toEqual(coastFromLand(poly(south), BOX));
  });

  it('keeps an island that never reaches the edge closed and anticlockwise, and a lake behind the coast clockwise', () => {
    const island: LonLat[] = [[10.4, 40.8], [10.5, 40.8], [10.5, 40.9], [10.4, 40.9]];
    const lake: LonLat[] = [[10.2, 40.1], [10.3, 40.1], [10.3, 40.2], [10.2, 40.2]];
    const coast = coastFromLand({ type: 'MultiPolygon', coordinates: [[[...south, south[0]], [...lake, lake[0]].reverse()], [[...island, island[0]].reverse()]] }, BOX);
    expect(coast).toHaveLength(3);
    const [isl, lk] = [coast.find((c) => c[0][1] > 40.7)!, coast.find((c) => c[0][1] < 40.3)!];
    expect(isl[0]).toEqual(isl[isl.length - 1]);
    expect(signed(isl.slice(0, -1))).toBeGreaterThan(0);
    expect(signed(lk.slice(0, -1))).toBeLessThan(0);
  });

  it('has no coast where the land fills the box, or where there is none', () => {
    expect(coastFromLand(poly([[10, 40], [11, 40], [11, 41], [10, 41]]), BOX)).toEqual([]);
    expect(coastFromLand(null, BOX)).toEqual([]);
  });

  it('breaks a coast that leaves the box and comes back into two lines', () => {
    // (land along the north, with a bay that reaches the south edge between 10.4 and 10.6)
    const coast = coastFromLand(poly([[10, 40], [10.4, 40], [10.45, 40.5], [10.55, 40.5], [10.6, 40], [11, 40], [11, 41], [10, 41]]), BOX);
    expect(coast).toEqual([[[10.4, 40], [10.45, 40.5], [10.55, 40.5], [10.6, 40]]]);
  });
});

describe('Overture water as RawWater', () => {
  const lake: LonLat[] = [[10.1, 40.1], [10.2, 40.1], [10.2, 40.2], [10.1, 40.2]];
  const isle: LonLat[] = [[10.14, 40.14], [10.14, 40.16], [10.16, 40.16], [10.16, 40.14]];
  const rows: OvertureWaterRow[] = [
    row(poly(lake, isle), { natural: 'water', water: 'lake' }),
    row({ type: 'MultiPolygon', coordinates: [[[...lake.map(([x, y]) => [x + 0.5, y] as LonLat), [10.6, 40.1]]], [[...lake.map(([x, y]) => [x, y + 0.5] as LonLat), [10.1, 40.6]]]] }, { natural: 'water' }),
    row(poly(lake), { landuse: 'reservoir' }),
    row(poly(lake), { natural: 'water', water: 'wastewater' }),
    row(poly(lake), { natural: 'water' }, true),
    row(poly(lake), { natural: 'water', tunnel: 'culvert' }),
    row(poly(lake), { natural: 'water', covered: 'yes' }),
    row({ type: 'LineString', coordinates: [[10, 40.3], [10.5, 40.35], [11, 40.3]] }, { waterway: 'river', width: '40 m' }),
    row({ type: 'LineString', coordinates: [[10, 40.3], [11, 40.3]] }, { waterway: 'river', intermittent: 'yes' }),
    row({ type: 'LineString', coordinates: [[10, 40.3], [11, 40.3]] }, { waterway: 'stream' }),
    { geom: 'not json', tags: { natural: 'water' } },
  ];

  it('keeps what osm.ts would ask Overpass for and leaves out the same', () => {
    const w = overtureWater(null, rows, BOX);
    // (the lake with its island, each part of the multipolygon, and the reservoir)
    expect(w.polygons).toHaveLength(4);
    expect(w.polygons[0]).toEqual({ outer: lake, inner: [isle] });
    expect(w.polygons.slice(1).every((p) => p.inner.length === 0 && p.outer.length === 4)).toBe(true);
    expect(w.rivers).toEqual([{ line: [[10, 40.3], [10.5, 40.35], [11, 40.3]], halfWidth: 20 }]);
    expect(w.coast).toEqual([]);
    expect(w.brokenRings).toBe(1);
  });

  it('thins lines as a way is thinned, keeping their ends', () => {
    const dense: LonLat[] = Array.from({ length: 101 }, (_, k) => [10 + k * 0.001, 40.3 + 1e-7 * (k % 2)]);
    const w = overtureWater(null, [row({ type: 'LineString', coordinates: dense }, { waterway: 'river' })], BOX);
    expect(w.rivers[0].line).toEqual([dense[0], dense[100]]);
  });

  it('puts a box across the antimeridian back in its own frame', () => {
    expect(overtureBoxes({ west: 179.5, east: 180.5, south: -17, north: -16 })).toEqual([
      { west: 179.5, east: 180, south: -17, north: -16, turn: 0 }, { west: -180, east: -179.5, south: -17, north: -16, turn: 360 }]);
    expect(overtureBoxes({ west: -180.5, east: -179.5, south: 0, north: 1 }).map((b) => [b.west, b.east, b.turn])).toEqual([[179.5, 180, -360], [-180, -179.5, 0]]);
    const b = { west: -180, east: -179.5, south: -17, north: -16, turn: 360 };
    const w = overtureWater(poly([[-180, -17], [-179.7, -17], [-179.7, -16.5], [-180, -16.5]]), [row({ type: 'LineString', coordinates: [[-179.9, -16.9], [-179.8, -16.8]] }, { waterway: 'river' })], b);
    expect(w.coast).toEqual([[[-179.7 + 360, -17], [-179.7 + 360, -16.5], [-180 + 360, -16.5]]]);
    expect(w.rivers[0].line).toEqual([[-179.9 + 360, -16.9], [-179.8 + 360, -16.8]]);
  });
});

describe('the Overture files index', () => {
  it('opens only the files that reach a box', () => {
    const files = (s: string) => s.match(/part-\d+/g) ?? [];
    const ny = files(overtureFiles('base', 'water', { west: -74.3, east: -73.7, south: 40.5, north: 40.95 }));
    expect(ny.length).toBeGreaterThan(0);
    expect(ny.length).toBeLessThan(6);
    const all = JSON.parse(fs.readFileSync(path.join(__dirname, '../server/terrain/overtureFiles.json'), 'utf8')) as { types: Record<string, unknown[]> };
    expect(all.types['base/water'].length).toBeGreaterThan(ny.length);
    expect(files(overtureFiles('base', 'land', { west: -0.6, east: 0.4, south: 51.2, north: 51.8 })).length).toBeGreaterThan(0);
  });
});

describe('where a survey gets its water', () => {
  const A = nearestCell({ lat: 47, lon: 11 });
  const at = (x: number, y: number) => { const p = fromLocal({ lat: A.lat, lon: A.lon }, { x, y }); return [p.lon, p.lat] as LonLat; };
  const lakeRing = [at(-1000, -1000), at(1000, -1000), at(1000, 1000), at(-1000, 1000)];
  const water: RawWater = { coast: [], polygons: [{ outer: lakeRing, inner: [] }], rivers: [], brokenRings: 0 };
  const land = { features: [{ geometry: { type: 'Polygon', coordinates: [[[0, 30], [30, 30], [30, 60], [0, 60], [0, 30]]] } }] };

  function net(overpassUp = true) {
    const calls: string[] = [];
    const f = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (OVERPASS_URLS.includes(url)) return overpassUp ? new Response(JSON.stringify({ elements: [] })) : new Response('', { status: 504 });
      if (url.endsWith('ne_10m_land.geojson')) return new Response(JSON.stringify(land));
      if (url.endsWith('ne_10m_lakes.geojson')) return new Response(JSON.stringify({ features: [] }));
      return new Response('', { status: 404 });
    }) as typeof fetch;
    return { fetch: f, calls, sleep: async () => {} };
  }
  const overpassCalls = (calls: string[]) => calls.filter((u) => OVERPASS_URLS.includes(u)).length;

  it('asks Overture first, and Overpass not at all when it answers', async () => {
    const n = net(), boxes: unknown[] = [];
    const t = await generateTerrain({ lat: A.lat, lon: A.lon }, { cacheDir: tmp(), ...n, overture: async (box) => { boxes.push(box); return water; } });
    expect(t.report.source.water).toBe('overture');
    expect(t.outlines.water.length).toBe(1);
    expect(overpassCalls(n.calls)).toBe(0);
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toEqual(boxAround({ lat: A.lat, lon: A.lon }, CELL / 2 + 2300));
  }, 60000);

  it("looks up the country at the map's middle for its architecture region, and goes by latitude when it can't", async () => {
    let t = await generateTerrain({ lat: A.lat, lon: A.lon }, { cacheDir: tmp(), ...net(), overture: async () => water, division: async () => ({ country: 'AT', division: 'AT-7' }) });
    expect(t.map.region).toEqual({ id: 6, country: 'AT', division: 'AT-7', from: 'survey' }); // (Low countries and Germany)
    t = await generateTerrain({ lat: A.lat, lon: A.lon }, { cacheDir: tmp(), ...net(), overture: async () => water, division: async () => { throw new Error('S3 is down'); } });
    expect(t.map.region).toMatchObject({ from: 'band' });
    expect(t.report.warnings.join(' ')).toMatch(/No country for its region \(S3 is down\)/);
  }, 60000);

  it('goes on to Overpass when Overture fails, then to Natural Earth when that fails too', async () => {
    let n = net();
    const fail = async (): Promise<RawWater> => { throw new Error('S3 is down'); };
    let t = await generateTerrain({ lat: A.lat, lon: A.lon }, { cacheDir: tmp(), ...n, overture: fail });
    expect(t.report.source.water).toBe('overpass');
    expect(t.report.warnings.join(' ')).toMatch(/Overture failed \(S3 is down\)/);
    expect(t.report.overpassFailed).toBeUndefined();
    expect(overpassCalls(n.calls)).toBe(1);

    n = net(false);
    t = await generateTerrain({ lat: A.lat, lon: A.lon }, { cacheDir: tmp(), ...n, overture: fail });
    expect(t.report.source.water).toBe('natural-earth');
    expect(t.report.overpassFailed).toBe(true);
    expect(t.report.warnings.join(' ')).toMatch(/Overture failed.*Overpass failed/);
  }, 60000);

  it('makes a cell again from the water it was first made from, never from the other', async () => {
    const dir = tmp();
    let asked = 0;
    const overture = async () => { asked++; return water; };
    // (made from Overpass once: made again, Overture isn't asked)
    await generateTerrain({ lat: A.lat, lon: A.lon }, { cacheDir: dir, ...net(), overture: false });
    let t = await generateTerrain({ lat: A.lat, lon: A.lon }, { cacheDir: dir, ...net(), overture, refresh: true });
    expect(t.report.source.water).toBe('overpass');
    expect(asked).toBe(0);
    // (and one made from Overture is made again from what Overture sent, without asking again)
    const other = tmp(), n = net();
    await generateTerrain({ lat: A.lat, lon: A.lon }, { cacheDir: other, ...n, overture });
    t = await generateTerrain({ lat: A.lat, lon: A.lon }, { cacheDir: other, ...n, overture, refresh: true });
    expect(t.report.source.water).toBe('overture');
    expect(asked).toBe(1);
    expect(overpassCalls(n.calls)).toBe(0);
  }, 60000);

  it('leaves Overture out when the network is stood in for, unless it is given too', async () => {
    const n = net();
    const t = await generateTerrain({ lat: A.lat, lon: A.lon }, { cacheDir: tmp(), ...n });
    expect(t.report.source.water).toBe('overpass');
  }, 60000);
});
