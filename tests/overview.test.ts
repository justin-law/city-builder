import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Energy } from '../server/energy';
import { startFront, type Front } from '../server/front';
import { cityOf, hasOverview, writeOverview } from '../server/overview';
import { classOfBuilding, COMMERCIAL, encodePng, INDUSTRIAL, paintCell, RESIDENTIAL, shrink } from '../server/paintCell';
import { paintedUpToDate, Painter } from '../server/painter';
import { Registry, savePath, type ShardEntry } from '../server/registry';
import { overviewGeometry } from '../src/lowres/farRoads';
import { realBoxesIn, newRealBoxes } from '../src/lowres/colours';
import { levelFor, REAL_MAP_FRAG } from '../src/lowres/realLook';
import { markPixels, REAL_GLOBE_FRAG } from '../src/globe/globeReal';
import { MAPS, type MapRecord } from '../src/world/maps';
import type { WaterSource } from '../src/world/water';
import { AVENUE, chainPieces, classOf, HIGHWAY, overviewLod, simplifyLine, STREET, type OverviewPiece } from '../src/world/overview';
import { cell, cellId, ROUND } from '../src/world/plane';
import { greatCircle } from '../src/world/geo';
import { SPAWN_GAP } from '../src/world/spawn';

const line = (...p: [number, number][]) => p.map(([x, y]) => ({ x, y }));
const piece = (a: number, b: number, cls: number, ...p: [number, number][]): OverviewPiece => ({ a, b, cls, pts: line(...p) });

describe('simplifying a line', () => {
  it('leaves out what is within the tolerance, and keeps the ends', () => {
    expect(simplifyLine(line([0, 0], [50, 3], [100, 0]), 10)).toEqual(line([0, 0], [100, 0]));
  });
  it('keeps a corner further off than that', () => {
    expect(simplifyLine(line([0, 0], [50, 40], [100, 0]), 10)).toEqual(line([0, 0], [50, 40], [100, 0]));
  });
  it('never strays further than the tolerance from the original', () => {
    const wiggle = Array.from({ length: 400 }, (_, i) => ({ x: i * 10, y: Math.sin(i / 7) * 120 }));
    const kept = simplifyLine(wiggle, 25);
    expect(kept.length).toBeLessThan(wiggle.length / 3);
    for (const p of wiggle) {
      let best = Infinity;
      for (let i = 1; i < kept.length; i++) {
        const a = kept[i - 1], b = kept[i], dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
        best = Math.min(best, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
      }
      expect(best).toBeLessThan(25.01);
    }
  });
  it('copes with a line that comes back to where it began, and with two points', () => {
    expect(simplifyLine(line([0, 0], [100, 100], [0, 0]), 5).length).toBe(3);
    expect(simplifyLine(line([0, 0], [1, 1]), 5).length).toBe(2);
  });
});

describe('joining pieces of road', () => {
  it('joins pieces that meet two at a time, whichever way each runs', () => {
    const [l, ...rest] = chainPieces([piece(1, 2, 0, [0, 0], [10, 0]), piece(3, 2, 0, [20, 0], [10, 0]), piece(3, 4, 0, [20, 0], [30, 0])]);
    expect(rest).toEqual([]);
    expect(l.map((p) => p.x).sort((a, b) => a - b)).toEqual([0, 10, 20, 30]);
  });
  it('stops at a junction', () => {
    expect(chainPieces([piece(1, 2, 0, [0, 0], [10, 0]), piece(2, 3, 0, [10, 0], [20, 0]), piece(2, 4, 0, [10, 0], [10, 10])]).length).toBe(3);
  });
  it('goes all the way round a ring, once', () => {
    const lines = chainPieces([piece(1, 2, 0, [0, 0], [10, 0]), piece(2, 3, 0, [10, 0], [10, 10]), piece(3, 1, 0, [10, 10], [0, 0])]);
    expect(lines.length).toBe(1);
    expect(lines[0].length).toBe(4);
  });
});

describe('a level of an overview', () => {
  const pieces = [piece(1, 2, HIGHWAY, [-5000, 0], [5000, 0]), piece(3, 4, AVENUE, [0, -3000], [0, 3000]), piece(5, 6, STREET, [100, 100], [900, 100])];
  it('classes roads as the map does', () => {
    expect([classOf('highway'), classOf('ramp'), classOf('avenue'), classOf('stroad'), classOf('street'), classOf('ring')]).toEqual([HIGHWAY, HIGHWAY, AVENUE, AVENUE, STREET, STREET]);
  });
  it('has fewer classes the further out it is for', () => {
    const count = (l: number) => overviewLod(l, pieces).roads.map((r) => r[0]).sort();
    expect(count(0)).toEqual([HIGHWAY, AVENUE, STREET]);
    expect(count(1)).toEqual([HIGHWAY, AVENUE]);
    expect(count(2)).toEqual([HIGHWAY]);
  });
  it('comes back to the same places from its differences, to within a step', () => {
    const l = overviewLod(1, pieces), r = l.roads[0];
    expect(r[1] * l.q).toBeCloseTo(-5000, -2);
    expect((r[1] + r[3]) * l.q).toBeCloseTo(5000, -2);
  });
  it('makes one mesh with the bigger roads last, for pixels wide whatever the zoom', () => {
    const g = overviewGeometry(overviewLod(0, pieces), (x, y) => [x, 0, -y], () => [0, 1, 0]);
    const w = g.getAttribute('aWidth').array, last = w[w.length - 1];
    expect(last).toBeGreaterThan(w[w.length - 5] - 1e-6);
    expect(g.index!.count % 3).toBe(0);
    expect(Math.max(...(g.index!.array as Uint32Array))).toBeLessThan(w.length);
  });
});

const MAPS_REGION = MAPS.region;
/** Water east of a line, as a field of metres. */
const eastern: WaterSource = {
  tile: () => 0, beach: () => false,
  grid(x0, y0, step, nx, ny) { const g = new Float32Array(nx * ny); for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) g[j * nx + i] = x0 + i * step; return g; },
};
const square = (cls: number, x: number, y: number, s: number) => [cls, x - s, y - s, x + s, y - s, x + s, y + s, x - s, y + s];

