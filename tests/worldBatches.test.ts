import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { Energy } from '../server/energy';
import { startFront, type Front } from '../server/front';
import { Registry, savePath, type ShardEntry } from '../server/registry';
import { BATCH_BUILDINGS } from '../server/worldHost';
import type { FromServer } from '../src/online/protocol';
import type { Building } from '../src/world/buildings';
import { nearestCell } from '../src/world/grid';
import type { MapRecord } from '../src/world/maps';

/**
 * A view with far more buildings round it than one world message brings: they come over several, nearest the view first,
 * none twice, and in the end the browser has every one (zoomed out over New York it was 8,000 in one message of 14 to 34 MB).
 */
const origin = nearestCell({ lat: -14, lon: 22 });
const MAP: MapRecord = { id: 'batch', name: 'BATCH', origin: { lat: origin.lat, lon: origin.lon }, onGlobe: true, scale: 1, half: 25000, downtown: { x: 0, y: 0 }, rings: { core: 300, inner: 800 }, water: 'batch-water', shared: 'none', sea: 'none' };
/** Fifteen streets 3 km long, 60 m apart, with a house every 20 m along each: 2,250 houses, in six chunks. */
const STREETS = 15, PER = 150;

function seed(dir: string): void {
  const r = new Registry(dir), d = 0.4, o = MAP.origin;
  const e: ShardEntry = { id: MAP.id, name: MAP.name, map: MAP, save: savePath(MAP.id), terrain: `shards/${MAP.id}/terrain.json` };
  fs.mkdirSync(path.join(dir, 'shards', MAP.id), { recursive: true });
  fs.writeFileSync(path.join(dir, e.terrain!), JSON.stringify({ map: MAP, outlines: { land: [[[o.lon - d, o.lat - d], [o.lon + d, o.lat - d], [o.lon + d, o.lat + d], [o.lon - d, o.lat + d]]] }, sea: false }));
  r.add(e);
  // (as a neighbour's pieces, which a world takes in when it starts: see shardWorker.ts)
  const nodes = [], segs = [], buildings: Partial<Building>[] = [];
  for (let s = 0; s < STREETS; s++) {
    const y = s * 60 - 420;
    nodes.push({ id: 2 * s, x: -1500, y, level: 0 }, { id: 2 * s + 1, x: 1500, y, level: 0 });
    segs.push({ id: s, a: 2 * s, b: 2 * s + 1, c1: { x: -500, y }, c2: { x: 500, y }, type: 'street', lanes: 2 });
    for (let k = 0; k < PER; k++) {
      const x = -1490 + k * 20;
      buildings.push({ id: s * PER + k + 1, kind: 'house', ox: x, oy: y + 7, ux: 1, uy: 0, vx: 0, vy: 1, w: 16, d: 30, access: { seg: s, t: (x + 1500) / 3000, side: 1, x, y }, spaces: [], blocks: [{ u: 0, v: 12, w: 9, d: 12, h: 4, color: '#cdf0b8' }], paved: [], households: 2, jobs: 0 } as Partial<Building>);
    }
  }
  fs.mkdirSync(path.join(dir, 'cells', MAP.id), { recursive: true });
  fs.writeFileSync(path.join(dir, 'cells', MAP.id, 'pieces.json'), JSON.stringify({ row: 0, col: 0, nodes, segs, buildings }));
}

describe('a view with thousands of buildings round it', () => {
  let dir: string, front: Front, api: string;
  const sockets: WebSocket[] = [];

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'batch-'));
    seed(dir);
    front = await startFront({ port: 0, dataDir: dir, energy: new Energy(false), shutdownMs: 15000, awake: true });
    api = `http://127.0.0.1:${front.port}`;
    for (const s of front.shards.values()) while (s.state !== 'ready') await new Promise((r) => setTimeout(r, 50));
  }, 60000);

  afterAll(async () => {
    for (const ws of sockets) ws.terminate();
    await front.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }, 30000);

  it('sends them over several messages, nearest the view first, none twice, until the browser has them all', async () => {
    const h = (await (await fetch(`${api}/health?shard=batch`)).json()) as { buildings: number };
    expect(h.buildings).toBe(STREETS * PER);
    const g = (await (await fetch(`${api}/api/guest`, { method: 'POST', headers: { 'X-Forwarded-For': '10.8.0.1' }, body: '{}' })).json()) as { token: string };
    const ws = new WebSocket(`ws://127.0.0.1:${front.port}/?shard=batch`);
    sockets.push(ws);
    const batches: Building[][] = [], held = new Set<number>();
    let twice = 0;
    const all = new Promise<void>((resolve) => {
      ws.on('message', (data, binary) => {
        if (binary) return;
        const m = JSON.parse(String(data)) as FromServer;
        if (m.type !== 'world') return;
        if (m.add.length) batches.push(m.add);
        for (const id of m.remove) held.delete(id);
        for (const b of m.add) { if (held.has(b.id)) twice++; held.add(b.id); }
        if (held.size === STREETS * PER) resolve();
      });
    });
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'hello', token: g.token }));
      // (looking at the far east end of the streets: those buildings first)
      ws.send(JSON.stringify({ type: 'view', x0: 1200, x1: 1500, y0: -300, y1: 0 }));
    });
    await all;
    expect(twice).toBe(0);
    expect(batches.length).toBeGreaterThanOrEqual(3);
    for (const b of batches) expect(b.length).toBeLessThanOrEqual(BATCH_BUILDINGS * 1.5);
    // Nearest first: after the first message (sent on joining, before the view came), each batch is no nearer the view than the one before.
    const mean = (list: Building[]) => list.reduce((s, b) => s + Math.hypot(b.ox - 1350, b.oy + 150), 0) / list.length;
    const later = batches.slice(1).map(mean);
    for (let k = 1; k < later.length; k++) expect(later[k]).toBeGreaterThanOrEqual(later[k - 1] - 1);
  }, 30000);
});
