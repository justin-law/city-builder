import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { clipLine, clipRing, joinDirected, joinRings, landFromCoast, linesNear, pointInRing, signedArea, simplifyLine } from '../server/terrain/clip';
import { boxAround, metresPerPixel, terrarium, tileRange, tileXY } from '../server/terrain/elevation';
import { cellName, DEFAULT_SCALE, generateTerrain, OVERPASS_URLS } from '../server/terrain/generate';
import { naturalEarth, overpassQuery, parseOverpass, type LonLat } from '../server/terrain/osm';
import { decodePng, encodePng } from '../server/terrain/png';
import { DOME, groundHeight, LATTICE, latticeAround, replayStamps, segmentDistance, shoreEase } from '../server/terrain/stamps';
import { fromLocal, greatCircle, toLocal, type LatLon } from '../src/world/geo';
import { cell, CELL, columns, nearestCell, type Cell } from '../src/world/grid';
import { dome, hillHeight, HILLS, setHills, type HillStamp } from '../src/world/hills';
import { currentMap, isMapRecord, setMap } from '../src/world/maps';
import { registerTerrain, terrainWater, type GeneratedTerrain } from '../src/world/terrainMap';
import { waterDepth } from '../src/world/water';

const V = (x: number, y: number) => ({ x, y });
const dirs: string[] = [];
function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'terrain-'));
  dirs.push(d);
  return d;
}
afterAll(() => {
  setMap('region');
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});

// A made-up world served from memory: the only network these tests have.

const A: Cell = nearestCell({ lat: 47, lon: 11 }), EAST = cell(A.row, A.col + 1);
/** Real metres east and north of the middle of cell A, as a place. */
const at = (x: number, y: number): LatLon => fromLocal({ lat: A.lat, lon: A.lon }, { x, y });
const COAST_LAT = at(0, -17000).lat, KX = 111195 * Math.cos((A.lat * Math.PI) / 180), KY = 111195;

/** Sea to the south; land with one mountain standing right on the seam between A and EAST, and another across A's north edge. */
function world(lat: number, lon: number): number {
  if (lat < COAST_LAT) return -30;
  const x = (lon - A.lon) * KX, y = (lat - A.lat) * KY;
  const bump = (cx: number, cy: number, r: number, h: number) => h * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * r * r));
  return 4 + bump(25000, 5000, 5000, 900) + bump(-2000, 25000, 4500, 700);
}

const pngs = new Map<string, Uint8Array>();
function tilePng(z: number, x: number, y: number): Uint8Array {
  const key = `${z}/${x}/${y}`, had = pngs.get(key);
  if (had) return had;
  const rgb = new Uint8Array(256 * 256 * 3), n = 2 ** z;
  for (let r = 0; r < 256; r++) for (let c = 0; c < 256; c++) {
    const lon = ((x + (c + 0.5) / 256) / n) * 360 - 180, m = Math.PI * (1 - (2 * (y + (r + 0.5) / 256)) / n);
    const lat = (Math.atan(Math.sinh(m)) * 180) / Math.PI, e = world(lat, lon) + 32768, k = (r * 256 + c) * 3;
    rgb[k] = Math.floor(e / 256); rgb[k + 1] = Math.floor(e) % 256; rgb[k + 2] = Math.floor((e % 1) * 256);
  }
  const png = encodePng({ width: 256, height: 256, rgb });
  pngs.set(key, png);
  return png;
}
const way = (tags: Record<string, string>, line: LatLon[]) => ({ type: 'way', tags, geometry: line });
/** The wiggle of a line at x: real ways have shape. */
const wiggle = (x: number) => 200 * Math.sin(x / 2000);
const wavy = (x0: number, x1: number, y: number): LatLon[] => {
  const n = Math.ceil(Math.abs(x1 - x0) / 400), out: LatLon[] = [];
  for (let k = 0; k <= n; k++) { const x = x0 + ((x1 - x0) * k) / n; out.push(at(x, y + wiggle(x))); }
  return out;
};
const ringAround = (cx: number, cy: number, r: number): LatLon[] => {
  const out: LatLon[] = [];
  for (let k = 0; k <= 48; k++) out.push(at(cx + r * Math.cos((-k / 48) * 2 * Math.PI), cy + r * Math.sin((-k / 48) * 2 * Math.PI)));
  out[48] = out[0];
  return out;
};
/** The coast runs east (land to its left, north), split into ways; a river crosses the seam; a lake and its island stand on it. */
const coastX = [-150000, -40000, 5000, 30000, 60000, 150000];
const OVERPASS = {
  elements: [
    ...coastX.slice(0, -1).map((x, k) => way({ natural: 'coastline' }, wavy(x, coastX[k + 1], -17000))),
    way({ waterway: 'river' }, wavy(10000, 40000, -13000)),
    { type: 'relation', tags: { natural: 'water', type: 'multipolygon' }, members: [{ type: 'way', role: 'outer', geometry: ringAround(25000, -8000, 1200) }, { type: 'way', role: 'inner', geometry: ringAround(25000, -8000, 400) }] },
    way({ natural: 'water' }, ringAround(-10000, -5000, 500)),
    way({ natural: 'water', name: 'a tarn near the top of the mountain' }, ringAround(25000, 5000, 300)),
    way({ natural: 'water', intermittent: 'yes' }, ringAround(-8000, -2000, 500)),
  ],
};

