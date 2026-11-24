import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { Energy } from '../server/energy';
import { startFront, type Front } from '../server/front';
import { straight } from '../src/net/geometry';
import type { Command } from '../src/online/commands';
import type { FromServer, GroupInfo, ToServer } from '../src/online/protocol';
import { cell, windowAt } from '../src/world/plane';

const dirs: string[] = [], fronts: Front[] = [];
afterEach(async () => {
  for (const f of fronts.splice(0)) await f.shutdown();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

/** No coast in the data: every cell comes out as land (as metroFront.test.ts). */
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
  /** A group change: its result, and the group as it then is. */
  async group(m: Extract<ToServer, { type: 'group' }>): Promise<{ ok: boolean; text: string; group: GroupInfo | null | undefined }> {
    const r = this.next((x) => x.type === 'result'), g = this.next((x) => x.type === 'group');
    this.send(m);
    const res = (await r) as Extract<FromServer, { type: 'result' }>;
    const group = res.ok ? ((await g) as Extract<FromServer, { type: 'group' }>).group : undefined;
    return { ok: res.ok, text: res.text, group };
  }
}

describe('friend groups on the server', () => {
  it('lets friends change each other\'s work in a city, once they share a group', async () => {
    delete process.env.WORLD_MAP;
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'groups-'));
    dirs.push(d);
    const f = await startFront({ port: 0, dataDir: d, energy: new Energy(true), shutdownMs: 15000, idleMs: 60_000, terrain });
    fronts.push(f);
    let ip = 1;
    const player = async (): Promise<Line> => {
      const g = (await (await fetch(`http://127.0.0.1:${f.port}/api/guest`, { method: 'POST', body: '{}', headers: { 'X-Forwarded-For': `10.0.2.${ip++}` } })).json()) as { token: string };
      const l = new Line(f.port, g.token);
      await l.wait((m) => m.type === 'welcome');
      return l;
    };
    const a = await player(), b = await player(), c = cell(9, 9), w = windowAt({ x: c.x, y: c.y });
    const ox = (c.x - w.x) * w.k, oy = (c.y - w.y) * w.k;
    // (on joining: no group yet)
    expect(((await a.wait((m) => m.type === 'group')) as Extract<FromServer, { type: 'group' }>).group).toBe(null);
    const edit = async (l: Line, cmd: Command) => {
      const r = l.next((m) => m.type === 'result');
      l.send({ type: 'edit', wx: w.x, wy: w.y, wk: w.k, cmd });
      return (await r) as Extract<FromServer, { type: 'result' }>;
    };
    expect((await edit(a, { t: 'road', c: straight({ x: ox, y: oy }, { x: ox + 300, y: oy }), type: 'street', level: 0, bridge: 'auto' })).ok).toBe(true);
    const lanes: Command = { t: 'lanes', p: { x: ox + 150, y: oy }, d: 1 };
    expect((await edit(b, lanes)).ok).toBe(false);

    const made = await a.group({ type: 'group', act: 'create', name: 'Crew' });
    expect(made.ok, made.text).toBe(true);
    const code = made.group!.code;
    expect(made.group!.members.map((m) => m.online)).toEqual([true]);
    expect((await b.group({ type: 'group', act: 'join', code: 'NOPE22' })).ok).toBe(false);
    const toldA = a.next((m) => m.type === 'group');
    const joined = await b.group({ type: 'group', act: 'join', code });
    expect(joined.ok, joined.text).toBe(true);
    expect(joined.group!.members).toHaveLength(2);
    expect(((await toldA) as Extract<FromServer, { type: 'group' }>).group!.members).toHaveLength(2);

    // The city has heard (the 'groups' message to its thread): Bob may widen Ann's street now.
    let r = await edit(b, lanes);
    for (let k = 0; !r.ok && k < 20; k++) { await new Promise((res) => setTimeout(res, 50)); r = await edit(b, lanes); }
    expect(r.ok, r.text).toBe(true);
    // A non-owner can't remove anyone; Bob leaves, and it is his no longer.
    expect((await b.group({ type: 'group', act: 'kick', id: 'x' })).ok).toBe(false);
    expect((await b.group({ type: 'group', act: 'leave' })).group).toBe(null);
    await new Promise((res) => setTimeout(res, 100));
    expect((await edit(b, { ...lanes, d: -1 })).ok).toBe(false);
    // Kept with the accounts.
    await f.shutdown();
    fronts.splice(0);
    const saved = JSON.parse(fs.readFileSync(path.join(d, 'groups.json'), 'utf8')) as { groups: { name: string; members: string[] }[] };
    expect(saved.groups.map((g) => [g.name, g.members.length])).toEqual([['Crew', 1]]);
  }, 120_000);
});
