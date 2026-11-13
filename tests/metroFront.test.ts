import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { Energy } from '../server/energy';
import { startFront, type Front } from '../server/front';
import { straight } from '../src/net/geometry';
import type { Command } from '../src/online/commands';
import type { FromServer, ToServer } from '../src/online/protocol';
import { cell, cellId, fromCell, windowAt } from '../src/world/plane';

const dirs: string[] = [], fronts: Front[] = [];
afterEach(async () => {
  for (const f of fronts.splice(0)) await f.shutdown();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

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

describe('a metro on the server', () => {
  it("keeps other players out of a signed-in player's town, and not a guest's", async () => {
    delete process.env.WORLD_MAP;
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'metro-'));
    dirs.push(d);
    const f = await startFront({ port: 0, dataDir: d, energy: new Energy(true), shutdownMs: 15000, idleMs: 60_000, terrain });
    fronts.push(f);
    let ip = 1;
    const tokens = new Map<Line, string>();
    const player = async (): Promise<Line> => {
      const g = (await (await fetch(`http://127.0.0.1:${f.port}/api/guest`, { method: 'POST', body: '{}', headers: { 'X-Forwarded-For': `10.0.1.${ip++}` } })).json()) as { token: string };
      const l = new Line(f.port, g.token);
      tokens.set(l, g.token);
      await l.wait((m) => m.type === 'welcome');
      return l;
    };
    const a = await player(), b = await player(), c = cell(7, 7), w = windowAt({ x: c.x, y: c.y });
    const ox = (c.x - w.x) * w.k, oy = (c.y - w.y) * w.k;
    const edit = async (l: Line, cmd: Command) => {
      const r = l.next((m) => m.type === 'result');
      l.send({ type: 'edit', wx: w.x, wy: w.y, wk: w.k, cmd });
      return (await r) as Extract<FromServer, { type: 'result' }>;
    };
    const road = (x0: number, y0: number, x1: number, y1: number): Command => ({ t: 'road', c: straight({ x: ox + x0, y: oy + y0 }, { x: ox + x1, y: oy + y1 }), type: 'street', level: 0, bridge: 'auto' });

    // Ann's town: streets of houses, and a name.
    for (let k = 0; k < 6; k++) {
      expect((await edit(a, road(0, k * 80, 380, k * 80))).ok).toBe(true);
      const r = await edit(a, { t: 'subdivide', p: { x: ox + 190, y: oy + k * 80 } });
      expect(r.ok, r.text).toBe(true);
    }
    const named = a.next((m) => m.type === 'pins');
    a.send({ type: 'pinAdd', ...fromCell(c, { x: 190, y: 200 }), name: 'Annville' });
    await named;
    await f.census();

    // Ann is a guest: her town is anyone's to build in.
    a.send({ type: 'cells', ids: [cellId(c)] });
    await a.wait((m) => m.type === 'metros');
    expect(f.places.metros(f.pins.bookPins(), new Map(f.pins.list().map((p) => [p.id, { owner: p.owner, by: p.by }])))).toHaveLength(1);
    const open = await edit(b, { ...road(100, 120, 300, 120), level: -1 } as Command); // (a tunnel: under the houses)
    expect(open.ok, open.text).toBe(true);

    // She makes an account: from now on it is kept for her, and the browsers looking hear where it is.
    const up = (await (await fetch(`http://127.0.0.1:${f.port}/api/upgrade`, { method: 'POST', body: JSON.stringify({ token: tokens.get(a), name: 'Annie', password: 'correct-horse-9' }), headers: { 'X-Forwarded-For': '10.0.1.200' } })).json()) as { ok: boolean; error?: string };
    expect(up.ok, up.error).toBe(true);
    const heard = (await a.wait((m) => m.type === 'metros' && m.regions.length > 0)) as Extract<FromServer, { type: 'metros' }>;
    expect(heard.regions[0].name).toBe('Annville');

    // Bob can't build in it, nor run a road into it; outside it, yes.
    const no = await edit(b, road(190, 100, 190, 300));
    expect(no.ok).toBe(false);
    expect(no.text).toMatch(/inside Annville's metro area/);
    expect((await edit(b, road(-250, 200, 100, 200))).ok).toBe(false);
    expect((await edit(b, road(-1500, 200, -1200, 200))).ok).toBe(true);
    expect(heard.regions[0].by).toEqual(['Annie']);
    // Ann can.
    expect((await edit(a, road(100, 30, 100, 130))).ok).toBe(true);
    a.ws.close(); b.ws.close();
  }, 120_000);
});
