/**
 * The game server: one shared region, simulated here and nowhere else.
 *
 *   npm run build && npm start        (PORT, default 8787; DATA_DIR, default ./data)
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
import zlib from 'node:zlib';
import { WebSocketServer, type WebSocket } from 'ws';
import { SIM_DT, TICK_MS } from '../src/config';
import { applyCommand } from '../src/online/commands';
import { ROAD_TYPES } from '../src/net/roadTypes';
import { randomBytes } from 'node:crypto';
import { closeGaps, layPieces, type RoadPiece } from '../src/world/repair';
import { packVehicles, type FromServer, type PlayerInfo, type ToServer } from '../src/online/protocol';
import { junctionInfo, occupancies, parkedIn, segVolumes, signalLights, type HeadRefs } from '../src/sim/report';
import { fleetOf, N_FLEETS } from '../src/sim/fleets';
import { TrafficSim } from '../src/sim/traffic';
import { MONEY, splitAtPlotBorders } from '../src/world/plots';
import { flowNet, perRealHour, Treasury, type Flow } from '../src/world/treasury';
import { fmt } from '../src/world/economy';
import { Accounts } from './accounts';
import { addMissingServices, buildRegion, DOWNTOWN_DESIGN, rebuildDowntown } from '../src/world/region';
import { fromSave, SAVE_VERSION, toSave, type SaveData } from '../src/world/save';
import { TIER_INFLUENCE, TIERS } from '../src/world/goals';
import { handleAdmin, serverLog, type AdminContext } from './admin';
import { Backups } from './backups';
import { terrainStamps } from '../src/world/water';
import { hillStamps } from '../src/world/hills';
import { foliageStamps } from '../src/world/foliage';
import { World } from '../src/world/world';
import { ZONING_RULES } from '../src/world/rules';
import { ONLINE_UNLOCKS } from '../src/world/unlocks';

const PORT = Number(process.env.PORT ?? 8787);
const DATA = path.resolve(process.env.DATA_DIR ?? 'data');
const FILE = path.join(DATA, 'region.json');
const DIST = path.resolve('dist');
/** Vehicles are only sent to a player whose view is narrower than this, and at most this many. */
const MAX_VIEW = 4500, MAX_VEHICLES = 4000;

// ---------------------------------------------------------------- the world
const world = new World();
world.zoningRules = ZONING_RULES.online; // (see rules.ts and docs/zoning-rules.md)
world.unlocks = ONLINE_UNLOCKS; // (every road open online; zoning and buildings still open by tier)
const sim = new TrafficSim();
const names = new Map<string, string>();
let startClock: number | null = null;
/** When each player was last connected (real time). */
const seen = new Map<string, number>();
const backups = new Backups(DATA);
if (fs.existsSync(FILE)) {
  backups.take('start'); // before anything is changed or written: a bad deploy can always be rolled back
  let d: { save: SaveData; players: [string, string][]; seen?: [string, number][] };
  try {
    d = JSON.parse(fs.readFileSync(FILE, 'utf8')) as typeof d;
    fromSave(d.save, world); // (brings older save formats up to date: see migrate in save.ts)
  } catch (e) {
    // Never start a fresh world over one that failed to load: stop, and leave the file for a person to look at.
    console.error(`Could not load ${FILE}. The file has been left alone; a copy is in ${path.join(DATA, 'backups')}.`, e);
    process.exit(1);
  }
  for (const [id, name] of d.players) names.set(id, name);
  for (const [id, t] of d.seen ?? []) seen.set(id, t);
  startClock = d.save.clock;
  console.log(`Loaded ${FILE}: ${world.buildings.size} buildings, ${world.net.segs.size} road segments, ${names.size} players`);
} else {
  buildRegion(world);
  console.log('New region built');
}
// A region saved with an older downtown gets the current one, once (the rest of the map is left as it is).
if (world.downtownDesign < DOWNTOWN_DESIGN) {
  const before = world.buildings.size;
  if (rebuildDowntown(world)) console.log(`Rebuilt downtown to design ${DOWNTOWN_DESIGN}: ${before} buildings before, ${world.buildings.size} now`);
  else console.log('Downtown left as it is: a player holds land inside it.');
}
// A region saved before sewage works and elementary schools existed gets what a new one starts with, once.
{
  const n = addMissingServices(world);
  if (n) console.log(`Added ${n} sewage works and schools the region was saved without`);
}
const plots = world.plots!;
const treasury = new Treasury(world);
fs.mkdirSync(DATA, { recursive: true });
const accounts = new Accounts(path.join(DATA, 'accounts.json'));
// Worlds saved before roads were cut at plot borders: cut them now, and clear zoning that had spilled
// onto frontage nobody holds (a long shared avenue used to be zoned as one piece).
{
  const cuts = splitAtPlotBorders(world.net), cleared = plots.clearUnheldZones(world.net);
  if (cuts || cleared) console.log(`Tidied the road network: ${cuts} cuts at plot borders, ${cleared} unheld zoned sides cleared`);
}
let changed = true; // the world differs from what the simulation and the players have
world.onChange = () => { changed = true; };
world.commit();
if (startClock !== null) sim.gameTime = startClock;

