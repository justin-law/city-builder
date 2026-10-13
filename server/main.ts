/**
 * The game server: one shared region, simulated here and nowhere else.
 *
 *   npm run build && npm run server        (PORT, default 8787; DATA_DIR, default ./data)
 *
 * It serves the built game (dist/) and a WebSocket on the same port. Players
 * send commands (src/online/commands.ts); the server checks them against the
 * land rules, applies them to the world and tells everyone. The city grows and
 * the traffic runs whether or not anyone is connected, at normal speed.
 * The world is saved to DATA_DIR/region.json ten seconds after any change,
 * every few minutes, and on exit.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { SIM_DT, TICK_MS } from '../src/config';
import { CONTROL_CODE } from '../src/net/lanes';
import { applyCommand } from '../src/online/commands';
import { VEHICLE_FLOATS, type FromServer, type PlayerInfo, type ToServer } from '../src/online/protocol';
import { TrafficSim } from '../src/sim/traffic';
import { buildRegion } from '../src/world/region';
import { fromSave, toSave, type SaveData } from '../src/world/save';
import { World } from '../src/world/world';

const PORT = Number(process.env.PORT ?? 8787);
const DATA = path.resolve(process.env.DATA_DIR ?? 'data');
const FILE = path.join(DATA, 'region.json');
const DIST = path.resolve('dist');
/** Vehicles are only sent to a player whose view is narrower than this, and at most this many. */
const MAX_VIEW = 4500, MAX_VEHICLES = 4000;

// ---------------------------------------------------------------- the world
const world = new World();
const sim = new TrafficSim();
const names = new Map<string, string>();
let startClock: number | null = null;
if (fs.existsSync(FILE)) {
  const d = JSON.parse(fs.readFileSync(FILE, 'utf8')) as { save: SaveData; players: [string, string][] };
  fromSave(d.save, world);
  for (const [id, name] of d.players) names.set(id, name);
  startClock = d.save.clock;
  console.log(`Loaded ${FILE}: ${world.buildings.size} buildings, ${world.net.segs.size} road segments, ${names.size} players`);
} else {
  buildRegion(world);
  console.log('New region built');
}
const plots = world.plots!;
let changed = true; // the world differs from what the simulation and the players have
world.onChange = () => { changed = true; };
world.commit();
if (startClock !== null) sim.gameTime = startClock;

function save(): void {
  fs.mkdirSync(DATA, { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ save: toSave(world, 'region', sim.gameTime), players: [...names] }));
  fs.renameSync(tmp, FILE);
}

// ---------------------------------------------------------------- players
interface Client { ws: WebSocket; id: string; known: Set<number>; view: { x0: number; x1: number; y0: number; y1: number } | null }
const clients = new Set<Client>();
const send = (c: Client, m: FromServer) => { if (c.ws.readyState === c.ws.OPEN) c.ws.send(JSON.stringify(m)); };
const all = (m: FromServer) => { for (const c of clients) send(c, m); };
const online = () => new Set([...clients].map((c) => c.id));

function playerList(): PlayerInfo[] {
  const on = online(), count = new Map<string, number>();
  for (const who of plots.owner.values()) count.set(who, (count.get(who) ?? 0) + 1);
  return [...names].map(([id, name]) => ({ id, name, online: on.has(id), plots: count.get(id) ?? 0 }));
}

let junctions = { nodes: [] as number[], control: [] as number[], heads: [] as number[] };
let headRefs: [number, number][] = [];
/** A number for every vehicle that stays the same for as long as the server runs. */
const ids = new Map<string, number>();
let vehicleIds = new Int32Array(0);

function sendWorld(c: Client): void {
  const add = [...world.buildings.values()].filter((b) => !c.known.has(b.id));
  const remove = [...c.known].filter((id) => !world.buildings.has(id));
  const full = c.known.size === 0;
  for (const b of add) c.known.add(b.id);
  for (const id of remove) c.known.delete(id);
  send(c, { type: 'world', full, net: world.net.snapshot(), netVersion: world.net.version, add, remove, plots: plots.save(), junctions });
}

