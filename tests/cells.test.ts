import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { Energy } from '../server/energy';
import { startFront, type Front } from '../server/front';
import type { CellInfo, FromServer, ToServer } from '../src/online/protocol';
import { routeEdit } from '../src/online/windowEdit';
import { straight } from '../src/net/geometry';
import { cell, cellId, cellToCell, cellToPlane, COLUMNS, fromCell, PLANE, windowAt } from '../src/world/plane';

/** No coast in the data: every cell comes out as land. It counts what it was asked. */
const net = (hold?: Promise<void>) => {
  const calls: string[] = [];
  const f = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (hold) await hold;
    if (/ne_10m/.test(url)) {
      const ring = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]];
      return new Response(JSON.stringify({ features: /lakes/.test(url) ? [] : [{ geometry: { type: 'Polygon', coordinates: [ring] } }] }));
    }
    return new Response(JSON.stringify({ elements: [] }));
  }) as typeof fetch;
  return { fetch: f, calls, sleep: async () => {} };
};

const dirs: string[] = [], fronts: Front[] = [];
afterEach(async () => {
  for (const f of fronts.splice(0)) await f.shutdown();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

/** A front with one empty cell in its registry, standing in for the first one (New York takes half a minute to build). */
async function front(o: { hold?: Promise<void>; surveyCap?: number; maxAwake?: number } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cells-'));
  dirs.push(d);
  process.env.WORLD_MAP = 'region';
  const n = net(o.hold);
  const f = await startFront({ port: 0, dataDir: d, energy: new Energy(true), shutdownMs: 15000, idleMs: 60_000, terrain: n, surveyCap: o.surveyCap, maxAwake: o.maxAwake });
  delete process.env.WORLD_MAP;
  fronts.push(f);
  return { f, d, n };
}

/** The world line of a browser. */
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
  wait(want: (m: FromServer) => boolean, fresh = false): Promise<FromServer> {
    const had = fresh ? undefined : this.got.find(want);
    if (had) return Promise.resolve(had);
    return new Promise((resolve) => this.waits.push({ want, resolve }));
  }
  cell(id: string, state: CellInfo['state']) { return this.wait((m) => m.type === 'cell' && m.id === id && m.state === state) as Promise<CellInfo>; }
  /** An edit in window metres, and what came of it. */
  async edit(wx: number, wy: number, cmd: Extract<ToServer, { type: 'edit' }>['cmd']): Promise<{ ok: boolean; text: string }> {
    const answer = this.wait((m) => m.type === 'result', true);
    this.send({ type: 'edit', wx, wy, cmd });
    return await answer as { ok: boolean; text: string };
  }
}
async function player(f: Front): Promise<Line> {
  const g = (await (await fetch(`http://127.0.0.1:${f.port}/api/guest`, { method: 'POST', body: '{}' })).json()) as { token: string };
  const l = new Line(f.port, g.token);
  await l.wait((m) => m.type === 'welcome');
  return l;
}
/** A window lying across the border between two cells of a row, and a road across that border, in window metres. */
function acrossBorder(row: number, col: number, len = 400) {
  const a = cell(row, col), b = cell(row, col + 1), w = windowAt({ x: a.x + PLANE / 2, y: a.y }), bx = (a.x + PLANE / 2 - w.x) * w.k, by = (a.y - w.y) * w.k;
  return { a, b, w, c: straight({ x: bx - len, y: by }, { x: bx + len, y: by }) };
}
const road = (c: ReturnType<typeof straight>) => ({ t: 'road' as const, c, type: 'street' as const, level: 0, bridge: 'auto' as const });
const saved = (f: Front, id: string) => f.shards.get(id)!.call<{ segments?: number; world?: { segments: number } }>('state', []).then((s) => s.world?.segments ?? 0);

describe('cutting an edit up by cell', () => {
  it('cuts a road at a border, with the two ends at one point of the plane', () => {
    const { a, b, w, c } = acrossBorder(0, 0), r = routeEdit(road(c), w, null);
    if ('error' in r) throw new Error(r.error);
    expect(r.atomic).toBe(true);
    expect(r.edits.map((e) => cellId(e.cell))).toEqual([cellId(a), cellId(b)]);
    const left = r.edits[0], right = r.edits[1];
    expect(left.ends).toHaveLength(1);
    expect(right.ends).toHaveLength(1);
    expect(left.ends[0].x).toBeCloseTo(a.half, 3);
    expect(right.ends[0].x).toBeCloseTo(-b.half, 3);
    const q = cellToCell(left.ends[0], a, b);
    expect(Math.hypot(q.x - right.ends[0].x, q.y - right.ends[0].y)).toBeLessThan(1e-3);
    expect(Math.hypot(cellToPlane(a, left.ends[0]).x - cellToPlane(b, right.ends[0]).x, cellToPlane(a, left.ends[0]).y - cellToPlane(b, right.ends[0]).y)).toBeLessThan(1e-3);
  });

  it('leaves a road on one side of a border in one piece', () => {
    const { w, c } = acrossBorder(0, 0), r = routeEdit(road(straight({ x: c.p0.x - 500, y: c.p0.y }, c.p0)), w, null);
    if ('error' in r) throw new Error(r.error);
    expect(r.atomic).toBe(false);
    expect(r.edits).toHaveLength(1);
    expect(r.edits[0].ends).toEqual([]);
  });

  it('goes across a border between rows, and round the antimeridian', () => {
    const a = cell(0, 0), n = cell(1, 0), w = windowAt({ x: a.x, y: a.y + PLANE / 2 }), by = (a.y + PLANE / 2 - w.y) * w.k;
    const r = routeEdit(road(straight({ x: 0, y: by - 400 }, { x: 0, y: by + 400 })), w, null);
    if ('error' in r) throw new Error(r.error);
    expect(r.edits.map((e) => cellId(e.cell))).toEqual([cellId(a), cellId(n)]);
    const q = cellToCell(r.edits[0].ends[0], a, n);
    expect(Math.hypot(q.x - r.edits[1].ends[0].x, q.y - r.edits[1].ends[0].y)).toBeLessThan(1e-3);
    // Round the back of the Earth: the columns on either side of the join are next to each other.
    const last = acrossBorder(0, COLUMNS - 1), rr = routeEdit(road(last.c), last.w, null);
    if ('error' in rr) throw new Error(rr.error);
    expect(rr.edits.map((e) => e.cell.col)).toEqual([COLUMNS - 1, 0]);
  });

  it('refuses a piece too short to build', () => {
    const { w, c } = acrossBorder(0, 0, 3), r = routeEdit(road(straight({ x: c.p0.x - 500, y: c.p0.y }, c.p3)), w, null);
    expect('error' in r && r.error).toMatch(/only just crosses/);
  });

  it('keeps a connection, and anything else that goes across but a road or a line, on one side', () => {
    const { w, c } = acrossBorder(0, 0);
    expect('error' in routeEdit({ t: 'connect', picks: [c.p0, c.p3], loops: false, scale: 1 }, w, null)).toBe(true);
    // (a line goes across: transitCells.test.ts)
    expect('error' in routeEdit({ t: 'route', stops: [c.p0, c.p3] }, w, null)).toBe(false);
  });

  it('sends a brush\'s dabs each to its own cell', () => {
    const { w, c } = acrossBorder(0, 0), r = routeEdit({ t: 'plants', kind: 'clear', r: 20, pts: [c.p0, c.p3] }, w, null);
    if ('error' in r) throw new Error(r.error);
    expect(r.edits).toHaveLength(2);
    expect(r.atomic).toBe(false);
  });
});

describe('cells on demand', () => {
  it('goes from untouched to surveyed by being looked at, and built by the first edit', async () => {
    const { f, d, n } = await front(), l = await player(f), { a, b, w, c } = acrossBorder(5, 5);
    const ida = cellId(a), idb = cellId(b);
    l.send({ type: 'cells', ids: [ida, idb] });
    const sa = await l.cell(ida, 'surveyed'), sb = await l.cell(idb, 'surveyed');
    expect(sa.water?.outlines).toBeTruthy();
    expect(sb.water?.map.cell).toEqual({ row: 5, col: 6 });
    // No world yet, and what was downloaded has gone.
    expect(f.shards.has(ida)).toBe(false);
    expect(fs.existsSync(path.join(d, 'cells', ida, 'terrain.json'))).toBe(true);
    expect(fs.existsSync(path.join(d, 'terrain-cache', 'osm'))).toBe(false);
    expect(n.calls.length).toBeGreaterThan(0);
    // The first edit in it makes the world: only where it is.
    const r = await l.edit(w.x, w.y, road(straight({ x: c.p0.x - 300, y: c.p0.y }, c.p0)));
    expect(r.text).toMatch(/built/);
    expect(r.ok).toBe(true);
    expect(f.shards.has(ida)).toBe(true);
    expect(f.shards.has(idb)).toBe(false);
    expect(f.registry.get(ida)?.map.cell).toEqual({ row: 5, col: 5 });
    expect(fs.existsSync(path.join(d, 'shards', ida, 'terrain.json'))).toBe(true);
    expect(fs.existsSync(path.join(d, 'cells', ida, 'terrain.json'))).toBe(false);
    await l.cell(ida, 'built');
    l.ws.terminate();
  }, 60000);

  it('surveys one at a time, and takes an edit on land not yet surveyed, fitting it when the survey comes in', async () => {
    let let_go!: () => void;
    const hold = new Promise<void>((r) => { let_go = r; });
    const { f, n } = await front({ hold }), l = await player(f), { a, b, w, c } = acrossBorder(6, 6, 300);
    l.send({ type: 'cells', ids: [cellId(a), cellId(b)] });
    await l.cell(cellId(a), 'surveying');
    await l.cell(cellId(b), 'surveying');
    expect(n.calls.filter((u) => !/ne_10m/.test(u)).length).toBe(1);
    // Straight away, in both cells, with no water known: both worlds exist, and each is owed its survey.
    const yes = await l.edit(w.x, w.y, road(c));
    expect(yes.ok).toBe(true);
    expect(f.registry.get(cellId(a))?.pending).toBe(true);
    expect(f.registry.get(cellId(b))?.pending).toBe(true);
    expect(await saved(f, cellId(a))).toBe(1);
    let_go();
    const t = Date.now();
    while ((f.registry.get(cellId(a))?.pending || f.registry.get(cellId(b))?.pending) && Date.now() - t < 20000) await new Promise((r) => setTimeout(r, 50));
    expect(f.registry.get(cellId(a))?.pending).toBeFalsy();
    expect(f.registry.get(cellId(b))?.pending).toBeFalsy();
    // (all land in this stand-in: nothing to fit, so nothing changed)
    expect(await saved(f, cellId(a))).toBe(1);
    expect(await saved(f, cellId(b))).toBe(1);
    l.ws.terminate();
  }, 60000);

  it('gives up the oldest survey over the cap, but never what a neighbour left there', async () => {
    const { f, d } = await front({ surveyCap: 1 }), l = await player(f), a = cell(7, 7), b = cell(7, 9);
    fs.mkdirSync(path.join(d, 'cells', cellId(b)), { recursive: true });
    fs.writeFileSync(path.join(d, 'cells', cellId(b), 'pieces.json'), '{}');
    l.send({ type: 'cells', ids: [cellId(b)] });
    await l.cell(cellId(b), 'surveyed');
    l.send({ type: 'cells', ids: [cellId(a)] });
    await l.cell(cellId(a), 'surveyed');
    // (what is being looked at stays: this one only goes once the view has left it and another survey comes in)
    expect(fs.existsSync(path.join(d, 'cells', cellId(a), 'terrain.json'))).toBe(true);
    const c = cell(7, 11);
    l.send({ type: 'cells', ids: [cellId(c)] });
    await l.cell(cellId(c), 'surveyed');
    expect(fs.existsSync(path.join(d, 'cells', cellId(a)))).toBe(false);
    expect(fs.existsSync(path.join(d, 'cells', cellId(c), 'terrain.json'))).toBe(true);
    expect(fs.existsSync(path.join(d, 'cells', cellId(b), 'terrain.json'))).toBe(true);
    l.ws.terminate();
  }, 60000);

  it('sleeps the cell looked at longest ago past the cap, keeping those with players', async () => {
    const { f } = await front({ maxAwake: 2 }), l = await player(f);
    const ids: string[] = [];
    for (let k = 0; k < 3; k++) {
      const c = cell(8, 20 + k * 3);
      l.send({ type: 'cells', ids: [cellId(c)] });
      await l.cell(cellId(c), 'surveyed');
      const w = windowAt({ x: c.x, y: c.y });
      expect((await l.edit(w.x, w.y, road(straight({ x: 0, y: 0 }, { x: 300, y: 0 })))).ok).toBe(true);
      ids.push(cellId(c));
      await new Promise((r) => setTimeout(r, 300));
    }
    const t = Date.now();
    while (f.shards.get(ids[0])!.state !== 'asleep' && Date.now() - t < 20000) await new Promise((r) => setTimeout(r, 100));
    expect(f.shards.get(ids[0])!.state).toBe('asleep');
    expect(f.shards.get(ids[2])!.state).toBe('ready');
    l.ws.terminate();
  }, 90000);
});

describe('surveying ahead of the camera', () => {
  it('surveys what the camera is heading for, after what it is looking at, and gives up on what it has turned from', async () => {
    let let_go!: () => void;
    const hold = new Promise<void>((r) => { let_go = r; });
    const { f, d } = await front({ hold }), l = await player(f), here = cell(12, 12), next = cell(12, 13), far = cell(12, 14), behind = cell(12, 11);
    l.send({ type: 'cells', ids: [cellId(here)], ahead: [cellId(next), cellId(far), cellId(behind)] });
    await l.cell(cellId(here), 'surveying');
    // Changing its mind about the last two before the first is done.
    l.send({ type: 'cells', ids: [cellId(here)], ahead: [cellId(next)] });
    await new Promise((r) => setTimeout(r, 200));
    let_go();
    await l.cell(cellId(here), 'surveyed');
    const t = Date.now();
    while (!fs.existsSync(path.join(d, 'cells', cellId(next), 'terrain.json')) && Date.now() - t < 20000) await new Promise((r) => setTimeout(r, 100));
    expect(fs.existsSync(path.join(d, 'cells', cellId(next), 'terrain.json'))).toBe(true);
    await new Promise((r) => setTimeout(r, 300));
    expect(fs.existsSync(path.join(d, 'cells', cellId(far), 'terrain.json'))).toBe(false);
    expect(fs.existsSync(path.join(d, 'cells', cellId(behind), 'terrain.json'))).toBe(false);
    // The view reaching it finds it ready, and that is counted.
    const before = { ...f.cells.reach };
    l.send({ type: 'cells', ids: [cellId(next)] });
    const info = await l.cell(cellId(next), 'surveyed');
    expect(info.water).toBeTruthy();
    expect(f.cells.reach.reached).toBe(before.reached + 1);
    expect(f.cells.reach.ready).toBe(before.ready + 1);
    l.ws.terminate();
  }, 60000);
});

describe('building before the survey has come in', () => {
  it('fits what was built to the real water when it does, gives the energy back, and says so', async () => {
    // The survey says there is a lake right where the road was drawn.
    const c = cell(13, 13), corner = fromCell(c, { x: 200, y: -100 }), far = fromCell(c, { x: 900, y: 100 });
    const lake = { type: 'relation', id: 1, tags: { natural: 'water' }, members: [{ type: 'way', role: 'outer', geometry: [corner, { lat: corner.lat, lon: far.lon }, far, { lat: far.lat, lon: corner.lon }, corner] }] };
    let let_go!: () => void;
    const hold = new Promise<void>((r) => { let_go = r; });
    const n = net(hold), real = n.fetch;
    n.fetch = (async (input: RequestInfo | URL) => { const r = await real(input); return /ne_10m/.test(String(input)) ? r : new Response(JSON.stringify({ elements: [lake] })); }) as typeof fetch;
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cells-'));
    dirs.push(d);
    process.env.WORLD_MAP = 'region';
    const f = await startFront({ port: 0, dataDir: d, energy: new Energy(false), shutdownMs: 15000, idleMs: 60_000, terrain: n });
    delete process.env.WORLD_MAP;
    fronts.push(f);
    const l = await player(f), id = cellId(c), w = windowAt({ x: c.x, y: c.y }), at = (x: number, y: number) => ({ x: (c.x - w.x) * w.k + x, y: (c.y - w.y) * w.k + y });
    l.send({ type: 'cells', ids: [id] });
    await l.cell(id, 'surveying');
    const built = await l.edit(w.x, w.y, road(straight(at(0, 0), at(390, 0))));
    expect(built.ok).toBe(true);
    const spent = (m: FromServer) => m.type === 'energy';
    const energyAfterBuild = (l.got.filter(spent).pop() as Extract<FromServer, { type: 'energy' }>);
    const told = l.wait((m) => m.type === 'result' && /survey of this land/.test((m as { text: string }).text), true);
    let_go();
    const said = await told as { text: string };
    expect(said.text).toMatch(/cut back to the shore/);
    expect(said.text).toMatch(/energy is back/);
    const t = Date.now();
    while (f.registry.get(id)?.pending && Date.now() - t < 20000) await new Promise((r) => setTimeout(r, 50));
    const info = await l.wait((m) => m.type === 'cell' && m.id === id && !!(m as CellInfo).water && !(m as CellInfo).water!.coarse) as CellInfo;
    expect(info.water!.outlines.water!.length).toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, 1200));
    const after = (l.got.filter(spent).pop() as Extract<FromServer, { type: 'energy' }>);
    expect(after.now).toBeGreaterThan(energyAfterBuild.now);
    l.ws.terminate();
  }, 60000);
});

