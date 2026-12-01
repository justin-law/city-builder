import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { Energy } from '../server/energy';
import { startFront, type Front } from '../server/front';
import { Registry, savePath, type ShardEntry } from '../server/registry';
import type { FromServer } from '../src/online/protocol';
import { nearestCell } from '../src/world/grid';
import type { MapRecord } from '../src/world/maps';
import type { OutlinesData } from '../src/world/outlines';

/** Two empty cities, each in its own thread, behind one real front on a real port. */
const map = (id: string, lat: number, lon: number): MapRecord => ({ id, name: id.toUpperCase(), origin: (({ lat: la, lon: lo }) => ({ lat: la, lon: lo }))(nearestCell({ lat, lon })), onGlobe: true, scale: 1, half: 25000, downtown: { x: 0, y: 0 }, rings: { core: 300, inner: 800 }, water: `${id}-water`, shared: 'none', sea: 'none' });
/** Land all over, with a lake in the middle. */
const land = (m: MapRecord): OutlinesData => {
  const d = 0.4;
  return { land: [[[m.origin.lon - d, m.origin.lat - d], [m.origin.lon + d, m.origin.lat - d], [m.origin.lon + d, m.origin.lat + d], [m.origin.lon - d, m.origin.lat + d]]], lakes: [[m.origin.lon, m.origin.lat, 100]] };
};
const A = map('aville', 10, 10), B = map('bburg', -20, 40);

function seed(dir: string): void {
  const r = new Registry(dir);
  for (const m of [A, B]) {
    const e: ShardEntry = { id: m.id, name: m.name, map: m, save: savePath(m.id), terrain: `shards/${m.id}/terrain.json` };
    fs.mkdirSync(path.join(dir, 'shards', m.id), { recursive: true });
    fs.writeFileSync(path.join(dir, e.terrain!), JSON.stringify({ map: m, outlines: land(m), sea: false, stamps: [{ x: 100, y: 100, r: 100, h: 20 }] }));
    r.add(e);
  }
}

