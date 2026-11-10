/**
 * Does a browser end up with the server's world? A real front and city, two players sending a few hundred edits made at
 * random (roads, strokes, zoning, buildings, bulldozing, lanes, roundabouts, blueprints, undo) in one patch of the map, and a
 * browser's socket each that keeps what it is sent the way the game does. At the end what each holds is put beside the
 * server's own save: the roads piece for piece, in order, and every building it holds or should hold.
 *
 *   node --import tsx scripts/host-diff.mts [seed=1] [edits=300]
 *
 * Exits 1 and says what differs if anything does. (Not a test of the suite: a minute a run, and worth several seeds.)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { Energy } from '../server/energy';
import { startFront } from '../server/front';
import type { NetSnapshot } from '../src/net/network';
import type { Command } from '../src/online/commands';
import { applyNetDelta, netCheck } from '../src/online/interest';
import type { FromServer } from '../src/online/protocol';
import type { Building } from '../src/world/buildings';
import type { SaveData } from '../src/world/save';

const SEED = Number(process.argv[2] ?? 1), EDITS = Number(process.argv[3] ?? 300);
let seed = SEED * 7919 + 13;
const rnd = () => ((seed = Math.imul(seed ^ (seed >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296;
const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The patch they build in (open country west of downtown on the region map), and the view each browser keeps over it. */
const BOX = { x0: -3900, x1: -3000, y0: -200, y1: 700 }, VIEW = { x0: BOX.x0 - 600, x1: BOX.x1 + 600, y0: BOX.y0 - 600, y1: BOX.y1 + 600 };
const at = () => ({ x: BOX.x0 + rnd() * (BOX.x1 - BOX.x0), y: BOX.y0 + rnd() * (BOX.y1 - BOX.y0) });

class Browser {
  ws: WebSocket;
  buildings = new Map<number, string>();
  net: NetSnapshot = { nodes: [], segs: [] };
  routes = '';
  /** The ground as shaped, and what is planted: each stamp as text, in order. */
  stamps: Record<'terrain' | 'hills' | 'foliage', string[]> = { terrain: [], hills: [], foliage: [] };
  resyncs = 0;
  wantOrder = false;
  results: { ok: boolean; text: string }[] = [];
  private waiting: ((r: { ok: boolean; text: string }) => void) | null = null;
  constructor(port: number, token: string) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/`);
    this.ws.on('open', () => { this.send({ type: 'hello', token }); this.send({ type: 'view', ...VIEW }); });
    this.ws.on('message', (data, binary) => {
      if (binary) return;
      const m = JSON.parse(String(data)) as FromServer;
      if (m.type === 'result') { this.results.push(m); this.waiting?.(m); this.waiting = null; }
      if (m.type === 'terrain' || m.type === 'hills' || m.type === 'foliage') {
        if (m.all) this.stamps[m.type] = m.all.map((x) => JSON.stringify(x));
        for (const x of m.add ?? []) this.stamps[m.type].push(JSON.stringify(x));
      }
      if (m.type !== 'world') return;
      if (m.full) this.buildings.clear();
      if (m.net) { this.net = m.net; if (this.wantOrder) { this.wantOrder = false; console.log(`  server's last pieces:  ${m.net.segs.slice(-12).map((g) => g.id).join(',')} (${m.net.segs.length})`); } }
      else if (m.netDelta) {
        this.net = applyNetDelta(this.net, m.netDelta);
        if (m.netCheck !== undefined && netCheck(this.net) !== m.netCheck) {
          this.resyncs++;
          this.send({ type: 'resync' });
          console.log(`RESYNC after: ${recent.slice(-4).join(' | ')}
  deltas: ${m.netDelta.map((d) => `+${d.segs.map((g) => g.id).join(',')} -${d.segsGone.join(',')}`).join(' ; ')}
  browser's last pieces: ${this.net.segs.slice(-12).map((g) => g.id).join(',')} (${this.net.segs.length})`);
          this.wantOrder = true;
        }
      }
      for (const id of m.remove) this.buildings.delete(id);
      for (const b of m.add) this.buildings.set(b.id, JSON.stringify(b));
      this.routes = JSON.stringify(m.routes);
    });
  }
  send(m: object): void { this.ws.send(JSON.stringify(m)); }
  /** A command, and what came of it (or nothing after 5 s). */
  cmd(cmd: Command | { t: 'undo' }): Promise<{ ok: boolean; text: string } | null> {
    return new Promise((resolve) => {
      const t = setTimeout(() => { this.waiting = null; resolve(null); }, 5000);
      this.waiting = (r) => { clearTimeout(t); resolve(r); };
      this.send(cmd.t === 'undo' ? { type: 'undo' } : { type: 'cmd', cmd });
    });
  }
}

