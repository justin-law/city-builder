/**
 * A stress run of the online server with many players: starts the server (scripts/stress/server.mts) on a throwaway copy of a
 * data folder, then for each step brings that many bots on (scripts/stress/bots.mts, in child processes of up to --per-worker
 * each), lets them settle, measures, and takes them off again. Writes everything to the run folder:
 *
 *   server.log, events.log         the server's output, and the lines that matter (Health:, slow ticks, big messages, memory)
 *   step-<n>/health.csv            every awake city's /health every 2 s, with the server process's CPU and RSS
 *   step-<n>/bots.json             what each bot measured
 *   step-<n>/summary.json          the step in figures (median / p95 / max), and the pass lines it failed
 *   step-<n>/probe-*.json          the Chrome client probes (scripts/stress/probe.mts), if asked for
 *   summary.csv, summary.json      one row per step
 *
 *   node --import tsx scripts/stress/run.mts --players 5,10 --seconds 60 --settle 15 [--mix 40,30,20,10] [--spread 1]
 *     [--slow 0] [--join-spike] [--radius 4500] [--data live|fresh|<folder>] [--port 8790] [--per-worker 100] [--probe none|desktop|phone|both]
 *     [--out stress-out/<name>] [--server http://localhost:8790 --pid <pid>]   (an already-running server: not started or stopped)
 *     [--cpu-prof]                                                              (the server writes .cpuprofile files on stopping)
 */
import { fork, spawn, execSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { COLUMNS } from '../../src/world/plane';
import type { BotsConfig } from './bots.mts';

// ------------------------------------------------------------ options
const argv = process.argv.slice(2);
const opt = (name: string, def: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def; };
const flag = (name: string) => argv.includes(`--${name}`);
const STEPS = opt('players', '5').split(',').map(Number);
const SECONDS = Number(opt('seconds', '60')), SETTLE = Number(opt('settle', '15'));
const MIX = opt('mix', '40,30,20,10').split(',').map(Number);
const SPREAD = Number(opt('spread', '1')), SLOW = Number(opt('slow', '0')), JOIN_SPIKE = flag('join-spike');
const PORT = Number(opt('port', '8790')), PER_WORKER = Number(opt('per-worker', '100'));
const RADIUS = Number(opt('radius', '4500'));
const PROBE = opt('probe', 'none'), DATA = opt('data', 'live');
const EXTERNAL = opt('server', ''), EXTERNAL_PID = Number(opt('pid', '0'));
const API = EXTERNAL || `http://localhost:${PORT}`;
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const OUT = path.resolve(opt('out', `stress-out/${stamp}`));
fs.mkdirSync(OUT, { recursive: true });
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const REPO = path.resolve(HERE, '../..');
/** Where the server's code comes from: this checkout, or another (--server-repo: an older commit to compare with, with scripts/stress/server.mts copied in). */
const SERVER_REPO = path.resolve(opt('server-repo', REPO));
/** The data folders: the copy the server runs on (thrown away), and the live copy it is made from. */
const RUN_DATA = path.resolve(REPO, '../stress-data'), LIVE_TEMPLATE = path.resolve(REPO, '../stress-data-live');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (s: string) => { const line = `${new Date().toISOString()} ${s}`; console.log(line); fs.appendFileSync(path.join(OUT, 'run.log'), line + '\n'); };
const q = (xs: number[], p: number) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return +s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))].toFixed(2); };
const stats = (xs: number[]) => ({ n: xs.length, median: q(xs, 0.5), p95: q(xs, 0.95), max: xs.length ? +Math.max(...xs).toFixed(2) : null });