/** A player's browser, in as much as these tests need: everything it was sent, in order. */
class Browser {
  got: FromServer[] = [];
  vehicleFrames = 0;
  ws: WebSocket;
  private waits: { want: (m: FromServer) => boolean; resolve: (m: FromServer) => void }[] = [];
  closed: Promise<void>;
  constructor(port: number, token: string, shard?: string) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/${shard ? `?shard=${shard}` : ''}`);
    this.closed = new Promise((r) => this.ws.on('close', () => r()));
    this.ws.on('open', () => this.ws.send(JSON.stringify({ type: 'hello', token })));
    this.ws.on('error', () => {});
    this.ws.on('message', (data, binary) => {
      if (binary) { this.vehicleFrames++; return; }
      const m = JSON.parse(String(data)) as FromServer;
      this.got.push(m);
      for (const w of [...this.waits]) if (w.want(m)) { this.waits.splice(this.waits.indexOf(w), 1); w.resolve(m); }
    });
  }
  send(m: object): void { this.ws.send(JSON.stringify(m)); }
  wait<T extends FromServer['type']>(type: T, also: (m: Extract<FromServer, { type: T }>) => boolean = () => true): Promise<Extract<FromServer, { type: T }>> {
    const want = (m: FromServer) => m.type === type && also(m as Extract<FromServer, { type: T }>);
    const had = this.got.find(want);
    if (had) return Promise.resolve(had as Extract<FromServer, { type: T }>);
    return new Promise((resolve) => this.waits.push({ want, resolve: resolve as (m: FromServer) => void }));
  }
  /** Send a command and wait for what comes of it. */
  async command(cmd: object): Promise<{ ok: boolean; text: string }> {
    const n = this.got.filter((m) => m.type === 'result').length;
    this.send({ type: 'cmd', cmd });
    return this.wait('result', (m) => this.got.filter((x) => x.type === 'result').indexOf(m) >= n);
  }
}

const road = (x: number, y: number) => ({ t: 'road', type: 'street', level: 0, bridge: 'auto', c: { p0: { x, y }, p1: { x: x + 60, y }, p2: { x: x + 120, y }, p3: { x: x + 180, y } } });

describe('the shard host', () => {
  let dir: string, front: Front, token: string, api: string;
  const open: Browser[] = [];
  const join = (shard?: string, t = token) => { const b = new Browser(front.port, t, shard); open.push(b); return b; };
  const guest = async () => {
    const r = (await (await fetch(`${api}/api/guest`, { method: 'POST', headers: { 'X-Forwarded-For': `10.1.0.${open.length + 1}` }, body: '{}' })).json()) as { ok: boolean; token: string; id: string };
    expect(r.ok).toBe(true);
    return r;
  };
  const ready = async () => { for (const s of front.shards.values()) while (s.state !== 'ready') await new Promise((r) => setTimeout(r, 50)); };

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shards-'));
    seed(dir);
    front = await startFront({ port: 0, dataDir: dir, energy: new Energy(false), shutdownMs: 15000, awake: true });
    api = `http://127.0.0.1:${front.port}`;
    await ready();
    ({ token } = await guest());
  }, 60000);

  afterAll(async () => {
    for (const b of open) b.ws.terminate();
    await front.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }, 30000);

  it("builds every city's simulation before anyone is let in", async () => {
    // (WorldHost.warm: the first rebuild in a tick froze everyone who had just joined, for seconds on New York)
    for (const id of ['aville', 'bburg']) {
      const h = await front.shards.get(id)!.call<{ players: number; syncs: number }>('health');
      expect(h.players).toBe(0);
      expect(h.syncs).toBeGreaterThanOrEqual(1);
    }
  });

  it('GET /api/cities lists the cities in the registry', async () => {
    const r = await fetch(`${api}/api/cities`);
    expect(r.headers.get('access-control-allow-origin')).toBe('*');
    expect(await r.json()).toEqual([{ id: 'aville', name: 'AVILLE', ...A.origin }, { id: 'bburg', name: 'BBURG', ...B.origin }]);
  });

  it('sends a player to the city they ask for, and to the first if they name none', async () => {
    const a = join('aville'), b = join('bburg'), none = join();
    expect((await a.wait('welcome')).mapRecord?.id).toBe('aville');
    expect((await b.wait('welcome')).mapRecord?.id).toBe('bburg');
    expect((await none.wait('welcome')).mapRecord?.id).toBe('aville');
  }, 20000);

  it('sends the water before the welcome, and the energy straight after', async () => {
    const b = join('bburg');
    await b.wait('world');
    const order = b.got.map((m) => m.type);
    expect(order.slice(0, 2)).toEqual(['outlines', 'welcome']);
    expect(order.indexOf('energy')).toBeLessThan(order.indexOf('world')); // (after who the guests are: nothing before the welcome)
    const o = b.got[0] as Extract<FromServer, { type: 'outlines' }>;
    expect(o.water).toBe('bburg-water');
    expect(o.outlines).toEqual(land(B));
    expect(o.sea).toBe(false);
    expect(o).not.toHaveProperty('stamps');
    expect(o.map.half).toBe(B.half);
  }, 20000);

  it('takes a building away from a browser when it is renamed and bulldozed in one breath', async () => {
    // (a renamed building is sent again: forgotten as sent for that, it was never told gone if it went before the next update)
    const b = join('bburg', (await guest()).token);
    await b.wait('world');
    b.send({ type: 'view', x0: 2000, x1: 3000, y0: 2000, y1: 3000 });
    const held = () => {
      const ids = new Set<number>();
      for (const m of b.got) if (m.type === 'world') { if (m.full) ids.clear(); for (const id of m.remove) ids.delete(id); for (const x of m.add) ids.add(x.id); }
      return ids;
    };
    expect((await b.command(road(2400, 2500))).ok).toBe(true);
    const placed = await b.command({ t: 'place', kind: 'park', p: { x: 2490, y: 2530 } });
    expect(placed.ok, placed.text).toBe(true);
    const park = (await b.wait('world', (m) => m.add.some((x) => x.kind === 'park'))).add.find((x) => x.kind === 'park')!;
    const at = { x: park.ox + park.vx * park.d / 2, y: park.oy + park.vy * park.d / 2 }, n = b.got.filter((m) => m.type === 'result').length;
    b.send({ type: 'cmd', cmd: { t: 'rename', p: at, name: 'Short Lived Park' } });
    b.send({ type: 'cmd', cmd: { t: 'bulldoze', p: at } });
    await b.wait('result', (m) => b.got.filter((x) => x.type === 'result').indexOf(m) >= n + 1);
    const answers = b.got.filter((m) => m.type === 'result').slice(n) as { ok: boolean; text: string }[];
    expect(answers.map((r) => r.ok)).toEqual([true, true]);
    for (let t = 0; t < 3000 && held().has(park.id); t += 100) await new Promise((r) => setTimeout(r, 100));
    expect(held().has(park.id)).toBe(false);
  }, 30000);

  it('turns away a city that does not exist, without taking the session for bad', async () => {
    const x = join('nowhere');
    await x.wait('nocity');
    await x.closed;
    expect(x.got.some((m) => m.type === 'denied')).toBe(false);
  });

  it('turns away a bad token', async () => {
    const x = join('aville', 'f'.repeat(64));
    await x.wait('denied');
    await x.closed;
  });

  it('keeps each city to itself: a road in one is not in the other, and each has its own clock', async () => {
    const { token: t } = await guest();
    const a = join('aville', t), b = join('bburg', t);
    await a.wait('world'); await b.wait('world');
    for (const p of [a, b]) p.send({ type: 'view', x0: -1000, x1: 1000, y0: -1000, y1: 1000 });
    const before = (await (await fetch(`${api}/health?shard=bburg`)).json()) as { mapRecord: MapRecord };
    expect(before.mapRecord.id).toBe('bburg');
    expect((await a.command(road(300, 300))).ok).toBe(true);
    await a.wait('world', (m) => !!(m.net || m.netDelta));
    const place = new Promise<void>((resolve) => { const i = setInterval(() => { b.send({ type: 'place', x: 400, y: 300 }); if (b.got.some((m) => m.type === 'place')) { clearInterval(i); resolve(); } }, 100); });
    await place;
    expect(b.got.find((m): m is Extract<FromServer, { type: 'place' }> => m.type === 'place')?.info.kind).toBe('ground');
    a.send({ type: 'place', x: 390, y: 300 });
    expect((await a.wait('place')).info.kind).toBe('road');
  }, 20000);

  it('runs vehicles frames through to a player looking', async () => {
    const a = join('aville');
    await a.wait('world');
    a.send({ type: 'view', x0: -1000, x1: 1000, y0: -1000, y1: 1000 });
    await new Promise((r) => setTimeout(r, 800));
    expect(a.vehicleFrames).toBeGreaterThan(0);
  }, 20000);

  it('pays for commands at the front: the bar is one per account, across cities', async () => {
    const { token: t } = await guest();
    const a = join('aville', t), b = join('bburg', t);
    await a.wait('world'); await b.wait('world');
    const start = (await a.wait('energy')).now;
    // Far more than a guest's bar holds: refused by the front, no city need hear of it.
    const long = { t: 'road', type: 'street', level: 0, bridge: 'auto', c: { p0: { x: -9000, y: 0 }, p1: { x: -3000, y: 0 }, p2: { x: 3000, y: 0 }, p3: { x: 9000, y: 0 } } };
    expect((await a.command(long)).text).toMatch(/energy/);
    // A road in one city comes off the bar seen in the other.
    expect((await a.command(road(-300, 500))).ok).toBe(true);
    await b.wait('energy', (m) => m.now === start - 2);
  }, 20000);

  it('gives the energy back for a command that fails, and for an undo', async () => {
    const { token: t } = await guest();
    const a = join('aville', t);
    await a.wait('world');
    const start = (await a.wait('energy')).now;
    // A road that goes nowhere: paid for at the front, refused by the city.
    const bad = await a.command({ t: 'road', type: 'nosuchroad', level: 0, bridge: 'auto', c: road(900, -900).c });
    expect(bad.ok).toBe(false);
    await a.wait('energy', (m) => m.now === start && a.got.filter((x) => x.type === 'energy').length >= 2);
    const good = await a.command(road(900, 900));
    expect(good.ok).toBe(true);
    await a.wait('energy', (m) => m.now === start - 2);
    const n = a.got.length;
    a.send({ type: 'undo' });
    const undone = await a.wait('result', (m) => a.got.indexOf(m) >= n);
    expect(undone.ok).toBe(true);
    expect(undone.text).toMatch(/energy is back/);
    await new Promise((r) => setTimeout(r, 100));
    expect(a.got.filter((m): m is Extract<FromServer, { type: 'energy' }> => m.type === 'energy').at(-1)?.now).toBe(start);
  }, 20000);

  it('tells the players in every city when a guest becomes an account', async () => {
    const g = await guest();
    const a = join('aville', g.token);
    await a.wait('world');
    const r = (await (await fetch(`${api}/api/upgrade`, { method: 'POST', headers: { 'X-Forwarded-For': '10.2.0.1' }, body: JSON.stringify({ token: g.token, name: 'Upgraded One', password: 'a-long-password' }) })).json()) as { ok: boolean };
    expect(r.ok).toBe(true);
    const w = await a.wait('welcome', (m) => m.name === 'Upgraded One');
    expect(w.guest).toBe(false);
  }, 20000);

  it('takes City Hall to the city named, keeps the accounts at the front', async () => {
    const s = (await (await fetch(`${api}/api/admin/state?shard=bburg`)).json()) as { city: string; world: { accounts: number }; cities: { id: string; state: string }[] };
    expect(s.city).toBe('bburg');
    expect(s.world.accounts).toBeGreaterThan(0);
    expect(s.cities.map((c) => c.state)).toEqual(['ready', 'ready']);
    const r = (await (await fetch(`${api}/api/admin/do?shard=bburg`, { method: 'POST', body: JSON.stringify({ act: 'announce', value: 'Hello B' }) })).json()) as { ok: boolean };
    expect(r.ok).toBe(true);
  }, 20000);

  it('answers /health with every city', async () => {
    const r = await fetch(`${api}/health`);
    expect(r.status).toBe(200);
    const h = (await r.json()) as { mapRecord: MapRecord; shards: { id: string; state: string }[] };
    expect(h.mapRecord.id).toBe('aville');
    expect(h.shards.map((s) => [s.id, s.state])).toEqual([['aville', 'ready'], ['bburg', 'ready']]);
  }, 20000);
});

