/**
 * Memory soak: a real front (in this process) with three empty cities, each in its own thread, and bots that keep
 * joining, building (streets, zoning, a highway across them), taking edits back, bulldozing, and leaving again, in
 * one city after another, some as the same guest each time and some as a new one. Once a minute it forces a full
 * collection in the front and in every city and writes down the heap and the process's RSS; at the end of the
 * warm-up and at the end of the run it takes a heap snapshot of each city (and of the front), to diff by constructor
 * (scripts/heap-diff.mts).
 *
 *   node --expose-gc --import tsx scripts/soak.mts [minutes=30] [bots=12] [out=soak-out]
 *
 * --expose-gc is a V8 flag for the whole process, so the cities' threads have gc() too, and their heap figures are after a collection.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';
import type { Worker } from 'node:worker_threads';
import WebSocket from 'ws';
import { Energy } from '../server/energy';
import { startFront } from '../server/front';
import { Registry, savePath, type ShardEntry } from '../server/registry';
import type { FromServer } from '../src/online/protocol';
import { nearestCell } from '../src/world/grid';
import type { MapRecord } from '../src/world/maps';
import type { OutlinesData } from '../src/world/outlines';

const MINUTES = Number(process.argv[2] ?? 30), BOTS = Number(process.argv[3] ?? 12), OUT = path.resolve(process.argv[4] ?? 'soak-out');
const WARMUP_MS = Math.min(5, MINUTES / 5) * 60_000;
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const gc = (globalThis as { gc?: () => void }).gc;
if (!gc) console.warn('Run with --expose-gc: the heap figures are not after a collection otherwise.');

const map = (id: string, lat: number, lon: number): MapRecord => ({ id, name: id.toUpperCase(), origin: (({ lat: la, lon: lo }) => ({ lat: la, lon: lo }))(nearestCell({ lat, lon })), onGlobe: true, scale: 1, half: 25000, downtown: { x: 0, y: 0 }, rings: { core: 300, inner: 800 }, water: `${id}-water`, shared: 'none', sea: 'none' });
const land = (m: MapRecord): OutlinesData => {
  const d = 0.4;
  return { land: [[[m.origin.lon - d, m.origin.lat - d], [m.origin.lon + d, m.origin.lat - d], [m.origin.lon + d, m.origin.lat + d], [m.origin.lon - d, m.origin.lat + d]]], lakes: [] };
};
const CITIES = [map('aville', 10, 10), map('bburg', -20, 40), map('cton', 30, -60)];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soak-'));
const reg = new Registry(dir);
for (const m of CITIES) {
  const e: ShardEntry = { id: m.id, name: m.name, map: m, save: savePath(m.id), terrain: `shards/${m.id}/terrain.json` };
  fs.mkdirSync(path.join(dir, 'shards', m.id), { recursive: true });
  fs.writeFileSync(path.join(dir, e.terrain!), JSON.stringify({ map: m, outlines: land(m), sea: false }));
  reg.add(e);
}

const front = await startFront({ port: 0, dataDir: dir, energy: new Energy(true), shutdownMs: 30000, awake: true, idleMs: 3_600_000 });
const API = `http://127.0.0.1:${front.port}`;
for (const s of front.shards.values()) while (s.state !== 'ready') await sleep(100);
const workerOf = (id: string) => (front.shards.get(id) as unknown as { worker: Worker }).worker;

let ipN = 0;
async function guest(): Promise<string> {
  for (;;) {
    ipN++;
    const r = (await (await fetch(`${API}/api/guest`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.${(ipN >> 16) & 255}.${(ipN >> 8) & 255}.${ipN & 255}` }, body: '{}' })).json()) as { ok: boolean; token?: string };
    if (r.ok && r.token) return r.token;
    await sleep(1000);
  }
}

const stats = { joins: 0, edits: 0, ok: 0, undos: 0, bulldozes: 0, fresh: 0 };
/** One visit: join a city, build round (x, y), take some of it back, look about, leave. */
async function visit(token: string, city: string, x: number, y: number, r: () => number, build: boolean): Promise<void> {
  const ws = new WebSocket(`ws://127.0.0.1:${front.port}/?shard=${city}`);
  const waits: ((m: FromServer) => boolean)[] = [];
  ws.on('message', (data, binary) => {
    if (binary) return;
    const m = JSON.parse(String(data)) as FromServer;
    for (const w of [...waits]) if (w(m)) waits.splice(waits.indexOf(w), 1);
  });
  ws.on('error', () => {});
  const next = (type: string, ms = 20000) => new Promise<FromServer | null>((res) => {
    const t = setTimeout(() => { waits.splice(waits.indexOf(w), 1); res(null); }, ms);
    const w = (m: FromServer) => { if (m.type !== type) return false; clearTimeout(t); res(m); return true; };
    waits.push(w);
  });
  const opened = await new Promise<boolean>((res) => { ws.on('open', () => res(true)); ws.on('close', () => res(false)); });
  if (!opened) return;
  const welcome = next('welcome');
  ws.send(JSON.stringify({ type: 'hello', token }));
  if (!(await welcome)) { ws.terminate(); return; }
  stats.joins++;
  const view = () => ws.send(JSON.stringify({ type: 'view', x0: x - 900 + r() * 200, x1: x + 900, y0: y - 600, y1: y + 600 }));
  view();
  const cmd = async (c: object) => { const got = next('result'); ws.send(JSON.stringify({ type: 'cmd', cmd: c })); stats.edits++; const m = await got; if (m && m.type === 'result' && m.ok) stats.ok++; else if (process.env.SAY) console.log("refused", JSON.stringify(c).slice(0, 60), m && "text" in m ? m.text : m); return m; };
  const undo = async () => { const got = next('result'); ws.send(JSON.stringify({ type: 'undo' })); stats.undos++; await got; };
  if (!build) { for (let k = 0; k < 4; k++) { view(); await sleep(1000 + r() * 2000); } ws.close(); await sleep(200); return; }
  const st = (x0: number, y0: number, x1: number, y1: number, type = 'street') => ({ t: 'road', type, level: 0, bridge: 'auto', c: { p0: { x: x0, y: y0 }, p1: { x: x0 + (x1 - x0) / 3, y: y0 + (y1 - y0) / 3 }, p2: { x: x0 + (2 * (x1 - x0)) / 3, y: y0 + (2 * (y1 - y0)) / 3 }, p3: { x: x1, y: y1 } } });
  // A little grid of streets, zoned on both sides.
  const zones = ['res-low', 'res-med', 'com-low', 'office', 'industrial'];
  // (pieces of at most 400 m, as the game allows)
  for (let k = 0; k < 3; k++) for (const [a, b] of [[-300, 0], [0, 300]]) await cmd(st(x + a, y - 200 + k * 200, x + b, y - 200 + k * 200));
  for (let k = 0; k < 3; k++) for (const [a, b] of [[-250, 0], [0, 250]]) await cmd(st(x - 300 + k * 300, y + a, x - 300 + k * 300, y + b));
  for (let k = 0; k < 6; k++) await cmd({ t: 'zone', p: { x: x - 250 + r() * 500, y: y - 200 + Math.floor(r() * 3) * 200 + (r() < 0.5 ? 25 : -25) }, zone: zones[Math.floor(r() * zones.length)] });
  // A highway across them (junctions, ramps), then taken back; and a street taken back.
  const hy = y - 100 + r() * 40;
  await cmd(st(x - 600, hy, x - 250, hy + 20, 'highway'));
  await cmd(st(x - 250, hy + 20, x + 100, hy + 40, 'highway'));
  if (r() < 0.7) { await undo(); await undo(); }
  await cmd(st(x - 150, y - 120, x + 150, y - 80));
  await undo();
  // A brush stroke of hills (or of ground dug or filled) off to one side, then taken back.
  const mode = ['raise', 'lower', 'dig', 'fill'][Math.floor(r() * 4)];
  await cmd({ t: 'sculpt', mode, r: 30, pts: Array.from({ length: 8 }, (_, k) => ({ x: x + 450 + k * 12, y: y + 300 })) });
  await undo();
  for (let k = 0; k < 6; k++) { view(); await sleep(1000 + r() * 2000); }
  // Every other visit, knock the lot down again (the city stays the same size, and buildings come and go): along each
  // street every 50 m, till nothing is left there.
  if (r() < 0.5) {
    const spots: { x: number; y: number }[] = [];
    for (let k = 0; k < 3; k++) for (let d = -275; d <= 275; d += 50) spots.push({ x: x + d, y: y - 200 + k * 200 });
    for (let k = 0; k < 3; k++) for (let d = -225; d <= 225; d += 50) spots.push({ x: x - 300 + k * 300, y: y + d });
    for (const p of spots) { stats.bulldozes++; await cmd({ t: 'bulldoze', p }); }
  }
  ws.close();
  await sleep(200);
}