function fakeNet(opts: { overpass?: () => Response; ne?: () => Response } = {}) {
  const calls: string[] = [];
  const f = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const tile = /terrarium\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(url);
    if (tile) return new Response(tilePng(+tile[1], +tile[2], +tile[3]) as BodyInit);
    if (OVERPASS_URLS.includes(url)) return opts.overpass ? opts.overpass() : new Response(JSON.stringify(OVERPASS));
    if (url.includes('ne_10m') && opts.ne) return opts.ne();
    if (url.endsWith('ne_10m_land.geojson')) {
      const lonlat = (x: number, y: number): LonLat => { const p = at(x, y); return [p.lon, p.lat]; };
      return new Response(JSON.stringify({ features: [{ geometry: { type: 'Polygon', coordinates: [[lonlat(-90000, -17000), lonlat(90000, -17000), lonlat(90000, 90000), lonlat(-90000, 90000), lonlat(-90000, -17000)]] } }] }));
    }
    if (url.endsWith('ne_10m_lakes.geojson')) return new Response(JSON.stringify({ features: [] }));
    return new Response('', { status: 404 });
  }) as typeof fetch;
  return { fetch: f, calls, sleep: async () => {} };
}

// One made-up place shared by the tests that read it, since making one takes a moment.
const cacheDir = tmp();
const net = fakeNet();
const make = (lat: number, lon: number, hills = true) => generateTerrain({ lat, lon, hills }, { cacheDir, ...net });

describe('PNG and Terrarium', () => {
  it('reads what it writes, and a Terrarium pixel is metres', () => {
    const rgb = new Uint8Array(4 * 3 * 3).map((_, i) => (i * 37) % 256);
    expect(decodePng(encodePng({ width: 4, height: 3, rgb }))).toEqual({ width: 4, height: 3, rgb });
    expect(terrarium(128, 0, 0)).toBe(0);
    expect(terrarium(128, 100, 128)).toBeCloseTo(100.5);
    expect(terrarium(127, 246, 0)).toBe(-10);
    expect(() => decodePng(new Uint8Array(20))).toThrow(/Not a PNG/);
  });

  it('undoes every PNG filter (each row a different one, as real encoders do)', async () => {
    const zlib = await import('node:zlib');
    const w = 3, chan = 3, want = Uint8Array.from({ length: 5 * w * chan }, (_, i) => (i * 23 + 11) % 256), raw = Buffer.alloc((w * chan + 1) * 5);
    for (let r = 0; r < 5; r++) {
      raw[r * (w * chan + 1)] = r;
      for (let i = 0; i < w * chan; i++) {
        const v = want[r * w * chan + i], left = i >= chan ? want[r * w * chan + i - chan] : 0, up = r ? want[(r - 1) * w * chan + i] : 0, c = r && i >= chan ? want[(r - 1) * w * chan + i - chan] : 0;
        const e = left + up - c, da = Math.abs(e - left), db = Math.abs(e - up), dc = Math.abs(e - c), paeth = da <= db && da <= dc ? left : db <= dc ? up : c;
        raw[r * (w * chan + 1) + 1 + i] = (v - [0, left, up, (left + up) >> 1, paeth][r] + 256) % 256;
      }
    }
    // (the same picture, encoded with filters by hand: only the pixel data differs from what encodePng makes)
    const plain = encodePng({ width: w, height: 5, rgb: want });
    const idatAt = plain.indexOf('IDAT'), idat = zlib.deflateSync(raw), len = Buffer.alloc(4);
    len.writeUInt32BE(idat.length);
    const png = Buffer.concat([plain.subarray(0, idatAt - 4), len, Buffer.from('IDAT'), idat, Buffer.alloc(4), Buffer.alloc(4), Buffer.from('IEND'), Buffer.alloc(4)]);
    expect(decodePng(png).rgb).toEqual(want);
  });
});

describe('tile math', () => {
  it('finds the tile a place is in', () => {
    const t = tileXY({ lat: 37.77, lon: -122.42 }, 12);
    expect([Math.floor(t.x), Math.floor(t.y)]).toEqual([655, 1583]);
    expect(tileXY({ lat: 0, lon: 0 }, 3)).toEqual({ x: 4, y: expect.closeTo(4, 9) });
    expect(metresPerPixel(0, 0)).toBeCloseTo(156368, 0); // (on the game's sphere)
    expect(metresPerPixel(60, 12)).toBeCloseTo(19.1, 0);
  });

  it('covers a box, across the antimeridian too', () => {
    const box = boxAround({ lat: 40, lon: -105 }, 5000);
    expect(box.north - box.south).toBeCloseTo(0.09, 2);
    expect(box.east - box.west).toBeCloseTo(0.117, 2);
    const r = tileRange(box, 12);
    expect(r.x1 - r.x0).toBeLessThanOrEqual(2);
    expect(boxAround({ lat: 0, lon: 179.99 }, 5000).east).toBeGreaterThan(180);
  });
});