function save(): void {
  fs.mkdirSync(DATA, { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ save: toSave(world, 'region', sim.gameTime), players: [...names], seen: [...seen] }));
  fs.renameSync(tmp, FILE);
  savedAt = Date.now();
}

let savedAt = 0;
setInterval(() => { save(); backups.take('daily'); }, 24 * 3600 * 1000);

// ---------------------------------------------------------------- players
interface Client {
  ws: WebSocket; id: string; known: Set<number>; view: { x0: number; x1: number; y0: number; y1: number } | null; deals: string;
  /** Are vehicles being sent to this player now, and which standing ones do they hold (id -> the tick it was last seen standing)? */
  streaming: boolean; standing: Map<number, number>;
  /** The roads and the land this player was last sent (see netRev, plotsKey); `stale` = the world changed while their tab was hidden. */
  netRev: number; plotsKey: string; stale: boolean;
}
/** Each player's last few edits that can still be taken back (kept until the server restarts). */
const undos = new Map<string, { at: number; undo: () => string | null; terrain?: boolean; hills?: boolean; foliage?: boolean }[]>();
const UNDO_KEEP = 20, UNDO_MS = 10 * 60 * 1000;
const clients = new Set<Client>();
/** Bytes sent since the server started, by kind (text is counted before it is compressed on the wire): for the admin page. */
const sent = { vehicles: 0, text: 0, files: 0 };
const send = (c: Client, m: FromServer) => { if (c.ws.readyState !== c.ws.OPEN) return; const s = JSON.stringify(m); sent.text += s.length; c.ws.send(s); };
const all = (m: FromServer) => { for (const c of clients) send(c, m); };
const online = () => new Set([...clients].map((c) => c.id));

function playerList(): PlayerInfo[] {
  const on = online(), count = new Map<string, number>();
  for (const who of plots.owner.values()) count.set(who, (count.get(who) ?? 0) + 1);
  return [...names].map(([id, name]) => ({ id, name, online: on.has(id), plots: count.get(id) ?? 0, tier: TIERS[world.goals.tierOf(id)].name }));
}

let junctions = { nodes: [] as number[], control: [] as number[], heads: [] as number[] };
let headRefs: HeadRefs = [];
/** A number for every vehicle that stays the same for as long as the server runs. */
const ids = new Map<string, number>();
let vehicleIds = new Int32Array(0);

function sendWorld(c: Client): void {
  const add = [...world.buildings.values()].filter((b) => !c.known.has(b.id));
  const remove = [...c.known].filter((id) => !world.buildings.has(id));
  const full = c.known.size === 0;
  for (const b of add) c.known.add(b.id);
  for (const id of remove) c.known.delete(id);
  // The roads and the land are sent only when they have changed: most updates are a building or two going up.
  const roads = c.netRev !== netRev, key = [...plots.owner].join(), land = c.plotsKey !== key;
  c.netRev = netRev; c.plotsKey = key; c.stale = false;
  send(c, { type: 'world', full, netVersion: world.net.version, add, remove, routes: world.routes, districts: world.districts.save(), ...(roads ? { net: world.net.snapshot(), junctions } : {}), ...(land ? { plots: plots.save() } : {}) });
}
/** Goes up whenever the roads, their zoning or their junctions change. */
let netRev = 0, netWas = '';

/** Push the world into the simulation and out to the players. */
function sync(): void {
  changed = false;
  sim.setWorld(world.simData());
  const j = junctionInfo(sim);
  headRefs = j.refs;
  junctions = { nodes: [...j.info.nodes], control: [...j.info.control], heads: [...j.info.heads] };
  vehicleIds = Int32Array.from(sim.keys, (k) => ids.get(k) ?? ids.set(k, ids.size + 1).get(k)!);
  const netNow = JSON.stringify(world.net.snapshot());
  if (netNow !== netWas) { netWas = netNow; netRev++; }
  // A player whose tab is in the background is brought up to date when they look again.
  for (const c of clients) if (c.view) sendWorld(c); else c.stale = true;
  // Save soon after a change (as well as every few minutes), so a crash loses little.
  clearTimeout(saveSoon);
  saveSoon = setTimeout(save, 10_000);
}
let saveSoon: ReturnType<typeof setTimeout> | undefined;