/** Push the world into the simulation and out to the players. */
function sync(): void {
  changed = false;
  sim.setWorld(world.simData());
  headRefs = [];
  const heads: number[] = [];
  sim.g.junctions.forEach((j, ji) => { for (const h of j.heads) { headRefs.push([ji, h.phase]); heads.push(h.x, h.y, h.h, h.a); } });
  junctions = { nodes: sim.g.junctions.map((j) => j.node), control: sim.g.junctions.map((j) => CONTROL_CODE[j.control]), heads };
  vehicleIds = Int32Array.from(sim.keys, (k) => ids.get(k) ?? ids.set(k, ids.size + 1).get(k)!);
  for (const c of clients) sendWorld(c);
  // Save soon after a change (as well as every few minutes), so a crash loses little.
  clearTimeout(saveSoon);
  saveSoon = setTimeout(save, 10_000);
}
let saveSoon: ReturnType<typeof setTimeout> | undefined;

// ---------------------------------------------------------------- the clock
world.growth.onBonus = (amount) => world.economy.earn(amount, 'deals');
world.economy.onHour = (h) => {
  const segVolume = new Map<number, number>();
  sim.g.edges.forEach((e, i) => segVolume.set(e.seg, (segVolume.get(e.seg) ?? 0) + (sim.edgeVol[i] ?? 0)));
  const s = sim.stats();
  world.living.hour({ segVolume, avgTrip: s.avgTrip });
  const before = world.buildings.size, nv = world.net.version;
  const news = world.growth.hour(h, { drivers: s.drivers, employed: s.employed, speed: world.economy.speedEma, approval: world.economy.approval, segVolume });
  world.growth.deals = []; // corporate deals aren't offered online yet
  if (world.buildings.size !== before || world.net.version !== nv) world.commit();
  for (const text of news) if (!/offer for you/.test(text)) all({ type: 'news', text });
  plots.hour(online());
  const homes: number[] = [];
  for (const b of world.buildings.values()) if (b.households > 0) homes.push(b.id, b.wealth ?? 1, b.desire ?? 60);
  all({ type: 'homes', homes });
};
world.economy.onDay = () => save();

/** Between the hourly rounds, zoned land fills a little every ten game minutes (40 real seconds). */
const PULSE = 600;
let lastPulse = -1;
function pulse(): void {
  const k = Math.floor(sim.gameTime / PULSE);
  if (k === lastPulse) return;
  const first = lastPulse < 0;
  lastPulse = k;
  if (first) return;
  const segVolume = new Map<number, number>();
  sim.g.edges.forEach((e, i) => segVolume.set(e.seg, (segVolume.get(e.seg) ?? 0) + (sim.edgeVol[i] ?? 0)));
  const s = sim.stats(), before = world.buildings.size;
  const news = world.growth.pulse({ drivers: s.drivers, employed: s.employed, speed: world.economy.speedEma, approval: world.economy.approval, segVolume }, PULSE / 3600);
  if (world.buildings.size !== before) world.commit();
  for (const text of news) all({ type: 'news', text });
}

