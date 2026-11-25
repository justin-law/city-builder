import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { Energy } from '../server/energy';
import { startFront, type Front } from '../server/front';
import { Registry, savePath, type ShardEntry } from '../server/registry';
import type { FromServer, ToServer } from '../src/online/protocol';
import { nearestCell } from '../src/world/grid';
import type { MapRecord } from '../src/world/maps';

/** City Hall's overview (GET /api/admin/overview): the whole server at once, and nothing woken for it. */
const dirs: string[] = [], fronts: Front[] = [], sockets: WebSocket[] = [];
afterEach(async () => {
  for (const s of sockets.splice(0)) s.terminate();
  for (const f of fronts.splice(0)) await f.shutdown();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const map = (id: string, lat: number, lon: number): MapRecord => ({ id, name: id.toUpperCase(), origin: nearestCell({ lat, lon }), onGlobe: true, scale: 1, half: 25000, downtown: { x: 0, y: 0 }, rings: { core: 300, inner: 800 }, water: `${id}-water`, shared: 'none', sea: 'none' });
function seed(dir: string): void {
  const r = new Registry(dir);
  for (const m of [map('aville', 10, 10), map('bburg', -20, 40)]) {
    const e: ShardEntry = { id: m.id, name: m.name, map: m, save: savePath(m.id), terrain: `shards/${m.id}/terrain.json` };
    fs.mkdirSync(path.join(dir, 'shards', m.id), { recursive: true });
    const d = 0.4, o = m.origin;
    fs.writeFileSync(path.join(dir, e.terrain!), JSON.stringify({ map: m, outlines: { land: [[[o.lon - d, o.lat - d], [o.lon + d, o.lat - d], [o.lon + d, o.lat + d], [o.lon - d, o.lat + d]]], lakes: [] }, sea: false, stamps: [] }));
    r.add(e);
  }
}

interface Overview {
  cities: { id: string; name: string; state: string; players: number }[];
  people: { id: string; name: string; guest: boolean; online: boolean; group: string | null }[];
  groups: { id: string; name: string; owner: string; members: { id: string }[] }[];
  towns: unknown[]; metros: unknown[]; reports: unknown[];
  health: { browsers: number; maxAwake: number; disk: { limitMb: number } };
}

describe('City Hall overview', () => {
  it('shows every city and person without waking a city, and lists the friend groups', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cityhall-'));
    dirs.push(dir);
    seed(dir);
    const f = await startFront({ port: 0, dataDir: dir, energy: new Energy(true), shutdownMs: 15000 });
    fronts.push(f);
    const api = `http://127.0.0.1:${f.port}`;
    const overview = async () => (await (await fetch(`${api}/api/admin/overview`)).json()) as Overview;
    const act = async (body: object) => (await (await fetch(`${api}/api/admin/do`, { method: 'POST', body: JSON.stringify(body) })).json()) as { ok: boolean; text: string };

    // Two guests on the globe, in a group together.
    const lines: { id: string; ws: WebSocket; got: FromServer[] }[] = [];
    for (let i = 1; i <= 2; i++) {
      const g = (await (await fetch(`${api}/api/guest`, { method: 'POST', body: '{}', headers: { 'X-Forwarded-For': `10.9.0.${i}` } })).json()) as { token: string; id: string };
      const ws = new WebSocket(`ws://127.0.0.1:${f.port}/?world`), got: FromServer[] = [];
      sockets.push(ws);
      ws.on('message', (d, binary) => { if (!binary) got.push(JSON.parse(String(d)) as FromServer); });
      await new Promise<void>((r) => ws.on('open', () => { ws.send(JSON.stringify({ type: 'hello', token: g.token })); r(); }));
      lines.push({ id: g.id, ws, got });
    }
    const until = async (ok: () => boolean) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 30)); expect(ok()).toBe(true); };
    await until(() => lines.every((l) => l.got.some((m) => m.type === 'welcome')));
    const send = (l: (typeof lines)[number], m: ToServer) => l.ws.send(JSON.stringify(m));
    send(lines[0], { type: 'group', act: 'create', name: 'Crew' });
    await until(() => lines[0].got.some((m) => m.type === 'group' && m.group?.name === 'Crew'));
    const code = (lines[0].got.find((m) => m.type === 'group' && m.group) as Extract<FromServer, { type: 'group' }>).group!.code;
    send(lines[1], { type: 'group', act: 'join', code });
    await until(() => lines[1].got.some((m) => m.type === 'group' && m.group?.name === 'Crew'));

    const o = await overview();
    expect(o.cities.map((c) => [c.id, c.state])).toEqual([['aville', 'asleep'], ['bburg', 'asleep']]);
    expect(o.people.filter((p) => lines.some((l) => l.id === p.id)).map((p) => [p.guest, p.online, !!p.group])).toEqual([[true, true, true], [true, true, true]]);
    expect(o.groups).toHaveLength(1);
    expect(o.groups[0].members.map((m) => m.id)).toEqual(lines.map((l) => l.id));
    expect(o.health.browsers).toBe(2);
    expect(o.reports).toEqual([]);
    // (still asleep: looking is not wanting)
    expect([...f.shards.values()].map((s) => s.state)).toEqual(['asleep', 'asleep']);

    // City Hall takes a member out of the group; they are told.
    const r = await act({ act: 'group-remove', id: lines[1].id });
    expect(r.ok).toBe(true);
    await until(() => lines[1].got.some((m) => m.type === 'group' && m.group === null));
    expect((await overview()).groups[0].members.map((m) => m.id)).toEqual([lines[0].id]);
    expect((await act({ act: 'group-remove', id: lines[1].id })).ok).toBe(false);

    // A message to everyone: it reaches both players on the globe down their world lines, though no city is awake, and none wakes for it.
    expect((await act({ act: 'announce-all', value: 'Hello all' })).text).toMatch(/Told 2 players.*0 cities/);
    await until(() => lines.every((l) => l.got.some((m) => m.type === 'news' && m.text === 'Hello all' && m.hall)));
    expect((await act({ act: 'announce-all', value: '  ' })).ok).toBe(false);
    expect([...f.shards.values()].map((s) => s.state)).toEqual(['asleep', 'asleep']);
  }, 60000);

  it('serves the page', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cityhall-page-'));
    dirs.push(dir);
    const f = await startFront({ port: 0, dataDir: dir, energy: new Energy(true), shutdownMs: 15000 });
    fronts.push(f);
    const page = await (await fetch(`http://127.0.0.1:${f.port}/cityhall`)).text();
    expect(page).toContain('/api/admin/overview');
    for (const view of ['#people', '#groups', '#towns', '#moderation', '#health']) expect(page).toContain(`href="${view}"`);
  }, 30000);
});