// ---------------------------------------------------------------- the clock
world.growth.onBonus = (amount, deal) => { if (deal.for) plots.pay(deal.for, amount); };
/** Tiers and requests: promote, pay, ask; then tell each player where their town stands. */
function goalsHour(): void {
  const on = online();
  for (const p of on) plots.grant(p, world.goals.tierOf(p) * TIER_INFLUENCE);
  const before = playerList().map((p) => p.tier).join();
  const news = world.goals.hour(on, (p, cash, influence) => { plots.pay(p, cash); plots.grant(p, influence); }, (p) => names.get(p) ?? 'A mayor', (p) => plots.cashOf(p));
  for (const n of news) {
    for (const c of clients) {
      if (c.id === n.player) send(c, { type: 'news', text: n.text });
      else if (n.all) send(c, { type: 'news', text: n.all });
    }
  }
  if (playerList().map((p) => p.tier).join() !== before) all({ type: 'players', players: playerList() });
  for (const c of clients) send(c, { type: 'goals', goals: world.goals.view(c.id) });
}

/** What each player was last sent of their goals card: between the hours it is sent again when it has changed (progress bars move). */
const goalsSent = new WeakMap<Client, string>();
function refreshGoals(): void {
  for (const c of clients) {
    const goals = world.goals.view(c.id), key = JSON.stringify(goals);
    if (goalsSent.get(c) === key) continue;
    goalsSent.set(c, key);
    send(c, { type: 'goals', goals });
  }
}

/** Tell each player about the corporate offers on their land, when they change. */
function sendDeals(): void {
  for (const c of clients) {
    const mine = world.growth.deals.filter((d) => d.for === c.id), key = JSON.stringify(mine);
    if (key === c.deals) continue;
    c.deals = key;
    send(c, { type: 'deals', deals: mine });
  }
}
world.economy.onHour = (h) => {
  const segVolume = segVolumes(sim);
  const s = sim.stats();
  world.living.hour({ segVolume, avgTrip: s.avgTrip });
  world.stats.measureFlow(sim.g.edges.map((e, i) => ({ seg: e.seg, ratio: sim.edgeSpeed[i] / e.speed, cars: sim.edgeVol[i] })));
  const before = world.buildings.size, nv = world.net.version;
  const news = world.growth.hour(h, { drivers: s.drivers, employed: s.employed, speed: world.economy.speedEma, approval: world.economy.approval, segVolume });
  world.growth.deals = world.growth.deals.filter((d) => d.for); // (an offer for land nobody holds has nobody to take it)
  if (world.buildings.size !== before || world.net.version !== nv) world.commit();
  for (const text of news) if (!/offer for you/.test(text)) all({ type: 'news', text });
  sendDeals();
  plots.hour(online());
  goalsHour();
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
  if (first) { world.growth.refreshDemand(sim.stats().drivers); return; } // the meters are right from the first second
  const segVolume = segVolumes(sim);
  const s = sim.stats(), before = world.buildings.size;
  const news = world.growth.pulse({ drivers: s.drivers, employed: s.employed, speed: world.economy.speedEma, approval: world.economy.approval, segVolume }, PULSE / 3600);
  if (world.buildings.size !== before) world.commit();
  for (const text of news) all({ type: 'news', text });
}