describe('building on fresh land', () => {
  it('takes zoning and a building placed by hand, the same as anywhere', async () => {
    const { f } = await front(), l = await player(f), c = cell(11, 11), id = cellId(c);
    l.send({ type: 'cells', ids: [id] });
    await l.cell(id, 'surveyed');
    const w = windowAt({ x: c.x, y: c.y }), at = (x: number, y: number) => ({ x: (c.x - w.x) * w.k + x, y: (c.y - w.y) * w.k + y });
    const a = at(0, 0), b = at(300, 0);
    expect((await l.edit(w.x, w.y, road(straight(a, b)))).ok).toBe(true);
    const zoned = await l.edit(w.x, w.y, { t: 'zone', p: at(150, 20), zone: 'res-low' });
    expect(zoned.ok).toBe(true);
    // (zoned through and through, the same again changes nothing, and says so: an edit always hears back)
    let text = '';
    for (let k = 0; k < 4 && !/already/.test(text); k++) text = (await l.edit(w.x, w.y, { t: 'zone', p: at(150, 20), zone: 'res-low' })).text;
    expect(text).toBe('That side is zoned that way already.');
    const placed = await l.edit(w.x, w.y, { t: 'place', kind: 'park', p: at(150, -30) });
    expect(placed.text).toMatch(/built|park/i);
    expect(placed.ok).toBe(true);
    await f.shards.get(id)!.call('act', { act: 'save' });
    const s = (await f.shards.get(id)!.call<{ world: { kinds: Record<string, number>; zoned: Record<string, unknown> } }>('state', [])).world;
    expect(s.kinds.park).toBe(1);
    expect(Object.keys(s.zoned)).toContain('res-low');
    l.ws.terminate();
  }, 60000);
});