let browsers: Browser[] = [];
// ---------------------------------------------------------------- edits made at random
/** Where roads have been drawn, to aim later edits at. */
const drawn: { x: number; y: number }[] = [];
/** The last edits and what came of them, for saying what led to a resync. */
const recent: string[] = [];
const near = () => { const p = drawn.length && rnd() < 0.85 ? pick(drawn) : at(); return { x: p.x + (rnd() - 0.5) * 30, y: p.y + (rnd() - 0.5) * 30 }; };
function cubic(len = 60 + rnd() * 300) {
  const p0 = drawn.length && rnd() < 0.5 ? pick(drawn) : at(), a = rnd() * Math.PI * 2, bend = (rnd() - 0.5) * 0.8;
  const p3 = { x: p0.x + Math.cos(a) * len, y: p0.y + Math.sin(a) * len };
  const p1 = { x: p0.x + Math.cos(a + bend) * len / 3, y: p0.y + Math.sin(a + bend) * len / 3 }, p2 = { x: p3.x - Math.cos(a - bend) * len / 3, y: p3.y - Math.sin(a - bend) * len / 3 };
  for (const t of [0, 0.25, 0.5, 0.75, 1]) drawn.push({ x: p0.x + (p3.x - p0.x) * t, y: p0.y + (p3.y - p0.y) * t });
  return { p0, p1, p2, p3 };
}
function road(): Extract<Command, { t: 'road' }> {
  const type = pick(['street', 'street', 'street', 'avenue', 'stroad', 'highway'] as const), c = cubic();
  const then = rnd() < 0.25 ? Array.from({ length: 1 + Math.floor(rnd() * 3) }, (_, k) => {
    const a = rnd() * Math.PI * 2, len = rnd() < 0.15 ? 500 : 80 + rnd() * 250, from = k === 0 ? c.p3 : drawn[drawn.length - 1];
    const to = { x: from.x + Math.cos(a) * len, y: from.y + Math.sin(a) * len };
    drawn.push(to);
    return { p0: from, p1: { x: from.x + (to.x - from.x) / 3, y: from.y + (to.y - from.y) / 3 }, p2: { x: from.x + (to.x - from.x) * 2 / 3, y: from.y + (to.y - from.y) * 2 / 3 }, p3: to };
  }) : undefined;
  return { t: 'road', c, type, level: rnd() < 0.1 ? pick([-1, 1, 2]) : 0, bridge: 'auto', ...(then ? { then } : {}), ...(type === 'highway' && rnd() < 0.5 ? { ramps: pick(['ramps', 'bridge'] as const) } : {}), ...(rnd() < 0.1 ? { single: true } : {}) };
}
/** A junction of three roads or more in the patch, as the first browser has the roads (or anywhere near a road). */
function junction(): { x: number; y: number } {
  const net = browsers[0].net, n = new Map<number, number>();
  for (const s of net.segs) for (const k of [s.a, s.b]) n.set(k, (n.get(k) ?? 0) + 1);
  const at3 = net.nodes.filter((o) => (n.get(o.id) ?? 0) >= 3 && o.x > BOX.x0 && o.x < BOX.x1 && o.y > BOX.y0 && o.y < BOX.y1);
  return at3.length ? pick(at3) : near();
}
/** An end of a piece of highway in the patch: where one crosses a road it is cut, so most are crossings (or anywhere near a road). */
function onHighway(): { x: number; y: number } {
  const net = browsers[0].net, nodes = new Map(net.nodes.map((n) => [n.id, n]));
  const ends = net.segs.filter((g) => g.type === 'highway').flatMap((g) => [nodes.get(g.a)!, nodes.get(g.b)!]).filter((o) => o && o.x > BOX.x0 && o.x < BOX.x1 && o.y > BOX.y0 && o.y < BOX.y1);
  return ends.length ? pick(ends) : near();
}
/** The middle of a building in the patch, as the first browser has them (or anywhere near a road). */
function lot(): { x: number; y: number } {
  const all = [...browsers[0].buildings.values()].map((t) => JSON.parse(t) as Building).filter((b) => b.ox > BOX.x0 && b.ox < BOX.x1 && b.oy > BOX.y0 && b.oy < BOX.y1);
  if (!all.length) return near();
  const b = pick(all);
  return { x: b.ox + b.vx * b.d / 2, y: b.oy + b.vy * b.d / 2 };
}
function edit(): Command | { t: 'undo' } {
  const r = rnd();
  if (r < 0.26) return road();
  // (a highway right across the patch, over whatever is there, with ramps or none)
  if (r < 0.28) { const y = BOX.y0 + rnd() * (BOX.y1 - BOX.y0), x = BOX.x0 + rnd() * 500, c = { p0: { x, y }, p1: { x: x + 120, y: y + 10 }, p2: { x: x + 240, y: y + 20 }, p3: { x: x + 360, y: y + 30 } }; return { t: 'road', c, type: 'highway', level: pick([0, 1]), bridge: 'auto', ramps: pick(['ramps', 'bridge'] as const) }; }
  if (r < 0.46) return { t: 'zone', p: near(), zone: rnd() < 0.15 ? null : pick(['res-low', 'res-med', 'res-high', 'com-low', 'com-med', 'office', 'industrial'] as const) };
  if (r < 0.58) return { t: 'place', kind: pick(['park', 'house', 'shops', 'police', 'parking', 'school', 'warehouse'] as const), p: near(), seed: Math.floor(rnd() * 1000) };
  if (r < 0.70) return { t: 'bulldoze', p: rnd() < 0.4 ? lot() : near() };
  if (r < 0.75) return { t: 'subdivide', p: near() };
  if (r < 0.80) return { t: 'lanes', p: near(), d: pick([1, -1] as const) };
  if (r < 0.83) return { t: 'oneway', p: near() };
  if (r < 0.86) return { t: 'roundabout', p: junction(), lanes: pick([1, 2] as const) };
  if (r < 0.90) return { t: 'blueprint', items: [road(), { t: 'zone', p: near(), zone: 'res-low' }, { t: 'place', kind: 'park', p: near() }, ...(rnd() < 0.5 ? [road()] : [])].map((c) => (c.t === 'road' ? { ...c, then: undefined, ramps: undefined } : c)) as Command[] };
  if (r < 0.91) return { t: 'rename', p: lot(), name: `Place ${Math.floor(rnd() * 99)}` };
  if (r < 0.93) return { t: 'sculpt', mode: pick(['raise', 'lower', 'flatten', 'smooth', 'fill', 'dig'] as const), r: pick([24, 48]), pts: Array.from({ length: 1 + Math.floor(rnd() * 4) }, at), h: 3 };
  if (r < 0.94) return { t: 'plants', kind: pick(['woods', 'pines', 'bushes', 'clear'] as const), r: 32, pts: Array.from({ length: 1 + Math.floor(rnd() * 4) }, at) };
  if (r < 0.95) return { t: 'route', stops: Array.from({ length: 2 + Math.floor(rnd() * 3) }, near), ...(rnd() < 0.3 ? { metro: true } : {}) };
  if (r < 0.96) return { t: 'junction', p: onHighway(), style: pick(['bridge', 'diamond', 'roundabout', 'parclo', 'cloverleaf', 'flyovers'] as const) };
  if (r < 0.965) return { t: 'connect', picks: [onHighway(), near()], loops: rnd() < 0.5, scale: 1 };
  return { t: 'undo' };
}

