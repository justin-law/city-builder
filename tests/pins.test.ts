import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { Energy } from '../server/energy';
import { startFront, type Front } from '../server/front';
import { Pins } from '../server/pins';
import { straight } from '../src/net/geometry';
import type { FromServer, ToServer } from '../src/online/protocol';
import { cell, fromCell, windowAt } from '../src/world/plane';
import { continentOf, countPeople, findPins, globeLabelBudget, mapLabelBudget, pickLabels } from '../src/world/settlements';

const who = { id: 'a', name: 'Ann', guest: false };
const dirs: string[] = [], fronts: Front[] = [];
afterEach(async () => {
  for (const f of fronts.splice(0)) await f.shutdown();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});
const dir = (): string => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pins-')); dirs.push(d); return d; };

describe('which names show', () => {
  const at = (x: number, y = 0) => ({ x, y });
  it('takes the biggest first, and a smaller one only if it fits', () => {
    const list = [{ name: 'Big', p: at(100) }, { name: 'Beside', p: at(110) }, { name: 'Far', p: at(600) }];
    expect(pickLabels(list, (c) => c.p, 8).map((c) => c.item.name)).toEqual(['Big', 'Far']);
  });
  it('shows more as zooming in makes room', () => {
    const list = [{ name: 'Big', x: 0 }, { name: 'Small', x: 0.01 }];
    const seen = (scale: number) => pickLabels(list, (c) => at(c.x * scale), 8).map((c) => c.item.name);
    expect(seen(100)).toEqual(['Big']);
    expect(seen(100000)).toEqual(['Big', 'Small']);
  });
  it('stops at the budget, which grows coming in and is smaller on a phone', () => {
    const list = Array.from({ length: 50 }, (_, k) => ({ name: `P${k}`, k }));
    expect(pickLabels(list, (c) => at(0, c.k * 100), 8)).toHaveLength(8);
    expect(globeLabelBudget(2.5, false)).toBeLessThan(globeLabelBudget(0.3, false));
    expect(mapLabelBudget(70000, false)).toBeLessThan(mapLabelBudget(2000, false));
    expect(mapLabelBudget(2000, true)).toBeLessThanOrEqual(12);
    expect(globeLabelBudget(0.3, true)).toBeLessThanOrEqual(12);
  });
  it('leaves out what is off screen or has no name', () => {
    expect(pickLabels([{ name: '' }, { name: 'Away' }, { name: 'Here' }], (c) => (c.name === 'Away' ? null : at(0)), 8).map((c) => c.item.name)).toEqual(['Here']);
  });
});

describe('finding a place', () => {
  it('puts what starts with the text first, then the biggest', () => {
    const list = [{ name: 'New Haven', size: 5 }, { name: 'Old York', size: 900 }, { name: 'York', size: 10 }, { name: 'New York', size: 80 }];
    expect(findPins(list, 'york').map((p) => p.name)).toEqual(['York', 'Old York', 'New York']);
    expect(findPins(list, 'NEW').map((p) => p.name)).toEqual(['New York', 'New Haven']);
    expect(findPins(list, '  ')).toEqual([]);
  });
});

describe('telling places of one name apart', () => {
  it('sorts those of one name by population, the exact name first', () => {
    const list = [{ name: 'Springfield Park', size: 9000 }, { name: 'Springfield', size: 20 }, { name: 'springfield', size: 500 }, { name: 'Old Springfield', size: 7000 }];
    expect(findPins(list, 'springfield').map((p) => [p.name, p.size])).toEqual([['springfield', 500], ['Springfield', 20], ['Springfield Park', 9000], ['Old Springfield', 7000]]);
  });
  it('knows the continent of places all over, and either side of the usual borders', () => {
    const at: Record<string, [string, number, number][]> = {
      'North America': [['New York', 40.7, -74], ['Los Angeles', 34, -118.2], ['Anchorage', 61.2, -149.9], ['Mexico City', 19.4, -99.1], ['Panama City', 9, -79.5], ['Havana', 23.1, -82.4], ['Nuuk', 64.2, -51.7], ['Unalaska', 53.9, -166.5]],
      'South America': [['Bogota', 4.7, -74.1], ['Medellin', 6.2, -75.6], ['Caracas', 10.5, -66.9], ['Lima', -12, -77], ['Sao Paulo', -23.5, -46.6], ['Ushuaia', -54.8, -68.3]],
      Africa: [['Cairo', 30, 31.2], ['Lagos', 6.5, 3.4], ['Cape Town', -33.9, 18.4], ['Algiers', 36.8, 3], ['Tunis', 36.8, 10.2], ['Tangier', 35.77, -5.8], ['Nairobi', -1.3, 36.8], ['Antananarivo', -18.9, 47.5]],
      Europe: [['London', 51.5, -0.1], ['Reykjavik', 64.1, -21.9], ['Madrid', 40.4, -3.7], ['Rome', 41.9, 12.5], ['Athens', 38, 23.7], ['Moscow', 55.8, 37.6], ['Valletta', 35.9, 14.5], ['Istanbul', 41, 28.97], ['Almeria', 36.8, -2.4]],
      Asia: [['Tokyo', 35.7, 139.7], ['Delhi', 28.6, 77.2], ['Beijing', 39.9, 116.4], ['Jerusalem', 31.8, 35.2], ['Dubai', 25.2, 55.3], ['Jakarta', -6.2, 106.8], ['Manila', 14.6, 121], ['Izmir', 38.4, 27.1], ['Yekaterinburg', 56.8, 60.6], ['Anadyr', 64.7, 177.5]],
      Oceania: [['Sydney', -33.9, 151.2], ['Perth', -32, 115.9], ['Auckland', -36.8, 174.8], ['Honolulu', 21.3, -157.9], ['Port Moresby', -9.4, 147.2], ['Suva', -18.1, 178.4]],
      Antarctica: [['McMurdo', -77.8, 166.7]],
    };
    for (const [continent, list] of Object.entries(at)) for (const [name, lat, lon] of list) expect(`${name}: ${continentOf(lat, lon)}`).toBe(`${name}: ${continent}`);
  });
});