describe('a stroke of road refused part way', () => {
  /** A browser's socket to one cell: the version of the roads it holds (from the last world message that brought any), and the road speeds it is sent. */
  function cellSocket(port: number, token: string, shard: string) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/?shard=${shard}`), s = { ws, have: -1, segs: new Set<number>(), edges: [] as number[] };
    ws.on('open', () => { ws.send(JSON.stringify({ type: 'hello', token })); ws.send(JSON.stringify({ type: 'view', x0: -1500, x1: 1500, y0: -1500, y1: 1500 })); });
    ws.on('error', () => {});
    ws.on('message', (data, binary) => {
      if (binary) return;
      const m = JSON.parse(String(data)) as FromServer;
      if (m.type === 'edges') s.edges.push(m.netVersion);
      if (m.type !== 'world') return;
      if (m.net) { s.have = m.netVersion; s.segs = new Set(m.net.segs.map((g) => g.id)); }
      for (const d of m.netDelta ?? []) {
        if (d.segs.length || d.segsGone.length || d.nodes.length || d.nodesGone.length) s.have = m.netVersion;
        for (const g of d.segsGone) s.segs.delete(g);
        for (const g of d.segs) s.segs.add(g.id);
      }
    });
    return s;
  }
  const until = async (ok: () => boolean, ms = 8000) => { for (let t = 0; t < ms && !ok(); t += 50) await new Promise((r) => setTimeout(r, 50)); return ok(); };

  it('leaves every browser with the roads the server has, and the road speeds still coming', async () => {
    const { f } = await front();
    const g = (await (await fetch(`http://127.0.0.1:${f.port}/api/guest`, { method: 'POST', body: '{}' })).json()) as { token: string };
    const l = new Line(f.port, g.token), c = cell(11, 11), id = cellId(c);
    await l.wait((m) => m.type === 'welcome');
    l.send({ type: 'cells', ids: [id] });
    await l.cell(id, 'surveyed');
    const w = windowAt({ x: c.x, y: c.y }), at = (x: number, y: number) => ({ x: (c.x - w.x) * w.k + x, y: (c.y - w.y) * w.k + y });
    // A street, north to south.
    expect(await l.edit(w.x, w.y, road(straight(at(0, -150), at(0, 150))))).toMatchObject({ ok: true });
    const info = await l.wait((m) => m.type === 'cell' && m.id === id && !!m.shard) as CellInfo;
    const s = cellSocket(f.port, g.token, info.shard!);
    expect(await until(() => s.have >= 0 && s.edges.includes(s.have))).toBe(true);
    const segments = () => saved(f, id);

    // A stroke over open ground whose second piece is too long: the first was built and is taken back. The roads are as they were.
    const tooLong = straight(at(700, 300), at(1300, 300));
    const open = await l.edit(w.x, w.y, { ...road(straight(at(400, 300), at(700, 300))), then: [tooLong] });
    expect(open.ok).toBe(false);
    expect(await segments()).toBe(1);
    s.edges.length = 0;
    expect(await until(() => s.edges.length > 0)).toBe(true);
    expect(s.edges[s.edges.length - 1]).toBe(s.have); // (it used to say they were for other roads, and browsers dropped them)

    // And one whose first piece crossed the street, cutting it in two: it stays cut, and the browsers are told.
    const across = await l.edit(w.x, w.y, { ...road(straight(at(-200, 0), at(200, 0))), then: [straight(at(200, 0), at(800, 0))] });
    expect(across.ok).toBe(false);
    const now = await segments();
    expect(await until(() => s.segs.size === now)).toBe(true);
    s.edges.length = 0;
    expect(await until(() => s.edges.length > 0)).toBe(true);
    expect(s.edges[s.edges.length - 1]).toBe(s.have);
    l.ws.terminate(); s.ws.terminate();
  }, 90000);
});

