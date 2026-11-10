import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { Energy } from '../server/energy';
import { startFront, type Front } from '../server/front';
import { Registry, savePath, type ShardEntry } from '../server/registry';
import { insane } from '../server/sane';
import type { FromServer } from '../src/online/protocol';
import { nearestCell } from '../src/world/grid';
import type { MapRecord } from '../src/world/maps';

/**
 * What a browser could send but none does: every message type with its fields missing, the wrong types, numbers that aren't,
 * strings far too long and junk nested deep, then a few hundred made at random. The city must still tick and answer.
 */
const origin = nearestCell({ lat: 12, lon: 12 });
const MAP: MapRecord = { id: 'fuzz', name: 'FUZZ', origin: { lat: origin.lat, lon: origin.lon }, onGlobe: true, scale: 1, half: 25000, downtown: { x: 0, y: 0 }, rings: { core: 300, inner: 800 }, water: 'fuzz-water', shared: 'none', sea: 'none' };

function seed(dir: string): void {
  const r = new Registry(dir), d = 0.4, o = MAP.origin;
  const e: ShardEntry = { id: MAP.id, name: MAP.name, map: MAP, save: savePath(MAP.id), terrain: `shards/${MAP.id}/terrain.json` };
  fs.mkdirSync(path.join(dir, 'shards', MAP.id), { recursive: true });
  fs.writeFileSync(path.join(dir, e.terrain!), JSON.stringify({ map: MAP, outlines: { land: [[[o.lon - d, o.lat - d], [o.lon + d, o.lat - d], [o.lon + d, o.lat + d], [o.lon - d, o.lat + d]]] }, sea: false }));
  r.add(e);
}

