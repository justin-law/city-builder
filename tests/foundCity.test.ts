import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { Energy } from '../server/energy';
import { addCity, foundCity, type CityFile } from '../server/foundCity';
import { startFront } from '../server/front';
import { Registry, savePath } from '../server/registry';
import type { FromServer } from '../src/online/protocol';
import { fromLocal, toLocal } from '../src/world/geo';
import { nearestCell } from '../src/world/grid';
import { setMap, registerWater, type MapRecord } from '../src/world/maps';
import { hillStamps } from '../src/world/hills';
import { terrainWater } from '../src/world/terrainMap';

const dirs: string[] = [];
const temp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'found-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

/** A made city: the sea to the south, and a lake on the land to the north. */
const c = nearestCell({ lat: 10, lon: 10 });
const map: MapRecord = { id: 'earth_test', name: 'Test Bay', origin: { lat: c.lat, lon: c.lon }, onGlobe: true, scale: 1, half: 25000, downtown: { x: 0, y: 5000 }, rings: { core: 700, inner: 6000 }, water: 'terrain:test', shared: 'none', sea: 'none' };
const ll = (x: number, y: number): [number, number] => { const p = fromLocal(map.origin, { x, y }); return [p.lon, p.lat]; };
const outlines = {
  land: [[ll(-25300, -1000), ll(25300, -1000), ll(25300, 25300), ll(-25300, 25300)]],
  water: [[ll(-1000, 10000), ll(1000, 10000), ll(1000, 12000), ll(-1000, 12000)]],
  islands: [], channels: [], exact: true as const,
};
const city = (over: Partial<CityFile> = {}): CityFile => ({ map, outlines, sea: true, stamps: [], report: { warnings: [] }, version: 3, ...over });

describe('adding a city', () => {
  it('keeps its whole terrain with the city, and takes a generated id', () => {
    const d = temp(), r = new Registry(d);
    r.add({ id: 'first', name: 'First', map: { ...map, id: 'first', origin: nearestCell({ lat: -30, lon: -30 }), water: 'x' }, save: savePath('first'), terrain: 'shards/first/terrain.json' });
    const e = addCity(r, d, city());
    expect(e.terrain).toBe('shards/earth_test/terrain.json');
    const kept = JSON.parse(fs.readFileSync(path.join(d, e.terrain!), 'utf8')) as CityFile;
    expect(kept.outlines).toEqual(outlines);
    expect(kept.sea).toBe(true);
    expect(new Registry(d).get('earth_test')?.map.water).toBe('terrain:test');
  });

  it('writes nothing for a city it refuses', () => {
    const d = temp(), r = new Registry(d);
    r.add({ id: 'first', name: 'First', map: { ...map, id: 'first', origin: nearestCell({ lat: -30, lon: -30 }), water: 'x' }, save: savePath('first'), terrain: 'shards/first/terrain.json' });
    expect(() => addCity(r, d, city({ map: { ...map, origin: { lat: 10.01, lon: 10.01 } } }))).toThrow(/not on the grid/);
    expect(fs.existsSync(path.join(d, 'shards/earth_test'))).toBe(false);
    expect(r.get('earth_test')).toBeUndefined();
  });

  it('refuses a city with hills, as neighbours must be made the same way', () => {
    const d = temp(), r = new Registry(d);
    expect(() => addCity(r, d, city({ stamps: [{ x: 0, y: 20000, r: 100, h: 20 }] }))).toThrow(/water only/);
    expect(fs.existsSync(path.join(d, 'shards.json'))).toBe(false);
  });

  it('puts the first city first on a server not yet started', () => {
    const d = temp(), r = new Registry(d);
    addCity(r, d, city());
    expect(r.list().map((e) => e.id)).toEqual(['nyc', 'earth_test']);
  });
});

