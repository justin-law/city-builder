/**
 * The same question as host-diff.mts, asked the way the live game is played: on the plane, through the world line. A real front
 * with two fresh cells side by side, and a real PlaneConnection (src/online/planeConnection.ts) for each of two players, its
 * window lying across the border. A few hundred edits made at random go out as the game sends them (some across the border),
 * what comes back is kept the way src/online/session.ts keeps it, and half way through one cell's thread is killed, so the
 * browsers have to come back to it. At the end each browser's roads and buildings, cell by cell, are put beside that cell's save.
 *
 *   node --import tsx scripts/plane-diff.mts [seed=1] [edits=300] [kill=1]
 *
 * Exits 1 and says what differs if anything does.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Energy } from '../server/energy';
import { startFront } from '../server/front';
import { RoadNetwork } from '../src/net/network';
import type { Command } from '../src/online/commands';
import { applyNetDelta, segOrderCheck } from '../src/online/interest';
import { PlaneConnection, splitId } from '../src/online/planeConnection';
import { mapPoints } from '../src/online/windowEdit';
import type { FromServer } from '../src/online/protocol';
import type { Building } from '../src/world/buildings';
import { cell, cellId, PLANE, unmerc, windowAt } from '../src/world/plane';
import type { SaveData } from '../src/world/save';

const SEED = Number(process.argv[2] ?? 1), EDITS = Number(process.argv[3] ?? 300), KILL = process.argv[4] !== '0';
/** WANDER=1: for the middle half of the run the first browser looks 12 km east, so its window moves on, and comes back. */
const WANDER = process.env.WANDER === '1';
let seed = SEED * 7919 + 13;
const rnd = () => ((seed = Math.imul(seed ^ (seed >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296;
const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Two cells of a row, and a window across the border between them: (BX, BY) is a point of the border, in the window's metres.
const A = cell(9, 9), B = cell(9, 10), W = windowAt({ x: A.x + PLANE / 2, y: A.y });
const BX = (A.x + PLANE / 2 - W.x) * W.k, BY = (A.y - W.y) * W.k;
const BOX = { x0: BX - 500, x1: BX + 500, y0: BY - 400, y1: BY + 400 };
const at = () => ({ x: BOX.x0 + rnd() * (BOX.x1 - BOX.x0), y: BOX.y0 + rnd() * (BOX.y1 - BOX.y0) });

/** No coast in the data: every cell comes out as land (as tests/cells.test.ts has it). */
const terrain = {
  fetch: (async (input: RequestInfo | URL) => {
    if (/ne_10m/.test(String(input))) {
      const ring = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]];
      return new Response(JSON.stringify({ features: /lakes/.test(String(input)) ? [] : [{ geometry: { type: 'Polygon', coordinates: [ring] } }] }));
    }
    return new Response(JSON.stringify({ elements: [] }));
  }) as typeof fetch,
  sleep: async () => {},
};

/** A browser on the plane: the connection the game uses, and the world kept from what it says, as session.ts keeps it. */
class Browser {
  conn: PlaneConnection;
  buildings = new Map<number, Building>();
  net = new RoadNetwork();
  resyncs = 0;
  worlds = 0;
  /** How far this browser's window has moved on from where it started (what was x there is x + off.x now), and how far off the patch it is looking. */
  off = { x: 0, y: 0 };
  pan = 0;
  moves = 0;
  private waiting: ((r: { ok: boolean; text: string }) => void) | null = null;
  constructor(url: string, token: string) {
    this.conn = new PlaneConnection(url, token, unmerc({ x: A.x + PLANE / 2, y: A.y }), 9, {
      message: (m) => this.message(m), vehicles: () => {}, status: () => {},
    }, { busy: () => false, fleet: () => {}, moved: (_map, shift) => { this.moves++; if (shift) { this.off.x -= shift.x; this.off.y -= shift.y; } else console.log("a window jumped: the run cannot follow that"); }, water: () => {} });
  }
  look(): void { const o = this.off, p = this.pan; this.conn.send({ type: 'view', x0: BOX.x0 - 300 + o.x + p, x1: BOX.x1 + 300 + o.x + p, y0: BOX.y0 - 300 + o.y, y1: BOX.y1 + 300 + o.y }); }
  private message(m: FromServer): void {
    if (m.type === 'result') { this.waiting?.(m); this.waiting = null; }
    if (m.type !== 'world') return;
    this.worlds++;
    if (m.full) this.buildings.clear();
    if (m.net) { this.net = RoadNetwork.fromSnapshot(m.net); this.net.version = m.netVersion; }
    else if (m.netDelta?.some((d) => d.nodes.length || d.segs.length || d.nodesGone.length || d.segsGone.length)) {
      const base = this.net, n = m.netVersion !== base.version ? base : RoadNetwork.fromSnapshot(applyNetDelta(base.snapshot(), m.netDelta));
      if (n === base) base.applyEdits(m.netDelta, m.netVersion, m.slotted ? (k) => splitId(k).slot : undefined);
      if (m.netCheck !== undefined && segOrderCheck(n.segs.keys(), n.segs.size) !== m.netCheck) { this.resyncs++; this.conn.send({ type: 'resync' }); }
      n.version = m.netVersion;
      this.net = n;
    }
    for (const id of m.remove) this.buildings.delete(id);
    for (const b of m.add) this.buildings.set(b.id, b);
  }
  cmd(cmd: Command | { t: 'undo' }): Promise<{ ok: boolean; text: string } | null> {
    return new Promise((resolve) => {
      const t = setTimeout(() => { this.waiting = null; resolve(null); }, 8000);
      this.waiting = (r) => { clearTimeout(t); resolve(r); };
      // (the edits are made where the window started: moved to where it is now)
      this.conn.send(cmd.t === 'undo' ? { type: 'undo' } : { type: 'cmd', cmd: mapPoints(cmd, (q) => ({ x: q.x + this.off.x, y: q.y + this.off.y })) });
    });
  }
  /** The links the connection holds: each cell's slot, and what it holds of it (its own copy, which the window is made of). */
  links(): { id: string; slot: number; socket: boolean; resyncs?: number }[] {
    const links = (this.conn as unknown as { links: Map<string, { id: string; slot: number; conn: unknown; leftAt: number }> }).links;
    return [...links.values()].filter((l) => !l.leftAt).map((l) => ({ id: l.id, slot: l.slot, socket: !!l.conn }));
  }
}

// ---------------------------------------------------------------- edits made at random
const drawn: { x: number; y: number }[] = [];
const near = () => { const p = drawn.length && rnd() < 0.85 ? pick(drawn) : at(); return { x: p.x + (rnd() - 0.5) * 30, y: p.y + (rnd() - 0.5) * 30 }; };
function road(): Extract<Command, { t: 'road' }> {
  const p0 = drawn.length && rnd() < 0.5 ? pick(drawn) : at(), a = rnd() < 0.5 ? (rnd() - 0.5) * 0.6 + (rnd() < 0.5 ? 0 : Math.PI) : rnd() * Math.PI * 2, len = 60 + rnd() * 300;
  const p3 = { x: p0.x + Math.cos(a) * len, y: p0.y + Math.sin(a) * len }, mid = (t: number) => ({ x: p0.x + (p3.x - p0.x) * t, y: p0.y + (p3.y - p0.y) * t });
  for (const t of [0, 0.25, 0.5, 0.75, 1]) drawn.push(mid(t));
  const then = rnd() < 0.2 ? [(() => { const b2 = rnd() * Math.PI * 2, l2 = rnd() < 0.2 ? 500 : 80 + rnd() * 250, to = { x: p3.x + Math.cos(b2) * l2, y: p3.y + Math.sin(b2) * l2 }; drawn.push(to); return { p0: p3, p1: { x: p3.x + (to.x - p3.x) / 3, y: p3.y + (to.y - p3.y) / 3 }, p2: { x: p3.x + (to.x - p3.x) * 2 / 3, y: p3.y + (to.y - p3.y) * 2 / 3 }, p3: to }; })()] : undefined;
  return { t: 'road', c: { p0, p1: mid(1 / 3), p2: mid(2 / 3), p3 }, type: pick(['street', 'street', 'street', 'avenue', 'stroad', 'highway'] as const), level: 0, bridge: 'auto', ...(then ? { then } : {}) };
}
function lot(b: Browser): { x: number; y: number } {
  const all = [...b.buildings.values()];
  if (!all.length) return near();
  const x = pick(all);
  return { x: x.ox + x.vx * x.d / 2 - b.off.x, y: x.oy + x.vy * x.d / 2 - b.off.y };
}
function edit(b: Browser): Command | { t: 'undo' } {
  const r = rnd();
  if (r < 0.32) return road();
  if (r < 0.50) return { t: 'zone', p: near(), zone: rnd() < 0.15 ? null : pick(['res-low', 'res-med', 'com-low', 'office', 'industrial'] as const) };
  if (r < 0.62) return { t: 'place', kind: pick(['park', 'house', 'shops', 'police', 'parking'] as const), p: near(), seed: Math.floor(rnd() * 1000) };
  if (r < 0.74) return { t: 'bulldoze', p: rnd() < 0.4 ? lot(b) : near() };
  if (r < 0.79) return { t: 'subdivide', p: near() };
  if (r < 0.84) return { t: 'lanes', p: near(), d: pick([1, -1] as const) };
  if (r < 0.865) return { t: 'oneway', p: near() };
  if (r < 0.895) return { t: 'rename', p: lot(b), name: `Place ${Math.floor(rnd() * 99)}` };
  if (r < 0.905) { // (a roundabout where three roads or more meet, as this browser has them)
    const at3 = [...b.net.nodes.values()].filter((n) => b.net.segsAt(n.id).length >= 3);
    const n = at3.length ? pick(at3) : null;
    return { t: 'roundabout', p: n ? { x: n.x - b.off.x, y: n.y - b.off.y } : near(), lanes: pick([1, 2] as const) };
  }
  if (r < 0.915) return { t: 'blueprint', items: [{ ...road(), then: undefined }, { t: 'zone', p: near(), zone: 'res-low' }, { t: 'place', kind: 'park', p: near() }] };
  if (r < 0.93) return { t: 'sculpt', mode: pick(['raise', 'lower', 'flatten'] as const), r: 24, pts: Array.from({ length: 1 + Math.floor(rnd() * 4) }, at), h: 3 };
  return { t: 'undo' };
}

// ---------------------------------------------------------------- the run
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plane-diff-'));
process.env.WORLD_MAP = 'region';
const front = await startFront({ port: 0, dataDir: dir, energy: new Energy(true), shutdownMs: 15000, idleMs: 3_600_000, terrain });
delete process.env.WORLD_MAP;
const api = `http://127.0.0.1:${front.port}`, url = `ws://127.0.0.1:${front.port}`;
const token = async (k: number, signUp = false) => ((await (await fetch(`${api}/api/${signUp ? 'signup' : 'guest'}`, { method: 'POST', headers: { 'X-Forwarded-For': `10.8.0.${k}` }, body: signUp ? JSON.stringify({ name: `Plane ${SEED}`, password: 'a long enough password' }) : '{}' })).json()) as { token: string }).token;
const browsers = [new Browser(url, await token(1)), new Browser(url, await token(2, true))];
await sleep(1500);
for (const b of browsers) b.look();
const looking = setInterval(() => { for (const b of browsers) b.look(); }, 400);
await sleep(2500);

const tally: Record<string, [ok: number, no: number]> = {};
let wentAt = 0;
let silent = 0;
for (let k = 0; k < EDITS; k++) {
  const b = pick(browsers), e = edit(b), r = await b.cmd(e);
  const t = (tally[e.t] ??= [0, 0]);
  if (!r) silent++; else if (r.ok) t[0]++; else t[1]++;
  // (a bulldozed road, a roundabout and a blueprint are taken straight back half the time, sometimes after the other player's next edit)
  if (r?.ok && (e.t === 'bulldoze' || e.t === 'roundabout' || e.t === 'blueprint') && rnd() < 0.5) {
    const other = browsers[1 - browsers.indexOf(b)];
    if (rnd() < 0.3) await other.cmd(edit(other));
    const u = await b.cmd({ t: 'undo' }), tu = (tally[`${e.t} undone`] ??= [0, 0]);
    if (!u) silent++; else if (u.ok) tu[0]++; else tu[1]++;
  }
  if (rnd() < 0.2) await sleep(150);
  if (WANDER && k === Math.floor(EDITS / 4)) { browsers[0].pan = 12000; await sleep(3000); console.log(`edit ${k}: the first browser looks 12 km east (its window has moved ${browsers[0].moves} times)`); }
  if (WANDER && k === Math.floor(EDITS * 3 / 4)) { await sleep(Math.max(0, 33_000 - (Date.now() - wentAt))); browsers[0].pan = 0; await sleep(4000); console.log(`edit ${k}: and back (${browsers[0].moves} times)`); }
  if (WANDER && k === Math.floor(EDITS / 4)) wentAt = Date.now();
  if (KILL && k === Math.floor(EDITS / 2)) {
    // One cell's thread dies (as when it runs out of memory): its players are hung up on, it starts again from its last save,
    // and the browsers come back to it by themselves.
    const s = front.shards.get(cellId(B));
    if (s && s.state === 'ready') {
      console.log(`edit ${k}: ending ${s.id}'s thread`);
      await (s as unknown as { worker: { terminate(): Promise<number> } }).worker.terminate();
      await sleep(9000);
    }
  }
}
await sleep(6000);

/** What a browser holds of each cell that the cell doesn't, or holds otherwise; and what it should hold and doesn't. */
async function differences(b: Browser): Promise<string[]> {
  const out: string[] = [];
  for (const l of b.links()) {
    const s = front.shards.get(l.id);
    if (!s) { if ([...b.buildings.keys()].some((id) => splitId(id).slot === l.slot)) out.push(`${l.id}: buildings of a cell with no world`); continue; }
    if (!l.socket) { out.push(`${l.id}: the cell has a world, and the browser no socket to it`); continue; }
    const save = (JSON.parse(await s.call<string>('saveFile')) as { save: SaveData }).save;
    const mine = [...b.net.segs.values()].filter((g) => splitId(g.id).slot === l.slot), theirs = new Map(save.net.segs.map((g) => [g.id, g]));
    if (mine.map((g) => splitId(g.id).id).join() !== save.net.segs.map((g) => g.id).join()) out.push(`${l.id}: road pieces or their order: the browser has ${mine.length} (${mine.map((g) => splitId(g.id).id).slice(-8).join()}), the cell ${save.net.segs.length} (${save.net.segs.map((g) => g.id).slice(-8).join()})`);
    for (const g of mine) {
      const t = theirs.get(splitId(g.id).id);
      if (t && (t.type !== g.type || t.lanes !== g.lanes || JSON.stringify(t.zones ?? null) !== JSON.stringify(g.zones ?? null) || (t.oneWay ?? 0) !== (g.oneWay ?? 0) || t.owner !== g.owner)) out.push(`${l.id}: road ${t.id} differs: the browser's ${g.type} ${g.lanes} ${JSON.stringify(g.zones)} ${g.oneWay}, the cell's ${t.type} ${t.lanes} ${JSON.stringify(t.zones)} ${t.oneWay}`);
    }
    const there = new Map(save.buildings.map((x) => [x.id, x]));
    const held = new Map([...b.buildings].filter(([id]) => splitId(id).slot === l.slot).map(([id, x]) => [splitId(id).id, x]));
    for (const [id, x] of held) {
      const t = there.get(id); // (a lot comes packed, its sizes to the centimetre: savePack.ts)
      if (!t) out.push(`${l.id}: building ${id} (${x.kind}): gone from the cell`);
      else if (t.kind !== x.kind || Math.abs(t.w - x.w) > 0.02 || Math.abs(t.d - x.d) > 0.02 || t.name !== x.name || t.owner !== x.owner || t.households !== x.households) out.push(`${l.id}: building ${id} (${t.kind}) differs: the browser's ${x.w}x${x.d} ${x.name} ${x.owner}, the cell's ${t.w}x${t.d} ${t.name} ${t.owner}`);
    }
    for (const t of save.buildings) if (!held.has(t.id)) out.push(`${l.id}: building ${t.id} (${t.kind}): the browser doesn't have it`);
  }
  // (and nothing of a cell it has no link to any more)
  const slots = new Set(b.links().map((l) => l.slot));
  const lost = [...b.buildings.keys()].filter((id) => !slots.has(splitId(id).slot)), lostRoads = [...b.net.segs.keys()].filter((id) => !slots.has(splitId(id).slot));
  if (lost.length || lostRoads.length) out.push(`${lost.length} buildings and ${lostRoads.length} road pieces of cells the window no longer has (slots ${[...new Set([...lost, ...lostRoads].map((id) => splitId(id).slot))].join()}; it has ${[...slots].join()})`);
  return out;
}

let bad = 0;
for (const [k, b] of browsers.entries()) {
  const first = new Set(await differences(b));
  await sleep(4000);
  const still = (await differences(b)).filter((d) => first.has(d));
  console.log(`  by cell: ${b.links().map((l) => `${l.id} slot ${l.slot}: ${[...b.buildings.keys()].filter((id) => splitId(id).slot === l.slot).length} buildings`).join(', ')}`);
  console.log(`browser ${k + 1}: ${b.buildings.size} buildings, ${b.net.segs.size} road pieces, ${b.worlds} world messages, ${b.resyncs} resyncs, ${still.length} differences`);
  for (const d of still.slice(0, 12)) console.log(`  ${d}`);
  bad += still.length + b.resyncs;
}
console.log(`seed ${SEED}: ${EDITS} edits (${Object.entries(tally).map(([t, [ok, no]]) => `${t} ${ok}/${ok + no}`).join(', ')})${silent ? `, ${silent} unanswered` : ''}`);
clearInterval(looking);
for (const b of browsers) b.conn.close();
await front.shutdown();
process.exit(bad ? 1 : 0);