// ------------------------------------------------------------ the server
let server: ChildProcess | null = null, serverPid = EXTERNAL_PID;
const events: string[] = [];
const IMPORTANT = /Health:|Slow tick|Big message|Memory:|failed|error|Error|could not|OOM|heap|crash|STRESS SERVER|is up|asleep|sleep/i;
async function startServer(): Promise<void> {
  if (DATA !== 'keep') {
    fs.rmSync(RUN_DATA, { recursive: true, force: true });
    if (DATA === 'live') fs.cpSync(LIVE_TEMPLATE, RUN_DATA, { recursive: true });
    else if (DATA === 'fresh') fs.mkdirSync(RUN_DATA, { recursive: true });
    else fs.cpSync(path.resolve(DATA), RUN_DATA, { recursive: true });
  }
  const stopFile = path.join(OUT, 'stop');
  fs.rmSync(stopFile, { force: true });
  const env = { ...process.env, PORT: String(PORT), DATA_DIR: RUN_DATA, MEMORY_MB: process.env.MEMORY_MB ?? '1024', STOP_FILE: stopFile };
  const args = [...(flag('cpu-prof') ? ['--cpu-prof', `--cpu-prof-dir=${path.join(OUT, 'prof')}`] : []), '--import', 'tsx', path.join(SERVER_REPO, 'scripts/stress/server.mts')];
  const t0 = Date.now();
  server = spawn(process.execPath, args, { cwd: SERVER_REPO, env, stdio: ['ignore', 'pipe', 'pipe'] });
  serverPid = server.pid!;
  const file = fs.createWriteStream(path.join(OUT, 'server.log'));
  let ready = false;
  const onLine = (line: string) => {
    if (IMPORTANT.test(line) && !/^\s+at /.test(line)) { const l = `${new Date().toISOString()} ${line}`; events.push(l); fs.appendFileSync(path.join(OUT, 'events.log'), l + '\n'); }
    if (line.includes('STRESS SERVER READY')) ready = true;
  };
  for (const s of [server.stdout!, server.stderr!]) {
    let buf = '';
    s.on('data', (d: Buffer) => { file.write(d); buf += d; const lines = buf.split('\n'); buf = lines.pop()!; lines.forEach(onLine); });
  }
  server.on('exit', (code) => log(`server exited (${code})`));
  while (!ready) { if (server.exitCode !== null) throw new Error('the server did not start: see server.log'); if (Date.now() - t0 > 300_000) throw new Error('the server took over 5 minutes to start'); await sleep(250); }
  log(`server up in ${((Date.now() - t0) / 1000).toFixed(1)} s, pid ${serverPid}, data ${DATA}`);
}
async function stopServer(): Promise<void> {
  if (!server) return;
  fs.writeFileSync(path.join(OUT, 'stop'), '');
  const t0 = Date.now();
  while (server.exitCode === null && Date.now() - t0 < 60_000) await sleep(250);
  if (server.exitCode === null) { log('server did not stop in 60 s: killing it'); try { execSync(`taskkill /PID ${serverPid} /T /F`); } catch { /* gone */ } }
}