describe('the water of a generated city', () => {
  const water = terrainWater({ map, outlines, sea: true });

  it('is exact: no wobble, so neighbours draw the same shore', () => {
    const shoreAt = (x: number) => { let y = -1400; const s = water.grid(x, y, 2, 1, 400); for (let k = 0; k < 400; k++) if (s[k] < 0) { y += k * 2; break; } return y; };
    const line = (x: number) => toLocal(map.origin, { lon: ll(x, -1000)[0], lat: ll(x, -1000)[1] }).y;
    for (const x of [-20000, -7000, 0, 3000, 19000]) expect(Math.abs(shoreAt(x) - line(x))).toBeLessThan(6);
  });

  it('has beaches on the sea, and banks on a lake, when it says it has a sea', () => {
    expect(water.beach(0, -1000)).toBe(true);
    expect(water.beach(0, 11000)).toBe(false);
  });

  it('has no beach at all when none of its water is sea', () => {
    expect(terrainWater({ map, outlines, sea: false }).beach(0, -1000)).toBe(false);
  });

  it('goes through setMap without hills', () => {
    registerWater(map.water, () => water);
    setMap(map);
    expect(hillStamps().length).toBe(0);
  });
});

describe('founding a city from the real place', () => {
  /** No coast in the data; Natural Earth says this is all land, or (with `down`) can't be had. */
  const net = (o: { down?: boolean; sea?: boolean } = {}) => {
    const calls: string[] = [];
    const f = (async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (/ne_10m/.test(url)) {
        if (o.down) return new Response('', { status: 503 });
        const ring = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]];
        return new Response(JSON.stringify({ features: o.sea || /lakes/.test(url) ? [] : [{ geometry: { type: 'Polygon', coordinates: [ring] } }] }));
      }
      return new Response(JSON.stringify({ elements: [] }));
    }) as typeof fetch;
    return { fetch: f, calls, sleep: async () => {} };
  };

  it('makes the water once, and the server starts from the city\'s own copy, with no generator and no hills', async () => {
    const d = temp(), r = new Registry(d), n = net();
    const { entry: e, warnings } = await foundCity(r, d, { lat: 10, lon: 10, name: 'Founded' }, n);
    expect(warnings.filter((w) => /Natural Earth/.test(w))).toEqual([]);
    expect(n.calls.some((u) => /terrarium/.test(u))).toBe(false); // (water only: no elevation)
    expect(n.calls.filter((u) => /ne_10m_land/.test(u)).length).toBe(1);
    expect(fs.existsSync(path.join(d, 'terrain-cache/ne/ne_10m_land.geojson'))).toBe(true);
    expect(e.id).toBe(`earth_r${c.row}_c${c.col}`);
    expect(e.name).toBe('Founded');
    expect((2 * e.map.half) / e.map.scale).toBe(50000);
    const kept = JSON.parse(fs.readFileSync(path.join(d, e.terrain!), 'utf8')) as CityFile;
    expect((kept.outlines as { exact: boolean }).exact).toBe(true);
    expect(typeof kept.sea).toBe('boolean');
    expect(kept.stamps).toEqual([]);

    // The cache gone, and no network this time: everything the city needs is its own.
    fs.rmSync(path.join(d, 'terrain-cache'), { recursive: true, force: true });
    const calls = n.calls.length;
    const front = await startFront({ port: 0, dataDir: d, energy: new Energy(true), shutdownMs: 15000 });
    const g = (await (await fetch(`http://127.0.0.1:${front.port}/api/guest`, { method: 'POST', body: '{}' })).json()) as { token: string };
    const ws = new WebSocket(`ws://127.0.0.1:${front.port}/?shard=${e.id}`), got: FromServer[] = [];
    ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', token: g.token })));
    await new Promise<void>((resolve) => ws.on('message', (data, binary) => {
      if (binary) return;
      const m = JSON.parse(String(data)) as FromServer;
      got.push(m);
      if (m.type === 'world') resolve();
    }));
    expect(got.slice(0, 2).map((m) => m.type)).toEqual(['outlines', 'welcome']);
    const o = got[0] as Extract<FromServer, { type: 'outlines' }>;
    expect(o.outlines).toEqual(kept.outlines);
    expect(o.outlines.exact).toBe(true);
    expect(o.sea).toBe(kept.sea);
    expect(got.some((m) => m.type === 'hills')).toBe(false);
    expect(n.calls.length).toBe(calls);
    ws.terminate();
    await front.shutdown();
    expect((JSON.parse(fs.readFileSync(path.join(d, e.save), 'utf8')) as { save: { world: { hills?: unknown[] } } }).save.world.hills ?? []).toEqual([]);
  }, 60000);

  it('founds a city from City Hall on a running server: on the globe, and it wakes when someone goes there', async () => {
    const d = temp(), n = net();
    const front = await startFront({ port: 0, dataDir: d, energy: new Energy(true), shutdownMs: 15000, terrain: n });
    const api = `http://127.0.0.1:${front.port}`;
    const act = async (body: object) => (await (await fetch(`${api}/api/admin/do`, { method: 'POST', body: JSON.stringify(body) })).json()) as { ok: boolean; text: string };
    expect((await act({ act: 'found-city', lat: 10, lon: 10 })).ok).toBe(false);
    expect((await act({ act: 'found-city', name: 'Hall Town', lat: 10, lon: 10 })).ok).toBe(true);
    const id = `earth_r${c.row}_c${c.col}`, t = Date.now();
    while (!front.shards.has(id)) { if (Date.now() - t > 20000) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 50)); }
    const cities = (await (await fetch(`${api}/api/cities`)).json()) as { id: string; name: string }[];
    expect(cities.map((x) => x.name)).toEqual(['New York', 'Hall Town']);
    expect(front.shards.get(id)!.state).toBe('asleep');
    // A second one in the same cell is refused, in the log, and nothing changes.
    expect((await act({ act: 'found-city', name: 'Again', lat: 10, lon: 10 })).ok).toBe(true);
    await new Promise((r) => setTimeout(r, 500));
    expect(((await (await fetch(`${api}/api/cities`)).json()) as unknown[]).length).toBe(2);
    const g = (await (await fetch(`${api}/api/guest`, { method: 'POST', body: '{}' })).json()) as { token: string };
    const ws = new WebSocket(`ws://127.0.0.1:${front.port}/?shard=${id}`);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', token: g.token })));
    const welcome = await new Promise<FromServer>((resolve) => ws.on('message', (data, binary) => { if (binary) return; const m = JSON.parse(String(data)) as FromServer; if (m.type === 'welcome') resolve(m); }));
    expect((welcome as Extract<FromServer, { type: 'welcome' }>).mapRecord?.name).toBe('Hall Town');
    ws.terminate();
    await front.shutdown();
  }, 60000);

  it('keeps no downloads but Natural Earth, and not that on a full disk', async () => {
    const d = temp(), r = new Registry(d);
    await foundCity(r, d, { lat: 10, lon: 10 }, net());
    expect(fs.readdirSync(path.join(d, 'terrain-cache'))).toEqual(['ne']);
    process.env.DISK_LIMIT_MB = '0.0001';
    try {
      const { warnings } = await foundCity(r, d, { lat: 20, lon: 20 }, net());
      expect(warnings.some((w) => /nearly full/.test(w))).toBe(true);
    } finally { delete process.env.DISK_LIMIT_MB; }
    expect(fs.existsSync(path.join(d, 'terrain-cache'))).toBe(false);
  }, 60000);

  it('refuses a new city, and new photos, over the soft limit', async () => {
    const d = temp(), n = net();
    const front = await startFront({ port: 0, dataDir: d, energy: new Energy(true), shutdownMs: 15000, terrain: n });
    const api = `http://127.0.0.1:${front.port}`, g = (await (await fetch(`${api}/api/guest`, { method: 'POST', body: '{}' })).json()) as { token: string };
    process.env.DISK_LIMIT_MB = '0.0001';
    try {
      const r = (await (await fetch(`${api}/api/admin/do`, { method: 'POST', body: JSON.stringify({ act: 'found-city', name: 'Too Many', lat: 10, lon: 10 }) })).json()) as { ok: boolean; text: string };
      expect(r.ok).toBe(false);
      expect(r.text).toMatch(/nearly full/);
      const ws = new WebSocket(`ws://127.0.0.1:${front.port}/`);
      const got = await new Promise<FromServer>((resolve) => {
        ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', token: g.token })));
        ws.on('message', (data, binary) => { if (binary) return; const m = JSON.parse(String(data)) as FromServer; if (m.type === 'welcome') ws.send(JSON.stringify({ type: 'photo', jpg: 'x', w: 1, h: 1, cam: {} })); if (m.type === 'result') resolve(m); });
      });
      expect((got as Extract<FromServer, { type: 'result' }>).text).toMatch(/nearly full/);
      const h = (await (await fetch(`${api}/health`)).json()) as { disk: { over: boolean; limitMb: number } };
      expect(h.disk.over).toBe(true);
      ws.terminate();
    } finally { delete process.env.DISK_LIMIT_MB; }
    await front.shutdown();
  }, 90000);

  it('downloads Natural Earth once per server, for all its cities', async () => {
    const d = temp(), r = new Registry(d), n = net();
    await foundCity(r, d, { lat: 10, lon: 10 }, n);
    await foundCity(r, d, { lat: 20, lon: 20 }, n);
    expect(n.calls.filter((u) => /ne_10m_land/.test(u)).length).toBe(1);
  }, 60000);

  it('makes open sea from Natural Earth when there is no coast near', async () => {
    const d = temp(), r = new Registry(d);
    const { entry: e } = await foundCity(r, d, { lat: 10, lon: 10 }, net({ sea: true }));
    const kept = JSON.parse(fs.readFileSync(path.join(d, e.terrain!), 'utf8')) as CityFile;
    expect(kept.sea).toBe(true);
    expect((kept.outlines as { land: unknown[] }).land).toEqual([]);
  }, 60000);

  it('founds on land with a warning when Natural Earth can\'t be had, tries again next time, and stops no server', async () => {
    const d = temp(), r = new Registry(d), down = net({ down: true });
    const other = await foundCity(r, d, { lat: 10, lon: 10 }, net());
    fs.rmSync(path.join(d, 'terrain-cache/ne'), { recursive: true, force: true });
    const { entry: e, warnings } = await foundCity(r, d, { lat: 20, lon: 20, name: 'Offline' }, down);
    expect(warnings.some((w) => /Natural Earth could not be had/.test(w) && /counts as land/.test(w))).toBe(true);
    const kept = JSON.parse(fs.readFileSync(path.join(d, e.terrain!), 'utf8')) as CityFile;
    expect(kept.sea).toBe(false);
    expect(fs.existsSync(path.join(d, 'terrain-cache/ne/ne_10m_land.geojson'))).toBe(false); // (nothing bad kept)

    // A server starts with no network, and both cities come up.
    const front = await startFront({ port: 0, dataDir: d, energy: new Energy(true), shutdownMs: 15000, awake: true });
    for (const id of [other.entry.id, e.id]) { const s = front.shards.get(id)!; while (s.state === 'loading') await new Promise((w) => setTimeout(w, 50)); expect(s.state).toBe('ready'); }
    await front.shutdown();

    // The next founding tries the download again, and the same cell is made afresh.
    const again = net();
    const later = await foundCity(new Registry(temp()), temp(), { lat: 20, lon: 20 }, again);
    expect(again.calls.some((u) => /ne_10m_land/.test(u))).toBe(true);
    expect(later.warnings.filter((w) => /could not be had/.test(w))).toEqual([]);
  }, 60000);
});