let positions = new Float32Array(0);
let ticks = 0;
function tick(): void {
  if (changed) sync();
  sim.step(SIM_DT);
  // Vehicles, to each player whose view is close enough to see them.
  if (clients.size) {
    if (positions.length < sim.n * 4) positions = new Float32Array(sim.n * 6);
    const P = positions;
    sim.writePositions(P.subarray(0, sim.n * 4));
    for (const c of clients) {
      const v = c.view;
      if (!v || v.x1 - v.x0 > MAX_VIEW || v.y1 - v.y0 > MAX_VIEW || c.ws.bufferedAmount > 2e6) continue;
      const out = new Float32Array(3 + MAX_VEHICLES * VEHICLE_FLOATS), counts = new Uint32Array(out.buffer, 0, 3);
      let o = 3, total = 0;
      for (let i = 0; i < sim.n && total < MAX_VEHICLES; i++) {
        const x = P[i * 4], h = P[i * 4 + 1], z = P[i * 4 + 2];
        if (h < -100 || x < v.x0 || x > v.x1 || -z < v.y0 || -z > v.y1) continue;
        counts[i < sim.nCars ? 0 : i < sim.nPeople ? 1 : 2]++;
        out[o++] = vehicleIds[i]; out[o++] = x; out[o++] = h; out[o++] = z; out[o++] = P[i * 4 + 3];
        total++;
      }
      c.ws.send(out.subarray(0, o), { binary: true });
    }
  }
  if (ticks++ % 10) return;
  // Once a second: the books, and the numbers for everyone's top bar.
  const stats = sim.stats();
  const occ = new Int32Array(sim.buildings.length * 2);
  for (let b = 0; b < sim.buildings.length; b++) { const u = sim.occupancy(b); occ[b * 2] = u.used; occ[b * 2 + 1] = u.total; }
  pulse();
  world.economy.update(stats, sim.visits, Int32Array.from(sim.buildings, (b) => b.id), occ, world.net, world.buildings, world.version);
  const lights = headRefs.map(([j, ph]) => (sim.sigPhase[j] !== ph || sim.sigStage[j] === 2 ? 0 : sim.sigStage[j] === 1 ? 1 : 2));
  for (const c of clients) send(c, { type: 'tick', stats, approval: world.economy.approval, demand: world.growth.demand, influence: plots.as(c.id).influence, lights });
}
setInterval(tick, TICK_MS);
setInterval(save, 5 * 60 * 1000);
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { save(); process.exit(0); });

// ---------------------------------------------------------------- http + websocket
const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (url.pathname === '/health') { res.end(JSON.stringify({ players: clients.size, buildings: world.buildings.size, vehicles: sim.n, stepMs: sim.lastStepMs })); return; }
  const file = path.join(DIST, path.normalize(url.pathname === '/' ? 'index.html' : url.pathname));
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.statusCode = 404; res.end('Not found'); return; }
  res.setHeader('Content-Type', MIME[path.extname(file)] ?? 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});
const wss = new WebSocketServer({ server, maxPayload: 1 << 20 });
wss.on('connection', (ws) => {
  let c: Client | null = null;
  ws.on('message', (raw) => {
    let m: ToServer;
    try { m = JSON.parse(String(raw)) as ToServer; } catch { return; }
    if (m.type === 'hello') {
      if (c || typeof m.id !== 'string' || m.id.length < 8 || m.id.length > 64) return;
      names.set(m.id, String(m.name || 'Mayor').slice(0, 24));
      c = { ws, id: m.id, known: new Set(), view: null };
      clients.add(c);
      send(c, { type: 'welcome', you: m.id, players: playerList() });
      sendWorld(c);
      all({ type: 'players', players: playerList() });
      console.log(`${names.get(m.id)} joined (${clients.size} online)`);
      return;
    }
    if (!c) return;
    if (m.type === 'view') {
      const ok = [m.x0, m.x1, m.y0, m.y1].every((v) => Number.isFinite(v));
      c.view = ok ? { x0: m.x0 - 60, x1: m.x1 + 60, y0: m.y0 - 60, y1: m.y1 + 60 } : null;
    } else if (m.type === 'cmd') {
      plots.as(c.id);
      let r: ReturnType<typeof applyCommand>;
      try { r = applyCommand(world, m.cmd); } catch (e) { r = { ok: false, text: 'That did not work.' }; console.error('command failed', m.cmd, e); }
      if (r.ok) { world.commit(); if (m.cmd.t === 'claim') all({ type: 'players', players: playerList() }); }
      if (r.text) send(c, { type: 'result', ok: r.ok, text: r.text });
    }
  });
  ws.on('close', () => {
    if (!c) return;
    clients.delete(c);
    all({ type: 'players', players: playerList() });
    console.log(`${names.get(c.id)} left (${clients.size} online)`);
  });
});
server.listen(PORT, () => console.log(`One More Lane server on http://localhost:${PORT}`));
