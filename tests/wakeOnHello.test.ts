import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { Energy } from '../server/energy';
import { startFront, type Front } from '../server/front';
import { Registry, savePath, type ShardEntry } from '../server/registry';
import { nearestCell } from '../src/world/grid';
import type { MapRecord } from '../src/world/maps';

/**
 * A city asleep wakes for a player, not for a socket: loading a big city's save and getting its simulation going takes seconds
 * of a thread (and a lot of memory), and any socket that opened to it, signed in or not, used to start one.
 */
const m: MapRecord = { id: 'sleepy', name: 'Sleepy', origin: nearestCell({ lat: 5, lon: 5 }), onGlobe: true, scale: 1, half: 25000, downtown: { x: 0, y: 0 }, rings: { core: 300, inner: 800 }, water: 'sleepy-water', shared: 'none', sea: 'none' };

describe('waking a city', () => {
  let dir: string, front: Front, api: string;
  const open: WebSocket[] = [];
  const socket = (hello?: object) => {
    const ws = new WebSocket(`ws://127.0.0.1:${front.port}/?shard=sleepy`);
    ws.on('error', () => {});
    if (hello) ws.on('open', () => ws.send(JSON.stringify(hello)));
    open.push(ws);
    return ws;
  };
  const opened = (ws: WebSocket) => new Promise<void>((r) => { if (ws.readyState === ws.OPEN) r(); else ws.on('open', () => r()); });
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wake-'));
    const r = new Registry(dir), d = 0.4;
    const e: ShardEntry = { id: m.id, name: m.name, map: m, save: savePath(m.id), terrain: `shards/${m.id}/terrain.json` };
    fs.mkdirSync(path.join(dir, 'shards', m.id), { recursive: true });
    fs.writeFileSync(path.join(dir, e.terrain!), JSON.stringify({ map: m, outlines: { land: [[[m.origin.lon - d, m.origin.lat - d], [m.origin.lon + d, m.origin.lat - d], [m.origin.lon + d, m.origin.lat + d], [m.origin.lon - d, m.origin.lat + d]]], lakes: [] }, sea: false }));
    r.add(e);
    front = await startFront({ port: 0, dataDir: dir, energy: new Energy(false), shutdownMs: 15000 });
    api = `http://127.0.0.1:${front.port}`;
  }, 60000);

  afterAll(async () => {
    for (const ws of open) ws.terminate();
    await front.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }, 30000);

  it('stays asleep for a socket that says nothing, or has no good token', async () => {
    const city = front.shards.get('sleepy')!;
    expect(city.state).toBe('asleep');
    await opened(socket());
    const bad = socket({ type: 'hello', token: 'not-a-token' });
    await new Promise<void>((r) => bad.on('close', () => r()));
    await pause(200);
    expect(city.state).toBe('asleep');
  });

  it('wakes for a player who has said who they are, and sends them the city before its simulation is built', async () => {
    const city = front.shards.get('sleepy')!;
    const g = (await (await fetch(`${api}/api/guest`, { method: 'POST', body: '{}' })).json()) as { token: string };
    const ws = socket({ type: 'hello', token: g.token });
    ws.on('open', () => ws.send(JSON.stringify({ type: 'view', x0: -500, x1: 500, y0: -500, y1: 500 })));
    const seen: string[] = [];
    const world = new Promise<{ full?: boolean; net?: unknown }>((r) => ws.on('message', (d, bin) => {
      if (bin) return;
      const m = JSON.parse(String(d)) as { type: string; full?: boolean; net?: unknown };
      seen.push(m.type);
      if (m.type === 'world') r(m);
    }));
    await opened(ws);
    await pause(100);
    expect(['loading', 'ready']).toContain(city.state);
    // (the roads and buildings go as soon as the save is loaded: the simulation is rebuilt after, and the city is ready after that)
    const w = await world;
    expect(seen.indexOf('welcome')).toBeGreaterThanOrEqual(0);
    expect(seen.indexOf('welcome')).toBeLessThan(seen.indexOf('world'));
    expect(w.full).toBe(true);
    expect(w.net).toBeTruthy();
    for (let k = 0; k < 200 && city.state !== 'ready'; k++) await pause(50);
    expect(city.state).toBe('ready');
  }, 60000);
});