let positions = new Float32Array(0), before = new Float32Array(0);
const none = (): number[][] => Array.from({ length: N_FLEETS }, () => []);
let ticks = 0;
function tick(): void {
  if (changed) sync();
  sim.step(SIM_DT);
  // Vehicles, to each player whose view is close enough to see them: the moving ones every time,
  // the standing ones once (see packVehicles). Bytes sent are most of what this server costs to run.
  if (clients.size) {
    if (positions.length < sim.n * 4) positions = new Float32Array(sim.n * 6);
    const P = positions;
    sim.writePositions(P.subarray(0, sim.n * 4));
    const fresh = before.length !== sim.n * 4; // (the vehicles were renumbered: nothing to compare with)
    for (const c of clients) {
      const v = c.view;
      if (!v || v.x1 - v.x0 > MAX_VIEW || v.y1 - v.y0 > MAX_VIEW) {
        // Looking from too far to see cars, or not looking at all: one message to clear them, then silence.
        if (c.streaming) { c.streaming = false; c.standing.clear(); c.ws.send(packVehicles(true, { x: 0, z: 0 }, none(), none(), []), { binary: true, compress: false }); }
        continue;
      }
      if (c.ws.bufferedAmount > 2e6) continue;
      const reset = !c.streaming;
      c.streaming = true;
      const moving = none(), standing = none(), gone: number[] = [];
      let nMoving = 0, nStanding = 0;
      for (let i = 0; i < sim.n; i++) {
        const x = P[i * 4], h = P[i * 4 + 1], z = P[i * 4 + 2];
        if (h < -100 || x < v.x0 || x > v.x1 || -z < v.y0 || -z > v.y1) continue;
        const id = vehicleIds[i], kind = fleetOf(sim.fleetEnds, i);
        const still = !fresh && Math.abs(x - before[i * 4]) + Math.abs(z - before[i * 4 + 2]) + Math.abs(h - before[i * 4 + 1]) < 0.005;
        if (!still) {
          if (nMoving++ >= MAX_VEHICLES) continue;
          c.standing.delete(id);
          moving[kind].push(id, x, h, z, P[i * 4 + 3]);
        } else if (c.standing.has(id)) c.standing.set(id, ticks);
        else if (nStanding++ < MAX_VEHICLES) { // (any over the limit go in the next message)
          c.standing.set(id, ticks);
          standing[kind].push(id, x, h, z, P[i * 4 + 3]);
        }
      }
      // Standing vehicles this player holds that are no longer standing in view.
      for (const [id, seenAt] of c.standing) if (seenAt !== ticks) { c.standing.delete(id); if (gone.length < 60000) gone.push(id); }
      const msg = packVehicles(reset, { x: (v.x0 + v.x1) / 2, z: -(v.y0 + v.y1) / 2 }, moving, standing, gone);
      sent.vehicles += msg.byteLength;
      c.ws.send(msg, { binary: true, compress: false });
    }
    if (before.length !== sim.n * 4) before = new Float32Array(sim.n * 4);
    before.set(P.subarray(0, sim.n * 4));
  }
  if (ticks++ % 10) return;
  // Once a second: the books, and the numbers for everyone's top bar.
  const stats = sim.stats();
  pulse();
  world.economy.update(stats, sim.visits, Int32Array.from(sim.buildings, (b) => b.id), occupancies(sim), world.net, world.buildings, world.version);
  // Everyone's books: taxes in, upkeep out (for fifteen minutes after a mayor leaves, then they freeze).
  const now = Date.now(), lineIds = sim.lineIds();
  if (booksAt.clock >= 0 && sim.gameTime > booksAt.clock) {
    treasury.step(sim.gameTime - booksAt.clock, (now - booksAt.real) / 1000, online(), sim.buildings.map((b, k) => [b.id, sim.visits[k]] as [number, number]), lineIds.map((id, k) => [id, sim.lineRides[k]] as [number, number]));
  }
  booksAt = { clock: sim.gameTime, real: now };
  if (clients.size && ticks % 300 === 151) refreshGoals(); // (every 30 s, off the beat of the other periodic messages)
  const lights = [...signalLights(sim, headRefs)];
  // Every three seconds: how the roads are flowing (the traffic view, and the road inspector).
  if (clients.size && ticks % 30 === 1) {
    const speed: number[] = [], cars: number[] = [];
    sim.g.edges.forEach((e, i) => { speed.push(Math.round(255 * Math.max(0, Math.min(1, sim.edgeSpeed[i] / e.speed)))); cars.push(Math.round(sim.edgeVol[i] * 10)); });
    // Whose traffic it is: the town most of each road's cars live in (smoothed over half a minute or so).
    const towns = [...new Set(plots.owner.values())].sort(), G = towns.length + 1, E = sim.g.edges.length;
    if (origins.length !== E * G || originKey !== `${world.version}:${towns.join()}`) {
      origins = new Float32Array(E * G);
      originKey = `${world.version}:${towns.join()}`;
      const index = new Map(towns.map((id, k) => [id, k + 1]));
      homeGroup = Uint8Array.from(sim.buildings, (b) => index.get(plots.ownerAt(b) ?? '') ?? 0);
    }
    for (let k = 0; k < origins.length; k++) origins[k] *= 0.8;
    sim.edgeOrigins(homeGroup, G, origins);
    const who: number[] = [], load = new Array<number>(G).fill(0);
    for (let e = 0; e < E; e++) {
      let best = 0, total = 0;
      for (let g = 0; g < G; g++) { const n = origins[e * G + g]; total += n; load[g] += n * 0.2; if (n > origins[e * G + best]) best = g; }
      who.push(total < 0.5 ? 255 : best);
    }
    const occ = occupancies(sim);
    for (const c of clients) if (c.view) {
      send(c, { type: 'edges', netVersion: world.net.version, speed, cars, towns, who, load: load.map((n) => Math.round(n)) });
      send(c, { type: 'parked', parked: parkedIn(sim, occ, c.view) });
    }
  }
  for (const c of clients) if (c.view) send(c, { type: 'tick', stats, approval: world.economy.approval, mood: world.economy.mood(), demand: world.growth.demand, influence: plots.as(c.id).influence, lights, money: { cash: plots.cash, hour: hourly(treasury.flowOf(c.id)) } });
}
let booksAt = { clock: -1, real: 0 };
/** Cars on each road by the town they live in (edges x groups, decaying), and each building's group. */
let origins = new Float32Array(0), originKey = '', homeGroup = new Uint8Array(0);
const hourly = (f: Flow): Flow => ({ property: perRealHour(f.property), sales: perRealHour(f.sales), fares: perRealHour(f.fares), upkeep: perRealHour(f.upkeep), utilities: perRealHour(f.utilities), transit: perRealHour(f.transit) });
setInterval(tick, TICK_MS);
setInterval(save, 5 * 60 * 1000);
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { save(); process.exit(0); });