describe('counting a place', () => {
  it('gives the people in each building to the nearest pin in reach', () => {
    const b = [{ ox: 10, oy: 0, households: 4 }, { ox: 20, oy: 0, households: 0 }, { ox: 90, oy: 0, households: 30 }, { ox: 5000, oy: 0, households: 9 }];
    expect(countPeople(b, [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 100, y: 0 }], 1000)).toEqual({ a: 4, b: 30 });
  });
});

describe('the list of named places', () => {
  it('keeps them through a restart, biggest first', () => {
    const d = dir(), p = new Pins(d), a = p.add(who, 'Ashby', { lat: 10, lon: 10 }), b = p.add(who, 'Bow', { lat: 20, lon: 20 });
    if (typeof a === 'string' || typeof b === 'string') throw new Error('refused');
    p.counted('w1', { [b.id]: 5 });
    p.counted('w2', { [b.id]: 2, [a.id]: 1 });
    expect(new Pins(d).list().map((x) => [x.name, x.size])).toEqual([['Bow', 7], ['Ashby', 1]]);
  });
  it('refuses a bad name, a name right next to another, and the same name close by, but not far off', () => {
    const p = new Pins(dir());
    expect(typeof p.add(who, '   ', { lat: 10, lon: 10 })).toBe('string');
    expect(typeof p.add(who, 'x'.repeat(40), { lat: 10, lon: 10 })).toBe('string');
    expect(typeof p.add(who, 'Springfield', { lat: 10, lon: 10 })).toBe('object');
    expect(p.add(who, 'Shelby', { lat: 10.001, lon: 10 })).toMatch(/right next to Springfield/);
    expect(p.add(who, 'springfield', { lat: 10.1, lon: 10 })).toMatch(/close by already/);
    expect(typeof p.add(who, 'Springfield', { lat: 40, lon: 10 })).toBe('object');
  });
  it('holds a guest to fewer than a player', () => {
    const p = new Pins(dir()), g = { id: 'g', name: 'G', guest: true };
    for (let k = 0; k < 3; k++) expect(typeof p.add(g, `T${k}`, { lat: k * 5, lon: 0 })).toBe('object');
    expect(p.add(g, 'T9', { lat: 50, lon: 0 })).toMatch(/guest/);
  });
  it('lets only the owner rename or remove, and City Hall remove', () => {
    const p = new Pins(dir()), a = p.add(who, 'Ashby', { lat: 10, lon: 10 });
    if (typeof a === 'string') throw new Error(a);
    expect(typeof p.rename('z', a.id, 'Mine')).toBe('string');
    expect(p.remove(a.id, 'z')).toBe(false);
    expect((p.rename('a', a.id, 'Ashford') as { name: string }).name).toBe('Ashford');
    expect(p.remove(a.id)).toBe(true);
    expect(p.list()).toEqual([]);
  });
});