describe('stopping and starting again', () => {
  it('saves every city on the way out, and each comes back with what was built', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shards-stop-'));
    seed(dir);
    let front = await startFront({ port: 0, dataDir: dir, energy: new Energy(true), shutdownMs: 15000, awake: true });
    const api = () => `http://127.0.0.1:${front.port}`;
    const g = (await (await fetch(`${api()}/api/guest`, { method: 'POST', body: '{}' })).json()) as { token: string };
    const a = new Browser(front.port, g.token, 'aville'), b = new Browser(front.port, g.token, 'bburg');
    await a.wait('world'); await b.wait('world');
    expect((await a.command(road(300, 300))).ok).toBe(true);
    expect((await b.command(road(-500, -500))).ok).toBe(true);
    // Energy is off here (the bar is hidden), so an undo says nothing of energy coming back.
    expect((await a.command(road(600, -600))).ok).toBe(true);
    const n = a.got.length;
    a.send({ type: 'undo' });
    const undone = await a.wait('result', (m) => a.got.indexOf(m) >= n);
    expect(undone).toMatchObject({ ok: true, text: 'Undone.' });
    await new Promise((r) => setTimeout(r, 200));
    // Nothing is on disk yet (saves come ten seconds after a change): it is the stop that must save them.
    for (const m of [A, B]) expect(fs.existsSync(path.join(dir, savePath(m.id)))).toBe(false);
    expect(await front.shutdown()).toEqual([]);
    a.ws.terminate(); b.ws.terminate();
    const segs = (id: string) => (JSON.parse(fs.readFileSync(path.join(dir, savePath(id)), 'utf8')) as { save: { map: string; net: { segs: unknown[] } } }).save;
    expect(segs('aville').map).toBe('aville');
    expect(segs('aville').net.segs.length).toBeGreaterThan(0);
    // Water only, for now: a city's stamps stay in its file, and never reach the world.
    expect((JSON.parse(fs.readFileSync(path.join(dir, savePath('aville')), 'utf8')) as { save: { world: { hills?: unknown[] } } }).save.world.hills ?? []).toEqual([]);
    expect(a.got.some((m) => m.type === 'hills')).toBe(false);
    expect(segs('bburg').net.segs.length).toBeGreaterThan(0);

    // The accounts were kept at the front, and the water is there again for a saved world's map.
    front = await startFront({ port: 0, dataDir: dir, energy: new Energy(true), shutdownMs: 15000 });
    const again = new Browser(front.port, g.token, 'aville');
    expect((await again.wait('welcome')).mapRecord?.id).toBe('aville');
    await again.wait('world');
    again.send({ type: 'place', x: 390, y: 300 });
    expect((await again.wait('place')).info.kind).toBe('road');
    again.ws.terminate();
    await front.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }, 60000);

  it('starts a city\'s thread again when it stops, hanging up only on that city\'s players', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shards-restart-'));
    seed(dir);
    const front = await startFront({ port: 0, dataDir: dir, energy: new Energy(true), shutdownMs: 15000, awake: true });
    const api = `http://127.0.0.1:${front.port}`, shard = front.shards.get('aville')!;
    const g = (await (await fetch(`${api}/api/guest`, { method: 'POST', body: '{}' })).json()) as { token: string };
    const a = new Browser(front.port, g.token, 'aville'), b = new Browser(front.port, g.token, 'bburg');
    await a.wait('world'); await b.wait('world');
    expect((await a.command(road(300, 300))).ok).toBe(true);
    const act = async (body: object) => (await (await fetch(`${api}/api/admin/do?shard=aville`, { method: 'POST', body: JSON.stringify(body) })).json()) as { ok: boolean; text: string };
    // City Hall's restore: the city's thread exits, and comes back from the backup. (Each city has its own backups.)
    const made = await act({ act: 'backup' });
    expect(made.ok).toBe(true);
    const name = /as (\S+)\./.exec(made.text)![1];
    expect(fs.existsSync(path.join(dir, 'shards/aville/backups', name, 'region.json.gz'))).toBe(true);
    expect((await act({ act: 'restore', name })).ok).toBe(true);
    await a.closed;
    expect(b.ws.readyState).toBe(WebSocket.OPEN);
    while (shard.state !== 'ready') await new Promise((r) => setTimeout(r, 50));
    const back = new Browser(front.port, g.token, 'aville');
    await back.wait('world');
    back.send({ type: 'place', x: 390, y: 300 });
    expect((await back.wait('place')).info.kind).toBe('road');
    back.ws.terminate(); b.ws.terminate();
    await front.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }, 60000);

  it('keeps a city asleep until someone joins, saves and stops it when they leave, and wakes it with what was built', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shards-sleep-'));
    seed(dir);
    const front = await startFront({ port: 0, dataDir: dir, energy: new Energy(true), shutdownMs: 15000, idleMs: 300 });
    const api = `http://127.0.0.1:${front.port}`, a = front.shards.get('aville')!, b = front.shards.get('bburg')!;
    const until = async (f: () => boolean) => { const t = Date.now(); while (!f()) { if (Date.now() - t > 30000) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 25)); } };
    expect([a.state, b.state]).toEqual(['asleep', 'asleep']);
    expect((await fetch(`${api}/health`)).status).toBe(200);
    const g = (await (await fetch(`${api}/api/guest`, { method: 'POST', body: '{}' })).json()) as { token: string };

    const one = new Browser(front.port, g.token, 'aville');
    await one.wait('world'); // (sent as it wakes, before its simulation is built and it says it is ready)
    await until(() => a.state === 'ready');
    expect(b.state).toBe('asleep'); // (the other stays out of it)
    expect((await one.command(road(300, 300))).ok).toBe(true);
    // Someone is there: it stays up however long the wait.
    await new Promise((r) => setTimeout(r, 1000));
    expect(a.state).toBe('ready');
    one.ws.terminate();
    await until(() => a.state === 'asleep');
    expect(fs.existsSync(path.join(dir, savePath('aville')))).toBe(true);

    // Back again, with the road.
    const two = new Browser(front.port, g.token, 'aville');
    await two.wait('world');
    two.send({ type: 'place', x: 390, y: 300 });
    expect((await two.wait('place')).info.kind).toBe('road');
    two.ws.terminate();
    await until(() => a.state === 'asleep');

    // City Hall wakes a city it asks about, and it goes back to sleep.
    const s = (await (await fetch(`${api}/api/admin/state?shard=aville`)).json()) as { city: string };
    expect(s.city).toBe('aville');
    await until(() => a.state === 'asleep');
    expect(await front.shutdown()).toEqual([]);
    fs.rmSync(dir, { recursive: true, force: true });
  }, 90000);

  it('wakes knowing what a guest who signed up while it slept is called now', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shards-names-'));
    seed(dir);
    const front = await startFront({ port: 0, dataDir: dir, energy: new Energy(true), shutdownMs: 15000, idleMs: 300 });
    const api = `http://127.0.0.1:${front.port}`, a = front.shards.get('aville')!;
    const until = async (f: () => boolean) => { const t = Date.now(); while (!f()) { if (Date.now() - t > 30000) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 25)); } };
    const g = (await (await fetch(`${api}/api/guest`, { method: 'POST', body: '{}' })).json()) as { token: string; name: string };

    const one = new Browser(front.port, g.token, 'aville');
    await one.wait('world');
    expect((await one.command(road(300, 300))).ok).toBe(true);
    one.ws.terminate();
    await until(() => a.state === 'asleep');

    const u = (await (await fetch(`${api}/api/upgrade`, { method: 'POST', body: JSON.stringify({ token: g.token, name: 'Rosa Parker', password: 'a long enough password' }) })).json()) as { ok: boolean };
    expect(u.ok).toBe(true);

    // (someone else looks: the player coming back would tell the city their name themselves)
    const other = (await (await fetch(`${api}/api/guest`, { method: 'POST', headers: { 'X-Forwarded-For': '10.1.0.99' }, body: '{}' })).json()) as { token: string };
    const b = new Browser(front.port, other.token, 'aville');
    await b.wait('world');
    b.send({ type: 'place', x: 390, y: 300 });
    const { info } = await b.wait('place');
    expect(info.by).toBe('Rosa Parker');
    expect(info.guest).toBe(false);
    b.ws.terminate();
    await until(() => a.state === 'asleep');
    expect(await front.shutdown()).toEqual([]);
    fs.rmSync(dir, { recursive: true, force: true });
  }, 90000);

  it('saves a city still running when the server stops, and doesn\'t mind one asleep', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shards-sleep2-'));
    seed(dir);
    const front = await startFront({ port: 0, dataDir: dir, energy: new Energy(true), shutdownMs: 15000 });
    const g = (await (await fetch(`http://127.0.0.1:${front.port}/api/guest`, { method: 'POST', body: '{}' })).json()) as { token: string };
    const one = new Browser(front.port, g.token, 'aville');
    await one.wait('world');
    expect(await front.shutdown()).toEqual([]);
    expect(fs.existsSync(path.join(dir, savePath('aville')))).toBe(true);
    expect(fs.existsSync(path.join(dir, savePath('bburg')))).toBe(false);
    one.ws.terminate();
    fs.rmSync(dir, { recursive: true, force: true });
  }, 60000);

  it('lets a city that will not load stay down without taking the others with it', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shards-bad-'));
    seed(dir);
    fs.writeFileSync(path.join(dir, savePath('aville')), '{not json');
    const front = await startFront({ port: 0, dataDir: dir, energy: new Energy(true), shutdownMs: 15000, awake: true });
    const shard = front.shards.get('aville')!;
    while (shard.state === 'loading') await new Promise((r) => setTimeout(r, 50));
    expect(shard.state).toBe('down');
    expect(fs.readFileSync(path.join(dir, savePath('aville')), 'utf8')).toBe('{not json');
    while (front.shards.get('bburg')!.state === 'loading') await new Promise((r) => setTimeout(r, 50));
    const g = (await (await fetch(`http://127.0.0.1:${front.port}/api/guest`, { method: 'POST', body: '{}' })).json()) as { token: string };
    const b = new Browser(front.port, g.token, 'bburg');
    expect((await b.wait('welcome')).mapRecord?.id).toBe('bburg');
    b.ws.terminate();
    await front.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }, 60000);
});