// ---------------------------------------------------------------- the run
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'host-diff-'));
process.env.WORLD_MAP = 'region';
const front = await startFront({ port: 0, dataDir: dir, energy: new Energy(true), shutdownMs: 15000, awake: true });
delete process.env.WORLD_MAP;
const api = `http://127.0.0.1:${front.port}`;
const guest = async (k: number) => ((await (await fetch(`${api}/api/guest`, { method: 'POST', headers: { 'X-Forwarded-For': `10.9.0.${k}` }, body: '{}' })).json()) as { token: string }).token;
const shard = [...front.shards.values()][0];
while (shard.state !== 'ready') await sleep(100);
// (one a guest, one with an account: a signed-in player may change the map's own roads and a guest's work)
const signedUp = ((await (await fetch(`${api}/api/signup`, { method: 'POST', headers: { 'X-Forwarded-For': '10.9.0.9' }, body: JSON.stringify({ name: `Diff ${SEED}`, password: 'a long enough password' }) })).json()) as { token: string }).token;
browsers = [new Browser(front.port, await guest(1)), new Browser(front.port, signedUp)];
await sleep(2500);
const tally: Record<string, [ok: number, no: number]> = {};
let silent = 0;
for (let k = 0; k < EDITS; k++) {
  const e = edit(), b = pick(browsers), r = await b.cmd(e);
  const t = (tally[e.t] ??= [0, 0]);
  if (!r) silent++; else if (r.ok) t[0]++; else t[1]++;
  // (a bulldozed road, a roundabout and a blueprint are taken straight back half the time, sometimes after the other player's next edit)
  if (r?.ok && (e.t === 'bulldoze' || e.t === 'roundabout' || e.t === 'blueprint') && rnd() < 0.5) {
    if (rnd() < 0.3) await browsers[1 - browsers.indexOf(b)].cmd(edit());
    const u = await b.cmd({ t: 'undo' }), tu = (tally[`${e.t} undone`] ??= [0, 0]);
    if (!u) silent++; else if (u.ok) tu[0]++; else tu[1]++;
  }
  recent.push(`${e.t}${e.t === 'road' ? `(${e.type}${e.then ? ` +${e.then.length}` : ''}${e.ramps ? ` ${e.ramps}` : ''} lv${e.level})` : ''} ${r ? (r.ok ? 'ok' : `no: ${r.text.slice(0, 50)}`) : 'silent'}`);
  if (rnd() < 0.2) await sleep(150); // (so some edits share a rebuild, and some don't)
  // (the second browser's tab is in the background for the middle third: it is sent nothing, and brought up to date when it looks again)
  if (k === Math.floor(EDITS / 3)) browsers[1].send({ type: 'view', x0: NaN, x1: NaN, y0: NaN, y1: NaN });
  if (k === Math.floor(EDITS * 2 / 3)) browsers[1].send({ type: 'view', ...VIEW });
}