describe('naming a place on a server', () => {
  /** No coast in the data: every cell comes out as land. */
  const terrain = {
    fetch: (async (input: RequestInfo | URL) => {
      const url = String(input), ring = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]];
      return new Response(JSON.stringify(/ne_10m/.test(url) ? { features: /lakes/.test(url) ? [] : [{ geometry: { type: 'Polygon', coordinates: [ring] } }] } : { elements: [] }));
    }) as typeof fetch,
    sleep: async () => {},
  };
  class Line {
    got: FromServer[] = [];
    ws: WebSocket;
    private waits: { want: (m: FromServer) => boolean; resolve: (m: FromServer) => void }[] = [];
    constructor(port: number, token: string) {
      this.ws = new WebSocket(`ws://127.0.0.1:${port}/?world`);
      this.ws.on('open', () => this.ws.send(JSON.stringify({ type: 'hello', token })));
      this.ws.on('error', () => {});
      this.ws.on('message', (data, binary) => {
        if (binary) return;
        const m = JSON.parse(String(data)) as FromServer;
        this.got.push(m);
        for (const w of [...this.waits]) if (w.want(m)) { this.waits.splice(this.waits.indexOf(w), 1); w.resolve(m); }
      });
    }
    send(m: ToServer): void { this.ws.send(JSON.stringify(m)); }
    wait(want: (m: FromServer) => boolean): Promise<FromServer> {
      const had = this.got.find(want);
      return had ? Promise.resolve(had) : new Promise((resolve) => this.waits.push({ want, resolve }));
    }
    next(want: (m: FromServer) => boolean): Promise<FromServer> { return new Promise((resolve) => this.waits.push({ want, resolve })); }
  }
  const player = async (f: Front): Promise<Line> => {
    const g = (await (await fetch(`http://127.0.0.1:${f.port}/api/guest`, { method: 'POST', body: '{}', headers: { 'X-Forwarded-For': `10.0.0.${Math.floor(Math.random() * 200)}` } })).json()) as { token: string };
    const l = new Line(f.port, g.token);
    await l.wait((m) => m.type === 'welcome');
    return l;
  };
  const cities = async (f: Front) => (await fetch(`http://127.0.0.1:${f.port}/api/cities`)).json() as Promise<{ name: string; size: number }[]>;

  it('has no pin of its own for New York, asks when someone builds somewhere new, and shows what they name it', async () => {
    delete process.env.WORLD_MAP;
    const f = await startFront({ port: 0, dataDir: dir(), energy: new Energy(true), shutdownMs: 15000, idleMs: 60_000, terrain });
    fronts.push(f);
    expect(f.registry.get('nyc')).toBeTruthy();
    expect(await cities(f)).toEqual([]);

    const a = await player(f), b = await player(f), c = cell(7, 7), w = windowAt({ x: c.x, y: c.y }), at = fromCell(c, { x: 0, y: 0 });
    expect(a.got.find((m) => m.type === 'pins')).toMatchObject({ all: [] });

    // Not built yet: nothing to name.
    const early = a.next((m) => m.type === 'result');
    a.send({ type: 'pinAdd', ...at, name: 'Too soon' });
    expect(await early).toMatchObject({ ok: false });

    const asked = a.next((m) => m.type === 'pinAsk');
    a.send({ type: 'edit', wx: w.x, wy: w.y, wk: w.k, cmd: { t: 'road', c: straight({ x: (c.x - w.x) * w.k, y: 0 }, { x: (c.x - w.x) * w.k + 400, y: 0 }), type: 'street', level: 0, bridge: 'auto' } });
    const ask = await asked as Extract<FromServer, { type: 'pinAsk' }>;
    expect(Math.abs(ask.lat - at.lat)).toBeLessThan(0.2);

    // Everyone hears of the name, and it is on the globe.
    const heard = b.next((m) => m.type === 'pins');
    a.send({ type: 'pinAdd', lat: ask.lat, lon: ask.lon, name: 'New Harbour' });
    expect(await heard).toMatchObject({ add: [{ name: 'New Harbour' }] });
    expect((await cities(f)).map((x) => x.name)).toEqual(['New Harbour']);
    await f.census();

    // Near it now: nobody is asked again.
    const done = b.next((m) => m.type === 'result');
    b.send({ type: 'edit', wx: w.x, wy: w.y, wk: w.k, cmd: { t: 'road', c: straight({ x: (c.x - w.x) * w.k, y: 500 }, { x: (c.x - w.x) * w.k + 400, y: 500 }), type: 'street', level: 0, bridge: 'auto' } });
    await done;
    expect(b.got.some((m) => m.type === 'pinAsk')).toBe(false);

    // Somebody else's: no. Their own: yes, and it survives.
    const id = f.pins.list()[0].id, refused = b.next((m) => m.type === 'result');
    b.send({ type: 'pinEdit', id, remove: true });
    expect(await refused).toMatchObject({ ok: false });
    const gone = a.next((m) => m.type === 'pins');
    a.send({ type: 'pinEdit', id, remove: true });
    expect(await gone).toMatchObject({ remove: [id] });
    a.ws.close(); b.ws.close();
  }, 60_000);
});