let running = true;
async function bot(i: number): Promise<void> {
  let seed = i * 7919 + 13;
  const r = () => ((seed = Math.imul(seed ^ (seed >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296;
  const mine = await guest();
  for (let n = 0; running; n++) {
    // Half the visits as a new guest (a new player each time) who only looks about; the bot builds as itself, in the
    // same spot each time, so it may knock down what it built before.
    const fresh = r() < 0.5, token = fresh ? (stats.fresh++, await guest()) : mine;
    const city = CITIES[(i + n) % CITIES.length].id;
    // (JITTER=1: somewhere a little different each time, so the roads pile up and the city keeps growing)
    const j = process.env.JITTER ? 300 : 0, x = ((i % 4) - 1.5) * 1600 + (r() - 0.5) * j, y = (Math.floor(i / 4) - 1.5) * 1400 + (r() - 0.5) * j;
    await visit(token, city, x, y, r, !fresh).catch((e: unknown) => console.warn('visit failed', e));
  }
}

interface Sample { min: number; frontHeapMb: number; rssMb: number; cities: Record<string, { usedMb: number; vehicles?: number; buildings?: number; roads?: number }>; stats: typeof stats }
const samples: Sample[] = [];
const mb = (n: number) => Math.round((n / 1048576) * 10) / 10;
async function sample(t0: number): Promise<Sample> {
  console.log(`sampling at ${((Date.now() - t0) / 60000).toFixed(1)} min`);
  gc?.();
  const cities: Sample['cities'] = {};
  for (const s of front.shards.values()) {
    if (s.state !== 'ready') { cities[s.id] = { usedMb: -1 }; continue; }
    // (a city that stopped meanwhile, or doesn't answer, is down for this sample, not the end of the run)
    const h = await Promise.race([s.call<{ used: number }>('heap', undefined, 30000), sleep(45_000).then(() => { throw new Error('no answer'); })]).catch((e: Error) => { console.warn(`sample: ${s.id}: ${e.message}`); return { used: -1048576 }; });
    const health = await Promise.race([s.call<{ vehicles?: number; buildings?: number; roads?: number }>('health', undefined, 30000), sleep(45_000).then(() => ({}))]).catch(() => ({} as { vehicles?: number; buildings?: number; roads?: number }));
    cities[s.id] = { usedMb: mb(h.used), vehicles: health.vehicles, buildings: health.buildings, roads: health.roads };
  }
  const s: Sample = { min: Math.round((Date.now() - t0) / 6000) / 10, frontHeapMb: mb(process.memoryUsage().heapUsed), rssMb: mb(process.memoryUsage().rss), cities, stats: { ...stats } };
  samples.push(s);
  fs.writeFileSync(path.join(OUT, 'samples.json'), JSON.stringify(samples, null, 1));
  console.log(JSON.stringify(s));
  return s;
}
async function snapshots(tag: string): Promise<void> {
  for (const s of front.shards.values()) {
    if (s.state !== 'ready') continue;
    const file = path.join(OUT, `${s.id}-${tag}.heapsnapshot`);
    const stream = await workerOf(s.id).getHeapSnapshot();
    await new Promise<void>((res, rej) => { const f = fs.createWriteStream(file); stream.pipe(f); f.on('finish', () => res()); f.on('error', rej); });
  }
  v8.writeHeapSnapshot(path.join(OUT, `front-${tag}.heapsnapshot`));
  console.log(`snapshots: ${tag}`);
}

console.log(`Soak: ${BOTS} bots, ${CITIES.length} cities, ${MINUTES} min, data in ${dir}, results in ${OUT}`);
const t0 = Date.now();
await sample(t0);
const all = Array.from({ length: BOTS }, (_, i) => sleep(i * 500).then(() => bot(i)));
await sleep(WARMUP_MS);
await sample(t0);
await snapshots('base');
while (Date.now() - t0 < MINUTES * 60_000) {
  await sleep(Math.min(60_000, MINUTES * 60_000 - (Date.now() - t0)));
  await sample(t0);
}
await snapshots('end');
running = false;
await Promise.race([Promise.all(all), sleep(60_000)]);
await sleep(3000);
const end = await sample(t0);
// Each city put to sleep (saved) and woken again: what it holds once loaded from its save is what the world needs; the
// rest of what it held while running is what it kept and didn't need (a leak, or caches).
for (const s of front.shards.values()) { await s.sleep(60_000); s.wake(); }
for (const s of front.shards.values()) while (s.state !== 'ready') await sleep(200);
await sleep(20_000);
const fresh = await sample(t0);
for (const id of Object.keys(end.cities)) console.log(`${id}: ${end.cities[id].usedMb} MB running, ${fresh.cities[id].usedMb} MB loaded again from its save (${end.cities[id].roads} roads, ${end.cities[id].buildings} buildings)`);
await front.shutdown();
fs.rmSync(dir, { recursive: true, force: true });
process.exit(0);