describe('the grid', () => {
  // What scripts/add-city.mts on the shard host refuses (server/registry.ts, `problem`): the same two tests, here on what the generator makes.
  const refusedBy = (t: GeneratedTerrain) => {
    const m = t.map;
    if (Math.abs((2 * m.half) / m.scale - CELL) > 1) return 'not 50 km across';
    const c = nearestCell(m.origin);
    return greatCircle(m.origin, c) > 1 ? `off the grid: ${c.lat}, ${c.lon}` : null;
  };

  it('New York is row 0, column 0, and every place snaps to the middle of its cell', () => {
    expect(nearestCell({ lat: 40.7, lon: -73.97 })).toEqual({ row: 0, col: 0, lat: 40.7, lon: -73.97 });
    for (const [lat, lon] of [[40.75, -73.9], [37.77, -122.42], [47.267, 11.393], [46.205, 6.143], [69.65, 18.96], [-33.87, 151.21]]) {
      const c = nearestCell({ lat, lon });
      expect(nearestCell(c)).toEqual(c); // (a cell's middle is in that cell)
      expect(cell(c.row, c.col)).toEqual(c);
      expect(greatCircle({ lat, lon }, c)).toBeLessThan(CELL * 0.8); // (no further than a cell's corner)
    }
  });

  it('generates a city add-city will take: New York\'s, San Francisco\'s and a high-latitude cell', async () => {
    const dir = tmp();
    for (const [lat, lon] of [[40.7, -73.97], [37.77, -122.42], [69.65, 18.96]]) {
      const c = nearestCell({ lat, lon });
      const t = await generateTerrain({ lat, lon }, { cacheDir: dir, ...fakeNet({ overpass: () => new Response('{"elements":[]}') }) });
      expect(t.map.origin).toEqual({ lat: c.lat, lon: c.lon });
      expect(refusedBy(t)).toBeNull();
      expect(t.map.half).toBe(25000);
      expect(t.map.scale).toBe(1);
      expect(t.map.id).toBe(`earth_${cellName(c)}`);
      expect(t.map.id).toMatch(/^[\w.-]+$/); // (a city's files go in a folder of this name)
      expect(Object.keys(t)).toEqual(expect.arrayContaining(['map', 'outlines']));
    }
    expect(columns(0)).toBeGreaterThan(columns(30)); // (rows hold fewer cells further north)
  }, 300000);

  it('makes the scale one parameter: any scale still fills the whole cell, edge to edge', async () => {
    const dir = tmp(), c = await generateTerrain({ lat: A.lat, lon: A.lon, hills: true }, { cacheDir: dir, ...fakeNet() });
    const d = await generateTerrain({ lat: A.lat, lon: A.lon, scale: 0.8, hills: true }, { cacheDir: dir, ...fakeNet() });
    expect(c.map.half).toBe(25000); // (a game metre to a metre, unless told otherwise)
    expect(c.map.scale).toBe(1);
    expect(d.map.half).toBe(20000);
    expect(refusedBy(c)).toBeNull();
    expect(refusedBy(d)).toBeNull();
    for (const t of [c, d]) {
      const s = terrainWater(t), m = (x: number, y: number) => toLocal(t.map.origin, at(x, y), t.map.scale);
      // Same places on Earth, whatever the scale: the sea at the map's south edge, land inside, the river at its far end.
      const south = m(0, -24900), shore = m(-24900, -10000);
      expect(s.grid(south.x, south.y, 1, 1, 1)[0]).toBeGreaterThan(0);
      expect(s.grid(shore.x, shore.y, 1, 1, 1)[0]).toBeLessThan(0);
      // And the hills reach the corners: a stamp stands past every side.
      expect(Math.max(...t.stamps.map((p) => p.x)) + t.stamps[0].r).toBeGreaterThan(t.map.half);
      expect(t.stamps[0].r).toBeCloseTo(DOME * t.map.scale);
    }
    expect(c.map.water).not.toBe(d.map.water);
  }, 300000);
});

describe('clipping', () => {
  const square = [V(-50, -50), V(50, -50), V(50, 50), V(-50, 50)];
  it('cuts an outline to the square, whichever way it is wound', () => {
    expect(Math.abs(signedArea(clipRing(square, 20)))).toBeCloseTo(1600);
    expect(clipRing([V(100, 100), V(120, 100), V(110, 120)], 20)).toEqual([]);
    const inside = [V(-1, -1), V(1, -1), V(1, 1)];
    expect(clipRing(inside, 20)).toEqual(inside);
    expect(signedArea(clipRing([...square].reverse(), 20))).toBeCloseTo(-1600);
  });

  it('cuts a concave outline so that what is inside stays inside', () => {
    // (a U: its two arms reach into the square, joined off beyond it)
    const u = [V(-30, -100), V(30, -100), V(30, 50), V(10, 50), V(10, -60), V(-10, -60), V(-10, 50), V(-30, 50)];
    const r = clipRing(u, 40);
    expect(pointInRing(V(20, 0), r)).toBe(true);
    expect(pointInRing(V(-20, 0), r)).toBe(true);
    expect(pointInRing(V(0, 0), r)).toBe(false);
  });

  it('cuts a line into the parts inside, in its own direction', () => {
    const pieces = clipLine([V(-100, 0), V(100, 0), V(100, 10), V(-100, 10)], 50);
    expect(pieces).toHaveLength(2);
    expect(pieces[0]).toEqual([V(-50, 0), V(50, 0)]);
    expect(pieces[1]).toEqual([V(50, 10), V(-50, 10)]);
    expect(clipLine([V(-100, 90), V(100, 90)], 50)).toEqual([]);
  });

  it('keeps a line\'s own points past the edge, so a curve through them does not depend on the cut', () => {
    const line = [-400, -300, -200, -100, 0, 100, 200, 300, 400].map((x) => V(x, 0));
    expect(linesNear(line, line, 50)).toEqual([line.slice(1, 8)]);
    expect(linesNear(line, line.map((p) => V(p.x, 1000)), 50)).toEqual([]);
  });

  it('thins a line without moving what is kept', () => {
    const line = [V(0, 0), V(10, 1), V(20, 0), V(30, 40), V(40, 0)];
    const thin = simplifyLine(line, 5);
    expect(thin[0]).toBe(line[0]);
    expect(thin[thin.length - 1]).toBe(line[4]);
    expect(thin).not.toContain(line[1]);
    expect(thin).toContain(line[3]);
  });
});

