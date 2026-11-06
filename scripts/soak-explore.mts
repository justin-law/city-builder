/**
 * Memory soak of the world map: bots on the world line (?world) that keep looking at cells nobody has looked at
 * before, as a player zoomed out and roaming the globe does, so the server surveys cell after cell (and paints each)
 * one after another. The network is stood in for: every Overpass query gets the same big answer (OVERPASS=<file>,
 * a real 23 MB one from the cache is the worst seen), Natural Earth gets the real files (NE_DIR, ne_10m_land.geojson
 * and ne_10m_lakes.geojson), and elevation tiles aren't there. Every 15 s it writes down the front's heap (after a
 * collection) and the process's RSS, with the highest RSS seen in between (painting threads and surveys come and go).
 *
 *   OVERPASS=big.json NE_DIR=dir node --expose-gc --import tsx scripts/soak-explore.mts [minutes=10] [bots=4] [out=explore-out]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';
import WebSocket from 'ws';
import { Energy } from '../server/energy';
import { startFront } from '../server/front';
import { cellId, ROW_MAX, ROW_MIN } from '../src/world/plane';

const MINUTES = Number(process.argv[2] ?? 10), BOTS = Number(process.argv[3] ?? 4), OUT = path.resolve(process.argv[4] ?? 'explore-out');
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const gc = (globalThis as { gc?: () => void }).gc;
const big = fs.readFileSync(process.env.OVERPASS ?? ''), ne = process.env.NE_DIR ?? '';
const answers = { overpass: 0, ne: 0, other: 0 };
const stub = (async (url: string | URL | Request) => {
  const u = String(url instanceof Request ? url.url : url);
  if (/interpreter/.test(u)) { answers.overpass++; return new Response(big); }
  const m = /(ne_10m_\w+)\.geojson$/.exec(u);
  if (m && fs.existsSync(path.join(ne, `${m[1]}.geojson`))) { answers.ne++; return new Response(fs.readFileSync(path.join(ne, `${m[1]}.geojson`))); }
  answers.other++;
  return new Response('', { status: 404 });
}) as typeof fetch;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'explore-'));
const front = await startFront({ port: 0, dataDir: dir, energy: new Energy(true), shutdownMs: 30000, terrain: { fetch: stub, sleep: async () => {} } });
const API = `http://127.0.0.1:${front.port}`;

async function guest(i: number): Promise<string> {
  const r = (await (await fetch(`${API}/api/guest`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.9.0.${i + 1}` }, body: '{}' })).json()) as { ok: boolean; token?: string };
  if (!r.ok || !r.token) throw new Error('no guest');
  return r.token;
}

let running = true, looks = 0, infos = 0;
const seen = new Set<string>();
async function explorer(i: number): Promise<void> {
  const ws = new WebSocket(`ws://127.0.0.1:${front.port}/?world`);
  ws.on('message', (data) => { const m = JSON.parse(String(data)) as { type: string }; if (m.type === 'cell') infos++; });
  ws.on('error', () => {});
  await new Promise<void>((res) => ws.on('open', () => res()));
  ws.send(JSON.stringify({ type: 'hello', token: await guest(i) }));
  // A roam over the globe: a 4 x 4 block of cells round where it is, moving on three cells at a time, with the 8 past it ahead.
  let row = Math.round(ROW_MIN / 2 + i * 7), col = i * 300;
  while (running) {
    const ids: string[] = [], ahead: string[] = [];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) ids.push(cellId({ row: row + r, col: (col + c) % 1000 }));
    for (let c = 4; c < 8; c++) for (let r = 0; r < 2; r++) ahead.push(cellId({ row: row + r, col: (col + c) % 1000 }));
    for (const id of ids) seen.add(id);
    ws.send(JSON.stringify({ type: 'cells', ids, ahead }));
    looks++;
    col += 3;
    if (col % 60 === 0) row = Math.min(ROW_MAX - 4, row + 3);
    await sleep(4000);
  }
  ws.close();
}

interface Sample { min: number; frontHeapMb: number; rssMb: number; rssPeakMb: number; surveyed: number; looks: number; cellsSeen: number; answers: typeof answers; painter: string[]; awake: number }
const samples: Sample[] = [];
const mb = (n: number) => Math.round((n / 1048576) * 10) / 10;
let peak = 0;
setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 250).unref();
let surveyed = 0;
const was = console.log;
console.log = (...a: unknown[]) => { if (typeof a[0] === 'string' && a[0].startsWith('Surveyed ')) surveyed++; was(...a); };
async function sample(t0: number): Promise<void> {
  gc?.();
  const s: Sample = { min: Math.round((Date.now() - t0) / 6000) / 10, frontHeapMb: mb(process.memoryUsage().heapUsed), rssMb: mb(process.memoryUsage().rss), rssPeakMb: mb(peak), surveyed, looks, cellsSeen: seen.size, answers: { ...answers }, painter: [], awake: [...front.shards.values()].filter((x) => x.state === 'ready').length };
  peak = 0;
  samples.push(s);
  fs.writeFileSync(path.join(OUT, 'samples.json'), JSON.stringify(samples, null, 1));
  was(JSON.stringify(s));
}

const t0 = Date.now();
await sample(t0);
const all = Array.from({ length: BOTS }, (_, i) => explorer(i));
let snapped = false;
while (Date.now() - t0 < MINUTES * 60_000) {
  await sleep(15_000);
  await sample(t0);
  if (!snapped && Date.now() - t0 > 60_000) { snapped = true; v8.writeHeapSnapshot(path.join(OUT, 'front-base.heapsnapshot')); }
}
v8.writeHeapSnapshot(path.join(OUT, 'front-end.heapsnapshot'));
running = false;
await Promise.race([Promise.all(all), sleep(10_000)]);
was(`${surveyed} cells surveyed, ${infos} cell messages, ${seen.size} cells looked at`);
await front.shutdown();
fs.rmSync(dir, { recursive: true, force: true });
process.exit(0);
