/**
 * Many players at once against a running server: each signs in as a guest, looks at a different part of
 * the map (panning about like a person does), and every other one claims a plot and lays a street now
 * and then (BUILD=0: nobody builds). Reports what the server's ticks cost (from /health) and what each
 * player was sent.
 *
 *   DATA_DIR=data-nyc npm start                        (or SYNC=all for the old send-everything-to-everyone)
 *   node --import tsx scripts/load-test.mts [players=50] [seconds=60] [server=http://localhost:8787]
 */
import WebSocket from 'ws';
import { straight } from '../src/net/geometry';
import type { FromServer } from '../src/online/protocol';
import { isMapId, setMap } from '../src/world/maps';
import { PLOT, Plots, plotsOnSharedRoads } from '../src/world/plots';

const N = Number(process.argv[2] ?? 50), SECONDS = Number(process.argv[3] ?? 60), API = (process.argv[4] ?? 'http://localhost:8787').replace(/\/$/, '');
const WS = API.replace(/^http/, 'ws');
/** BUILD=0: nobody builds (only looking about), to measure what players cost apart from the rebuilds after edits. */
const BUILD = process.env.BUILD !== '0';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rng = (seed: number) => () => ((seed = Math.imul(seed ^ (seed >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296;

interface Bot { ws: WebSocket; bytes: number; messages: number; worldBytes: number; built: number; plot: number; x: number; y: number }
const bots: Bot[] = [];
let measuring = false;

async function guest(i: number): Promise<string> {
  for (let k = 0; k < 5; k++) {
    // (each bot as if from its own address: the server lets one address make ten accounts a minute)
    const r = (await (await fetch(`${API}/api/guest`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.0.${i >> 8}.${i & 255}` }, body: '{}' })).json()) as { ok: boolean; token?: string };
    if (r.ok && r.token) return r.token;
  }
  throw new Error('could not make a guest');
}

let plotsList: number[] = [];
const plots = new Plots();
async function start(i: number): Promise<void> {
  const token = await guest(i);
  const ws = new WebSocket(WS);
  const b: Bot = { ws, bytes: 0, messages: 0, worldBytes: 0, built: 0, plot: -1, x: 0, y: 0 };
  bots.push(b);
  const r = rng(i * 7919 + 13);
  ws.on('message', (data, binary) => {
    const len = (data as Buffer).length;
    if (measuring) { b.bytes += len; b.messages++; }
    if (binary) return;
    const m = JSON.parse(String(data)) as FromServer;
    if (m.type === 'welcome') {
      if (isMapId(m.map ?? 'region')) setMap(m.map ?? 'region');
      if (!plotsList.length) plotsList = [...plotsOnSharedRoads()].filter((k) => plots.classOf(k) !== 'core').sort((a, b2) => a - b2);
      b.plot = plotsList[Math.floor((i * plotsList.length) / N + r() * 3) % plotsList.length];
      const c = plots.corner(b.plot);
      b.x = c.x + PLOT / 2; b.y = c.y + PLOT / 2;
      if (BUILD && i % 2 === 0) ws.send(JSON.stringify({ type: 'cmd', cmd: { t: 'claim', plot: b.plot } }));
    } else if (m.type === 'world' && measuring) b.worldBytes += len;
  });
  await new Promise<void>((res, rej) => { ws.on('open', () => res()); ws.on('error', rej); });
  ws.send(JSON.stringify({ type: 'hello', token }));
  // Look about: a view the size of a laptop screen at a middling zoom, wandering round the town.
  setInterval(() => {
    if (b.plot < 0) return;
    b.x += (r() - 0.5) * 120; b.y += (r() - 0.5) * 120;
    ws.send(JSON.stringify({ type: 'view', x0: b.x - 1100, x1: b.x + 1100, y0: b.y - 650, y1: b.y + 650 }));
  }, 400);
  // Builders: a street on their plot every 15 seconds or so.
  if (BUILD && i % 2 === 0) setInterval(() => {
    if (b.plot < 0) return;
    const c = plots.corner(b.plot), y = c.y + 40 + r() * 420;
    ws.send(JSON.stringify({ type: 'cmd', cmd: { t: 'road', c: straight({ x: c.x + 30, y }, { x: c.x + 470, y }), type: 'street', level: 0, bridge: 'auto' } }));
    b.built++;
  }, 12_000 + r() * 6000);
}

const health = async () => (await (await fetch(`${API}/health`)).json()) as Record<string, number | string | number[]>;
console.log(`${N} players against ${API} for ${SECONDS} s`, await health());
for (let i = 0; i < N; i++) { await start(i); if (i % 10 === 9) await sleep(200); }
console.log('all connected; settling for 15 s');
await sleep(15_000);
measuring = true;
const samples: { tickMs: number; tickMaxMs: number; sendMs: number }[] = [];
const t0 = Date.now();
while (Date.now() - t0 < SECONDS * 1000) {
  await sleep(2000);
  const h = await health();
  samples.push({ tickMs: Number(h.tickMs), tickMaxMs: Number(h.tickMaxMs), sendMs: Number(h.sendMs) });
}
measuring = false;
const h = await health();
const secs = (Date.now() - t0) / 1000, avg = (f: (s: typeof samples[0]) => number) => samples.reduce((a, s) => a + f(s), 0) / samples.length;
const perPlayer = bots.map((b) => b.bytes / secs / 1024).sort((a, b) => a - b);
console.log(JSON.stringify({
  players: N, seconds: Math.round(secs), map: h.map, sync: h.sync, buildings: h.buildings, vehicles: h.vehicles,
  tickMs: +avg((s) => s.tickMs).toFixed(2), tickMaxMs: Math.max(...samples.map((s) => s.tickMaxMs)), sendMs: +avg((s) => s.sendMs).toFixed(2), stepMs: h.stepMs, memoryMb: h.memoryMb,
  perPlayerKBps: { median: +perPlayer[perPlayer.length >> 1].toFixed(1), max: +perPlayer[perPlayer.length - 1].toFixed(1) },
  worldKBperPlayer: +(bots.reduce((a, b) => a + b.worldBytes, 0) / bots.length / 1024).toFixed(1),
  streetsBuilt: bots.reduce((a, b) => a + b.built, 0),
}, null, 1));
for (const b of bots) b.ws.close();
process.exit(0);