describe('painting a cell', () => {
  const HALF = 16000, SIZE = 64;
  const at = (rgb: Uint8Array, size: number, x: number, y: number) => { const i = Math.floor(((x + HALF) / (2 * HALF)) * size), j = Math.floor(((HALF - y) / (2 * HALF)) * size), q = (j * size + i) * 3; return [rgb[q], rgb[q + 1], rgb[q + 2]]; };
  it('has water in red where the survey has it, softly at the shore', () => {
    const p = paintCell(HALF, eastern, [], SIZE);
    expect(at(p, SIZE, 8000, 0)[0]).toBe(255);
    expect(at(p, SIZE, -8000, 0)[0]).toBe(0);
    // (an odd size has a pixel right on the shore: half of it is water)
    const q = paintCell(HALF, eastern, [], 63);
    expect(at(q, 63, 0, 0)[0]).toBeGreaterThan(100);
    expect(at(q, 63, 0, 0)[0]).toBeLessThan(160);
  });
  it('has north at the top', () => {
    const p = paintCell(HALF, null, [square(RESIDENTIAL, 0, 12000, 1500)], SIZE);
    expect(at(p, SIZE, 0, 12000)[2]).toBe(255);
    expect(at(p, SIZE, 0, -12000)[2]).toBe(0);
  });
  it('marks buildings by class, even one smaller than a pixel', () => {
    const p = paintCell(HALF, null, [square(COMMERCIAL, -6000, 0, 2000), square(INDUSTRIAL, 6000, 6000, 10)], SIZE);
    expect(at(p, SIZE, -6000, 0)).toEqual([0, COMMERCIAL, 255]);
    expect(at(p, SIZE, 6000, 6000)[2]).toBe(255);
    expect(at(p, SIZE, 6000, 6000)[1]).toBe(INDUSTRIAL);
    expect(at(p, SIZE, 0, -9000)).toEqual([0, 0, 0]);
  });
  it('knows a building\'s class by its kind', () => {
    expect([classOfBuilding('house'), classOfBuilding('tower'), classOfBuilding('factory')]).toEqual([RESIDENTIAL, COMMERCIAL, INDUSTRIAL]);
  });
  it('in a smaller size has more of a city than of a lone house', () => {
    const lots: number[][] = [];
    for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) lots.push(square(RESIDENTIAL, 8000 + i * 500, 8000 + j * 500, 120));
    const p = paintCell(HALF, null, [...lots, square(RESIDENTIAL, -8000, -8000, 120)], 512), s = shrink(p, 512, 64);
    const city = at(s, 64, 8000, 8000)[2], house = at(s, 64, -8000, -8000)[2];
    expect(city).toBeGreaterThan(house);
    expect(house).toBeGreaterThan(0);
  });
  it('writes a PNG a browser can read: signature, size, and rows that come back', () => {
    const p = paintCell(HALF, eastern, [square(COMMERCIAL, -6000, 0, 2000)], SIZE), png = encodePng(p, SIZE);
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(png.readUInt32BE(16)).toBe(SIZE);
    const at0 = png.indexOf('IDAT') + 4, len = png.readUInt32BE(at0 - 8), raw = zlib.inflateSync(png.subarray(at0, at0 + len)), stride = SIZE * 3;
    // (each row a difference from the one before)
    const row = new Uint8Array(stride);
    for (let j = 0; j < SIZE; j++) for (let i = 0; i < stride; i++) {
      row[i] = raw[j * (stride + 1) + 1 + i] + (raw[j * (stride + 1)] === 2 ? row[i] : 0);
      expect(row[i]).toBe(p[j * stride + i]);
    }
  });
  it('asks for the size that is worth it for how much of the screen a cell covers', () => {
    expect([levelFor(2000, true), levelFor(400, true), levelFor(20, true), levelFor(2000, false), levelFor(20, false)]).toEqual([0, 1, 2, 0, 2]);
  });
});