describe('taking back a hill', () => {
  it('is saved soon after, as the hill was: a server that stops meanwhile does not bring it back', async () => {
    const { f, d } = await front(), l = await player(f), c = cell(11, 11), id = cellId(c);
    l.send({ type: 'cells', ids: [id] });
    await l.cell(id, 'surveyed');
    const w = windowAt({ x: c.x, y: c.y }), at = (x: number, y: number) => ({ x: (c.x - w.x) * w.k + x, y: (c.y - w.y) * w.k + y });
    const hills = () => (JSON.parse(fs.readFileSync(path.join(d, 'shards', id, 'region.json'), 'utf8')) as { save: { world: { hills?: unknown[] } } }).save.world.hills?.length ?? 0;
    const saved = async (n: number) => { for (let t = 0; t < 14_000; t += 250) { if (fs.existsSync(path.join(d, 'shards', id, 'region.json')) && hills() === n) return true; await new Promise((r) => setTimeout(r, 250)); } return false; };
    expect((await l.edit(w.x, w.y, { t: 'sculpt', mode: 'raise', r: 48, pts: [at(0, 0)] })).ok).toBe(true);
    expect(await saved(1)).toBe(true); // (ten seconds after an edit)
    const a = l.wait((m) => m.type === 'result', true);
    l.send({ type: 'editUndo' });
    expect(((await a) as { ok: boolean }).ok).toBe(true);
    expect(await saved(0)).toBe(true); // (it used to wait for the five-minute save)
    l.ws.terminate();
  }, 60000);
});