// ------------------------------------------------------------ sampling
/** The server process's CPU (per cent of one core) and RSS, from one PowerShell loop (spawning one every 2 s would cost more). */
function cpuSampler(pid: number, out: { t: number; cpuPct: number; rssMb: number }[]): () => void {
  const ps = spawn('powershell', ['-NoProfile', '-Command', `while ($true) { $p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if (-not $p) { break }; "$([DateTimeOffset]::Now.ToUnixTimeMilliseconds()) $($p.TotalProcessorTime.TotalMilliseconds) $($p.WorkingSet64)"; Start-Sleep -Milliseconds 2000 }`], { stdio: ['ignore', 'pipe', 'ignore'] });
  let last: { t: number; cpu: number } | null = null, buf = '';
  ps.stdout!.on('data', (d: Buffer) => {
    buf += d;
    const lines = buf.split(/\r?\n/); buf = lines.pop()!;
    for (const l of lines) {
      const [t, cpu, ws] = l.trim().split(/\s+/).map(Number);
      if (!Number.isFinite(t)) continue;
      if (last) out.push({ t, cpuPct: +(((cpu - last.cpu) / (t - last.t)) * 100).toFixed(1), rssMb: Math.round(ws / 1e6) });
      last = { t, cpu };
    }
  });
  return () => ps.kill();
}
/** The whole PC's CPU, for saying when a step is limited by this PC rather than by the server. */
function pcSampler(out: number[]): () => void {
  const ps = spawn('powershell', ['-NoProfile', '-Command', `while ($true) { (Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average; Start-Sleep -Milliseconds 3000 }`], { stdio: ['ignore', 'pipe', 'ignore'] });
  ps.stdout!.on('data', (d: Buffer) => { for (const l of String(d).split(/\r?\n/)) { const v = Number(l.trim()); if (l.trim() && Number.isFinite(v)) out.push(v); } });
  return () => ps.kill();
}
interface HealthRow { t: number; shard: string; state: string; players: number; tickMs: number; tickMaxMs: number; sendMs: number; stepMs: number; syncMs: number; syncs: number; heapMb: number; memoryMb: number; vehicles: number; buildings: number; roads: number; sentBytes: number }
async function healthOnce(): Promise<{ rows: HealthRow[]; front: Record<string, unknown> | null }> {
  const t = Date.now();
  try {
    const front = (await (await fetch(`${API}/health`)).json()) as { shards: { id: string; state: string; players: number }[] };
    const rows: HealthRow[] = [];
    await Promise.all(front.shards.filter((s) => s.state === 'ready').map(async (s) => {
      const h = (await (await fetch(`${API}/health?shard=${encodeURIComponent(s.id)}`)).json()) as Record<string, number>;
      rows.push({ t, shard: s.id, state: s.state, players: s.players, tickMs: h.tickMs, tickMaxMs: h.tickMaxMs, sendMs: h.sendMs, stepMs: +Number(h.stepMs).toFixed(2), syncMs: h.syncMs, syncs: h.syncs, heapMb: h.heapMb, memoryMb: h.memoryMb, vehicles: h.vehicles, buildings: h.buildings, roads: h.roads, sentBytes: h.sentBytes });
    }));
    return { rows, front };
  } catch { return { rows: [], front: null }; }
}

// ------------------------------------------------------------ the pass lines
const PASS = { tickP95: 50, tickMax: 250, rssMb: 800, heapMb: 500, kbps: 50, editP95: 500, lost: 0, fps: 50, slowMs: 50 };