describe('the order things are painted in', () => {
  const job = { dir: '', half: 1, terrain: null, nyc: false };
  it('has what people have built go ahead of surveys, and paints what is asked for twice once', () => {
    const p = new Painter(1e9);
    p.ask('a', job); p.ask('b', job); p.ask('c', job, true); p.ask('a', job);
    expect(p.waiting).toEqual(['c', 'b', 'a']);
    p.stop();
  });
});

describe('how big a city is', () => {
  it('has a bigger mark on the globe the bigger it is, and none for a few houses', () => {
    expect(markPixels(2000)).toBe(0);
    expect(markPixels(1e6)).toBeGreaterThan(3);
    expect(markPixels(1e8)).toBeGreaterThan(markPixels(1e7));
    expect(markPixels(1e7)).toBeGreaterThan(markPixels(1e6));
  });
  it('adds up its buildings, and finds their middle', () => {
    expect(cityOf([square(0, 0, 0, 10), square(0, 100, 0, 10)])).toEqual({ x: 50, y: 0, area: 800 });
    expect(cityOf([])).toBeNull();
  });
});

describe('the pictures\' shaders', () => {
  // (a name declared twice stops a shader compiling, and without a word in a real build: nothing is drawn, and the tiles have left a hole)
  const names = (src: string) => [...src.matchAll(/uniform\s+\w+\s+([^;]+);/g)].flatMap((m) => m[1].split(',').map((s) => s.trim().replace(/\[.*\]/, '')));
  for (const [name, src] of [['map', REAL_MAP_FRAG], ['globe', REAL_GLOBE_FRAG]] as const) {
    it(`declares each uniform once, and uses none it hasn't: ${name}`, () => {
      const list = names(src);
      expect(new Set(list).size).toBe(list.length);
      expect(list).toContain('uHaze');
      expect(list).toContain('tMap');
    });
  }
});