/** GET /debug: what the growth model sees, for working out why something isn't building. No player ids. */
function debugReport() {
  const kinds: Record<string, number> = {}, zoned: Record<string, { sides: number; metres: number; free: number; onStreet: number }> = {};
  let households = 0, jobs = 0;
  for (const b of world.buildings.values()) { kinds[b.kind] = (kinds[b.kind] ?? 0) + 1; households += b.households; jobs += b.jobs; }
  for (const s of world.net.segs.values()) {
    if (!s.zones) continue;
    for (const f of world.growth.frontageReport(s)) {
      if (!f.zone) continue;
      const z = (zoned[f.zone] ??= { sides: 0, metres: 0, free: 0, onStreet: 0 });
      z.sides++; z.free += Math.round(f.free);
      const c = world.net.cubic(s), len = Math.hypot(c.p3.x - c.p0.x, c.p3.y - c.p0.y);
      z.metres += Math.round(len);
      if (s.type === 'street') z.onStreet++;
    }
  }
  const s = sim.stats();
  const inp = { drivers: s.drivers, employed: s.employed, speed: world.economy.speedEma, approval: world.economy.approval, segVolume: new Map<number, number>() };
  return {
    clock: sim.gameTime, players: clients.size, plotsHeld: plots.owner.size, kinds, households, jobs, drivers: s.drivers,
    accounts: accounts.count, deals: world.growth.deals.length, routes: world.routes.length, moneyPace: MONEY.pace,
    demand: world.growth.demand, growthRate: world.growth.rate(inp), speedKmh: world.economy.speedEma * 3.6, approval: world.economy.approval,
    utilities: world.living.utilities, zoned, lastPulse: world.growth.lastPulse, stepMs: sim.lastStepMs,
  };
}

// ---------------------------------------------------------------- http + websocket
const zipped = new Map<string, Buffer>();
const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
/** POST /api/signup, /api/signin, /api/signout: JSON in, JSON out. (Open to other origins: no cookies are involved.) */
function api(req: http.IncomingMessage, res: http.ServerResponse, what: string): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Content-Type', 'application/json');
  if (req.method === 'OPTIONS') { res.end(); return; }
  if (req.method !== 'POST') { res.statusCode = 405; res.end('{}'); return; }
  let body = '';
  req.on('data', (d) => { body += d; if (body.length > 4096) req.destroy(); });
  req.on('end', () => {
    let m: Record<string, unknown>;
    try { m = JSON.parse(body) as Record<string, unknown>; } catch { res.statusCode = 400; res.end('{}'); return; }
    const from = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
    if (what === 'signout') { accounts.signOut(m.token); res.end('{"ok":true}'); return; }
    // A player from before accounts (an id kept in their browser) can be taken over, once, by the account made in that browser.
    // A guest: an account made on the spot with a name and a password nobody has to know. It lives as long as the
    // browser keeps its session (the town stays on the map either way).
    const guest = () => {
      for (let k = 0; k < 6; k++) { const g = accounts.signUp(`Guest ${1000 + Math.floor(Math.random() * 9000)}`, randomBytes(18).toString('hex'), from); if (g.ok || !/taken/.test(g.error)) return g; }
      return { ok: false as const, error: 'Could not make a guest just now. Try again.' };
    };
    const r = what === 'guest' ? guest() : what === 'signup'
      ? accounts.signUp(m.name, m.password, from, m.adopt, (id) => names.has(id))
      : accounts.signIn(m.name, m.password, from);
    if (r.ok) { names.set(r.id, r.name); if (what === 'guest') console.log(`New guest: ${r.name}`); if (what === 'signup') console.log(`New account: ${r.name}${r.id === m.adopt ? ' (took over a browser player)' : ''}`); }
    res.end(JSON.stringify(r));
  });
}

