import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { Energy } from '../server/energy';
import { startFront, type Front } from '../server/front';
import type { CellInfo, FromServer, ToServer } from '../src/online/protocol';
import { routeEdit } from '../src/online/windowEdit';
import { joinRuns, spanRuns, insertStop } from '../src/online/lineSpan';
import { straight, type V2 } from '../src/net/geometry';
import { cell, cellId, cellToPlane, PLANE, windowAt, windowToPlane } from '../src/world/plane';
import type { BusRoute } from '../src/world/world';

/**
 * Transit lines across cell borders (src/online/lineSpan.ts): one line to the player, a piece in each cell it goes through, all
 * under one key, with a stop on each side where it crosses.
 */

/** No coast in the data: every cell comes out as land. */
const net = () => ({
  fetch: (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (/ne_10m/.test(url)) {
      const ring = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]];
      return new Response(JSON.stringify({ features: /lakes/.test(url) ? [] : [{ geometry: { type: 'Polygon', coordinates: [ring] } }] }));
    }
    return new Response(JSON.stringify({ elements: [] }));
  }) as typeof fetch,
  sleep: async () => {},
});

const dirs: string[] = [], fronts: Front[] = [];
afterEach(async () => {
  for (const f of fronts.splice(0)) await f.shutdown();
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

async function front(dir?: string) {
  const d = dir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'transit-cells-'));
  if (!dir) dirs.push(d);
  process.env.WORLD_MAP = 'region';
  const f = await startFront({ port: 0, dataDir: d, energy: new Energy(true), shutdownMs: 15000, idleMs: 60_000, terrain: net() });
  delete process.env.WORLD_MAP;
  fronts.push(f);
  return { f, d };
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
  async edit(wx: number, wy: number, cmd: Extract<ToServer, { type: 'edit' }>['cmd']): Promise<{ ok: boolean; text: string }> {
    const answer = this.wait((m) => m.type === 'result', true);
    this.send({ type: 'edit', wx, wy, cmd });
    return await answer as { ok: boolean; text: string };
  }
}
async function player(f: Front): Promise<{ l: Line; token: string }> {
  const g = (await (await fetch(`http://127.0.0.1:${f.port}/api/guest`, { method: 'POST', body: '{}' })).json()) as { token: string };
  const l = new Line(f.port, g.token);
  await l.wait((m) => m.type === 'welcome');
  return { l, token: g.token };
}
/** A window across the border between two cells of a row; `bx, by`: a point of that border, in window metres. */
function acrossBorder(row: number, col: number) {
  const a = cell(row, col), b = cell(row, col + 1), w = windowAt({ x: a.x + PLANE / 2, y: a.y }), bx = (a.x + PLANE / 2 - w.x) * w.k, by = (a.y - w.y) * w.k;
  return { a, b, w, bx, by };
}
const road = (p: V2, q: V2) => ({ t: 'road' as const, c: straight(p, q), type: 'street' as const, level: 0, bridge: 'auto' as const });
/** A cell's lines, as saved. */
async function routesOf(f: Front, d: string, id: string): Promise<BusRoute[]> {
  await f.shards.get(id)!.call('act', { act: 'save' });
  return (JSON.parse(fs.readFileSync(path.join(d, 'shards', id, 'region.json'), 'utf8')) as { save: { routes: BusRoute[] } }).save.routes;
}
/** A browser's socket to one cell, looking at the middle of the border: the lines its traffic runs (from the rides it is sent). */
function cellSocket(port: number, token: string, shard: string, x: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/?shard=${shard}`), s = { ws, lines: new Set<number>() };
  ws.on('open', () => { ws.send(JSON.stringify({ type: 'hello', token })); ws.send(JSON.stringify({ type: 'view', x0: x - 1500, x1: x + 1500, y0: -1500, y1: 1500 })); });
  ws.on('error', () => {});
  ws.on('message', (data, binary) => {
    if (binary) return;
    const m = JSON.parse(String(data)) as FromServer;
    if (m.type === 'rides') for (let k = 0; k < m.rides.length; k += 3) s.lines.add(m.rides[k]);
  });
  return s;
}
const until = async (ok: () => boolean, ms = 15000) => { for (let t = 0; t < ms && !ok(); t += 50) await new Promise((r) => setTimeout(r, 50)); return ok(); };

describe('a line cut up by cell', () => {
  it('cuts a Line across a border into two runs that meet at one point of the plane', () => {
    const { a, b, w, bx, by } = acrossBorder(0, 0), stops = [{ x: bx - 400, y: by }, { x: bx + 400, y: by }].map((p) => windowToPlane(w, p));
    const runs = spanRuns(stops, true);
    expect(runs.map((r) => cellId(r.cell))).toEqual([cellId(a), cellId(b)]);
    const end = runs[0].pts[runs[0].pts.length - 1], start = runs[1].pts[0];
    expect(end.edge).toBe('x');
    expect(Math.hypot(end.p.x - start.p.x, end.p.y - start.p.y)).toBeLessThan(1e-6);
    expect(end.p.x).toBeCloseTo(a.x + PLANE / 2, 3);
  });

  it('makes a loop across a border two runs, the last joined to the first', () => {
    const { w, bx, by } = acrossBorder(0, 0);
    const stops = [{ x: bx - 400, y: by - 200 }, { x: bx + 400, y: by - 200 }, { x: bx + 400, y: by + 200 }, { x: bx - 400, y: by + 200 }].map((p) => windowToPlane(w, p));
    const runs = spanRuns(stops, false);
    expect(runs).toHaveLength(2);
    // (the first stop's run: in from the border, its two stops, out to the border)
    expect(runs[0].pts.map((q) => !!q.edge)).toEqual([true, false, false, true]);
    expect(runs[1].pts.map((q) => !!q.edge)).toEqual([true, false, false, true]);
    const joined = joinRuns(runs.map((r) => r.pts.map((q) => q.p)), true);
    expect(joined).toHaveLength(6);
  });

  it('puts a new stop where it adds least to the trip, or beyond an end of a Line', () => {
    const line = [{ x: 0, y: 0 }, { x: 1000, y: 0 }];
    expect(insertStop(line, { x: 500, y: 10 }, true)).toEqual([{ x: 0, y: 0 }, { x: 500, y: 10 }, { x: 1000, y: 0 }]);
    expect(insertStop(line, { x: 1500, y: 0 }, true)).toEqual([...line, { x: 1500, y: 0 }]);
  });

  it('sends each cell its runs under one key, the first stop\'s cell first, and nothing a browser made up', () => {
    const { a, b, w, bx, by } = acrossBorder(0, 0);
    const r = routeEdit({ t: 'route', stops: [{ x: bx + 400, y: by }, { x: bx - 400, y: by }], shuttle: true, runs: [{ stops: [], edges: [], part: 9 }], drop: { key: 'aaaaaaaa' } }, w, null);
    if ('error' in r) throw new Error(r.error);
    expect(r.atomic).toBe(true);
    expect(r.edits.map((e) => cellId(e.cell))).toEqual([cellId(b), cellId(a)]);
    const cmds = r.edits.map((e) => e.cmd as Extract<typeof e.cmd, { t: 'route' }>);
    expect(cmds[0].span!.key).toBe(cmds[1].span!.key);
    expect(cmds.every((c) => c.runs!.length === 1 && !c.drop && c.span!.parts === 2 && c.span!.stops.length === 2)).toBe(true);
    expect(cmds[0].runs![0].edges).toEqual([null, 'x']);
    expect(cmds[0].runs![0].stops[1].x).toBeCloseTo(-b.half, 2);
    expect(cmds[1].runs![0].stops[0].x).toBeCloseTo(a.half, 2);
  });

  it('leaves a line in one cell as it was', () => {
    const { w, bx, by } = acrossBorder(0, 0), r = routeEdit({ t: 'route', stops: [{ x: bx - 900, y: by }, { x: bx - 400, y: by }] }, w, null);
    if ('error' in r) throw new Error(r.error);
    expect(r.edits).toHaveLength(1);
    expect(r.atomic).toBe(false);
    expect((r.edits[0].cmd as { runs?: unknown }).runs).toBeUndefined();
  });

  it('discontinues a line across a border in every cell it was in, and changes a line of one cell there only', () => {
    const { a, b, w, bx, by } = acrossBorder(0, 0), was = [{ x: bx - 400, y: by }, { x: bx + 400, y: by }];
    const gone = routeEdit({ t: 'route', stops: [], relink: 'abcdefgh1', was, wasShuttle: true }, w, null);
    if ('error' in gone) throw new Error(gone.error);
    expect(gone.edits.map((e) => cellId(e.cell)).sort()).toEqual([cellId(a), cellId(b)].sort());
    expect(gone.edits.every((e) => (e.cmd as { drop?: { key?: string } }).drop?.key === 'abcdefgh1')).toBe(true);
    // A line of one cell given a stop over the border: it goes there as two pieces, and the old one goes from its own cell only.
    const grown = routeEdit({ t: 'route', stops: [{ x: bx - 900, y: by }, { x: bx - 400, y: by }, { x: bx + 400, y: by }], shuttle: true, relink: `${cellId(a)}#3`, was: [{ x: bx - 900, y: by }, { x: bx - 400, y: by }] }, w, null);
    if ('error' in grown) throw new Error(grown.error);
    const drops = grown.edits.map((e) => (e.cmd as { drop?: { id?: number } }).drop);
    expect(drops).toEqual([{ id: 3 }, undefined]);
  });
});