describe('tiles keeping out of real cells', () => {
  it('finds a box in a tile\'s own coordinates, row 0 at the north', () => {
    const out = newRealBoxes();
    // (the middle tile of zoom 1 running south-east from the middle of the world)
    realBoxesIn(1, 1, 1, [{ x0: 0, y0: -ROUND / 4, x1: ROUND / 4, y1: 0 }], out);
    expect(out[0].x).toBeCloseTo(0, 6); expect(out[0].y).toBeCloseTo(0, 6); expect(out[0].z).toBeCloseTo(0.5, 6); expect(out[0].w).toBeCloseTo(0.5, 6);
    expect(out[1].z).toBeLessThan(out[1].x);
  });
  it('leaves out boxes that don\'t touch it, and finds one round the back of the Earth', () => {
    const out = newRealBoxes();
    realBoxesIn(2, 0, 1, [{ x0: ROUND / 4, y0: 0, x1: ROUND / 2, y1: ROUND / 4 }], out);
    expect(out[0].z).toBeLessThan(out[0].x);
    realBoxesIn(2, 3, 1, [{ x0: -ROUND / 2 - 1000, y0: 0, x1: -ROUND / 2 + 1000, y1: ROUND / 4 }], out);
    expect(out[0].z).toBeGreaterThan(out[0].x);
  });
});