describe('a guest who makes an account', () => {
  it('is told so on the world line: the browser has its name and what a signed-in player may do from there', async () => {
    const { f } = await front();
    const g = (await (await fetch(`http://127.0.0.1:${f.port}/api/guest`, { method: 'POST', body: '{}' })).json()) as { token: string };
    const l = new Line(f.port, g.token);
    const first = await l.wait((m) => m.type === 'welcome') as Extract<FromServer, { type: 'welcome' }>;
    expect(first.guest).toBe(true);
    const again = l.wait((m) => m.type === 'welcome', true) as Promise<Extract<FromServer, { type: 'welcome' }>>;
    const r = (await (await fetch(`http://127.0.0.1:${f.port}/api/upgrade`, { method: 'POST', body: JSON.stringify({ token: g.token, name: 'Rosa Luz', password: 'a long enough password' }) })).json()) as { ok: boolean };
    expect(r.ok).toBe(true);
    const now = await Promise.race([again, new Promise<null>((res) => setTimeout(() => res(null), 3000))]);
    expect(now).not.toBeNull();
    expect(now!.guest).toBe(false);
    expect(now!.name).toBe('Rosa Luz');
    expect(now!.you).toBe(first.you);
    l.ws.terminate();
  }, 60000);
});

describe('a road across a border', () => {
  async function two() {
    const { f, d } = await front(), l = await player(f), g = acrossBorder(9, 9), ida = cellId(g.a), idb = cellId(g.b);
    l.send({ type: 'cells', ids: [ida, idb] });
    await l.cell(ida, 'surveyed');
    await l.cell(idb, 'surveyed');
    return { f, d, l, ...g, ida, idb };
  }

  it('is built in both cells, each end marked as a border end, and paid for once', async () => {
    const { f, d, l, w, c, ida, idb } = await two();
    const r = await l.edit(w.x, w.y, road(c));
    expect(r.ok).toBe(true);
    expect(await saved(f, ida)).toBe(1);
    expect(await saved(f, idb)).toBe(1);
    await f.shards.get(ida)!.call('act', { act: 'save' });
    await f.shards.get(idb)!.call('act', { act: 'save' });
    const read = (id: string) => (JSON.parse(fs.readFileSync(path.join(d, 'shards', id, 'region.json'), 'utf8')) as { save: { net: { nodes: { border?: boolean; x: number }[] } } }).save.net.nodes;
    expect(read(ida).filter((n) => n.border)).toHaveLength(1);
    expect(read(idb).filter((n) => n.border)).toHaveLength(1);
    l.ws.terminate();
  }, 60000);

  it('is taken back whole by one undo', async () => {
    const { f, l, w, c, ida, idb } = await two();
    expect((await l.edit(w.x, w.y, road(c))).ok).toBe(true);
    const a = l.wait((m) => m.type === 'result', true);
    l.send({ type: 'editUndo' });
    expect(((await a) as { ok: boolean }).ok).toBe(true);
    expect(await saved(f, ida)).toBe(0);
    expect(await saved(f, idb)).toBe(0);
    l.ws.terminate();
  }, 60000);

  it('takes back the last edit that can be, not an older one where the last thing done was', async () => {
    const { f, l, w, c, ida, idb } = await two();
    // A street on the far side, zoned (until there is no more of that side to zone); then a street on the near side.
    expect((await l.edit(w.x, w.y, road(straight({ x: c.p3.x - 300, y: c.p3.y + 200 }, { x: c.p3.x, y: c.p3.y + 200 })))).ok).toBe(true);
    const zone = { t: 'zone' as const, p: { x: c.p3.x - 150, y: c.p3.y + 220 }, zone: 'res-low' as const };
    let text = '';
    for (let k = 0; k < 6 && !/already/.test(text); k++) text = (await l.edit(w.x, w.y, zone)).text;
    expect(text).toMatch(/already/);
    expect((await l.edit(w.x, w.y, road(straight({ x: c.p0.x, y: c.p0.y + 200 }, { x: c.p0.x + 300, y: c.p0.y + 200 })))).ok).toBe(true);
    // A tap on the far side that changes nothing (zoned that way already): it leaves nothing there to take back.
    const again = await l.edit(w.x, w.y, zone);
    expect(again.ok).toBe(true);
    expect(again.text).toMatch(/already/);
    const zoned = async () => Object.keys((await f.shards.get(idb)!.call<{ world: { zoned: Record<string, unknown> } }>('state', [])).world.zoned);
    expect(await zoned()).toContain('res-low');
    // Undo: the near side's street goes, as the last thing made. (It used to take the far side's zoning back, and leave the street.)
    const a = l.wait((m) => m.type === 'result', true);
    l.send({ type: 'editUndo' });
    expect(((await a) as { ok: boolean }).ok).toBe(true);
    expect(await saved(f, ida)).toBe(0);
    expect(await saved(f, idb)).toBe(1);
    expect(await zoned()).toContain('res-low');
    l.ws.terminate();
  }, 60000);

  it('bulldozed on one side comes back there by undo, still joined to the other side', async () => {
    const { f, d, l, w, c, ida, idb } = await two();
    expect((await l.edit(w.x, w.y, road(c))).ok).toBe(true);
    const gone = await l.edit(w.x, w.y, { t: 'bulldoze', p: { x: c.p0.x + 200, y: c.p0.y } });
    expect(gone.ok, gone.text).toBe(true);
    expect([await saved(f, ida), await saved(f, idb)]).toEqual([2, 1]); // (a stretch out of the middle of that side: two pieces left of it)
    // Undo takes the bulldozing back (not the road, as it did when a bulldozed road had no undo): both halves stand, meeting on the border.
    const a = l.wait((m) => m.type === 'result', true);
    l.send({ type: 'editUndo' });
    expect(((await a) as { ok: boolean }).ok).toBe(true);
    expect([await saved(f, ida), await saved(f, idb)]).toEqual([1, 1]);
    await f.shards.get(ida)!.call('act', { act: 'save' });
    const nodes = (JSON.parse(fs.readFileSync(path.join(d, 'shards', ida, 'region.json'), 'utf8')) as { save: { net: { nodes: { border?: boolean }[] } } }).save.net.nodes;
    expect(nodes.filter((n) => n.border)).toHaveLength(1);
    // And again: now the road itself goes, on both sides.
    const b = l.wait((m) => m.type === 'result', true);
    l.send({ type: 'editUndo' });
    expect(((await b) as { ok: boolean }).ok).toBe(true);
    expect([await saved(f, ida), await saved(f, idb)]).toEqual([0, 0]);
    l.ws.terminate();
  }, 60000);

  it('undo after a roundabout or a blueprint takes that back, not the edit before it', async () => {
    const { f, l, w, c, ida } = await two();
    const at = (x: number, y: number) => ({ x: c.p0.x + x, y: c.p0.y + y }), st = (x0: number, y0: number, x1: number, y1: number) => road(straight(at(x0, y0), at(x1, y1)));
    const undo = async () => { const a = l.wait((m) => m.type === 'result', true); l.send({ type: 'editUndo' }); return await a as { ok: boolean; text: string }; };
    // Two streets crossing (four pieces), then a roundabout where they cross.
    expect((await l.edit(w.x, w.y, st(100, 100, 100, 300))).ok).toBe(true);
    expect((await l.edit(w.x, w.y, st(0, 200, 200, 200))).ok).toBe(true);
    expect(await saved(f, ida)).toBe(4);
    const ring = await l.edit(w.x, w.y, { t: 'roundabout', p: at(100, 200) });
    expect(ring.ok, ring.text).toBe(true);
    expect(await saved(f, ida)).toBeGreaterThan(4);
    expect((await undo()).ok).toBe(true);
    expect(await saved(f, ida)).toBe(4);
    // A blueprint beside them: a street and a park. One undo takes it all back, and leaves the streets.
    const plan = await l.edit(w.x, w.y, { t: 'blueprint', items: [st(0, 400, 200, 400), { t: 'place', kind: 'park', p: at(100, 430) }] });
    expect(plan.ok, plan.text).toBe(true);
    expect(await saved(f, ida)).toBe(5);
    expect((await undo()).ok).toBe(true);
    expect(await saved(f, ida)).toBe(4);
    const kinds = (await f.shards.get(ida)!.call<{ world: { kinds: Record<string, number> } }>('state', [])).world.kinds;
    expect(kinds.park ?? 0).toBe(0);
    l.ws.terminate();
  }, 60000);

  it('is built in neither cell if one says no', async () => {
    const { f, l, w, c, ida, idb } = await two();
    // Someone else's road on the far side, right along where this one would go: that side refuses it.
    const other = await player(f);
    expect((await other.edit(w.x, w.y, road(straight({ x: c.p3.x - 300, y: c.p3.y }, { x: c.p3.x, y: c.p3.y })))).ok).toBe(true);
    // (and a road of this player's on the near side, so that its cell is up and a piece there would show)
    expect((await l.edit(w.x, w.y, road(straight({ x: c.p0.x, y: c.p0.y + 300 }, { x: c.p0.x + 300, y: c.p0.y + 300 })))).ok).toBe(true);
    const before = [await saved(f, ida), await saved(f, idb)];
    const r = await l.edit(w.x, w.y, road(c));
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/someone else/);
    expect([await saved(f, ida), await saved(f, idb)]).toEqual(before);
    l.ws.terminate(); other.ws.terminate();
  }, 60000);
});