describe('a line across a border, in the shared world', () => {
  async function setUp() {
    const { f, d } = await front(), { l, token } = await player(f), g = acrossBorder(9, 9), ida = cellId(g.a), idb = cellId(g.b);
    l.send({ type: 'cells', ids: [ida, idb] });
    await l.cell(ida, 'surveyed');
    await l.cell(idb, 'surveyed');
    // A street from one cell into the next.
    const { bx, by, w } = g;
    expect(await l.edit(w.x, w.y, road({ x: bx - 400, y: by }, { x: bx + 400, y: by }))).toMatchObject({ ok: true });
    return { f, d, l, token, ...g, ida, idb };
  }
  /** A line's pieces in each of the two cells. */
  const pieces = async (f: Front, d: string, ida: string, idb: string) => [await routesOf(f, d, ida), await routesOf(f, d, idb)];

  it('opens as a piece on each side, buses running on both, and changes and goes as one line', async () => {
    const { f, d, l, token, w, bx, by, a, b, ida, idb } = await setUp();
    const stops = [{ x: bx - 300, y: by }, { x: bx + 300, y: by }];
    const opened = await l.edit(w.x, w.y, { t: 'route', stops, shuttle: true });
    expect(opened.ok).toBe(true);
    expect(opened.text).toMatch(/carries on across the border/);
    let [ra, rb] = await pieces(f, d, ida, idb);
    expect(ra).toHaveLength(1);
    expect(rb).toHaveLength(1);
    const key = ra[0].span!.key;
    expect(rb[0].span!.key).toBe(key);
    expect([ra[0].span!.part, rb[0].span!.part]).toEqual([0, 1]);
    // One name and colour; each piece from its own stop to the border, where the two meet.
    expect(rb[0].name).toBe(ra[0].name);
    expect(rb[0].color).toBe(ra[0].color);
    expect(ra[0].shuttle && rb[0].shuttle).toBe(true);
    const meetA = cellToPlane(a, ra[0].stops[1]), meetB = cellToPlane(b, rb[0].stops[0]);
    expect(Math.hypot(meetA.x - meetB.x, meetA.y - meetB.y)).toBeLessThan(0.01);
    expect(ra[0].buses).toBeGreaterThanOrEqual(1);
    expect(rb[0].buses).toBeGreaterThanOrEqual(1);

    // Each side's traffic runs its piece.
    const sa = cellSocket(f.port, token, ida, ra[0].stops[1].x), sb = cellSocket(f.port, token, idb, rb[0].stops[0].x);
    expect(await until(() => sa.lines.has(ra[0].id) && sb.lines.has(rb[0].id))).toBe(true);
    sa.ws.terminate();
    sb.ws.terminate();

    // A stop more, on the far side: the line is put together again, with the same name.
    const more = [...stops, { x: bx + 380, y: by }];
    const grown = await l.edit(w.x, w.y, { t: 'route', stops: more, shuttle: true, relink: key, was: stops, wasShuttle: true, label: { name: ra[0].name, color: ra[0].color } });
    expect(grown.ok).toBe(true);
    [ra, rb] = await pieces(f, d, ida, idb);
    expect(ra).toHaveLength(1);
    expect(rb).toHaveLength(1);
    expect(rb[0].stops).toHaveLength(3);
    expect(rb[0].span!.stops).toHaveLength(3);
    expect(rb[0].name).toBe(ra[0].name);

    // Discontinued: gone from both sides; undone: back on both.
    const gone = await l.edit(w.x, w.y, { t: 'route', stops: [], relink: key, was: more, wasShuttle: true });
    expect(gone.ok).toBe(true);
    [ra, rb] = await pieces(f, d, ida, idb);
    expect(ra.length + rb.length).toBe(0);
    const undone = l.wait((m) => m.type === 'result', true);
    l.send({ type: 'editUndo' });
    expect(((await undone) as { ok: boolean }).ok).toBe(true);
    [ra, rb] = await pieces(f, d, ida, idb);
    expect([ra.length, rb.length]).toEqual([1, 1]);
    l.ws.terminate();

    // Saved and loaded again: still one line in two pieces.
    for (const x of fronts.splice(0)) await x.shutdown();
    const again = await front(d), { l: l2 } = await player(again.f);
    l2.send({ type: 'cells', ids: [ida, idb] });
    await l2.cell(ida, 'built');
    await l2.cell(idb, 'built');
    // (a cell asleep wakes for an edit: a road on each side, nowhere near the line)
    expect((await l2.edit(w.x, w.y, road({ x: bx - 3000, y: by + 2000 }, { x: bx - 2700, y: by + 2000 }))).ok).toBe(true);
    expect((await l2.edit(w.x, w.y, road({ x: bx + 2700, y: by + 2000 }, { x: bx + 3000, y: by + 2000 }))).ok).toBe(true);
    [ra, rb] = await pieces(again.f, d, ida, idb);
    expect(ra.map((r) => r.span?.key)).toEqual([key]);
    expect(rb.map((r) => r.span?.key)).toEqual([key]);
    l2.ws.terminate();
    dirs.push(d);
  }, 120000);

  it('turns a line of one cell into one across the border when a stop is added over it', async () => {
    const { f, d, l, w, bx, by, ida, idb } = await setUp();
    const stops = [{ x: bx - 350, y: by }, { x: bx - 150, y: by }];
    expect((await l.edit(w.x, w.y, { t: 'route', stops, shuttle: true })).ok).toBe(true);
    let [ra, rb] = await pieces(f, d, ida, idb);
    expect(ra).toHaveLength(1);
    expect(ra[0].span).toBeUndefined();
    const r = await l.edit(w.x, w.y, { t: 'route', stops: [...stops, { x: bx + 300, y: by }], shuttle: true, relink: `${ida}#${ra[0].id}`, was: stops, label: { name: ra[0].name, color: ra[0].color } });
    expect(r.ok).toBe(true);
    const name = ra[0].name;
    [ra, rb] = await pieces(f, d, ida, idb);
    expect(ra).toHaveLength(1);
    expect(rb).toHaveLength(1);
    expect(ra[0].span?.key).toBeTruthy();
    expect(rb[0].span?.key).toBe(ra[0].span?.key);
    expect([ra[0].name, rb[0].name]).toEqual([name, name]);
    l.ws.terminate();
  }, 60000);

  it('says so where no street goes across, and opens nothing', async () => {
    const { f, d, l, w, bx, by, ida, idb } = await setUp();
    // Streets either side, 5 km from the one across.
    expect(await l.edit(w.x, w.y, road({ x: bx - 400, y: by + 5000 }, { x: bx - 100, y: by + 5000 }))).toMatchObject({ ok: true });
    expect((await l.edit(w.x, w.y, road({ x: bx + 100, y: by + 5000 }, { x: bx + 400, y: by + 5000 }))).ok).toBe(true);
    const r = await l.edit(w.x, w.y, { t: 'route', stops: [{ x: bx - 300, y: by + 5000 }, { x: bx + 300, y: by + 5000 }], shuttle: true });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/No street goes across the border/);
    const [ra, rb] = await pieces(f, d, ida, idb);
    expect(ra.length + rb.length).toBe(0);
    l.ws.terminate();
  }, 60000);
});