describe('coastline assembly', () => {
  it('joins ways end to start, and rings whichever way they are drawn', () => {
    const lines = [[[0, 0], [1, 0]], [[1, 0], [2, 0]], [[2, 0], [3, 0]]] as LonLat[][];
    expect(joinDirected([lines[2], lines[0], lines[1]])).toEqual([[[0, 0], [1, 0], [2, 0], [3, 0]]]);
    const r = joinRings([[[0, 0], [1, 0], [1, 1]], [[0, 0], [0, 1], [1, 1]]] as LonLat[][]);
    expect(r.open).toBe(0);
    expect(r.rings).toHaveLength(1);
    expect(r.rings[0]).toHaveLength(4);
    expect(joinRings([[[0, 0], [1, 0], [1, 1]]] as LonLat[][]).open).toBe(1);
  });

  it('keeps the land on the left of a coast that crosses the square', () => {
    // (running east: land to the north)
    const { land } = landFromCoast([[V(-200, 0), V(200, 0)]], 100);
    expect(land).toHaveLength(1);
    expect(pointInRing(V(0, 50), land[0])).toBe(true);
    expect(pointInRing(V(0, -50), land[0])).toBe(false);
    expect(Math.abs(signedArea(land[0]))).toBeCloseTo(100 * 200);
    // (running west: land to the south)
    expect(pointInRing(V(0, -50), landFromCoast([[V(200, 0), V(-200, 0)]], 100).land[0])).toBe(true);
  });

  it('makes two lands of a strait, and one of a coast that comes back', () => {
    // A strait running east-west: its north shore runs east with land north, its south shore west with land south.
    const strait = landFromCoast([[V(-200, 10), V(200, 10)], [V(200, -10), V(-200, -10)]], 100);
    expect(strait.land).toHaveLength(2);
    expect(strait.land.some((r) => pointInRing(V(0, 0), r))).toBe(false);
    // A bay, from the east edge: the coast comes in and goes out again, the sea inside the loop.
    const bay = landFromCoast([[V(200, -20), V(50, -20), V(50, 20), V(200, 20)]], 100);
    expect(bay.land).toHaveLength(1);
    expect(pointInRing(V(0, 0), bay.land[0])).toBe(true);
    expect(pointInRing(V(80, 0), bay.land[0])).toBe(false);
    expect(pointInRing(V(80, 60), bay.land[0])).toBe(true);
  });

  it('tells an island from a sea within the land', () => {
    const ccw = [V(-10, -10), V(10, -10), V(10, 10), V(-10, 10), V(-10, -10)];
    const island = landFromCoast([ccw], 100);
    expect(island.land).toHaveLength(1);
    expect(island.undecided).toBe(false);
    expect(Math.abs(signedArea(island.land[0]))).toBeCloseTo(400);
    const hole = landFromCoast([[...ccw].reverse()], 100);
    expect(hole.water).toHaveLength(1);
    expect(hole.land).toHaveLength(1); // (the square: land all round it)
    expect(Math.abs(signedArea(hole.land[0]))).toBeCloseTo(200 * 200);
  });

  it('says so when no coast is near, and carries a broken end to the edge', () => {
    expect(landFromCoast([], 100).undecided).toBe(true);
    expect(landFromCoast([[V(500, 500), V(600, 500)]], 100).undecided).toBe(true);
    const r = landFromCoast([[V(-200, 0), V(50, 0)]], 100);
    expect(r.broken).toBe(1);
    expect(r.land).toHaveLength(1);
  });
});

describe('OpenStreetMap', () => {
  it('asks for geometry and relation members in one query', () => {
    const q = overpassQuery({ south: 1, west: 2, north: 3, east: 4 });
    expect(q).toMatch(/out geom;$/); // (`out tags geom` leaves relations' members out: every multipolygon lake is lost)
    expect(q).toContain('relation["natural"="water"](1.00000,2.00000,3.00000,4.00000)');
    expect(q).toContain('way["natural"="coastline"]');
    expect(overpassQuery({ south: 1, west: 179, north: 3, east: 181 }).match(/natural"="coastline/g)).toHaveLength(2);
  });

  it('reads coastlines, water, rivers and multipolygons, and leaves out what is not there all year', () => {
    const r = parseOverpass(OVERPASS);
    expect(r.coast).toHaveLength(5);
    expect(r.rivers).toHaveLength(1);
    expect(r.polygons).toHaveLength(3); // (the lake with its island, the pond, the tarn; not the intermittent one)
    expect(r.polygons[0].inner).toHaveLength(1);
    expect(r.brokenRings).toBe(0);
    expect(parseOverpass({ elements: [{ type: 'relation', tags: { natural: 'water' } }] }).brokenRings).toBe(1); // (no members: say so)
    expect(parseOverpass({ elements: [{ type: 'way', tags: { waterway: 'river', width: '40 m' }, geometry: [{ lat: 0, lon: 0 }, { lat: 1, lon: 1 }] }] }).rivers[0].halfWidth).toBe(20);
  });

  it('thins a way the same whichever city reads it', () => {
    const ring = ringAround(25000, -8000, 1200), parse = () => parseOverpass({ elements: [way({ natural: 'water' }, ring)] }).polygons[0].outer;
    expect(parse()).toEqual(parse());
    expect(parse().length).toBeLessThan(ring.length + 1);
  });

  it('finds Natural Earth\'s polygons round a box, and turns a ring\'s repeated end into an open one', () => {
    const features = [
      { geometry: { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], [[4, 4], [5, 4], [5, 5], [4, 4]]] } },
      { geometry: { type: 'MultiPolygon', coordinates: [[[[50, 50], [51, 50], [51, 51], [50, 50]]]] } },
    ];
    const r = naturalEarth({ features }, { features: [] }, { south: 4, west: 4, north: 6, east: 6 });
    expect(r.land).toHaveLength(1);
    expect(r.land[0]).toHaveLength(4);
    expect(r.holes).toHaveLength(1);
  });
});