describe('/api/overview and /api/real', () => {
  let dir: string, shardDir: string, front: Front, api: string, id: string;
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'overview-'));
    const c = cell(26, 125);
    id = cellId(c);
    const r = new Registry(dir), map = { ...MAPS_REGION, id: 'somewhere', name: 'Somewhere', origin: { lat: c.lat, lon: c.lon }, onGlobe: true, scale: 1, half: c.half, water: 'somewhere', cell: { row: c.row, col: c.col } } as MapRecord;
    const e: ShardEntry = { id: map.id, name: map.name, map, save: savePath(map.id), terrain: `shards/${map.id}/terrain.json` };
    shardDir = path.join(dir, path.dirname(e.save));
    fs.mkdirSync(shardDir, { recursive: true });
    fs.writeFileSync(path.join(dir, e.terrain!), JSON.stringify({ map, outlines: { land: [[[c.lon - 1, c.lat - 1], [c.lon + 1, c.lat - 1], [c.lon + 1, c.lat + 1], [c.lon - 1, c.lat + 1]]], lakes: [], rivers: [] }, sea: false }));
    r.add(e);
    await writeOverview(shardDir, ['{"q":5,"roads":[]}', '{"lod":1}', '{"lod":2}'], [[0, 0, 0, 10, 0, 10, 10, 0, 10]]);
    fs.writeFileSync(path.join(shardDir, 'real-1.png'), encodePng(new Uint8Array(3 * 4), 2));
    fs.writeFileSync(path.join(shardDir, 'real-2.png'), encodePng(new Uint8Array(3 * 4), 2));
    front = await startFront({ port: 0, dataDir: dir, energy: new Energy(false), shutdownMs: 15000 });
    api = `http://127.0.0.1:${front.port}`;
  }, 60000);
  afterAll(async () => { await front?.shutdown(); fs.rmSync(dir, { recursive: true, force: true }); }, 30000);

  it('lists the cells there is something to show of', async () => {
    const list = await (await fetch(`${api}/api/overview`)).json() as { id: string; rev: string; real: string; built: boolean }[];
    expect(list.map((e) => e.id)).toEqual([id]);
    expect(list[0].rev).toBeTruthy();
    expect(list[0].real).toBeTruthy();
    expect(list[0].built).toBe(true);
  });
  it('sends a level of its roads, and says it has not changed when asked', async () => {
    const r = await fetch(`${api}/api/overview/${id}?lod=1`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ lod: 1 });
    const tag = r.headers.get('etag')!;
    expect(tag).toBeTruthy();
    expect((await fetch(`${api}/api/overview/${id}?lod=1`, { headers: { 'If-None-Match': tag } })).status).toBe(304);
  });
  it('sends its picture, the same way', async () => {
    const r = await fetch(`${api}/api/real/${id}?lod=1`);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('image/png');
    const tag = r.headers.get('etag')!;
    expect((await fetch(`${api}/api/real/${id}?lod=1`, { headers: { 'If-None-Match': tag } })).status).toBe(304);
  });
  it('says no to a level or a cell it has not got, and to anything that isn\'t a cell', async () => {
    expect((await fetch(`${api}/api/overview/${id}?lod=9`)).status).toBe(404);
    expect((await fetch(`${api}/api/real/${id}?lod=9`)).status).toBe(404);
    expect((await fetch(`${api}/api/overview/r1_c1?lod=0`)).status).toBe(404);
    expect((await fetch(`${api}/api/real/..%2F..%2Fsecret?lod=0`)).status).toBe(404);
  });
  it('does not wake the cell, whatever is asked', async () => {
    await fetch(`${api}/api/real/${id}?lod=2`);
    for (const s of front.shards.values()) expect(s.state).toBe('asleep');
  });
  it('says how big a city is, for the globe', async () => {
    const [e] = await (await fetch(`${api}/api/overview`)).json() as { city: { x: number; y: number; area: number } | null }[];
    expect(e.city!.area).toBe(100);
    expect(e.city!.x).toBe(5);
    expect(e.city!.y).toBe(5);
  });
  it('writes each level as gzip, whole, and knows when a picture is behind its buildings', () => {
    expect(hasOverview(shardDir)).toBe(true);
    expect(JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(shardDir, 'overview-1.json.gz'))).toString())).toEqual({ lod: 1 });
    const later = new Date(Date.now() + 60000);
    fs.utimesSync(path.join(shardDir, 'real-input.json.gz'), later, later);
    expect(paintedUpToDate(shardDir)).toBe(false);
    fs.utimesSync(path.join(shardDir, 'real-2.png'), later, new Date(Date.now() + 120000));
    expect(paintedUpToDate(shardDir)).toBe(true);
  });
  it('knows a picture was painted from a guess at its water before pictures said so, or still says so after the survey came in', () => {
    expect(paintedUpToDate(shardDir)).toBe(true);
    // (painted from a guess before the mark: the square of land a server already has gets painted again when it starts)
    expect(paintedUpToDate(shardDir, { noWater: true })).toBe(false);
    fs.writeFileSync(path.join(shardDir, 'real-no-water'), '');
    expect(paintedUpToDate(shardDir, { noWater: true })).toBe(true);
    expect(paintedUpToDate(shardDir)).toBe(false);
    fs.rmSync(path.join(shardDir, 'real-no-water'));
  });
  it('puts a new guest on empty land of their own, clear of the built cell', async () => {
    const world = await (await fetch(`${api}/api/world`)).json() as { plane: boolean; home: { lat: number; lon: number } };
    expect(world.plane).toBe(true);
    const guest = async () => await (await fetch(`${api}/api/guest`, { method: 'POST', headers: { 'X-Forwarded-For': '10.9.0.1' }, body: '{}' })).json() as { ok: boolean; spawn?: { lat: number; lon: number } };
    const a = await guest(), b = await guest();
    expect(a.ok && b.ok).toBe(true);
    expect(greatCircle(a.spawn!, world.home)).toBeGreaterThan(SPAWN_GAP);
    expect(greatCircle(a.spawn!, b.spawn!)).toBeGreaterThan(SPAWN_GAP);
    // (signing up is no new guest: it comes down where it did before)
    const s = await (await fetch(`${api}/api/signup`, { method: 'POST', headers: { 'X-Forwarded-For': '10.9.0.2' }, body: JSON.stringify({ name: 'Spawner', password: 'longenough' }) })).json() as { ok: boolean; spawn?: unknown };
    expect(s.ok).toBe(true);
    expect(s.spawn).toBeUndefined();
  });
});