// ------------------------------------------------------------ one step
/** The bot processes and probes running now (Ctrl+C stops them). */
const live = new Set<ChildProcess>(), probesRunning = new Set<ChildProcess>();
async function step(players: number, k: number): Promise<Record<string, unknown>> {
  const dir = path.join(OUT, `step-${String(k).padStart(2, '0')}-${players}`);
  fs.mkdirSync(dir, { recursive: true });
  const cells = spiral(SPREAD);
  const slow = Array.from({ length: Math.min(SLOW, players) }, (_, i) => Math.floor(((i + 0.5) * players) / Math.max(1, SLOW)));
  const workers = live, reports: { cpuPct: number; rssMb: number; bots: BotReport[] }[] = [];
  let joined = 0;
  const t0 = Date.now();
  log(`step ${k}: ${players} players (mix ${MIX.join('/')}, ${cells.length} cell(s), ${slow.length} slow readers${JOIN_SPIKE ? ', joining all at once' : ''})`);
  for (let from = 0; from < players; from += PER_WORKER) {
    const cfg: BotsConfig = { api: API, from, to: Math.min(players, from + PER_WORKER), total: players, mix: MIX, cells, slow, joinSpike: JOIN_SPIKE, ipBase: (k * 7 + Date.now()) % 250, seed: k + 1, radius: RADIUS };
    const w = fork(path.join(HERE, 'bots.mts'), [], { execArgv: ['--import', 'tsx'], env: { ...process.env, STRESS_CFG: JSON.stringify(cfg) }, cwd: REPO, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    w.on('message', (m: { t: string; joined?: number; [k: string]: unknown }) => {
      if (m.t === 'edit') { for (const o of workers) if (o.connected) o.send(m); }
      else if (m.t === 'joined') joined += m.joined ?? 0;
      else if (m.t === 'report') reports.push(m as unknown as { cpuPct: number; rssMb: number; bots: BotReport[] });
    });
    workers.add(w);
    w.on('exit', () => workers.delete(w));
  }
  // (everyone in, or a minute and a half on)
  const joinWait = Date.now();
  const count = workers.size;
  while (workers.size === count && joined < players && Date.now() - joinWait < 90_000 + players * 250) await sleep(500);
  const joinSecs = (Date.now() - t0) / 1000;
  log(`step ${k}: ${joined}/${players} joined in ${joinSecs.toFixed(1)} s; settling ${SETTLE} s`);
  await sleep(SETTLE * 1000);

  // Measure.
  const health: HealthRow[] = [], cpu: { t: number; cpuPct: number; rssMb: number }[] = [], pc: number[] = [];
  const stopCpu = serverPid ? cpuSampler(serverPid, cpu) : () => {}, stopPc = pcSampler(pc);
  const eventsBefore = events.length;
  for (const w of workers) w.send({ t: 'measure' });
  const probes = PROBE === 'none' ? [] : (PROBE === 'both' ? ['desktop', 'phone'] : [PROBE]).map((kind) => runProbe(kind, dir, SECONDS));
  const m0 = Date.now();
  while (Date.now() - m0 < SECONDS * 1000) {
    const h = await healthOnce();
    health.push(...h.rows);
    await sleep(Math.max(0, 2000 - (Date.now() % 2000)));
  }
  const healthEnd = await healthOnce();
  for (const w of workers) if (w.connected) w.send({ t: 'end' });
  const r0 = Date.now();
  while (reports.length < count && Date.now() - r0 < 30_000) await sleep(200);
  stopCpu(); stopPc();
  const probeResults = await Promise.all(probes);
  for (const w of workers) if (w.exitCode === null) w.kill();

  // Write it down.
  const header = 'time,shard,players,tickMs,tickMaxMs,sendMs,stepMs,syncMs,syncs,heapMb,memoryMb,vehicles,buildings,roads,sentBytes';
  fs.writeFileSync(path.join(dir, 'health.csv'), [header, ...health.map((h) => [new Date(h.t).toISOString(), h.shard, h.players, h.tickMs, h.tickMaxMs, h.sendMs, h.stepMs, h.syncMs, h.syncs, h.heapMb, h.memoryMb, h.vehicles, h.buildings, h.roads, h.sentBytes].join(','))].join('\n') + '\n');
  fs.writeFileSync(path.join(dir, 'cpu.csv'), ['time,serverCpuPctOfOneCore,serverRssMb', ...cpu.map((c) => `${new Date(c.t).toISOString()},${c.cpuPct},${c.rssMb}`)].join('\n') + '\n');
  const bots = reports.flatMap((r) => r.bots);
  fs.writeFileSync(path.join(dir, 'bots.json'), JSON.stringify(reports, null, 1));
  fs.writeFileSync(path.join(dir, 'events.log'), events.slice(eventsBefore).join('\n') + '\n');

  const edits = bots.flatMap((b) => b.edits), done = edits.filter((e) => !e.lost);
  const byKind: Record<string, unknown> = {};
  for (const kind of new Set(edits.map((e) => e.kind))) {
    const es = edits.filter((e) => e.kind === kind);
    byKind[kind] = { sent: es.length, ok: es.filter((e) => e.ok).length, refused: es.filter((e) => !e.ok && !e.lost).length, lost: es.filter((e) => e.lost).length, ms: stats(es.filter((e) => !e.lost).map((e) => e.ms)) };
  }
  const reasons: Record<string, number> = {};
  for (const e of edits) if (!e.ok && !e.lost) reasons[e.text] = (reasons[e.text] ?? 0) + 1;
  const errors: Record<string, number> = {};
  for (const b of bots) for (const [kk, v] of Object.entries(b.errors)) errors[kk] = (errors[kk] ?? 0) + v;
  const shards = [...new Set(health.map((h) => h.shard))];
  const perShard = Object.fromEntries(shards.map((s) => {
    const hs = health.filter((h) => h.shard === s);
    return [s, { players: stats(hs.map((h) => h.players)).max, tickMs: stats(hs.map((h) => h.tickMs)), tickMaxMs: stats(hs.map((h) => h.tickMaxMs)), sendMs: stats(hs.map((h) => h.sendMs)), stepMs: stats(hs.map((h) => h.stepMs)), syncMs: stats(hs.map((h) => h.syncMs)), syncs: (hs.at(-1)?.syncs ?? 0) - (hs[0]?.syncs ?? 0), heapMb: stats(hs.map((h) => h.heapMb)), vehicles: hs.at(-1)?.vehicles, buildings: hs.at(-1)?.buildings, roads: { start: hs[0]?.roads, end: hs.at(-1)?.roads } }];
  }));
  const ticks = health.map((h) => h.tickMs), tickMaxes = health.map((h) => h.tickMaxMs), heaps = health.map((h) => h.heapMb);
  const rss = cpu.map((c) => c.rssMb), rssThird = Math.max(1, Math.floor(rss.length / 3));
  const rssStart = q(rss.slice(0, rssThird), 0.5), rssEnd = q(rss.slice(-rssThird), 0.5);
  const kbps = bots.map((b) => b.wireKBps), editMs = done.map((e) => e.ms);
  const worstProbe = (key: 'fpsMedian' | 'slowMsMedian') => probeResults.filter((p) => p && typeof p[key] === 'number').map((p) => p![key] as number);
  const summary = {
    players, step: k, seconds: SECONDS, mix: MIX, cells, slowReaders: slow.length, joinSpike: JOIN_SPIKE,
    joined, joinSecs: +joinSecs.toFixed(1), joinMs: stats(bots.map((b) => b.joinMs).filter((x) => x >= 0)), joinWorldMs: stats(bots.map((b) => b.joinWorldMs).filter((x) => x >= 0)),
    roles: Object.fromEntries(['sightseer', 'builder', 'zoner', 'heavy'].map((r) => [r, bots.filter((b) => b.role === r).length])),
    tickMs: stats(ticks), tickMaxMs: stats(tickMaxes), heapMb: stats(heaps), stepMs: stats(health.map((h) => h.stepMs)), sendMs: stats(health.map((h) => h.sendMs)), syncMs: stats(health.map((h) => h.syncMs)), perShard,
    serverCpuPct: stats(cpu.map((c) => c.cpuPct)), rssMb: { ...stats(rss), start: rssStart, end: rssEnd, climbing: SECONDS >= 240 && rssStart !== null && rssEnd !== null && rssEnd - rssStart > 50 },
    pcCpuPct: stats(pc), botCpuPct: stats(reports.map((r) => r.cpuPct)), botRssMb: stats(reports.map((r) => r.rssMb)),
    wireKBps: stats(kbps), KBps: Object.fromEntries((['vehicles', 'world', 'cell', 'other'] as const).map((t) => [t, stats(bots.map((b) => b.KBps[t]))])),
    edits: { sent: edits.length, ok: edits.filter((e) => e.ok).length, refused: done.filter((e) => !e.ok).length, lost: edits.length - done.length, ms: stats(editMs), byKind, reasons, unmatched: bots.reduce((a, b) => a + b.unmatched, 0) },
    seenByOthersMs: { ...stats(bots.flatMap((b) => b.seen)), unseen: bots.reduce((a, b) => a + b.unseen, 0) },
    errors, events: { total: events.length - eventsBefore, slowTicks: events.slice(eventsBefore).filter((e) => /Slow tick/.test(e)).length, bigMessages: events.slice(eventsBefore).filter((e) => /Big message/.test(e)).length, memory: events.slice(eventsBefore).filter((e) => /Memory:/.test(e)).length },
    probes: probeResults, client: Object.fromEntries(probeResults.filter((p) => p).flatMap((p) => [[`${p!.kind}Fps`, p!.fpsMedian], [`${p!.kind}SlowMs`, p!.slowMsMedian]])), front: healthEnd.front,
  };
  const fails: string[] = [];
  const p95 = summary.tickMs.p95, mx = summary.tickMaxMs.max;
  if (p95 !== null && p95 >= PASS.tickP95) fails.push(`tick p95 ${p95} ms >= ${PASS.tickP95}`);
  if (mx !== null && mx >= PASS.tickMax) fails.push(`worst tick ${mx} ms >= ${PASS.tickMax}`);
  if (summary.rssMb.max !== null && summary.rssMb.max >= PASS.rssMb) fails.push(`RSS ${summary.rssMb.max} MB >= ${PASS.rssMb}`);
  if (summary.rssMb.climbing) fails.push(`RSS still climbing (${rssStart} -> ${rssEnd} MB)`);
  if (summary.heapMb.max !== null && summary.heapMb.max >= PASS.heapMb) fails.push(`city heap ${summary.heapMb.max} MB >= ${PASS.heapMb}`);
  if (summary.wireKBps.median !== null && summary.wireKBps.median >= PASS.kbps) fails.push(`median ${summary.wireKBps.median} KB/s per player >= ${PASS.kbps}`);
  if (summary.edits.ms.p95 !== null && summary.edits.ms.p95 >= PASS.editP95) fails.push(`edit p95 ${summary.edits.ms.p95} ms >= ${PASS.editP95}`);
  if (summary.edits.lost > PASS.lost) fails.push(`${summary.edits.lost} lost edits`);
  for (const f of worstProbe('fpsMedian')) if (f < PASS.fps) fails.push(`client median fps ${f} < ${PASS.fps}`);
  for (const s of worstProbe('slowMsMedian')) if (s >= PASS.slowMs) fails.push(`client slowest 1% ${s} ms >= ${PASS.slowMs}`);
  const pcLimited = (summary.pcCpuPct.median ?? 0) > 85 || (summary.botCpuPct.max ?? 0) > 85;
  const out = { ...summary, pass: fails.length === 0, fails, pcLimited };
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify(out, null, 1));
  log(`step ${k}: ${fails.length ? `FAILS ${fails.join('; ')}` : 'passes'}${pcLimited ? ' (PC-limited)' : ''}; tick p95 ${p95} ms, worst ${mx} ms, RSS ${summary.rssMb.max} MB, ${summary.wireKBps.median} KB/s, edits ${summary.edits.ok}/${summary.edits.sent} ok p95 ${summary.edits.ms.p95} ms, ${summary.edits.lost} lost`);
  return out;
}
interface BotReport { n: number; role: string; joinMs: number; joinWorldMs: number; wireKBps: number; KBps: Record<'vehicles' | 'world' | 'cell' | 'other', number>; edits: { kind: string; ok: boolean; lost: boolean; ms: number; text: string }[]; seen: number[]; unseen: number; unmatched: number; errors: Record<string, number> }

/** New York's cell and those round it, nearest first. (Columns go round the Earth from 0: the one west of 0 is COLUMNS - 1, world/plane.ts.) */
function spiral(n: number): string[] {
  const out = ['r0_c0'];
  for (let ring = 1; out.length < n; ring++) for (let dr = -ring; dr <= ring; dr++) for (let dc = -ring; dc <= ring; dc++) if (Math.max(Math.abs(dr), Math.abs(dc)) === ring && out.length < n) out.push(`r${dr}_c${(dc + COLUMNS) % COLUMNS}`);
  return out;
}

/** The Chrome client probe for the measuring time (scripts/stress/probe.mts); null if it failed. */
function runProbe(kind: string, dir: string, seconds: number): Promise<Record<string, unknown> | null> {
  const file = path.join(dir, `probe-${kind}.json`);
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['--import', 'tsx', path.join(HERE, 'probe.mts'), '--url', API, '--kind', kind, '--seconds', String(Math.max(20, seconds - 15)), '--out', file], { cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    probesRunning.add(p);
    p.stderr!.on('data', (d) => { err += d; });
    p.on('exit', () => {
      probesRunning.delete(p);
      try { resolve(JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>); } catch { log(`probe ${kind} failed: ${err.slice(-400)}`); resolve(null); }
    });
  });
}