describe('hills from height', () => {
  it('is one curve for the whole Earth: flat low ground, relief squeezed under the top', () => {
    expect(groundHeight(0)).toBe(0);
    expect(groundHeight(25)).toBe(0);
    expect(groundHeight(-500)).toBe(0);
    expect(groundHeight(1000)).toBeGreaterThan(groundHeight(500));
    expect(groundHeight(9000)).toBeLessThanOrEqual(HILLS.maxH);
    expect(groundHeight(9000)).toBeGreaterThan(40);
    expect(shoreEase(0)).toBe(0);
    expect(shoreEase(5000)).toBe(1);
  });

  it('stands domes on a lattice fixed to the Earth, the same from any map that reaches them', () => {
    const key = (p: LatLon) => `${p.lat},${p.lon}`;
    const a = new Set(latticeAround(A, CELL / 2).map(key)), b = new Set(latticeAround(EAST, CELL / 2).map(key));
    const both = [...a].filter((k) => b.has(k));
    expect(a.size).toBeGreaterThan(5000);
    // (a strip about two domes wide, down the seam)
    expect(both.length).toBeGreaterThan(((CELL * 2 * DOME) / (LATTICE * LATTICE * 0.866)) * 0.8);
  });

  it('adds up flat to a flat sheet, without a ripple to see', () => {
    const stamps: HillStamp[] = latticeAround(A, 5000).map((p) => { const q = toLocal(A, p); return { x: q.x, y: q.y, r: DOME, h: 1 }; });
    const n = 201, g = replayStamps(stamps, n, 50, 5000);
    const per = (LATTICE * LATTICE * Math.sqrt(3) / 2) / (Math.PI * DOME * DOME * (0.5 - 2 / Math.PI ** 2));
    let lo = Infinity, hi = 0;
    for (const v of g) { lo = Math.min(lo, v * per); hi = Math.max(hi, v * per); }
    expect(lo).toBeGreaterThan(0.98);
    expect(hi).toBeLessThan(1.02);
  });

  it('measures distance to the nearest shore, up to a limit', () => {
    const d = segmentDistance([[0, 0, 100, 0]], 300);
    expect(d(50, 40)).toBeCloseTo(40);
    expect(d(130, 40)).toBeCloseTo(50);
    expect(d(50, 2000)).toBe(300);
  });
});

/** The height at a place in a city, from its stamps as hills.ts adds them, in the city's own frame. */
function stampSum(t: GeneratedTerrain, p: LatLon): number {
  const q = toLocal(t.map.origin, p, t.map.scale);
  return Math.min(HILLS.maxH, t.stamps.reduce((s, m) => s + m.h * dome(Math.hypot(q.x - m.x, q.y - m.y), m.r), 0));
}
const depthAt = (s: ReturnType<typeof terrainWater>, t: GeneratedTerrain, p: LatLon) => { const q = toLocal(t.map.origin, p, t.map.scale); return s.grid(q.x, q.y, 1, 1, 1)[0]; };
/** Is a place on this city's map? */
const onMap = (t: GeneratedTerrain, p: LatLon) => { const q = toLocal(t.map.origin, p, t.map.scale); return Math.abs(q.x) <= t.map.half && Math.abs(q.y) <= t.map.half; };
/** A place given in real metres from cell A, on the map of city t. */
const mapAt = (t: GeneratedTerrain, x: number, y: number) => toLocal(t.map.origin, at(x, y), t.map.scale);

describe('a place made into a map', () => {
  it('comes out as a record the game can play, with its water and hills where the data put them', async () => {
    const t = await make(A.lat, A.lon);
    expect(t.map).toMatchObject({ onGlobe: true, scale: DEFAULT_SCALE, half: 25000, shared: 'none', sea: 'none' });
    expect(t.map.origin).toEqual({ lat: A.lat, lon: A.lon });
    expect(t.report.source.water).toBe('overpass');
    expect(t.report.source.zoom).toBe(12);
    expect(JSON.parse(JSON.stringify(t))).toEqual(t); // (plain data all through)
    expect(t.outlines.exact).toBe(true);
    expect(t.stamps.every((s) => s.h > 0)).toBe(true); // (raising only: the order of the list can't matter)

    registerTerrain(t);
    expect(isMapRecord(t.map)).toBe(true);
    setMap(t.map);
    setHills(t.stamps);
    expect(currentMap().id).toBe(t.map.id);
    const wet = (x: number, y: number) => { const p = mapAt(t, x, y); return waterDepth(p.x, p.y); };
    const high = (x: number, y: number) => { const p = mapAt(t, x, y); return hillHeight(p.x, p.y); };
    expect(wet(0, -22000)).toBeGreaterThan(30); // (the sea)
    expect(wet(0, 0)).toBeLessThan(0);
    expect(wet(-10000, -5000)).toBeGreaterThan(0); // (the pond)
    expect(wet(-8000, -2000)).toBeLessThan(0); // (the intermittent one is left out)
    expect(wet(24000, -8000)).toBeGreaterThan(0); // (the lake, which is on the seam)
    expect(wet(24900, -8000)).toBeLessThan(0); // (its island)
    expect(wet(20000, -13000 + wiggle(20000))).toBeGreaterThan(0); // (the river)
    // No shore along the map's edges: land goes right up to them, and the sea too.
    for (const [x, y] of [[-24990, 5000], [-5000, 24990], [-24990, -5000]]) expect(wet(x, y)).toBeLessThanOrEqual(-60);
    expect(wet(-24990, -24000)).toBeGreaterThanOrEqual(60);
    // The mountain on the seam stands where it should, and low ground stays buildable.
    expect(high(24000, 5000)).toBeGreaterThan(5);
    expect(high(-15000, -10000)).toBe(0);
    expect(t.report.buildable).toBeGreaterThan(0.3);
    expect(hillHeight(t.map.downtown.x, t.map.downtown.y)).toBeLessThan(HILLS.flat);
    expect(waterDepth(t.map.downtown.x, t.map.downtown.y)).toBeLessThan(0);
    setHills([]);
  }, 300000);

  it('has a beach on the sea but not on a river or a lake', async () => {
    const t = await make(A.lat, A.lon), s = terrainWater(t), q = mapAt(t, 0, -17000 + wiggle(0)), r = mapAt(t, -10000, -5000);
    expect(s.beach(q.x, q.y)).toBe(true);
    expect(s.beach(r.x, r.y)).toBe(false);
    expect(terrainWater({ ...t, sea: false }).beach(q.x, q.y)).toBe(false);
  }, 300000);
});