// ---------------------------------------------------------------- the admin page (see admin.ts)
const admin: AdminContext = {
  state() {
    const on = online(), accts = new Map(accounts.list().map((a) => [a.id, a]));
    const ids = new Set([...names.keys(), ...plots.owner.values()]);
    return {
      server: { uptime: process.uptime(), memoryMb: Math.round(process.memoryUsage().rss / 1e6), stepMs: sim.lastStepMs, savedAt, saveVersion: SAVE_VERSION, online: clients.size, sent, locked: !!process.env.ADMIN_KEY },
      world: { ...debugReport(), vehicles: sim.n, segments: world.net.segs.size, terrain: terrainStamps().length },
      players: [...ids].map((id) => {
        const v = world.goals.view(id), a = accts.get(id);
        return {
          id, name: names.get(id) ?? '(unnamed)', online: on.has(id), seen: seen.get(id) ?? 0, account: !!a, created: a?.created ?? 0, sessions: a?.sessions ?? 0,
          plots: v.town.plots, households: v.town.households, tier: v.name, tierIndex: v.tier, request: v.request?.kind ?? '',
          cash: plots.cashOf(id), influence: plots.influenceOf(id), net: perRealHour(flowNet(treasury.flowOf(id))), awaySeconds: plots.away.get(id)?.seconds ?? 0,
        };
      }).sort((a, b) => Number(b.online) - Number(a.online) || b.plots - a.plots || b.seen - a.seen),
      backups: backups.list(),
      tiers: TIERS.map((t) => t.name),
      log: serverLog,
    };
  },
  saveFile() { save(); return fs.readFileSync(FILE, 'utf8'); },
  act(a) {
    const id = String(a.id ?? ''), name = names.get(id) ?? id.slice(0, 8), value = Number(a.value);
    const known = () => { if (!names.has(id) && ![...plots.owner.values()].includes(id)) throw new Error('No such player.'); };
    switch (a.act) {
      case 'save': save(); return 'Saved.';
      case 'backup': save(); return `Backed up as ${backups.take('manual')}.`;
      case 'announce': all({ type: 'news', text: String(a.value ?? '').slice(0, 200) }); return `Told ${clients.size} player${clients.size === 1 ? '' : 's'}.`;
      case 'cash': known(); if (!Number.isFinite(value)) throw new Error('Not a number.'); plots.pay(id, value - plots.cashOf(id)); return `${name}'s treasury is now $${fmt(value)}.`;
      case 'influence': known(); if (!Number.isFinite(value)) throw new Error('Not a number.'); plots.grant(id, value, true); return `${name}'s influence is now ${Math.floor(value)}.`;
      case 'kick': for (const c of clients) if (c.id === id) c.ws.close(); return `${name} disconnected (they can come straight back).`;
      case 'tier': { // put a town at any tier, up or down: no reward for the jump (see Goals.setTier)
        known();
        if (!Number.isInteger(value) || value < 0 || value >= TIERS.length) throw new Error('No such tier.');
        const was = world.goals.tierOf(id);
        world.goals.setTier(id, value);
        for (const c of clients) if (c.id === id) { send(c, { type: 'goals', goals: world.goals.view(id) }); if (value !== was) send(c, { type: 'news', text: `City Hall has made your town a ${TIERS[value].name}.` }); }
        all({ type: 'players', players: playerList() });
        clearTimeout(saveSoon); saveSoon = setTimeout(save, 10_000);
        return value === was ? `${name}'s town is a ${TIERS[value].name} already.` : `${name}'s town is now a ${TIERS[value].name} (was a ${TIERS[was].name}); its tools follow, and no reward was paid for the jump.`;
      }
      case 'goto': {
        known();
        const mine = [...plots.owner].filter(([, who]) => who === id).map(([k]) => plots.corner(k));
        return mine.length ? `${name}'s plots (south-west corners): ${mine.map((c) => `${c.x}, ${c.y}`).join(' · ')}` : `${name} holds no land.`;
      }
      case 'reset': { const pw = accounts.resetPassword(id); if (!pw) throw new Error('No such account.'); for (const c of clients) if (c.id === id) c.ws.close(); return `${name}'s new password: ${pw}`; }
      case 'release': { known(); const n = plots.release(id); world.commit(); all({ type: 'players', players: playerList() }); return `${n} plot${n === 1 ? '' : 's'} of ${name}'s given back to the map.`; }
      case 'delete': if (!accounts.remove(id)) throw new Error('No such account.'); for (const c of clients) if (c.id === id) c.ws.close(); return `${name}'s account deleted. Their land is still held under the id; free the plots to release it.`;
      case 'gaps': { // join up roads that stop just short of each other (see world/repair.ts)
        save();
        const made = backups.take('manual');
        const n = closeGaps(world, 24, Array.isArray(a.box) ? (a.box as number[]) : undefined);
        return `${n} gaps closed (backed up first as ${made}).`;
      }
      case 'roads': { // mend a lost road: lengths of road put back exactly as given (see world/repair.ts)
        const pieces = (a.pieces ?? []) as RoadPiece[], remove = ((a.remove ?? []) as number[]).filter((n) => world.net.segs.has(n));
        if (!Array.isArray(pieces) || (!pieces.length && !remove.length && !a.owner) || pieces.length > 40 || !pieces.every((p) => ROAD_TYPES[p.type] && [...p.from, ...p.to, p.l0, p.l1, p.lanes].every(Number.isFinite))) throw new Error('Not a list of road pieces.');
        save();
        const made = backups.take('manual');
        const ids = layPieces(world, pieces, remove);
        // `owner`: whose the new pieces are, and (with `claim`) every highway and ramp inside the given box [x0, y0, x1, y1].
        let claimed = 0;
        if (typeof a.owner === 'string') {
          for (const id of ids) world.net.segs.get(id)!.owner = a.owner;
          const box = a.claim as number[] | undefined;
          if (Array.isArray(box) && box.length === 4) for (const sg of world.net.segs.values()) {
            const m = world.net.pointAt(sg, 0.5);
            if ((sg.type === 'highway' || sg.type === 'ramp') && !sg.owner && m.x >= box[0] && m.x <= box[2] && m.y >= box[1] && m.y <= box[3]) { sg.owner = a.owner; claimed++; }
          }
          world.commit();
        }
        return `${remove.length} segments removed, ${ids.length} laid, ${claimed} marked as theirs (backed up first as ${made}).`;
      }
      case 'restore': {
        save();
        backups.take('before-restore');
        if (!backups.restore(String(a.name ?? ''))) throw new Error('No such backup.');
        console.log('Restored a backup: restarting.');
        setTimeout(() => process.exit(0), 300); // (no save on the way out: the restored files are the world now; the host starts us again)
        return 'Restored. The server is restarting: reload in a few seconds.';
      }
    }
    throw new Error('Unknown action.');
  },
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (handleAdmin(req, res, url, admin)) return;
  if (url.pathname.startsWith('/api/')) { api(req, res, url.pathname.slice(5)); return; }
  if (url.pathname === '/debug') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(debugReport(), null, 1)); return; }
  if (url.pathname === '/health') { res.end(JSON.stringify({ players: clients.size, buildings: world.buildings.size, vehicles: sim.n, stepMs: sim.lastStepMs })); return; }
  const file = path.join(DIST, path.normalize(url.pathname === '/' ? 'index.html' : url.pathname));
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.statusCode = 404; res.end('Not found'); return; }
  const ext = path.extname(file);
  res.setHeader('Content-Type', MIME[ext] ?? 'application/octet-stream');
  // Files with a fingerprint in their name never change: browsers keep them. The page itself is always asked for again.
  res.setHeader('Cache-Control', url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
  // Text is sent compressed (each file is compressed once, then kept).
  if (/^\.(html|js|css|svg|json)$/.test(ext) && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) {
    const st = fs.statSync(file), key = `${file}:${st.mtimeMs}`;
    const z = zipped.get(key) ?? zipped.set(key, zlib.gzipSync(fs.readFileSync(file), { level: 9 })).get(key)!;
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    sent.files += z.length;
    res.end(z);
    return;
  }
  sent.files += fs.statSync(file).size;
  fs.createReadStream(file).pipe(res);
});
// Text messages (the world, road speeds) are compressed on the wire; the vehicle stream is already as small as it gets.
const wss = new WebSocketServer({ server, maxPayload: 1 << 20, perMessageDeflate: { threshold: 512, serverNoContextTakeover: true, clientNoContextTakeover: true } });
// A quiet connection (a tab in the background) is kept open with a ping, or the host's proxy would drop it.
setInterval(() => { for (const c of clients) if (c.ws.readyState === c.ws.OPEN) c.ws.ping(); }, 25_000);
wss.on('connection', (ws) => {
  let c: Client | null = null;
  ws.on('message', (raw) => {
    let m: ToServer;
    try { m = JSON.parse(String(raw)) as ToServer; } catch { return; }
    if (m.type === 'hello') {
      if (c) return;
      const who = accounts.check(m.token);
      if (!who) { ws.send(JSON.stringify({ type: 'denied' } satisfies FromServer)); ws.close(); return; }
      names.set(who.id, who.name);
      c = { ws, id: who.id, known: new Set(), view: null, deals: '[]', streaming: false, standing: new Map(), netRev: -1, plotsKey: '\u0000', stale: false };
      clients.add(c);
      send(c, { type: 'welcome', you: who.id, name: who.name, players: playerList() });
      sendWorld(c);
      if (terrainStamps().length) send(c, { type: 'terrain', all: [...terrainStamps()] });
      if (hillStamps().length) send(c, { type: 'hills', all: [...hillStamps()] });
      if (foliageStamps().length) send(c, { type: 'foliage', all: [...foliageStamps()] });
      sendDeals();
      send(c, { type: 'goals', goals: world.goals.view(who.id) });
      seen.set(who.id, Date.now());
      all({ type: 'players', players: playerList() });
      const earned = treasury.returned(who.id);
      if (Math.abs(earned) >= 1) send(c, { type: 'news', text: `While you were away your town ${earned >= 0 ? 'brought in' : 'cost you'} $${fmt(Math.abs(earned))}. (It keeps its books for ${MONEY.idleSeconds / 60} minutes after you leave.)` });
      console.log(`${who.name} joined (${clients.size} online)`);
      return;
    }
    if (!c) return;
    if (m.type === 'view') {
      const ok = [m.x0, m.x1, m.y0, m.y1].every((v) => Number.isFinite(v));
      c.view = ok ? { x0: m.x0 - 60, x1: m.x1 + 60, y0: m.y0 - 60, y1: m.y1 + 60 } : null; // (no numbers: the tab is in the background)
      if (c.view && c.stale) sendWorld(c);
    } else if (m.type === 'cmd') {
      plots.as(c.id);
      let r: ReturnType<typeof applyCommand>;
      try { r = applyCommand(world, m.cmd); } catch (e) { r = { ok: false, text: 'That did not work.' }; console.error('command failed', m.cmd, e); }
      if (r.ok && r.terrain) { // the shoreline, the hills or the woods changed: nothing for the traffic to hear about, so no full update
        all(r.foliage ? { type: 'foliage', all: [...foliageStamps()] } : r.hills ? { type: 'hills', all: [...hillStamps()] } : { type: 'terrain', add: [terrainStamps()[terrainStamps().length - 1]] });
        clearTimeout(saveSoon);
        saveSoon = setTimeout(save, 10_000);
        const mine = undos.get(c.id) ?? undos.set(c.id, []).get(c.id)!;
        mine.push({ at: Date.now(), undo: r.undo!, terrain: true, hills: r.hills, foliage: r.foliage });
        if (mine.length > UNDO_KEEP) mine.shift();
      } else if (r.ok) {
        world.commit();
        if (m.cmd.t === 'claim') all({ type: 'players', players: playerList() });
        if (m.cmd.t === 'deal') sendDeals();
        if (m.cmd.t === 'skip' || m.cmd.t === 'claim') send(c, { type: 'goals', goals: world.goals.view(c.id) });
        if (r.undo) {
          const mine = undos.get(c.id) ?? undos.set(c.id, []).get(c.id)!;
          mine.push({ at: Date.now(), undo: r.undo });
          if (mine.length > UNDO_KEEP) mine.shift();
        }
      }
      if (r.text) send(c, { type: 'result', ok: r.ok, text: r.text });
    } else if (m.type === 'undo') {
      const last = undos.get(c.id)?.pop();
      if (!last || Date.now() - last.at > UNDO_MS) { undos.delete(c.id); send(c, { type: 'result', ok: false, text: 'Nothing to undo. (Edits can be taken back for ten minutes; claims, bulldozed roads, roundabouts and interchanges cannot.)' }); return; }
      plots.as(c.id);
      let err: string | null;
      try { err = last.undo(); } catch (e) { err = 'That could not be undone.'; console.error('undo failed', e); }
      if (!err && last.terrain) all(last.foliage ? { type: 'foliage', all: [...foliageStamps()] } : last.hills ? { type: 'hills', all: [...hillStamps()] } : { type: 'terrain', all: [...terrainStamps()] });
      else if (!err) world.commit();
      send(c, { type: 'result', ok: !err, text: err ?? 'Undone. The money is back in your treasury.' });
    }
  });
  ws.on('close', () => {
    if (!c) return;
    clients.delete(c);
    seen.set(c.id, Date.now());
    all({ type: 'players', players: playerList() });
    console.log(`${names.get(c.id)} left (${clients.size} online)`);
  });
});
server.listen(PORT, () => console.log(`One More Lane server on http://localhost:${PORT}`));