// ------------------------------------------------------------ the run
const rows: Record<string, unknown>[] = [];
/** Ctrl+C: the bots and the probes go, the server saves and stops, and what was measured so far is written down. */
let interrupted = false, finishing = false;
process.on('SIGINT', () => {
  if (interrupted) return;
  interrupted = true;
  log('interrupted: stopping the bots and the server');
  for (const w of live) w.kill();
  for (const p of probesRunning) p.kill();
  void finish(130);
});
try {
  if (!EXTERNAL) await startServer();
  fs.writeFileSync(path.join(OUT, 'config.json'), JSON.stringify({ argv, api: API, data: DATA, memoryMb: process.env.MEMORY_MB ?? '1024', commit: execSync('git rev-parse --short HEAD', { cwd: SERVER_REPO }).toString().trim(), branch: execSync('git rev-parse --abbrev-ref HEAD', { cwd: SERVER_REPO }).toString().trim(), harness: execSync('git rev-parse --short HEAD', { cwd: REPO }).toString().trim() }, null, 1));
  if (flag('baseline') && PROBE !== 'none') {
    // (the client against the server with nobody else on: what the steps are compared with)
    const dir = path.join(OUT, 'baseline');
    fs.mkdirSync(dir, { recursive: true });
    const b = await Promise.all((PROBE === 'both' ? ['desktop', 'phone'] : [PROBE]).map((kind) => runProbe(kind, dir, SECONDS)));
    fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify(b, null, 1));
    log(`baseline: ${b.map((p) => p ? `${p.kind} ${p.fpsMedian} fps, slowest 1% ${p.slowMsMedian} ms` : 'probe failed').join('; ')}`);
  }
  // --stop-on-fail: a step that fails is run once more, and the run stops if it fails again. --stop-ignore: fails that don't count for
  // that (the start of their text, comma-separated: say "worst tick", where every size fails it).
  const ignore = opt('stop-ignore', '').split(',').map((s) => s.trim()).filter(Boolean);
  const failing = (s: Record<string, unknown>) => (s.fails as string[]).filter((f) => !ignore.some((i) => f.startsWith(i)));
  for (let k = 0, n = 1; k < STEPS.length && !interrupted; k++) {
    let s = await step(STEPS[k], n++);
    rows.push(s);
    if (flag('stop-on-fail') && failing(s).length) {
      log(`step at ${STEPS[k]} players failed (${failing(s).join('; ')}): once more to make sure`);
      await sleep(10_000);
      s = await step(STEPS[k], n++);
      rows.push({ ...s, rerun: true });
      if (failing(s).length) { log(`stopping: ${STEPS[k]} players failed twice`); break; }
    }
    if (k < STEPS.length - 1) await sleep(10_000); // (the last step's players leave)
  }
} catch (e) {
  log(`run failed: ${(e as Error).stack}`);
}
await finish(0);
async function finish(code: number): Promise<void> {
  if (finishing) return;
  finishing = true;
  if (!EXTERNAL) await stopServer();
  const g = (o: unknown, p: string) => p.split('.').reduce<unknown>((v, k) => (v as Record<string, unknown> | undefined)?.[k], o);
  const cols = ['players', 'rerun', 'pass', 'pcLimited', 'joined', 'tickMs.median', 'tickMs.p95', 'tickMaxMs.max', 'stepMs.median', 'sendMs.median', 'syncMs.median', 'syncMs.max', 'heapMb.max', 'rssMb.max', 'serverCpuPct.median', 'pcCpuPct.median', 'wireKBps.median', 'wireKBps.max', 'edits.sent', 'edits.ok', 'edits.refused', 'edits.lost', 'edits.ms.median', 'edits.ms.p95', 'seenByOthersMs.median', 'seenByOthersMs.p95', 'joinMs.median', 'joinWorldMs.median', 'client.desktopFps', 'client.desktopSlowMs', 'client.phoneFps', 'client.phoneSlowMs'];
  fs.writeFileSync(path.join(OUT, 'summary.csv'), [cols.join(',') + ',fails', ...rows.map((r) => cols.map((c) => String(g(r, c) ?? '')).join(',') + `,"${(r.fails as string[]).join('; ')}"`)].join('\n') + '\n');
  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(rows, null, 1));
  log(`done: ${OUT}`);
  process.exit(code);
}
