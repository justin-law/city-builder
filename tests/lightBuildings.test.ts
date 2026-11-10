import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { Energy } from '../server/energy';
import { startFront, type Front } from '../server/front';
import { Registry, savePath, type ShardEntry } from '../server/registry';
import { LIGHT } from '../src/online/interest';
import { unpacked } from '../src/online/client';
import type { FromServer } from '../src/online/protocol';
import type { Building } from '../src/world/buildings';
import { nearestCell } from '../src/world/grid';
import type { MapRecord } from '../src/world/maps';

/**
 * Zoomed out, a browser takes its buildings light (no parking spaces, yard trees and the like, which aren't drawn from there):
 * coming back in, those round the view come again whole, and the rest stay as they are until the camera is near them.
 */
const origin = nearestCell({ lat: -16, lon: 24 });
const MAP: MapRecord = { id: 'light', name: 'LIGHT', origin: { lat: origin.lat, lon: origin.lon }, onGlobe: true, scale: 1, half: 25000, downtown: { x: 12000, y: 12000 }, rings: { core: 300, inner: 800 }, water: 'light-water', shared: 'none', sea: 'none' };
/** Five streets 3 km long, 60 m apart, a house every 60 m along each, each with two parking spaces and a yard tree. */
const STREETS = 5, PER = 50;

function seed(dir: string): void {
  const r = new Registry(dir), d = 0.4, o = MAP.origin;
  const e: ShardEntry = { id: MAP.id, name: MAP.name, map: MAP, save: savePath(MAP.id), terrain: `shards/${MAP.id}/terrain.json` };
  fs.mkdirSync(path.join(dir, 'shards', MAP.id), { recursive: true });
  fs.writeFileSync(path.join(dir, e.terrain!), JSON.stringify({ map: MAP, outlines: { land: [[[o.lon - d, o.lat - d], [o.lon + d, o.lat - d], [o.lon + d, o.lat + d], [o.lon - d, o.lat + d]]] }, sea: false }));
  r.add(e);
  const nodes = [], segs = [], buildings: Partial<Building>[] = [];
  for (let s = 0; s < STREETS; s++) {
    const y = s * 60 - 120;
    nodes.push({ id: 2 * s, x: -1500, y, level: 0 }, { id: 2 * s + 1, x: 1500, y, level: 0 });
    segs.push({ id: s, a: 2 * s, b: 2 * s + 1, c1: { x: -500, y }, c2: { x: 500, y }, type: 'street', lanes: 2 });
    for (let k = 0; k < PER; k++) {
      const x = -1470 + k * 60;
      buildings.push({ id: s * PER + k + 1, kind: 'house', ox: x, oy: y + 7, ux: 1, uy: 0, vx: 0, vy: 1, w: 16, d: 30, access: { seg: s, t: (x + 1500) / 3000, side: 1, x, y }, spaces: [{ x: x - 2, y: y + 12, a: 0 }, { x: x + 2, y: y + 12, a: 0 }], trees: [{ u: 4, v: 25, s: 1 }], blocks: [{ u: 0, v: 12, w: 9, d: 12, h: 4, color: '#cdf0b8' }], paved: [{ u: -4, v: 6, w: 3, d: 10 }], households: 2, jobs: 0 } as Partial<Building>);
    }
  }
  fs.mkdirSync(path.join(dir, 'cells', MAP.id), { recursive: true });
  fs.writeFileSync(path.join(dir, 'cells', MAP.id, 'pieces.json'), JSON.stringify({ row: 0, col: 0, nodes, segs, buildings }));
}

describe('buildings sent light from far off', () => {
  let dir: string, front: Front, api: string;
  const sockets: WebSocket[] = [];

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'light-'));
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

  it.each([false, true])('come without their parking and trees, and whole again round the view once it comes in close (packed: %s)', async (packed) => {
    const g = (await (await fetch(`${api}/api/guest`, { method: 'POST', headers: { 'X-Forwarded-For': packed ? '10.8.0.3' : '10.8.0.2' }, body: '{}' })).json()) as { token: string };
    const ws = new WebSocket(`ws://127.0.0.1:${front.port}/?shard=light`);
    sockets.push(ws);
    const held = new Map<number, Building>();
    let wait: { test: () => boolean; done: () => void } | null = null;
    const until = (test: () => boolean) => new Promise<void>((done) => { if (test()) done(); else wait = { test, done }; });
    ws.on('message', (data, binary) => {
      if (binary) return;
      const m = unpacked(JSON.parse(String(data)) as FromServer);
      if (m.type !== 'world') return;
      for (const id of m.remove) held.delete(id);
      for (const b of m.add) held.set(b.id, b);
      if (wait?.test()) { const w = wait; wait = null; w.done(); }
    });
    await new Promise<void>((r) => ws.on('open', () => r()));
    ws.send(JSON.stringify({ type: 'hello', token: g.token, packed }));
    // Zoomed out over the whole town: every house comes, light. (Downtown, where a browser is sent what is round it before it says where it looks, is well away.)
    ws.send(JSON.stringify({ type: 'view', x0: -2500, x1: 2500, y0: -1500, y1: 1500, lite: true }));
    await until(() => held.size === STREETS * PER && [...held.values()].every((b) => b.lite));
    for (const b of held.values()) { expect(b.spaces).toEqual([]); expect(b.trees).toBeUndefined(); expect(b.blocks.length).toBe(1); expect(b.paved.length).toBe(1); }
    // In close at the east end: the houses round the view come whole, the far west ones stay light.
    const v = { x0: 1200, x1: 1500, y0: -150, y1: 150 };
    ws.send(JSON.stringify({ type: 'view', ...v }));
    const near = (b: Building) => b.ox >= v.x0 - LIGHT.pad && b.ox <= v.x1 + LIGHT.pad;
    await until(() => [...held.values()].filter(near).every((b) => !b.lite));
    for (const b of held.values()) {
      if (near(b)) { expect(b.spaces.length).toBe(2); expect(b.trees?.length).toBe(1); }
      else if (b.ox < 0) expect(b.lite).toBe(true);
    }
    expect(held.size).toBe(STREETS * PER);
  }, 30000);
});