describe('neighbours', () => {
  /** How the two cities agree along a line of places, where both of them draw it. */
  function compare(a: GeneratedTerrain, b: GeneratedTerrain, places: LatLon[]) {
    const wa = terrainWater(a), wb = terrainWater(b);
    let both = 0, wet = 0, hilly = 0, worstH = 0, worstW = 0;
    for (const p of places) {
      if (!onMap(a, p) || !onMap(b, p)) continue;
      both++;
      const da = depthAt(wa, a, p), db = depthAt(wb, b, p), ha = stampSum(a, p), hb = stampSum(b, p);
      if (da > 0 || db > 0) wet++;
      if (ha > HILLS.flat) hilly++;
      worstW = Math.max(worstW, Math.abs(da - db));
      worstH = Math.max(worstH, Math.abs(ha - hb));
    }
    return { both, wet, hilly, worstH, worstW };
  }
  /** Places along a line a little inside city b, by the frame of city a: squares only overlap in a sliver, so walk it. */
  const seamPlaces = (a: GeneratedTerrain, b: GeneratedTerrain) => {
    const out: LatLon[] = [], half = a.map.half;
    // Everywhere the two squares overlap: walk both cities' edges facing each other, and points between them.
    for (const [m, o] of [[a, b], [b, a]] as const) {
      const c = toLocal(m.map.origin, o.map.origin, m.map.scale), east = Math.abs(c.x) > Math.abs(c.y);
      for (let k = 0; k <= 400; k++) {
        const along = -half + (k / 400) * 2 * half, side = (east ? Math.sign(c.x) : Math.sign(c.y)) * (half - 0.5);
        out.push(fromLocal(m.map.origin, east ? { x: side, y: along } : { x: along, y: side }, m.map.scale));
      }
    }
    return out;
  };

  it('meet along an east-west edge inside a row: same water, same height, at the same place on Earth', async () => {
    const a = await make(A.lat, A.lon), b = await make(EAST.lat, EAST.lon), r = compare(a, b, seamPlaces(a, b));
    expect(r.both).toBeGreaterThan(200); // (the squares are turned, so an overlap runs down half of it)
    expect(r.hilly).toBeGreaterThan(20);
    expect(r.worstH).toBeLessThan(0.3);
    expect(r.worstW).toBeLessThan(0.5);
  }, 300000);

  it('meet across the boundary between rows, where the cells above are offset like bricks', async () => {
    // The cells of the next row up that touch A: rows hold different numbers of columns, so their edges don't line up.
    const a = await make(A.lat, A.lon), up = [-20000, 20000].map((x) => nearestCell(at(x, 50000)));
    const b = await make(up[0].lat, up[0].lon), c = await make(up[1].lat, up[1].lon);
    expect(up[0].row).toBe(A.row + 1);
    let total = 0, hilly = 0;
    for (const n of [b, c]) {
      const r = compare(a, n, seamPlaces(a, n));
      total += r.both;
      hilly += r.hilly;
      expect(r.worstH).toBeLessThan(0.3);
      expect(r.worstW).toBeLessThan(0.5);
    }
    expect(total).toBeGreaterThan(100);
    expect(hilly).toBeGreaterThan(10); // (the mountain on A's north edge, seen from both rows)
  }, 300000);

  it('see a coast, a river and a lake carry on across the edge', async () => {
    const a = await make(A.lat, A.lon), b = await make(EAST.lat, EAST.lon), wa = terrainWater(a), wb = terrainWater(b);
    // Walk the seam's overlap in the frame of each, and at the coast, the river and the lake, find the same water from both.
    const y = (t: number) => t;
    for (const [x0, y0, water] of [[25000, y(-17000 + wiggle(25000) - 60), true], [25000, y(-13000 + wiggle(25000)), true], [25000, y(-8000 - 800), true], [25000, y(-15000), false]] as const) {
      const p = at(x0, y0), da = depthAt(wa, a, p), db = depthAt(wb, b, p);
      expect(Math.abs(da - db)).toBeLessThan(0.5);
      expect(da > 0).toBe(water);
      expect(db > 0).toBe(water);
    }
  }, 300000);

  it('do not change a height with what else a city holds: real hills agree with the sum near the edge', async () => {
    const a = await make(A.lat, A.lon);
    registerTerrain(a);
    setMap(a.map);
    setHills(a.stamps);
    for (let y = 1000; y <= 9000; y += 1000) {
      const p = mapAt(a, 24900, y);
      expect(Math.abs(hillHeight(p.x, p.y) - stampSum(a, at(24900, y)))).toBeLessThan(0.15);
    }
    setHills([]);
  }, 300000);
});