class Browser {
  got: FromServer[] = [];
  ws: WebSocket;
  closed = false;
  private waits: { want: (m: FromServer) => boolean; resolve: (m: FromServer) => void }[] = [];
  constructor(port: number, token: string, query: string) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/?${query}`);
    this.ws.on('open', () => this.ws.send(JSON.stringify({ type: 'hello', token })));
    this.ws.on('error', () => {});
    this.ws.on('close', () => { this.closed = true; });
    this.ws.on('message', (data, binary) => {
      if (binary) return;
      const m = JSON.parse(String(data)) as FromServer;
      this.got.push(m);
      for (const w of [...this.waits]) if (w.want(m)) { this.waits.splice(this.waits.indexOf(w), 1); w.resolve(m); }
    });
  }
  /** Text as it is: some of what is sent here can't be made with JSON.stringify (1e999). */
  raw(text: string): void { if (this.ws.readyState === this.ws.OPEN) this.ws.send(text); }
  wait<T extends FromServer['type']>(type: T, also: (m: Extract<FromServer, { type: T }>) => boolean = () => true, from = 0): Promise<Extract<FromServer, { type: T }>> {
    const want = (m: FromServer) => m.type === type && also(m as Extract<FromServer, { type: T }>);
    const had = this.got.slice(from).find(want);
    if (had) return Promise.resolve(had as Extract<FromServer, { type: T }>);
    return new Promise((resolve) => this.waits.push({ want, resolve: resolve as (m: FromServer) => void }));
  }
  opened(): Promise<void> { return this.ws.readyState === this.ws.OPEN ? Promise.resolve() : new Promise((r) => this.ws.once('open', () => r())); }
}

/** Every message type a browser sends, city socket and world line alike. */
const TYPES = ['cmd', 'undo', 'view', 'resync', 'report', 'photo', 'photoDelete', 'place', 'find', 'where', 'stats', 'cells', 'edit', 'editUndo', 'pinAdd', 'pinEdit', 'placeAsk', 'placesAsk', 'pinMerge'];
const FIELDS = ['cmd', 'x', 'y', 'x0', 'x1', 'y0', 'y1', 'note', 'photo', 'jpg', 'w', 'h', 'cam', 'caption', 'id', 'line', 'q', 'ids', 'ahead', 'wx', 'wy', 'wk', 'cell', 'lat', 'lon', 'name', 'remove', 'act', 'into'];
const CMDS = ['road', 'bulldoze', 'zone', 'place', 'subdivide', 'lanes', 'oneway', 'roundabout', 'interchange', 'connect', 'route', 'bus', 'stop', 'restyle', 'deal', 'terrain', 'hill', 'foliage', 'district', 'skip', 'blueprint', 'junction', 'rename', 'sculpt', 'plants', 'claim', 'nonsense'];

/** A little random-number generator, so a failure can be run again the same. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

/** JSON text for a bad value: `1e999` and `-1e999` are numbers JSON reads as Infinity. */
function junk(r: () => number, depth = 0): string {
  const k = Math.floor(r() * 14);
  switch (k) {
    case 0: return 'null';
    case 1: return '1e999';
    case 2: return '-1e999';
    case 3: return JSON.stringify('x'.repeat(3000));
    case 4: return JSON.stringify(Math.floor(r() * 2e9) - 1e9);
    case 5: return 'true';
    case 6: return '{}';
    case 7: return '[]';
    case 8: return JSON.stringify({ x: 'a', y: [1, 2], p: { x: null } });
    case 9: return depth > 3 ? '0' : `[${Array.from({ length: 3 }, () => junk(r, depth + 1)).join(',')}]`;
    case 10: return depth > 3 ? '0' : `{"p":${junk(r, depth + 1)},"t":${JSON.stringify(CMDS[Math.floor(r() * CMDS.length)])}}`;
    case 11: return JSON.stringify(r() * 1e7 - 5e6);
    case 12: return `[${'[0,'.repeat(40)}0${']'.repeat(41)}`; // (nested deeper than any message)
    default: return `{"t":${JSON.stringify(CMDS[Math.floor(r() * CMDS.length)])},"p":${junk(r, depth + 1)},"c":${junk(r, depth + 1)},"pts":${junk(r, depth + 1)},"r":${junk(r, depth + 1)}}`;
  }
}

/** Messages of every type with each field missing, or bad. */
function shapedBadly(r: () => number): string[] {
  const out: string[] = [];
  for (const type of TYPES) {
    out.push(JSON.stringify({ type }));
    for (const f of FIELDS) out.push(`{"type":${JSON.stringify(type)},${JSON.stringify(f)}:${junk(r)}}`);
    out.push(`{"type":${JSON.stringify(type)},${FIELDS.map((f) => `${JSON.stringify(f)}:${junk(r)}`).join(',')}}`);
  }
  // (and what is no message at all)
  out.push('null', '[]', '42', '"hello"', '{"type":5}', '{"type":null}', `{"type":"${'v'.repeat(5000)}"}`, '{"type":"view","x0":1e999,"x1":0,"y0":0,"y1":0}', `{"type":"cmd","cmd":{"t":"blueprint","items":[${Array(30000).fill('0').join(',')}]}}`);
  return out;
}

describe('messages no browser sends', () => {
  let dir: string, front: Front, token: string, api: string;
  const open: Browser[] = [];
  const health = async () => (await (await fetch(`${api}/health?shard=fuzz`)).json()) as { ticks: number; tickErrors: number; badMessages: number; failedMessages: number; resyncs: number; handlerErrors: number; unhandledRejections: number; clientErrors: number };

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fuzz-'));
    seed(dir);
    front = await startFront({ port: 0, dataDir: dir, energy: new Energy(false), shutdownMs: 15000, awake: true });
    api = `http://127.0.0.1:${front.port}`;
    for (const s of front.shards.values()) while (s.state !== 'ready') await new Promise((r) => setTimeout(r, 50));
    const g = (await (await fetch(`${api}/api/guest`, { method: 'POST', headers: { 'X-Forwarded-For': '10.9.0.1' }, body: '{}' })).json()) as { token: string };
    token = g.token;
  }, 60000);

  afterAll(async () => {
    for (const b of open) b.ws.terminate();
    await front.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }, 30000);

  it('turns away messages of the wrong shape, and says so', () => {
    expect(insane({ type: 'view', x0: 1, x1: 2, y0: 3, y1: 4 })).toBeNull();
    expect(insane({ type: 'view', x0: null, x1: null, y0: null, y1: null })).toBeNull(); // (a tab in the background)
    // (a view's bounds may be no numbers: a tab in the background, or zoomed out past where cells send buildings)
    expect(insane({ type: 'view', x0: Infinity, x1: NaN, y0: 3, y1: 4, far: true })).toBeNull();
    expect(insane({ type: 'place', x: Infinity, y: 0 })).toMatch(/x/);
    expect(insane({ type: 'report', x: 0, y: 0, note: 'n'.repeat(2001) })).toMatch(/note/);
    expect(insane({ type: 'photo', jpg: 'j'.repeat(200_000), w: 1, h: 1, cam: {} })).toBeNull();
    expect(insane({ type: 'cmd', cmd: { t: 'blueprint', items: new Array(20_001).fill(0) } })).toMatch(/items/);
    expect(insane({ type: 'cmd', cmd: { t: 'sculpt', pts: new Array(5000).fill({ x: 1, y: 2 }) } })).toBeNull();
    expect(insane(null)).not.toBeNull();
    expect(insane([])).not.toBeNull();
    expect(insane({ type: 7 })).not.toBeNull();
    expect(insane({ type: 'cmd' })).toBe('no command');
    expect(insane({ type: 'edit', wx: 0, wy: 0, cmd: [] })).toBe('no command');
  });

  it('carries on ticking and answering after every kind of bad message', async () => {
    const city = new Browser(front.port, token, 'shard=fuzz'), line = new Browser(front.port, token, 'world');
    open.push(city, line);
    await city.wait('welcome');
    await line.wait('welcome');
    const before = await health();
    const r = rng(20261109), bad = shapedBadly(r);
    for (let k = 0; k < 400; k++) bad.push(`{"type":${JSON.stringify(TYPES[Math.floor(r() * TYPES.length)])},${FIELDS.filter(() => r() < 0.3).map((f) => `${JSON.stringify(f)}:${junk(r)}`).concat('"z":0').join(',')}}`);
    for (const m of bad) { city.raw(m); line.raw(m); }
    // (messages are taken in order: once this is answered, everything before it has been)
    const from = city.got.length;
    city.raw(JSON.stringify({ type: 'cmd', cmd: { t: 'road', type: 'street', level: 0, bridge: 'auto', c: { p0: { x: 100, y: 100 }, p1: { x: 160, y: 100 }, p2: { x: 220, y: 100 }, p3: { x: 280, y: 100 } } } }));
    const built = await city.wait('result', (m) => m.ok, from);
    expect(built.ok).toBe(true);
    // Still ticking:
    const t0 = (await health()).ticks;
    await new Promise((res) => setTimeout(res, 1500));
    const after = await health();
    expect(after.ticks).toBeGreaterThan(t0 + 5);
    expect(after.tickErrors).toBe(0);
    expect(after.badMessages).toBeGreaterThan(before.badMessages);
    // A resync is still answered with the world, counted:
    const n = city.got.length;
    city.raw(JSON.stringify({ type: 'resync' }));
    const w = await city.wait('world', () => true, n);
    expect(w.type).toBe('world');
    expect((await health()).resyncs).toBe(after.resyncs + 1);
    // And the world line, and a new player, are still answered.
    expect(city.closed).toBe(false);
    const again = new Browser(front.port, token, 'shard=fuzz');
    open.push(again);
    expect((await again.wait('welcome')).mapRecord?.id).toBe('fuzz');
    const m = line.got.length;
    line.raw(JSON.stringify({ type: 'pinAdd', lat: 'nowhere', lon: 0, name: 'X' }));
    expect((await line.wait('result', () => true, m)).ok).toBe(false);
    expect(front.shards.get('fuzz')!.state).toBe('ready');
  }, 60000);

  it('takes a view with no numbers as no view: not turned away, and nothing more sent', async () => {
    const b = new Browser(front.port, token, 'shard=fuzz');
    open.push(b);
    await b.wait('welcome');
    const was = await health();
    b.raw('{"type":"view","x0":1e999,"x1":0,"y0":0,"y1":0}');
    b.raw(JSON.stringify({ type: 'view', x0: NaN, x1: NaN, y0: NaN, y1: NaN, far: true }));
    // (in order: once this is answered, the views before it have been taken)
    const n = b.got.length;
    b.raw(JSON.stringify({ type: 'stats' }));
    b.raw(JSON.stringify({ type: 'cmd', cmd: { t: 'skip' } }));
    await b.wait('result', () => true, n);
    expect((await health()).badMessages).toBe(was.badMessages);
    expect(b.got.slice(n).some((m) => m.type === 'result' && m.text === 'That did not work.')).toBe(false);
  }, 20000);

  it('takes errors from browsers, so many a minute, and counts them', async () => {
    const send = (body: string, ip = '10.9.0.2') => fetch(`${api}/api/clientError`, { method: 'POST', headers: { 'Content-Type': 'text/plain', 'X-Forwarded-For': ip }, body });
    const was = (await health()).clientErrors;
    expect((await send(JSON.stringify({ message: 'boom', stack: 'at x', build: 'index-abc.js', city: 'fuzz', zoom: 1.5, userAgent: 'test', online: true }))).status).toBe(200);
    expect((await send('not json')).status).toBe(400);
    expect((await send('x'.repeat(9000))).status).toBe(413);
    for (let k = 0; k < 8; k++) await send('{"message":"again"}');
    expect((await send('{"message":"one too many"}')).status).toBe(429);
    expect((await send('{"message":"another address"}', '10.9.0.3')).status).toBe(200);
    expect((await health()).clientErrors).toBe(was + 1 + 7 + 1);
  }, 20000);
});
