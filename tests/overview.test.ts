import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Energy } from '../server/energy';
import { startFront, type Front } from '../server/front';
import { hasOverview, writeOverview } from '../server/overview';
import { Registry, savePath, type ShardEntry } from '../server/registry';
import { overviewGeometry } from '../src/lowres/farRoads';
import type { MapRecord } from '../src/world/maps';
import { AVENUE, chainPieces, classOf, HIGHWAY, overviewLod, simplifyLine, STREET, type OverviewPiece } from '../src/world/overview';
import { cell, cellId } from '../src/world/plane';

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
  const homes = line([100, 100], [120, 110], [90, 130]);
  it('classes roads as the map does', () => {
    expect([classOf('highway'), classOf('ramp'), classOf('avenue'), classOf('stroad'), classOf('street'), classOf('ring')]).toEqual([HIGHWAY, HIGHWAY, AVENUE, AVENUE, STREET, STREET]);
  });
  it('has fewer classes the further out it is for', () => {
    const count = (l: number) => overviewLod(l, pieces, homes, 66000).roads.map((r) => r[0]).sort();
    expect(count(0)).toEqual([HIGHWAY, AVENUE, STREET]);
    expect(count(1)).toEqual([HIGHWAY, AVENUE]);
    expect(count(2)).toEqual([HIGHWAY]);
  });
  it('comes back to the same places from its differences, to within a step', () => {
    const l = overviewLod(1, pieces, homes, 66000), r = l.roads[0];
    expect(r[1] * l.q).toBeCloseTo(-5000, -2);
    expect((r[1] + r[3]) * l.q).toBeCloseTo(5000, -2);
  });
  it('marks where the buildings are, softly', () => {
    const { n, span, d } = overviewLod(0, [], homes, 66000).built;
    let k = 0;
    const squares: number[] = [];
    for (let i = 0; i < d.length; i += 2) { k += d[i]; squares.push(k); }
    const at = Math.floor((100 + span / 2) / (span / n)), middle = Math.floor((100 + span / 2) / (span / n)) * n + at;
    expect(squares).toContain(middle);
    expect(squares.length).toBeGreaterThan(1);
    expect(squares.length).toBeLessThan(26);
  });
  it('makes one mesh with the bigger roads last, for pixels wide whatever the zoom', () => {
    const g = overviewGeometry(overviewLod(0, pieces, homes, 66000), (x, y) => [x, 0, -y], () => [0, 1, 0]);
    const w = g.getAttribute('aWidth').array, last = w[w.length - 1];
    expect(last).toBeGreaterThan(w[w.length - 5] - 1e-6);
    expect(g.index!.count % 3).toBe(0);
    expect(Math.max(...(g.index!.array as Uint32Array))).toBeLessThan(w.length);
  });
});

describe('/api/overview', () => {
  let dir: string, front: Front, api: string;
  const c = cell(26, 125), id = cellId(c);
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'overview-'));
    const r = new Registry(dir), map: MapRecord = { id: 'somewhere', name: 'Somewhere', origin: { lat: c.lat, lon: c.lon }, onGlobe: true, scale: 1, half: c.half, downtown: { x: 0, y: 0 }, rings: { core: 700, inner: 6000 }, water: 'somewhere', cell: { row: c.row, col: c.col } } as unknown as MapRecord;
    const e: ShardEntry = { id: map.id, name: map.name, map, save: savePath(map.id) };
    fs.mkdirSync(path.join(dir, path.dirname(e.save)), { recursive: true });
    r.add(e);
    await writeOverview(path.join(dir, path.dirname(e.save)), ['{"q":5,"roads":[],"built":{"n":1,"span":1,"d":[]}}', '{"lod":1}', '{"lod":2}']);
    front = await startFront({ port: 0, dataDir: dir, energy: new Energy(false), shutdownMs: 15000 });
    api = `http://127.0.0.1:${front.port}`;
  }, 60000);
  afterAll(async () => { await front.stop?.(); fs.rmSync(dir, { recursive: true, force: true }); }, 30000);

  it('lists the cells that have one', async () => {
    const list = await (await fetch(`${api}/api/overview`)).json() as { id: string; rev: string }[];
    expect(list.map((e) => e.id)).toEqual([id]);
    expect(list[0].rev).toBeTruthy();
  });
  it('sends a level, and says it has not changed when asked', async () => {
    const r = await fetch(`${api}/api/overview/${id}?lod=1`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ lod: 1 });
    const tag = r.headers.get('etag')!;
    expect(tag).toBeTruthy();
    expect((await fetch(`${api}/api/overview/${id}?lod=1`, { headers: { 'If-None-Match': tag } })).status).toBe(304);
    expect((await fetch(`${api}/api/overview/${id}?lod=2`)).headers.get('etag')).not.toBeNull();
  });
  it('says no to a level or a cell it has not got', async () => {
    expect((await fetch(`${api}/api/overview/${id}?lod=9`)).status).toBe(404);
    expect((await fetch(`${api}/api/overview/r1_c1?lod=0`)).status).toBe(404);
    expect((await fetch(`${api}/api/overview/..%2F..%2Fsecret?lod=0`)).status).toBe(404);
  });
  it('does not wake the cell', () => {
    for (const s of front.shards.values()) expect(s.state).not.toBe('ready');
  });
  it('writes each level as gzip, whole', () => {
    const d = path.join(dir, 'shards', 'somewhere');
    expect(hasOverview(d)).toBe(true);
    expect(JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(d, 'overview-1.json.gz'))).toString())).toEqual({ lod: 1 });
  });
});