describe('water only, the default', () => {
  const tileCalls = (n: ReturnType<typeof fakeNet>) => n.calls.filter((u) => u.includes('terrarium'));
  const EMPTY = () => new Response('{"elements":[]}');

  it('has no hills and fetches no elevation, in the shape add-city takes', async () => {
    const dir = tmp(), n = fakeNet(), t = await generateTerrain({ lat: A.lat, lon: A.lon }, { cacheDir: dir, ...n });
    expect(t.stamps).toEqual([]);
    expect(tileCalls(n)).toEqual([]);
    expect(fs.existsSync(path.join(dir, 'tiles'))).toBe(false);
    expect(t.report).toMatchObject({ hillTriangles: 0, peak: 0, buildable: 1, source: { elevation: 'none', zoom: 0, water: 'overpass' } });
    expect(t.map.half).toBe(25000);
    expect(t.map.scale).toBe(1);
    expect(t.map.shared).toBe('none');
    expect(t.sea).toBe(true);
    expect(JSON.parse(JSON.stringify({ map: t.map, outlines: t.outlines }))).toEqual({ map: t.map, outlines: t.outlines });

    registerTerrain(t);
    expect(isMapRecord(t.map)).toBe(true);
    setMap(t.map);
    setHills(t.stamps);
    const wet = (x: number, y: number) => { const p = mapAt(t, x, y); return waterDepth(p.x, p.y); };
    expect(wet(0, -22000)).toBeGreaterThan(30); // (the sea)
    expect(wet(-10000, -5000)).toBeGreaterThan(0); // (the pond)
    expect(wet(20000, -13000 + wiggle(20000))).toBeGreaterThan(0); // (the river)
    for (const [x, y] of [[0, 0], [24000, 5000], [-2000, 24000]]) { const p = mapAt(t, x, y); expect(hillHeight(p.x, p.y)).toBe(0); } // (flat, even under the mountains)
    expect(wet(t.map.downtown.x, t.map.downtown.y)).toBeLessThan(0);
  }, 300000);

  it('keeps its rivers and lakes whatever the ground: hills only leave out what would sit in a pit', async () => {
    const flat = await make(A.lat, A.lon, false), hilly = await make(A.lat, A.lon, true);
    const sf = terrainWater(flat), sh = terrainWater(hilly), near = (t: GeneratedTerrain, s: typeof sf, x: number, y: number) => depthAt(s, t, at(x, y));
    expect(near(flat, sf, 25000, 5000)).toBeGreaterThan(0); // (the tarn near the top of the mountain)
    expect(near(hilly, sh, 25000, 5000)).toBeLessThan(0);
    // Everything else is the same water, to the centimetre.
    for (const [x, y] of [[0, -22000], [0, -17000 + wiggle(0)], [20000, -13000 + wiggle(20000)], [24000, -8000], [24900, -8000], [-10000, -5000], [0, 0]]) {
      expect(Math.abs(near(flat, sf, x, y) - near(hilly, sh, x, y))).toBeLessThan(0.01);
    }
    expect(flat.map.water).not.toBe(hilly.map.water);
    expect(flat.map.id).toBe(hilly.map.id); // (the same city, either way)
  }, 300000);

  it('still meets its neighbour', async () => {
    const a = await make(A.lat, A.lon, false), b = await make(EAST.lat, EAST.lon, false), wa = terrainWater(a), wb = terrainWater(b);
    for (const [x, y, water] of [[25000, -17000 + wiggle(25000) - 60, true], [25000, -13000 + wiggle(25000), true], [25000, -8800, true], [25000, 5000, true], [25000, -15000, false]] as const) {
      const p = at(x, y), da = depthAt(wa, a, p), db = depthAt(wb, b, p);
      expect(Math.abs(da - db)).toBeLessThan(0.5);
      expect(da > 0).toBe(water);
    }
  }, 300000);

  it('tells land from the open sea by Natural Earth when no coast is near, and only fetches it once', async () => {
    const dir = tmp(), n = fakeNet({ overpass: EMPTY });
    const inland = await generateTerrain({ lat: A.lat, lon: A.lon }, { cacheDir: dir, ...n });
    expect(inland.sea).toBe(false);
    expect(inland.outlines.land).toHaveLength(1);
    expect(inland.report.source.water).toBe('overpass');
    const off = at(0, -300000), ocean = await generateTerrain({ lat: off.lat, lon: off.lon }, { cacheDir: dir, ...n });
    expect(ocean.sea).toBe(true);
    expect(ocean.outlines.land).toEqual([]);
    expect(terrainWater(ocean).grid(0, 0, 1, 1, 1)[0]).toBeGreaterThan(30);
    expect(n.calls.filter((u) => u.endsWith('ne_10m_land.geojson'))).toHaveLength(1);
    expect(tileCalls(n)).toEqual([]);
  }, 300000);

  it('counts a cell as land, and says so, when nothing can tell it otherwise', async () => {
    const n = fakeNet({ overpass: EMPTY, ne: () => new Response('', { status: 404 }) });
    const t = await generateTerrain({ lat: A.lat, lon: A.lon }, { cacheDir: tmp(), ...n });
    expect(t.sea).toBe(false);
    expect(t.outlines.land).toHaveLength(1);
    expect(t.report.warnings.join(' ')).toMatch(/Natural Earth could not be had/);
  }, 300000);

  it('turns away a coast drawn backwards, without the elevation to check it by', async () => {
    const backwards = { elements: OVERPASS.elements.filter((e) => e.tags.natural === 'coastline').map((e) => ({ ...e, geometry: [...((e as { geometry?: LatLon[] }).geometry ?? [])].reverse() })) };
    const n = fakeNet({ overpass: () => new Response(JSON.stringify(backwards)) });
    const t = await generateTerrain({ lat: A.lat, lon: A.lon }, { cacheDir: tmp(), ...n });
    expect(t.report.source.water).toBe('natural-earth');
    expect(t.report.warnings.join(' ')).toMatch(/disagrees with Natural Earth/);
    const land = mapAt(t, 0, 0);
    expect(terrainWater(t).grid(land.x, land.y, 1, 1, 1)[0]).toBeLessThan(0);
    expect(tileCalls(n)).toEqual([]);
  }, 300000);

  it('keeps water and hills apart in the cache, and a repeat touches no network', async () => {
    const dir = tmp(), n = fakeNet(), water = await generateTerrain({ lat: A.lat, lon: A.lon }, { cacheDir: dir, ...n });
    const again = fakeNet();
    expect(await generateTerrain({ row: A.row, col: A.col }, { cacheDir: dir, ...again })).toEqual(water);
    expect(again.calls).toEqual([]);
    const hills = await generateTerrain({ lat: A.lat, lon: A.lon, hills: true }, { cacheDir: dir, ...again });
    expect(hills.stamps.length).toBeGreaterThan(0);
    expect(again.calls.filter((u) => OVERPASS_URLS.includes(u))).toEqual([]); // (the same water data, already fetched)
    expect(tileCalls(again).length).toBeGreaterThan(0);
  }, 300000);
});