/** What a browser holds that the server doesn't, or holds otherwise; and what it should hold and doesn't. */
async function differences(b: Browser): Promise<string[]> {
  const save = (JSON.parse(await shard.call<string>('saveFile')) as { save: SaveData }).save, out: string[] = [];
  const segs = new Map(save.net.segs.map((s) => [s.id, JSON.stringify(s)])), nodes = new Map(save.net.nodes.map((n) => [n.id, JSON.stringify(n)]));
  if (b.net.segs.map((s) => s.id).join() !== save.net.segs.map((s) => s.id).join()) out.push(`road pieces or their order: the browser has ${b.net.segs.length}, the server ${save.net.segs.length}`);
  for (const s of b.net.segs) if (segs.get(s.id) !== JSON.stringify(s)) out.push(`road ${s.id}: ${segs.has(s.id) ? `differs\n   browser ${JSON.stringify(s)}\n   server  ${segs.get(s.id)}` : 'gone from the server'}`);
  for (const n of b.net.nodes) if (nodes.get(n.id) !== JSON.stringify(n)) out.push(`node ${n.id}: ${nodes.has(n.id) ? 'differs' : 'gone from the server'}`);
  if (b.net.nodes.length !== save.net.nodes.length) out.push(`nodes: the browser has ${b.net.nodes.length}, the server ${save.net.nodes.length}`);
  const there = new Map(save.buildings.map((x) => [x.id, x]));
  // (what the hour's books change on a home is sent apart from the building, once an hour)
  const plain = (x: Building) => { const { wealth: _w, desire: _d, harvest: _h, access: _a, ...rest } = x; return JSON.stringify(rest); };
  for (const [id, text] of b.buildings) {
    const s = there.get(id);
    if (!s) out.push(`building ${id} (${(JSON.parse(text) as Building).kind}): gone from the server`);
    else if (plain(s) !== plain(JSON.parse(text) as Building)) out.push(`building ${id} (${s.kind}): differs\n   browser ${plain(JSON.parse(text) as Building).slice(0, 400)}\n   server  ${plain(s).slice(0, 400)}`);
  }
  for (const s of save.buildings) if (s.ox > BOX.x0 && s.ox < BOX.x1 && s.oy > BOX.y0 && s.oy < BOX.y1 && !b.buildings.has(s.id)) out.push(`building ${s.id} (${s.kind}) at ${Math.round(s.ox)}, ${Math.round(s.oy)}: the browser doesn't have it`);
  if (b.routes !== JSON.stringify(save.routes)) out.push('the lines differ');
  for (const k of ['terrain', 'hills', 'foliage'] as const) {
    const there = (save.world[k] ?? []).map((x) => JSON.stringify(x));
    if (there.join() !== b.stamps[k].join()) out.push(`${k}: the browser has ${b.stamps[k].length} stamps, the server ${there.length}${there.length === b.stamps[k].length ? ' (not the same ones, or not in the same order)' : ''}`);
  }
  return out;
}

await sleep(5000);
let bad = 0;
for (const [k, b] of browsers.entries()) {
  // (the city grows meanwhile: only what is still wrong a few seconds on counts)
  const first = new Set(await differences(b));
  await sleep(4000);
  const still = (await differences(b)).filter((d) => first.has(d));
  console.log(`browser ${k + 1}: ${b.buildings.size} buildings, ${b.net.segs.length} road pieces, ${b.resyncs} resyncs, ${still.length} differences`);
  for (const d of still.slice(0, 12)) console.log(`  ${d}`);
  bad += still.length + b.resyncs;
}
console.log(`seed ${SEED}: ${EDITS} edits (${Object.entries(tally).map(([t, [ok, no]]) => `${t} ${ok}/${ok + no}`).join(', ')})${silent ? `, ${silent} unanswered` : ''}`);
for (const b of browsers) b.ws.terminate();
await front.shutdown();
process.exit(bad ? 1 : 0);
