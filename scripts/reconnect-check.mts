/**
 * The server goes down with players in it, and comes back: how long do they take to get back in, and does the server hold up
 * while they all do? Starts the server on a COPY of a data folder, joins bots that reconnect the way a browser does
 * (src/online/client.ts reconnectDelay: the same function), kills the server outright, starts it again, and measures:
 *
 *   - each bot's time from the kill to its city's welcome again (the spread)
 *   - the front's memory (/health, every 250 ms) while they come back, and the Health lines in the log
 *   - that no city thread died, and that a malformed message to a running city is logged and the city ticks on
 *
 *   node --import tsx scripts/reconnect-check.mts <data folder copy> [bots=25] [port=8790]
 *
 * Never point it at the only copy of anything: the server it starts writes to that folder.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import { reconnectDelay, STEADY_MS } from '../src/online/client';

const DATA = path.resolve(process.argv[2] ?? '');
const BOTS = Number(process.argv[3] ?? 25), PORT = Number(process.argv[4] ?? 8790);
const SHARD = process.env.SHARD ?? 'nyc';
const API = `http://127.0.0.1:${PORT}`, WS = `ws://127.0.0.1:${PORT}`;
if (!process.argv[2] || !fs.existsSync(path.join(DATA, 'shards.json'))) { console.error('Give a copy of a data folder (with shards.json).'); process.exit(1); }
const LOG = path.join(DATA, `reconnect-check-${Date.now()}.log`);
const log = fs.createWriteStream(LOG);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- the server
const lines: { at: number; text: string }[] = [];
let server: ChildProcess | null = null;
function start(): Promise<void> {
  server = spawn(process.execPath, ['--import', 'tsx', 'server/main.ts'], { env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, MEMORY_MB: '1024' }, stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((resolve, reject) => {
    server!.once('exit', (code) => reject(new Error(`The server stopped before it was up (exit code ${code}): see ${LOG}`)));
    const take = (d: Buffer) => {
      for (const text of String(d).split(/\r?\n/)) {
        if (!text) continue;
        lines.push({ at: Date.now(), text });
        log.write(`${new Date().toISOString()} ${text}\n`);
        if (text.includes('One More Lane server on')) resolve();
      }
    };
    server!.stdout!.on('data', take);
    server!.stderr!.on('data', take);
  });
}
const health = async (): Promise<Record<string, any> | null> => { try { return (await (await fetch(`${API}/health?shard=${SHARD}`, { signal: AbortSignal.timeout(3000) })).json()) as Record<string, any>; } catch { return null; } };

// ---------------------------------------------------------------- the bots
interface Bot { n: number; token: string; ws?: WebSocket; line?: WebSocket; tries: number; openedAt: number; welcomedAt: number; welcomes: number; got: string[] }
const bots: Bot[] = [];
const view = { x: -1249, y: 6266 };
function connect(b: Bot): void {
  const ws = (b.ws = new WebSocket(`${WS}/?shard=${SHARD}`, { maxPayload: 512 << 20 }));
  ws.on('open', () => { b.openedAt = Date.now(); ws.send(JSON.stringify({ type: 'hello', token: b.token, packed: true })); });
  ws.on('message', (data, binary) => {
    if (binary) return;
    const s = String(data), type = /"type":"([a-zA-Z]+)"/.exec(s.slice(0, 200))?.[1] ?? '?';
    b.got.push(type);
    if (b.got.length > 200) b.got.splice(0, 100);
    if (type === 'welcome') { b.welcomedAt = Date.now(); b.welcomes++; }
    if (type === 'denied') console.warn(`bot ${b.n}: denied`);
  });
  ws.on('error', () => {});
  ws.on('close', () => {
    // (as the browser does: a line that stayed up a while starts the waits again from the shortest)
    if (b.openedAt && Date.now() - b.openedAt >= STEADY_MS) b.tries = 0;
    b.openedAt = 0;
    setTimeout(() => connect(b), reconnectDelay(b.tries++));
  });
}
setInterval(() => {
  for (const b of bots) if (b.ws?.readyState === WebSocket.OPEN && b.welcomes) {
    const dx = ((b.n * 37) % 600) - 300, dy = ((b.n * 53) % 600) - 300;
    b.ws.send(JSON.stringify({ type: 'view', x0: view.x + dx - 250, x1: view.x + dx + 250, y0: view.y + dy - 150, y1: view.y + dy + 150 }));
  }
}, 400).unref();

const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN; };
const s1 = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

// ---------------------------------------------------------------- the run
console.log(`Data: ${DATA}\nLog: ${LOG}`);
await start();
console.log('Server up. Signing in the bots...');
for (let n = 0; n < BOTS; n++) {
  const r = (await (await fetch(`${API}/api/guest`, { method: 'POST', headers: { 'X-Forwarded-For': `10.77.${n >> 8}.${n & 255}` }, body: '{}' })).json()) as { ok: boolean; token: string };
  if (!r.ok) throw new Error(`bot ${n} could not sign in`);
  const b: Bot = { n, token: r.token, tries: 0, openedAt: 0, welcomedAt: 0, welcomes: 0, got: [] };
  bots.push(b);
  connect(b);
}
const t0 = Date.now();
while (bots.some((b) => !b.welcomes) && Date.now() - t0 < 240_000) await sleep(250);
console.log(`${bots.filter((b) => b.welcomes).length}/${BOTS} bots in, ${s1(Date.now() - t0)} after the first joined (the city loading).`);
// (long enough for the accounts to be written, and for every line to count as steady)
await sleep(STEADY_MS + 5000);
const before = await health();
console.log(`Before the kill: front rss ${before?.front?.rssMb} MB heap ${before?.front?.heapMb} MB; city heap ${before?.heapMb} MB, tick ${before?.tickMs} ms, players ${before?.players}`);

// The kill: the process ended outright (on Windows, TerminateProcess: no save, no last words), as a host's OOM killer would.
const killAt = Date.now();
const welcomedBefore = new Map(bots.map((b) => [b.n, b.welcomes]));
server!.kill('SIGKILL');
await new Promise((r) => server!.once('exit', r));
console.log('Server killed. Starting it again in 3 s...');
await sleep(3000);
const restartAt = Date.now();
const startLine = lines.length;
await start();
const upAt = Date.now();
console.log(`Server listening ${s1(upAt - restartAt)} after the restart.`);
const samples: { at: number; frontRss: number; frontHeap: number; cityHeap: number; tickMs: number; players: number }[] = [];
const back = () => bots.filter((b) => b.welcomes > welcomedBefore.get(b.n)!);
while (back().length < BOTS && Date.now() - upAt < 300_000) {
  const h = await health();
  if (h?.front) samples.push({ at: Date.now(), frontRss: h.front.rssMb, frontHeap: h.front.heapMb, cityHeap: h.heapMb ?? 0, tickMs: h.tickMs ?? 0, players: h.players ?? 0 });
  await sleep(250);
}
// (and a few seconds more, for what the first worlds sent cost)
for (let k = 0; k < 20; k++) { const h = await health(); if (h?.front) samples.push({ at: Date.now(), frontRss: h.front.rssMb, frontHeap: h.front.heapMb, cityHeap: h.heapMb ?? 0, tickMs: h.tickMs ?? 0, players: h.players ?? 0 }); await sleep(250); }
const times = back().map((b) => b.welcomedAt - killAt), sinceUp = back().map((b) => b.welcomedAt - upAt);
const after = lines.slice(startLine).map((l) => l.text);
const died = after.filter((t) => /City \S+ (failed|stopped \(exit|did not come up)/.test(t));
const healthLines = after.filter((t) => t.startsWith('Health:'));

// A malformed message to the running city: logged, answered, and the city ticks on.
const b0 = bots[0];
const tBefore = (await health())?.ticks ?? 0;
for (const m of ['{"type":"view","x0":1e999,"x1":0,"y0":0,"y1":0}', '{"type":"cmd","cmd":{"t":"road","c":5}}', '{"type":"cmd"}', `{"type":"report","x":0,"y":0,"note":"${'n'.repeat(3000)}"}`]) b0.ws!.send(m);
await sleep(2500);
const hAfter = await health();
const malformed = lines.slice(startLine).map((l) => l.text).filter((t) => /turned away|command failed|failed:/.test(t));

console.log('\n==== Kill and reconnect ====');
console.log(`Bots back: ${times.length}/${BOTS}`);
console.log(`From the kill to the welcome again: min ${s1(Math.min(...times))}, p50 ${s1(pct(times, 0.5))}, p90 ${s1(pct(times, 0.9))}, max ${s1(Math.max(...times))}`);
console.log(`From the server listening again: min ${s1(Math.min(...sinceUp))}, p50 ${s1(pct(sinceUp, 0.5))}, p90 ${s1(pct(sinceUp, 0.9))}, max ${s1(Math.max(...sinceUp))}`);
const buckets = new Map<number, number>();
for (const t of sinceUp) buckets.set(Math.floor(t / 2000) * 2, (buckets.get(Math.floor(t / 2000) * 2) ?? 0) + 1);
console.log(`Arrivals by 2 s after listening: ${[...buckets].sort((a, b) => a[0] - b[0]).map(([s, n]) => `${s}-${s + 2}s: ${n}`).join(', ')}`);
console.log(`Front during the reconnect (${samples.length} samples): rss peak ${Math.max(...samples.map((s) => s.frontRss))} MB, heap peak ${Math.max(...samples.map((s) => s.frontHeap))} MB; city heap peak ${Math.max(...samples.map((s) => s.cityHeap))} MB; tick (smoothed) peak ${Math.max(...samples.map((s) => s.tickMs))} ms`);
console.log(`Health lines in the log after the restart:\n  ${healthLines.join('\n  ') || '(none yet)'}`);
console.log(`City threads that died: ${died.length ? died.join(' | ') : 'none'}`);
console.log(`\nMalformed messages: ticks ${tBefore} -> ${hAfter?.ticks} over 2.5 s, tickErrors ${hAfter?.tickErrors}, badMessages ${hAfter?.badMessages}, failedMessages ${hAfter?.failedMessages}, city state still answering /health: ${!!hAfter}`);
console.log(`Log lines:\n  ${malformed.slice(0, 6).join('\n  ')}`);
fs.writeFileSync(path.join(DATA, 'reconnect-check.json'), JSON.stringify({ bots: BOTS, back: times.length, fromKill: times, fromListening: sinceUp, samples, healthLines, died, malformed, before, after: hAfter }, null, 1));

server!.kill('SIGKILL');
for (const b of bots) b.ws?.terminate();
log.end();
process.exit(0);