describe('the cache', () => {
  it('touches no network the second time, and any place in a cell is the same entry', async () => {
    const dir = tmp(), n1 = fakeNet();
    const first = await generateTerrain({ lat: A.lat, lon: A.lon, hills: true }, { cacheDir: dir, ...n1 });
    expect(n1.calls.length).toBeGreaterThan(0);
    expect(n1.calls.filter((u) => OVERPASS_URLS.includes(u))).toHaveLength(1);
    for (const sub of ['tiles', 'osm', 'terrain']) expect(fs.existsSync(path.join(dir, sub))).toBe(true);
    const n2 = fakeNet();
    const inCell = fromLocal(A, { x: 12000, y: 12000 });
    expect(await generateTerrain({ lat: inCell.lat, lon: inCell.lon, hills: true }, { cacheDir: dir, ...n2 })).toEqual(first);
    expect(await generateTerrain({ row: A.row, col: A.col, hills: true }, { cacheDir: dir, ...n2 })).toEqual(first);
    expect(n2.calls).toEqual([]);
    // Made again, from what was fetched: still no network, and the same.
    const again = await generateTerrain({ lat: A.lat, lon: A.lon, hills: true }, { cacheDir: dir, refresh: true, ...n2 });
    expect(n2.calls).toEqual([]);
    expect(again).toEqual(first);
  }, 120000);

  it('shares one set of downloads between two asking at once', async () => {
    const dir = tmp(), n = fakeNet(), req = { lat: A.lat, lon: A.lon, hills: true };
    const [x, y] = await Promise.all([generateTerrain(req, { cacheDir: dir, ...n }), generateTerrain(req, { cacheDir: dir, ...n })]);
    expect(x).toBe(y);
    expect(n.calls.filter((u) => OVERPASS_URLS.includes(u))).toHaveLength(1);
  }, 120000);
});

describe('when the data is missing', () => {
  it('falls back to Natural Earth when Overpass cannot be reached, and says so', async () => {
    const n = fakeNet({ overpass: () => new Response('', { status: 504 }) });
    const t = await generateTerrain({ lat: A.lat, lon: A.lon }, { cacheDir: tmp(), ...n });
    expect(t.report.source.water).toBe('natural-earth');
    expect(t.report.warnings.join(' ')).toMatch(/Overpass failed/);
    expect(t.sea).toBe(true);
    const s = terrainWater(t), m = (x: number, y: number) => toLocal(t.map.origin, at(x, y), t.map.scale);
    expect(s.grid(m(0, -24000).x, m(0, -24000).y, 1, 1, 1)[0]).toBeGreaterThan(0);
    expect(s.grid(0, 0, 1, 1, 1)[0]).toBeLessThan(0);
    // Overpass was tried on every server, with a wait; nothing broken was cached for it.
    expect(n.calls.filter((u) => OVERPASS_URLS.includes(u)).length).toBe(OVERPASS_URLS.length * 2);
  }, 120000);

  it('does not take an Overpass answer that ran out of time', async () => {
    const n = fakeNet({ overpass: () => new Response(JSON.stringify({ elements: [], remark: 'runtime error: Query timed out' })) });
    const t = await generateTerrain({ lat: A.lat, lon: A.lon }, { cacheDir: tmp(), ...n });
    expect(t.report.source.water).toBe('natural-earth');
  }, 120000);

  it('turns away a place off the tiles', async () => {
    await expect(generateTerrain({ lat: 89, lon: 0 }, { cacheDir: tmp(), fetch: fakeNet().fetch })).rejects.toThrow(/No map/);
    await expect(generateTerrain({ lat: 10, lon: 10, scale: 50 }, { cacheDir: tmp(), fetch: fakeNet().fetch })).rejects.toThrow(/cannot be/);
  });
});
