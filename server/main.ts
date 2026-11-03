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
 *
 * One world, on one map (WORLD_MAP: `region`, the default, or `nyc`, for a new world; a saved world
 * stays on the map it was made on). Each player is sent only the part of it round where they are
 * looking (src/online/interest.ts), so a big map with many players costs in proportion to what each
 * one sees. SYNC=all sends everything to everyone, as before there was interest management (to compare).
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { WebSocketServer, type WebSocket } from 'ws';
import { GROWTH_PULSE, MAP_HALF, ONLINE_GROWTH, SIM_DT, TICK_MS } from '../src/config';
import { applyCommand } from '../src/online/commands';
import { ROAD_TYPES } from '../src/net/roadTypes';
import { closeGaps, layPieces, type RoadPiece } from '../src/world/repair';
import { packVehicles, type FromServer, type PlayerInfo, type ToServer } from '../src/online/protocol';
import { junctionInfo, occupancies, parkedIn, segVolumes, signalLights, type HeadRefs } from '../src/sim/report';
import { fleetOf, N_FLEETS } from '../src/sim/fleets';
import { TrafficSim } from '../src/sim/traffic';
import { MONEY, PLOT, splitAtPlotBorders } from '../src/world/plots';
import { AMENITIES, PERKS, type RegionBooks } from '../src/world/living';
import { densityGrid, densityPeople } from '../src/world/density';
import { census } from '../src/world/growth';
import { flowNet, perRealHour, Treasury, type Flow } from '../src/world/treasury';
import { fmt } from '../src/world/economy';
import { Accounts } from './accounts';
import { addMissingServices, buildRegion, DOWNTOWN_DESIGN, rebuildDowntown } from '../src/world/region';
import { fromSave, SAVE_VERSION, toSave, type SaveData } from '../src/world/save';
import { transplantToNYC } from '../src/world/transplant';
import { TIER_INFLUENCE, TIERS } from '../src/world/goals';
import { handleAdmin, serverLog, type AdminContext } from './admin';
import { Backups } from './backups';
import { terrainStamps } from '../src/world/water';
import { hillStamps } from '../src/world/hills';
import { foliageStamps } from '../src/world/foliage';
import { foliageNearlyFull, hillsNearlyFull, StampCompactor } from '../src/world/compact';
import { World } from '../src/world/world';
import { isMapId, mapId, setMap } from '../src/world/maps';
import { buildNYC, DOWNTOWN, restoreFirstManhattan } from '../src/world/region';
import { boxDist, boxOf, CHUNK, chunkOf, chunksIn, chunksNear, indexSnapshot, INTEREST, inRect, interest, netCheck, netDelta, VehicleGrid, type ChunkRect, type NetDelta, type NetIndex } from '../src/online/interest';
import type { NetSnapshot } from '../src/net/network';
import { centreOf, type Building, type BuildingKind } from '../src/world/buildings';
import { ZONING_RULES } from '../src/world/rules';
import { ONLINE_UNLOCKS } from '../src/world/unlocks';
import { brushDabs, buildingOwner, DabBudget, markHandPlaced, ENERGY, energyCost, energyMax, energyStart, lineAt, lineInfo, mayClear, ownsBuilding } from '../src/online/shared';
import { madeBy, madeWhere, rollbackArea, undoPlayer, type Cleanup } from '../src/online/rollback';
import { playerStats, topStats, type PlayerStat } from '../src/online/playerStats';
import { drawingSuspect } from '../src/online/moderation';
import { Moderation } from './moderation';
import { Photos } from './photos';
import { KINDS, towerScaleNow } from '../src/world/buildings';
import { FOUND_CELL, type FoundPlayer, type PlaceInfo } from '../src/online/protocol';

const PORT = Number(process.env.PORT ?? 8787);
/**
 * The shared world (src/online/shared.ts, docs/SHARED_WORLD.md): one map for everyone, no plots, an energy bar.
 * WORLD_RULES=plots runs the old plot-based region instead (the world file is the same either way).
 */
const SHARED = process.env.WORLD_RULES !== 'plots';
const DATA = path.resolve(process.env.DATA_DIR ?? 'data');
const FILE = path.join(DATA, 'region.json');
const DIST = path.resolve('dist');
/** Vehicles are only sent to a player whose view is narrower than this, and at most this many. */
const MAX_VIEW = 4500, MAX_VEHICLES = 4000;
/** `all`: every player is sent the whole world (the old way, kept for comparison: see scripts/load-test.mts). */
const SEND_ALL = process.env.SYNC === 'all';

// ---------------------------------------------------------------- the world
// Which map: the saved world's (it stays on the map it was made on), or WORLD_MAP for a new one.
const backups = new Backups(DATA);
type Saved = { save: SaveData; players: [string, string][]; seen?: [string, number][] };
function readSaved(): Saved | null {
  if (!fs.existsSync(FILE)) return null;
  backups.take('start'); // before anything is changed or written: a bad deploy can always be rolled back
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8')) as Saved;
  } catch (e) {
    // Never start a fresh world over one that failed to load: stop, and leave the file for a person to look at.
    console.error(`Could not read ${FILE}. The file has been left alone; a copy is in ${path.join(DATA, 'backups')}.`, e);
    process.exit(1);
  }
}
const saved = readSaved();
const wanted = process.env.WORLD_MAP ?? 'region';
if (!isMapId(wanted)) { console.error(`WORLD_MAP=${wanted}: there is no such map (region, nyc).`); process.exit(1); }
if (saved && (saved.save.map ?? 'region') !== wanted && process.env.WORLD_MAP) console.warn(`WORLD_MAP=${wanted}, but the saved world is on the ${saved.save.map ?? 'region'} map: carrying on with the saved world. (Move ${FILE} away to start a new one.)`);
if (!saved) setMap(wanted);
const world = new World();
world.zoningRules = ZONING_RULES.online; // (see rules.ts and docs/zoning-rules.md)
world.unlocks = ONLINE_UNLOCKS; // (every road open online; zoning and buildings still open by tier)
const sim = new TrafficSim();
const names = new Map<string, string>();
let startClock: number | null = null;
/** When each player was last connected (real time). */
const seen = new Map<string, number>();
if (saved) {
  const d = saved;
  try {
    fromSave(d.save, world); // (brings older save formats up to date, and puts the world on its map: see save.ts)
  } catch (e) {
    // Never start a fresh world over one that failed to load: stop, and leave the file for a person to look at.
    console.error(`Could not load ${FILE}. The file has been left alone; a copy is in ${path.join(DATA, 'backups')}.`, e);
    process.exit(1);
  }
  for (const [id, name] of d.players) names.set(id, name);
  for (const [id, t] of d.seen ?? []) seen.set(id, t);
  startClock = d.save.clock;
  console.log(`Loaded ${FILE}: the ${mapId()} map, ${world.buildings.size} buildings, ${world.net.segs.size} road segments, ${names.size} players`);
} else if (mapId() === 'nyc') {
  buildNYC(world);
  console.log('New world built: New York');
} else {
  buildRegion(world);
  console.log('New region built');
}
// A region saved with an older downtown gets the current one, once (the rest of the map is left as it is).
if (mapId() === 'region' && world.downtownDesign < DOWNTOWN_DESIGN) {
  const before = world.buildings.size;
  if (rebuildDowntown(world)) console.log(`Rebuilt downtown to design ${DOWNTOWN_DESIGN}: ${before} buildings before, ${world.buildings.size} now`);
  else console.log('Downtown left as it is: a player holds land inside it, or placed a building there by hand.');
}
// A New York saved with Manhattan street by street gets the first, lighter Manhattan back, once (land players hold is left as it is).
{
  const before = world.buildings.size, t = performance.now();
  if (restoreFirstManhattan(world)) console.log(`Put the first Manhattan back: ${before} buildings before, ${world.buildings.size} now, ${world.routes.length} lines (${Math.round(performance.now() - t)} ms)`);
}
// A region saved before sewage works and elementary schools existed gets what a new one starts with, once.
{
  const n = addMissingServices(world);
  if (n) console.log(`Added ${n} sewage works and schools the region was saved without`);
}
// A world saved before buildings placed by hand were marked so: mark them (they stand until bulldozed).
{
  const n = markHandPlaced(world);
  if (n) console.log(`Marked ${n} buildings placed by hand before they were marked so`);
}
const plots = world.plots!;
plots.sharedWorld = SHARED;
world.growth.boom = SHARED; // the shared world is a sandbox: every zone is wanted, all the time
plots.isGuest = (id) => accounts.isGuest(id);
const treasury = new Treasury(world);
fs.mkdirSync(DATA, { recursive: true });
const accounts = new Accounts(path.join(DATA, 'accounts.json'));
const moderation = new Moderation(DATA);
/** The shared world's photos (photos.ts): pinned where they were taken, on everyone's Photos layer. */
const photos = new Photos(DATA);
setInterval(() => accounts.forgetGuests(), 6 * 3600_000);
// Worlds saved before roads were cut at plot borders: cut them now, and clear zoning that had spilled
// onto frontage nobody holds (a long shared avenue used to be zoned as one piece). Not in the shared world,
// where nobody holds land and all zoning is wanted.
if (!SHARED) {
  const cuts = splitAtPlotBorders(world.net), cleared = plots.clearUnheldZones(world.net);
  if (cuts || cleared) console.log(`Tidied the road network: ${cuts} cuts at plot borders, ${cleared} unheld zoned sides cleared`);
}
let changed = true; // the world differs from what the simulation and the players have
world.onChange = () => { changed = true; };
world.commit();
if (startClock !== null) sim.gameTime = startClock;
// (each line's rides a day, as they stood: the Transit view's figures carry on across a restart instead of starting from 0)
if (saved?.save.lineDays) sim.restoreLineDays(saved.save.lineDays);

/** The world on disk is no longer this one (see the admin action move-to-nyc): stop the clock and never save over it. */
let frozen = false;
function save(): void {
  if (frozen) return;
  fs.mkdirSync(DATA, { recursive: true });
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ save: toSave(world, 'region', sim.gameTime, sim.lineDays()), players: [...names], seen: [...seen] }));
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
  /** The chunks this player holds the buildings of, and the chunks round their view when last worked out (see interest.ts). */
  chunks: Set<number>; areaKey: string;
  /** Bytes sent to this player (text counted before compression). */
  bytes: number;
  /** A guest (a smaller energy bar), and where they connect from (for bans). */
  guest: boolean; ip: string; device: string;
  /** The energy bar as last sent (to send it again only when it changes). */
  energySent: string;
  /** When this player last searched for players (a limit), and last asked for the player stats. */
  foundAt: number;
  statsAt?: number;
}
/** Each player's energy bar: points, as of when (real time). It fills by a point every ENERGY.refillMs, up to its size. */
const energies = new Map<string, { pts: number; at: number }>();
/** Energy is off for now (Justin, 2026-10-30): nothing costs any, and the bar is hidden. ENERGY=on brings it back. */
const UNLIMITED = process.env.ENERGY !== 'on';
/** The terrain brushes' allowance, per player (shared.ts SCULPT.perMinute). */
const dabs = new DabBudget();
function energyOf(id: string, guest: boolean, now = Date.now()): { now: number; max: number; next: number } {
  if (UNLIMITED) return { now: 1e9, max: 1e9, next: 0 };
  const max = energyMax(guest);
  const e = energies.get(id) ?? energies.set(id, { pts: energyStart(guest), at: now }).get(id)!;
  const gained = Math.floor((now - e.at) / ENERGY.refillMs);
  if (gained > 0) { e.pts = Math.min(max, e.pts + gained); e.at += gained * ENERGY.refillMs; }
  if (e.pts >= max) { e.pts = Math.min(e.pts, max); e.at = now; }
  return { now: Math.floor(e.pts), max, next: e.pts >= max ? 0 : ENERGY.refillMs - (now - e.at) };
}
function spendEnergy(id: string, n: number): void {
  if (UNLIMITED) return;
  const e = energies.get(id);
  if (e) e.pts = Math.max(0, e.pts - n);
}
function sendEnergy(c: Client): void {
  if (!SHARED) return;
  const e = energyOf(c.id, c.guest), key = `${e.now}/${e.max}`;
  if (key === c.energySent && e.next > 0) return;
  c.energySent = key;
  send(c, { type: 'energy', ...e, ...(UNLIMITED ? { unlimited: true } : {}) });
}
/** Each player's last few edits that can still be taken back (kept until the server restarts). */
const undos = new Map<string, { at: number; undo: () => string | null; terrain?: boolean; hills?: boolean; foliage?: boolean; energy?: number; /** buildings renamed or credited (see resend) */ resend?: number[] }[]>();
const UNDO_KEEP = 20, UNDO_MS = 10 * 60 * 1000;
/** Making room in the stamp lists (world/compact.ts): every so often, and when a brush finds a list or a player's share full. */
const compactor = new StampCompactor(UNDO_MS);
function compactStamps(full?: 'foliage' | 'hills'): void {
  const r = compactor.run(Date.now(), full);
  if (!r.foliage && !r.hills) return;
  // (everyone holds the old list: they get the new one, which draws the same, before any stamp made after it)
  if (r.foliage) all({ type: 'foliage', all: [...foliageStamps()] });
  if (r.hills) all({ type: 'hills', all: [...hillStamps()] });
  console.log(`Stamps compacted: ${r.foliage} planting, ${r.hills} hills`);
  clearTimeout(saveSoon);
  saveSoon = setTimeout(save, 10_000);
}
if (SHARED) setInterval(() => compactStamps(), Number(process.env.STAMP_COMPACT_MS) || 15 * 60_000);
const clients = new Set<Client>();
/** Bytes sent since the server started, by kind (text is counted before it is compressed on the wire): for the admin page. */
const sent = { vehicles: 0, text: 0, files: 0 };
const send = (c: Client, m: FromServer) => { if (c.ws.readyState !== c.ws.OPEN) return; const s = JSON.stringify(m); sent.text += s.length; c.bytes += s.length; c.ws.send(s); };
/** The same message to everyone: turned into text once, however many players there are. */
const all = (m: FromServer) => {
  const s = JSON.stringify(m);
  for (const c of clients) { if (c.ws.readyState !== c.ws.OPEN) continue; sent.text += s.length; c.bytes += s.length; c.ws.send(s); }
};
const online = () => new Set([...clients].map((c) => c.id));

/** The guests a player joining needs to know of: those who have made something, and those here now (who may yet). */
function guestsToKnow(): string[] {
  const ids = new Set<string>();
  for (const c of clients) ids.add(c.id);
  for (const b of world.buildings.values()) if (b.owner) ids.add(b.owner);
  for (const r of world.routes) if (r.owner) ids.add(r.owner);
  for (const s of world.net.segs.values()) {
    if (s.owner) ids.add(s.owner);
    if (s.zoneBy?.r) ids.add(s.zoneBy.r[0]);
    if (s.zoneBy?.l) ids.add(s.zoneBy.l[0]);
  }
  return [...ids].filter((id) => accounts.isGuest(id));
}

/** The mayors worth listing: those here now, and those who hold land (not every guest who ever looked in). */
function playerList(): PlayerInfo[] {
  const on = online(), count = new Map<string, number>();
  if (SHARED) return [...on].map((id) => ({ id, name: names.get(id) ?? 'A mayor', online: true, plots: 0, tier: '' }));
  for (const who of plots.owner.values()) count.set(who, (count.get(who) ?? 0) + 1);
  return [...names].filter(([id]) => on.has(id) || count.has(id)).map(([id, name]) => ({ id, name, online: on.has(id), plots: count.get(id) ?? 0, tier: TIERS[world.goals.tierOf(id)].name }));
}
/**
 * Tell everyone who is here, soon: players coming and going in a rush (a busy evening, a restart) make one
 * message each half second, not one per arrival to every player there (which grows as the square of the players).
 */
let playersSoon: ReturnType<typeof setTimeout> | undefined;
function announcePlayers(): void {
  playersSoon ??= setTimeout(() => { playersSoon = undefined; all({ type: 'players', players: playerList() }); }, 500);
}

let junctions = { nodes: [] as number[], control: [] as number[], heads: [] as number[] };
let headRefs: HeadRefs = [];
/** A number for every vehicle that stays the same for as long as the server runs. */
const ids = new Map<string, number>();
let vehicleIds = new Int32Array(0);

/** Buildings by chunk (see interest.ts), kept up to date as the world changes. */
const byChunk = new Map<number, Set<number>>(), chunkOfBuilding = new Map<number, number>();
/** What draws people from further off than the margin round a view (a stadium, a hospital, a college), and how far. */
const reaches: [BuildingKind, number][] = [...(Object.entries(PERKS) as [BuildingKind, { within: number }][]).map(([k, p]): [BuildingKind, number] => [k, p.within]), ['college', AMENITIES.college.within], ['school', AMENITIES.school.within]];
const FAR_REACH = new Map(reaches.filter(([, r]) => r > INTEREST.margin));
/** The buildings of those kinds (a few in the whole region). */
const farOnes = new Set<number>();
function indexBuildings(): void {
  for (const [id, k] of chunkOfBuilding) if (!world.buildings.has(id)) { chunkOfBuilding.delete(id); byChunk.get(k)?.delete(id); farOnes.delete(id); }
  for (const b of world.buildings.values()) {
    if (chunkOfBuilding.has(b.id)) continue;
    const p = centreOf(b), k = chunkOf(p.x, p.y);
    chunkOfBuilding.set(b.id, k);
    (byChunk.get(k) ?? byChunk.set(k, new Set()).get(k)!).add(b.id);
    if (FAR_REACH.has(b.kind)) farOnes.add(b.id);
  }
}
/** A player's plots, as boxes. */
const landOf = (id: string) => (SHARED ? [] : [...plots.owner].filter(([, who]) => who === id).map(([k]) => { const p = plots.corner(k); return { x0: p.x, x1: p.x + PLOT, y0: p.y, y1: p.y + PLOT }; }));
/** Where a player is looking, or (before they have said) round their land, or downtown. */
function areaOf(c: Client): { want: ChunkRect; keep: ChunkRect } {
  if (c.view) return interest(c.view);
  const mine = [...plots.owner].filter(([, who]) => who === c.id).map(([k]) => plots.corner(k));
  const at = mine.length ? mine[0] : DOWNTOWN;
  return interest({ x0: at.x - 1500, x1: at.x + 1500, y0: at.y - 1500, y1: at.y + 1500 });
}

function sendWorld(c: Client): void {
  const full = c.known.size === 0 && c.netRev < 0;
  let add: Building[], remove: number[];
  if (SEND_ALL) {
    add = [...world.buildings.values()].filter((b) => !c.known.has(b.id));
    remove = [...c.known].filter((id) => !world.buildings.has(id));
  } else {
    // The buildings of the chunks round the view, and of those sent before that are still near enough to keep.
    const area = areaOf(c);
    for (const k of [...c.chunks]) if (!inRect(area.keep, k)) c.chunks.delete(k);
    for (const k of chunksIn(area.want)) c.chunks.add(k);
    const want = new Set<number>();
    for (const k of c.chunks) for (const id of byChunk.get(k) ?? []) want.add(id);
    // Their own land and what is round it, wherever they are looking: their town's figures (its homes, its happiness) count all of it.
    // (The buildings only: the road speeds and the vehicles stay those of the view.)
    const land = landOf(c.id), own = new Set<number>();
    for (const b of land) for (const k of chunksIn(chunksNear(b, INTEREST.margin))) if (!c.chunks.has(k)) own.add(k);
    for (const k of own) for (const id of byChunk.get(k) ?? []) want.add(id);
    // And what reaches further than that margin, from wherever it is in reach of what they see or of their land.
    const near = [boxOf(area.want), ...land];
    for (const id of farOnes) {
      const b = world.buildings.get(id), r = b && FAR_REACH.get(b.kind);
      if (!b || !r || want.has(id)) continue;
      const p = centreOf(b);
      if (near.some((v) => boxDist(v, p.x, p.y) <= r)) want.add(id);
    }
    add = [...want].filter((id) => !c.known.has(id)).map((id) => world.buildings.get(id)!);
    remove = [...c.known].filter((id) => !want.has(id));
  }
  for (const b of add) c.known.add(b.id);
  for (const id of remove) c.known.delete(id);
  // The roads and the land are sent only when they have changed: most updates are a building or two going up.
  // Roads go as the changes since the network this player has (while those are still kept), else whole.
  const key = SHARED ? '' : [...plots.owner].join(), land = !SHARED && c.plotsKey !== key;
  let roads: { net: NetSnapshot; junctions: typeof junctions } | { netDelta: NetDelta[]; netCheck: number; junctions: typeof junctions } | object = {};
  if (c.netRev !== netRev) {
    const steps: NetDelta[] = [];
    for (let r = c.netRev + 1; r <= netRev && c.netRev >= 0 && !SEND_ALL; r++) { const d = netDeltas.get(r); if (!d) break; steps.push(d); }
    roads = steps.length && steps.length === netRev - c.netRev ? { netDelta: steps, netCheck: netCheckNow, junctions } : { net: world.net.snapshot(), junctions };
  }
  c.netRev = netRev; c.plotsKey = key; c.stale = false;
  let top = 0;
  for (const id of world.buildings.keys()) if (id > top) top = id;
  const razed = remove.filter((id) => !world.buildings.has(id));
  send(c, { type: 'world', full, netVersion: world.net.version, add, remove, top, razed, routes: world.routes, districts: world.districts.save(), ...roads, ...(land ? { plots: plots.save() } : {}) });
}
/** Buildings changed in a way their ids don't show (renamed, credited): send them again to everyone who has them. */
function resend(ids: number[]): void { for (const c of clients) for (const id of ids) c.known.delete(id); }
/** Goes up whenever the roads, their zoning or their junctions change; the changes that made each revision are kept a while. */
let netRev = 0, netIndex: NetIndex = { nodes: new Map(), segs: new Map() }, netCheckNow = 0;
const netDeltas = new Map<number, NetDelta>();

/** Push the world into the simulation and out to the players. */
function sync(): void {
  changed = false;
  const t0 = performance.now();
  sim.setWorld(world.simData());
  syncTime.simMs = performance.now() - t0;
  const j = junctionInfo(sim);
  headRefs = j.refs;
  junctions = { nodes: [...j.info.nodes], control: [...j.info.control], heads: [...j.info.heads] };
  vehicleIds = Int32Array.from(sim.keys, (k) => ids.get(k) ?? ids.set(k, ids.size + 1).get(k)!);
  const snap = world.net.snapshot(), next = indexSnapshot(snap), d = netDelta(netIndex, snap, next);
  if (d.nodes.length || d.segs.length || d.nodesGone.length || d.segsGone.length) {
    netRev++;
    netDeltas.set(netRev, d);
    netDeltas.delete(netRev - 30);
    netIndex = next;
    netCheckNow = netCheck(snap);
  }
  indexBuildings();
  // Road directions by chunk (in the lane graph's order), for sending each player the road speeds near them.
  edgesByChunk.clear();
  sim.g.edges.forEach((e, i) => { const sg = world.net.segs.get(e.seg); if (!sg) return; const p = world.net.pointAt(sg, 0.5), k = chunkOf(p.x, p.y); (edgesByChunk.get(k) ?? edgesByChunk.set(k, []).get(k)!).push(i); });
  // A player whose tab is in the background is brought up to date when they look again.
  const t1 = performance.now();
  for (const c of clients) if (c.view) sendWorld(c); else c.stale = true;
  syncTime.sendMs = performance.now() - t1;
  syncTime.otherMs = t1 - t0 - syncTime.simMs;
  // Save soon after a change (as well as every few minutes), so a crash loses little.
  clearTimeout(saveSoon);
  saveSoon = setTimeout(save, 10_000);
}
let saveSoon: ReturnType<typeof setTimeout> | undefined;
const edgesByChunk = new Map<number, number[]>();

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
  if (playerList().map((p) => p.tier).join() !== before) announcePlayers();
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
  world.living.hour({ segVolume, avgTrip: s.avgTrip, homeTrips: sim.homeTrips() });
  world.stats.measureFlow(sim.g.edges.map((e, i) => ({ seg: e.seg, ratio: sim.edgeSpeed[i] / e.speed, cars: sim.edgeVol[i] })));
  const before = world.buildingsKey(), nv = world.net.version;
  const news = world.growth.hour(h, { drivers: s.drivers, employed: s.employed, approval: world.economy.approval, segVolume });
  world.growth.deals = world.growth.deals.filter((d) => d.for); // (an offer for land nobody holds has nobody to take it)
  if (world.buildingsKey() !== before || world.net.version !== nv) world.commit();
  for (const text of news) if (!/offer for you/.test(text)) growthNews(text);
  sendDeals();
  plots.hour(online());
  goalsHour();
  // (each player hears about the homes they hold)
  for (const c of clients) {
    const homes: number[] = [];
    for (const id of c.known) { const b = world.buildings.get(id); if (b && b.households > 0) homes.push(b.id, b.wealth ?? 1, b.desire ?? 60); }
    send(c, { type: 'homes', homes });
  }
  region = null;
  for (const c of clients) sendRegion(c);
};
/** The whole region's income bands, desirability, density and census, worked out once an hour: each player has only the buildings near them to count. */
let region: FromServer | null = null;
function sendRegion(c: Client): void {
  const L = world.living;
  region ??= { type: 'region', bands: L.bands, desirability: L.desirability, density: densityPeople(densityGrid(world.buildings.values(), MAP_HALF)).map(Math.round), census: census(world.buildings.values()) };
  send(c, region);
}
world.economy.onDay = () => save();

/** Between the hourly rounds, zoned land fills a little every few game minutes (config.ts GROWTH_PULSE). */
const PULSE = GROWTH_PULSE;
let lastPulse = -1;
function pulse(): void {
  const k = Math.floor(sim.gameTime / PULSE);
  if (k === lastPulse) return;
  const first = lastPulse < 0;
  lastPulse = k;
  if (first) { world.growth.refreshDemand(sim.stats().drivers); return; } // the meters are right from the first second
  const segVolume = segVolumes(sim);
  const s = sim.stats(), before = world.buildingsKey();
  const news = world.growth.pulse({ drivers: s.drivers, employed: s.employed, approval: world.economy.approval, segVolume }, (ONLINE_GROWTH * PULSE) / 3600);
  if (world.buildingsKey() !== before) world.commit();
  for (const text of news) growthNews(text);
}

/**
 * News from growth: what happened on someone's land goes to them alone, and what happened on land nobody holds
 * (downtown's new apartments, say) to nobody, so a player's feed is about their own town. The rest is for everyone.
 */
function growthNews(text: string): void {
  const at = world.growth.newsAt.get(text);
  if (!at) { all({ type: 'news', text }); return; }
  const who = plots.ownerAt(at);
  if (who === undefined) return;
  for (const c of clients) if (c.id === who) send(c, { type: 'news', text });
}

let positions = new Float32Array(0), before = new Float32Array(0);
const grid = new VehicleGrid();
/** How long each tick takes, all of it (the simulation and everything sent): smoothed, and the worst in the last ten seconds. */
const tickTime = { ms: 0, maxMs: 0, worst: 0, sendMs: 0, at: 0 };
/** Rebuilds of the simulation after edits: how long one takes (smoothed), and how many there have been. */
const syncTime = { ms: 0, count: 0, simMs: 0, sendMs: 0, otherMs: 0 };
const none = (): number[][] => Array.from({ length: N_FLEETS }, () => []);
let ticks = 0;
function tick(): void {
  if (frozen) return;
  const t0 = performance.now();
  tickBody();
  const ms = performance.now() - t0;
  tickTime.ms = tickTime.ms * 0.95 + ms * 0.05;
  tickTime.worst = Math.max(tickTime.worst, ms);
  if (t0 - tickTime.at > 10_000) { tickTime.maxMs = tickTime.worst; tickTime.worst = 0; tickTime.at = t0; }
}
/**
 * Rebuilding the simulation after an edit costs in proportion to the whole world (the lane graph and the
 * drivers: half a second on a busy New York map). So edits are gathered up: after a rebuild that took
 * t ms, the next waits 4t (at most three seconds), and however many players built meanwhile, one
 * rebuild takes them all. On a small world that is no wait at all.
 */
let syncAt = 0;
function tickBody(): void {
  if (changed && performance.now() >= syncAt) {
    const t = performance.now();
    sync();
    const ms = performance.now() - t;
    syncAt = performance.now() + Math.min(3000, 4 * ms);
    syncTime.ms = syncTime.ms ? syncTime.ms * 0.8 + ms * 0.2 : ms;
    syncTime.count++;
  }
  sim.step(SIM_DT);
  const t1 = performance.now();
  // Vehicles, to each player whose view is close enough to see them: the moving ones every time,
  // the standing ones once (see packVehicles). Bytes sent are most of what this server costs to run.
  if (clients.size) {
    if (positions.length < sim.n * 4) positions = new Float32Array(sim.n * 6);
    const P = positions;
    sim.writePositions(P.subarray(0, sim.n * 4));
    if (!SEND_ALL) grid.build(P, sim.n);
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
      const look = (i: number) => {
        const x = P[i * 4], h = P[i * 4 + 1], z = P[i * 4 + 2];
        if (h < -100 || x < v.x0 || x > v.x1 || -z < v.y0 || -z > v.y1) return;
        const id = vehicleIds[i], kind = fleetOf(sim.fleetEnds, i);
        const still = !fresh && Math.abs(x - before[i * 4]) + Math.abs(z - before[i * 4 + 2]) + Math.abs(h - before[i * 4 + 1]) < 0.005;
        if (!still) {
          if (nMoving++ >= MAX_VEHICLES) return;
          c.standing.delete(id);
          moving[kind].push(id, x, h, z, P[i * 4 + 3]);
        } else if (c.standing.has(id)) c.standing.set(id, ticks);
        else if (nStanding++ < MAX_VEHICLES) { // (any over the limit go in the next message)
          c.standing.set(id, ticks);
          standing[kind].push(id, x, h, z, P[i * 4 + 3]);
        }
      };
      // Only the vehicles in the cells under the view (see VehicleGrid), not every vehicle in the world.
      if (SEND_ALL) for (let i = 0; i < sim.n; i++) look(i); else grid.forEachIn(v, look);
      // Standing vehicles this player holds that are no longer standing in view.
      for (const [id, seenAt] of c.standing) if (seenAt !== ticks) { c.standing.delete(id); if (gone.length < 60000) gone.push(id); }
      const msg = packVehicles(reset, { x: (v.x0 + v.x1) / 2, z: -(v.y0 + v.y1) / 2 }, moving, standing, gone);
      sent.vehicles += msg.byteLength;
      c.bytes += msg.byteLength;
      c.ws.send(msg, { binary: true, compress: false });
    }
    if (before.length !== sim.n * 4) before = new Float32Array(sim.n * 4);
    before.set(P.subarray(0, sim.n * 4));
  }
  tickTime.sendMs = tickTime.sendMs * 0.95 + (performance.now() - t1) * 0.05;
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
  if (clients.size && ticks % 300 === 151 && !SHARED) refreshGoals(); // (every 30 s, off the beat of the other periodic messages)
  if (SHARED) for (const c of clients) sendEnergy(c);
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
    // (rides per day on every line, as [route id, last whole day, today] triples: the transit inspector and the Transit view)
    const rides = sim.lineIds().flatMap((id, k) => [id, sim.lineRidesDay[k], sim.lineRidesToday[k]]);
    // (and how each is doing: the day before, people on board and waiting now: the Transit view's list of lines)
    const loads = sim.lineLoads(), more = sim.lineIds().flatMap((_, k) => [sim.lineRidesPrev[k], loads.onBoard[k], loads.waiting[k]]);
    const busy = Array.from(sim.lineBusiest(), (n) => Math.round(n)); // (and on board in each one's busiest hour)
    for (const c of clients) {
      if (!c.view) continue;
      send(c, { type: 'parked', parked: parkedIn(sim, occ, c.view) });
      send(c, { type: 'rides', rides, more, busy });
      if (SEND_ALL) { send(c, { type: 'edges', netVersion: world.net.version, speed, cars, towns, who, load: load.map((n) => Math.round(n)) }); continue; }
      // The road directions in the chunks this player holds; the rest of the world's roads are none of their business.
      const idx: number[] = [];
      for (const k of c.chunks) for (const e of edgesByChunk.get(k) ?? []) idx.push(e);
      idx.sort((a, b) => a - b);
      send(c, { type: 'edges', netVersion: world.net.version, idx, count: E, speed: idx.map((e) => speed[e]), cars: idx.map((e) => cars[e]), towns, who: idx.map((e) => who[e]), load: load.map((n) => Math.round(n)) });
    }
    // Where drivers are finding no space (the Parking view): only the buildings with any, to keep it small.
    const misses = sim.parkingMisses(), miss: number[] = [];
    sim.buildings.forEach((b, k) => { if (misses[k] >= 0.1) miss.push(b.id, Math.round(misses[k] * 10)); });
    for (const c of clients) if (c.view) send(c, { type: 'parking', miss });
  }
  // The utilities and schooling of the whole region (each player has only the buildings near them to count), when they have changed.
  const L = world.living, round = (v: number) => Math.round(v * 1000) / 1000;
  const books: RegionBooks = {
    utilities: Object.fromEntries(Object.entries(L.utilities).map(([k, u]) => [k, { supply: Math.round(u.supply), demand: Math.round(u.demand) }])) as RegionBooks['utilities'],
    education: { primary: round(L.education.primary), high: round(L.education.high), college: round(L.education.college), workforce: round(L.education.workforce) },
  };
  for (const c of clients) {
    if (!c.view) continue;
    // (and what reaches this player's own town: their plants serve them first)
    const town = L.townUtilities.get(c.id);
    const own: RegionBooks = town ? { ...books, mine: Object.fromEntries(Object.entries(town).map(([k, t]) => [k, { supply: Math.round(t.supply), demand: Math.round(t.demand), served: Math.round(t.served), own: Math.round(t.own) }])) as RegionBooks['mine'] } : books;
    const booksKey = JSON.stringify(own);
    const fresh = booksSent.get(c) !== booksKey;
    if (fresh) booksSent.set(c, booksKey);
    send(c, { type: 'tick', stats, approval: world.economy.approval, mood: world.economy.mood(), demand: world.growth.demand, towerScale: towerScaleNow(), influence: plots.as(c.id).influence, lights, money: { cash: plots.cash, hour: hourly(treasury.flowOf(c.id)) }, ...(fresh ? { books: own } : {}) });
  }
}
/** The region's books as each player was last sent them. */
const booksSent = new WeakMap<Client, string>();
let booksAt = { clock: -1, real: 0 };
/** Cars on each road by the town they live in (edges x groups, decaying), and each building's group. */
let origins = new Float32Array(0), originKey = '', homeGroup = new Uint8Array(0);
const hourly = (f: Flow): Flow => ({ property: perRealHour(f.property), sales: perRealHour(f.sales), fares: perRealHour(f.fares), upkeep: perRealHour(f.upkeep), utilities: perRealHour(f.utilities), transit: perRealHour(f.transit) });
setInterval(tick, TICK_MS);
setInterval(save, 5 * 60 * 1000);
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { save(); accounts.flush(); process.exit(0); });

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
  const inp = { drivers: s.drivers, employed: s.employed, approval: world.economy.approval, segVolume: new Map<number, number>() };
  return {
    clock: sim.gameTime, players: clients.size, plotsHeld: plots.owner.size, kinds, households, jobs, drivers: s.drivers,
    accounts: accounts.count, deals: world.growth.deals.length, routes: world.routes.length, moneyPace: MONEY.pace,
    demand: world.growth.demand, growthRate: world.growth.rate(inp), speedKmh: world.economy.speedEma * 3.6, approval: world.economy.approval,
    utilities: world.living.utilities, zoned, lastPulse: world.growth.lastPulse, stepMs: sim.lastStepMs,
  };
}

/** What a tick costs, and what is being sent, for /health and the load test (scripts/load-test.mts). */
function healthTimes() {
  const r = (v: number) => Math.round(v * 100) / 100;
  return { tickMs: r(tickTime.ms), tickMaxMs: r(tickTime.maxMs), sendMs: r(tickTime.sendMs), syncMs: r(syncTime.ms), syncs: syncTime.count, lastSync: { simMs: r(syncTime.simMs), otherMs: r(syncTime.otherMs), sendMs: r(syncTime.sendMs) }, sync: SEND_ALL ? 'all' : 'interest', memoryMb: Math.round(process.memoryUsage().rss / 1e6), heapMb: Math.round(process.memoryUsage().heapUsed / 1e6), sentBytes: sent.vehicles + sent.text, perPlayerBytes: [...clients].map((c) => c.bytes), chunkSize: CHUNK };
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
    // A guest: an account made on the spot with no password (accounts.ts). It lives as long as the browser keeps its
    // session, and is forgotten after a month unused (what it built stays on the map either way).
    if (moderation.bannedFrom(from)) { res.end(JSON.stringify({ ok: false, error: 'This network is banned from the shared world.' })); return; }
    if (what === 'upgrade') {
      const u = accounts.upgrade(m.token, m.name, m.password, from);
      if (u.ok) {
        names.set(u.id, u.name);
        for (const c of clients) if (c.id === u.id) { c.guest = false; c.energySent = ''; sendEnergy(c); send(c, { type: 'welcome', you: u.id, name: u.name, players: playerList(), map: mapId(), rules: 'shared', guest: false }); }
        all({ type: 'guests', remove: [u.id] });
        announcePlayers();
        console.log(`A guest became ${u.name}`);
      }
      res.end(JSON.stringify(u));
      return;
    }
    const r = what === 'guest' ? accounts.guest(from) : what === 'signup'
      ? accounts.signUp(m.name, m.password, from, m.adopt, (id) => names.has(id))
      : accounts.signIn(m.name, m.password, from);
    if (r.ok) { names.set(r.id, r.name); if (what === 'guest') console.log(`New guest: ${r.name}`); if (what === 'signup') console.log(`New account: ${r.name}${r.id === m.adopt ? ' (took over a browser player)' : ''}`); }
    res.end(JSON.stringify(r));
  });
}

// ---------------------------------------------------------------- the admin page (see admin.ts)
/** Rebuild everyone's view after a moderator has cleaned something up (backed up first). */
function cleaned(what: string, r: Cleanup): string {
  world.commit();
  if (r.plants) all({ type: 'foliage', all: [...foliageStamps()] });
  clearTimeout(saveSoon); saveSoon = setTimeout(save, 2000);
  return `${what}: ${r.roads} road piece${r.roads === 1 ? '' : 's'}, ${r.buildings} building${r.buildings === 1 ? '' : 's'}, ${r.zones} zoned side${r.zones === 1 ? '' : 's'}, ${r.routes} bus route${r.routes === 1 ? '' : 's'} and ${r.plants} dab${r.plants === 1 ? '' : 's'} of planting taken away.`;
}
const nameOf = (id: string) => names.get(id) ?? accounts.nameOf(id) ?? id.slice(0, 8);
/** Photos taken down: off everyone's Photos layer. */
function photosGone(ids: string[]): void {
  if (ids.length) for (const c of clients) send(c, { type: 'photos', remove: ids });
}

const admin: AdminContext = {
  state() {
    const on = online(), accts = new Map(accounts.list().map((a) => [a.id, a]));
    const ids = new Set([...names.keys(), ...(SHARED ? [] : plots.owner.values())]);
    const open = moderation.reports.filter((r) => !r.done);
    return {
      shared: SHARED,
      photos: photos.all().slice(-40).reverse(),
      reports: [...open].reverse().slice(0, 100).map((r) => ({ ...r, ...(r.photo ? { photoGone: !photos.get(r.photo) } : {}), suspects: r.suspects.map((s) => ({ ...s, made: madeBy(world, s.who), banned: !!accts.get(s.who)?.banned })) })),
      reportsDone: moderation.reports.filter((r) => r.done).slice(-20).reverse(),
      bans: { ...moderation.bans, accounts: accounts.list().filter((a) => a.banned).map((a) => ({ id: a.id, name: a.name, ...a.banned! })) },
      server: { uptime: process.uptime(), memoryMb: Math.round(process.memoryUsage().rss / 1e6), stepMs: sim.lastStepMs, savedAt, saveVersion: SAVE_VERSION, online: clients.size, sent, locked: !!process.env.ADMIN_KEY },
      world: { ...debugReport(), vehicles: sim.n, segments: world.net.segs.size, terrain: terrainStamps().length },
      players: [...ids].map((id) => {
        const v = world.goals.view(id), a = accts.get(id);
        return {
          id, name: names.get(id) ?? '(unnamed)', online: on.has(id), seen: seen.get(id) ?? 0, account: !!a, created: a?.created ?? 0, sessions: a?.sessions ?? 0, guest: !!a?.guest, banned: !!a?.banned,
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
        announcePlayers();
        clearTimeout(saveSoon); saveSoon = setTimeout(save, 10_000);
        return value === was ? `${name}'s town is a ${TIERS[value].name} already.` : `${name}'s town is now a ${TIERS[value].name} (was a ${TIERS[was].name}); its tools follow, and no reward was paid for the jump.`;
      }
      case 'goto': {
        known();
        const mine = [...plots.owner].filter(([, who]) => who === id).map(([k]) => plots.corner(k));
        return mine.length ? `${name}'s plots (south-west corners): ${mine.map((c) => `${c.x}, ${c.y}`).join(' · ')}` : `${name} holds no land.`;
      }
      case 'reset': { const pw = accounts.resetPassword(id); if (!pw) throw new Error('No such account.'); for (const c of clients) if (c.id === id) c.ws.close(); return `${name}'s new password: ${pw}`; }
      case 'release': { known(); const n = plots.release(id); world.commit(); announcePlayers(); return `${n} plot${n === 1 ? '' : 's'} of ${name}'s given back to the map.`; }
      case 'delete': if (!accounts.remove(id)) throw new Error('No such account.'); for (const c of clients) if (c.id === id) c.ws.close(); return `${name}'s account deleted. What they built is still on the map under their id.`;
      // ---- the shared world's moderation (see server/moderation.ts and src/online/rollback.ts)
      case 'undo-player': { // everything one account ever made goes
        save();
        const made = backups.take('before-undo');
        const pics = photos.removeBy(id);
        if (pics.length) photosGone(pics);
        return cleaned(`Undid everything ${nameOf(id)} made (backed up first as ${made})${pics.length ? `, and took down their ${pics.length} photo${pics.length === 1 ? '' : 's'}` : ''}`, undoPlayer(world, id));
      }
      case 'photo-delete': { // a photo taken down by City Hall
        const p = photos.get(String(a.photo ?? ''));
        if (!p || !photos.remove(p.id)) throw new Error('No such photo.');
        photosGone([p.id]);
        return `Took down ${p.name}'s photo${p.caption ? ` "${p.caption}"` : ''}.`;
      }
      case 'rollback': { // everything made round a spot since a time goes, by anyone
        const x = Number(a.x), y = Number(a.y), r = Math.max(20, Math.min(2000, Number(a.r) || 200)), since = Number(a.since);
        if (![x, y, since].every(Number.isFinite)) throw new Error('Say where and since when.');
        save();
        const made = backups.take('before-rollback');
        return cleaned(`Rolled back ${r} m round ${Math.round(x)}, ${Math.round(y)} to ${new Date(since).toISOString().slice(0, 16).replace('T', ' ')} UTC (backed up first as ${made})`, rollbackArea(world, { x0: x - r, x1: x + r, y0: y - r, y1: y + r }, since));
      }
      case 'ban': case 'unban': {
        const on = a.act === 'ban';
        if (!accounts.ban(id, on ? String(a.why ?? 'Broke the rules of the shared world.').slice(0, 200) : null)) throw new Error('No such account.');
        moderation.banPlaces(id, on);
        if (on) for (const c of clients) if (c.id === id) { send(c, { type: 'banned', why: String(a.why ?? 'Broke the rules of the shared world.') }); c.ws.close(); }
        return on ? `${nameOf(id)} is banned, with the addresses and devices they played from.` : `${nameOf(id)} may play again.`;
      }
      case 'resolve': {
        if (!moderation.resolve(Number(a.report), String(a.what ?? 'Looked at: nothing to do.').slice(0, 200))) throw new Error('No such report.');
        return 'Report closed.';
      }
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
      case 'move-to-nyc': { // the shared world becomes New York, with these players' towns moved onto Staten Island (see world/transplant.ts)
        if (mapId() === 'nyc') throw new Error('The world is on the New York map already.');
        const list = Array.isArray(a.players) ? (a.players as unknown[]).map(String) : [];
        if (!list.length) throw new Error('Name the players to move (their ids).');
        const holders = new Set(plots.owner.values());
        for (const id of list) if (!holders.has(id)) throw new Error(`${names.get(id) ?? id} holds no land.`);
        save();
        const made = backups.take('before-nyc'); // (the region and the accounts as they are now: restore it to go back)
        const { save: next, report } = transplantToNYC(JSON.parse(JSON.stringify(toSave(world, 'region', sim.gameTime))) as SaveData, list);
        frozen = true; // (this world is gone from disk from here on: nothing may save it, or tick it on a map that has changed under it)
        const tmp = FILE + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify({ save: next, players: [...names].filter(([id]) => list.includes(id)), seen: [...seen].filter(([id]) => list.includes(id)) }));
        fs.renameSync(tmp, FILE);
        const where = report.players.map((p) => `${names.get(p.id) ?? p.id}: ${p.groups.map((g) => `${g.plots} plots at ${g.lat.toFixed(3)} N ${(-g.lon).toFixed(3)} W`).join(', ')}${p.left.buildings ? ` (${p.left.buildings} buildings left behind)` : ''}`).join('; ');
        console.log(`Moved to New York (backed up first as ${made}): ${where}. Restarting.`);
        all({ type: 'news', text: 'The region is moving to New York. Back in a moment.' });
        // (a non-zero exit: the host restarts a server that stops on a failure, and the New York world loads)
        setTimeout(() => process.exit(1), 500);
        return `Moved to New York (backed up first as ${made}). ${where}. The server is restarting: reload in a few seconds.`;
      }
    }
    throw new Error('Unknown action.');
  },
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (handleAdmin(req, res, url, admin)) return;
  if (url.pathname.startsWith('/api/')) { api(req, res, url.pathname.slice(5)); return; }
  // A photo's picture (photos.ts): never changes once posted, so browsers keep it.
  const pic = /^\/photos\/([a-z0-9]+)\.jpg$/.exec(url.pathname);
  if (pic) {
    const f = photos.picture(pic[1]);
    if (!f) { res.statusCode = 404; res.end('Not found'); return; }
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    sent.files += fs.statSync(f).size;
    fs.createReadStream(f).pipe(res);
    return;
  }
  if (url.pathname === '/debug') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(debugReport(), null, 1)); return; }
  if (url.pathname === '/health') { res.end(JSON.stringify({ players: clients.size, map: mapId(), buildings: world.buildings.size, vehicles: sim.n, stepMs: sim.lastStepMs, ...healthTimes() })); return; }
  // The page's own addresses (/advanced, a shared spot like /@1200,-340,16z) are the game too.
  const page = url.pathname === '/' || url.pathname === '/advanced' || url.pathname.startsWith('/@');
  const file = path.join(DIST, path.normalize(page ? 'index.html' : url.pathname));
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
/** Where a command acts (for the action log). */
function whereOf(cmd: import('../src/online/commands').Command): { x: number; y: number } | null {
  if ('p' in cmd && cmd.p) return cmd.p;
  if (cmd.t === 'road') return { x: (cmd.c.p0.x + cmd.c.p3.x) / 2, y: (cmd.c.p0.y + cmd.c.p3.y) / 2 };
  if (cmd.t === 'route') return cmd.stops[0] ?? null;
  if (cmd.t === 'bus') return world.routes.find((r) => r.id === cmd.route)?.stops[0] ?? null;
  if (cmd.t === 'blueprint') return cmd.items[0] ? whereOf(cmd.items[0]) : null;
  if (cmd.t === 'sculpt' || cmd.t === 'plants') return cmd.pts[0] ?? null;
  return null;
}

/** What the middle of someone's map is: a district's name, downtown, the kind of road there, or open country; and who built most round it. */
function whereInfo(x: number, y: number): { label: string; by: string } {
  const p = { x, y }, R = 150, count = new Map<string, number>();
  let any = 0;
  for (const s of world.net.segs.values()) {
    const m = world.net.pointAt(s, 0.5);
    if (Math.abs(m.x - x) > R || Math.abs(m.y - y) > R) continue;
    any++;
    if (s.owner) count.set(s.owner, (count.get(s.owner) ?? 0) + 1);
  }
  for (const b of world.buildings.values()) {
    if (!b.owner || Math.abs(b.ox - x) > R || Math.abs(b.oy - y) > R) continue;
    count.set(b.owner, (count.get(b.owner) ?? 0) + 1);
  }
  const near = world.net.nearestSeg(p, 60);
  // (who made what is right there, a building or the street, says it best; else whoever built most round about)
  const b = world.buildingAt(p), exact = b ? buildingOwner(world, b) : near && near.pt && Math.hypot(near.pt.x - x, near.pt.y - y) < 30 ? near.seg.owner : undefined;
  const top = exact ? [exact, 1] as const : [...count].sort((a, b) => b[1] - a[1])[0];
  const district = world.districts.at(x, y)?.name;
  const label = district ?? (Math.hypot(x - DOWNTOWN.x, y - DOWNTOWN.y) < 700 ? 'Downtown' : near ? `On ${ROAD_TYPES[near.seg.type].name === 'Avenue' ? 'an avenue' : `a ${ROAD_TYPES[near.seg.type].name.toLowerCase()}`}` : any ? 'Off the road' : 'Open country');
  return { label, by: top ? nameOf(top[0]) : '' };
}

/**
 * Who is building now: the edits of the last ten minutes by everyone but this player, from the action log. The
 * busiest 300 m square, and how many builders are within 1.5 km of where they are looking.
 */
function activityFor(c: Client): Extract<FromServer, { type: 'activity' }> {
  const since = Date.now() - 10 * 60_000, A = moderation.actions, who = new Set<string>(), cells = new Map<string, { x: number; y: number; n: number; by: Map<string, number> }>();
  for (let i = A.length - 1; i >= 0 && A[i].at >= since; i--) {
    const a = A[i];
    if (a.who === c.id) continue; // (other people building: your own work is no news to you)
    who.add(a.who);
    const k = `${Math.floor(a.x / 300)},${Math.floor(a.y / 300)}`;
    const cell = cells.get(k) ?? cells.set(k, { x: Math.floor(a.x / 300) * 300 + 150, y: Math.floor(a.y / 300) * 300 + 150, n: 0, by: new Map() }).get(k)!;
    cell.n++;
    cell.by.set(a.who, (cell.by.get(a.who) ?? 0) + 1);
  }
  const hot = [...cells.values()].sort((a, b) => b.n - a.n)[0];
  const v = c.view, cx = v ? (v.x0 + v.x1) / 2 : DOWNTOWN.x, cy = v ? (v.y0 + v.y1) / 2 : DOWNTOWN.y, near = new Set<string>();
  for (let i = A.length - 1; i >= 0 && A[i].at >= since; i--) if (A[i].who !== c.id && Math.hypot(A[i].x - cx, A[i].y - cy) < 1500) near.add(A[i].who);
  const top = hot ? [...hot.by].sort((a, b) => b[1] - a[1])[0][0] : '';
  return { type: 'activity', builders: who.size, near: near.size, ...(hot ? { hot: { x: hot.x, y: hot.y, n: hot.n, name: nameOf(top) } } : {}) };
}
/** What each player was last told of who is building. */
const activitySent = new WeakMap<Client, string>();
setInterval(() => {
  if (!SHARED) return;
  for (const c of clients) {
    if (!c.view) continue;
    const a = activityFor(c), key = JSON.stringify(a);
    if (activitySent.get(c) === key) continue;
    activitySent.set(c, key);
    send(c, a);
  }
}, 5000);

/**
 * Every player's figures (the side menu's Player stats): counted at most every two seconds, however many are
 * looking, since it walks the whole map. Players online and the asker are listed whatever their place.
 */
let statsMemo: { at: number; on: string; rows: PlayerStat[] } = { at: 0, on: '', rows: [] };
function statsFor(me: string): PlayerStat[] {
  const on = online(), key = [...on].sort().join(',');
  if (Date.now() - statsMemo.at > 2000 || statsMemo.on !== key) {
    const banned = new Set(accounts.list().filter((a) => a.banned).map((a) => a.id));
    statsMemo = { at: Date.now(), on: key, rows: playerStats(world, { nameOf, online: on, isGuest: (id) => accounts.isGuest(id), skip: (id) => banned.has(id) }) };
  }
  return topStats(statsMemo.rows, 100, me);
}

/**
 * Players whose names hold q (accounts, guests, and players from before accounts), with where they built:
 * those who built anything first, the busiest builders first. At most six.
 */
function findPlayers(q: string): FoundPlayer[] {
  const lq = q.toLowerCase(), on = online(), hits = new Map<string, string>();
  for (const a of accounts.list()) if (!a.banned && a.name.toLowerCase().includes(lq)) hits.set(a.id, a.name);
  for (const [id, n] of names) if (!hits.has(id) && n.toLowerCase().includes(lq)) hits.set(id, n);
  const where = madeWhere(world, new Set(hits.keys()), FOUND_CELL);
  return [...hits].map(([id, name]) => {
    const w = where.get(id);
    return { id, name, online: on.has(id), roads: w?.roads ?? 0, buildings: w?.buildings ?? 0, last: w?.last ?? 0, cells: (w?.cells ?? []).slice(0, 300) };
  }).sort((a, b) => Number(b.cells.length > 0) - Number(a.cells.length > 0) || Number(b.online) - Number(a.online) || b.roads + b.buildings - a.roads - a.buildings).slice(0, 6);
}

/** A place card: what is at (x, y), who made it and when, and the last edits round it. `line`: that line's card instead. */
function placeInfo(x: number, y: number, me: string, meGuest: boolean, line?: number): PlaceInfo {
  const p = { x, y }, history = moderation.history(p, 60, 6).map((a) => ({ name: nameOf(a.who), t: a.t, at: a.at }));
  plots.actorGuest = meGuest;
  // A line: asked for by id, or else (past a building) a stop or a railway's track under the tap, or one of its buses or trams.
  const byId = (id: number | null) => (id === null ? undefined : world.routes.find((o) => o.id === id));
  const b = line !== undefined ? undefined : world.buildingAt(p);
  const rt = byId(line ?? null) ?? (b ? undefined : lineAt(world, p) ?? byId(sim.pickLine(x, y)));
  if (rt) return { what: rt.name, kind: 'line', by: rt.owner ? nameOf(rt.owner) : undefined, mine: rt.owner === me, guest: !!rt.owner && accounts.isGuest(rt.owner), line: lineInfo(world, rt, me), history };
  if (b) {
    const by = buildingOwner(world, b), usual = b.sign?.text ?? KINDS[b.kind].name;
    return { what: b.name ?? usual, ...(b.name ? { usual } : {}), kind: 'building', by: by ? nameOf(by) : undefined, made: b.made, mine: ownsBuilding(world, b, me), bulldoze: mayClear(world, by, me), guest: !!by && accounts.isGuest(by), detail: b.households ? `${b.households} household${b.households === 1 ? '' : 's'}` : b.jobs ? `${b.jobs} jobs` : undefined, history };
  }
  const hit = world.net.nearestSeg(p, 8);
  if (hit) {
    const s = hit.seg, t = ROAD_TYPES[s.type];
    return { what: t.name, kind: 'road', by: s.owner ? nameOf(s.owner) : undefined, made: s.made, mine: s.owner === me, bulldoze: mayClear(world, s.owner, me), guest: !!s.owner && accounts.isGuest(s.owner), detail: `${s.lanes} lane${s.lanes === 1 ? '' : 's'}${t.oneWay || s.oneWay ? ' one way' : ' each way'}`, history };
  }
  return { what: 'Empty land', kind: 'ground', history };
}

wss.on('connection', (ws, req) => {
  let c: Client | null = null;
  const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
  // (a socket error, such as a message over the size limit, is that player's problem: unhandled, it ends the server)
  ws.on('error', (e) => { console.warn(`socket error: ${e.message}`); ws.terminate(); });
  ws.on('message', (raw) => {
    let m: ToServer;
    try { m = JSON.parse(String(raw)) as ToServer; } catch { return; }
    if (!m || typeof m !== 'object' || typeof m.type !== 'string') return; // ('null' parses too)
    if (m.type === 'hello') {
      if (c) return;
      const who = accounts.check(m.token);
      if (!who) { ws.send(JSON.stringify({ type: 'denied' } satisfies FromServer)); ws.close(); return; }
      const device = typeof m.device === 'string' ? m.device.slice(0, 64) : '';
      moderation.saw(who.id, ip, device);
      if (who.banned || moderation.bannedFrom(ip, device)) { ws.send(JSON.stringify({ type: 'banned', why: who.banned?.why ?? 'This device or network is banned from the shared world.' } satisfies FromServer)); ws.close(); return; }
      names.set(who.id, who.name);
      c = { ws, id: who.id, known: new Set(), view: null, deals: '[]', streaming: false, standing: new Map(), netRev: -1, plotsKey: '\u0000', stale: false, chunks: new Set(), areaKey: '', bytes: 0, guest: who.guest, ip, device, energySent: '', foundAt: 0 };
      clients.add(c);
      send(c, { type: 'welcome', you: who.id, name: who.name, players: playerList(), map: mapId(), ...(SHARED ? { rules: 'shared' as const, guest: who.guest } : {}) });
      if (SHARED) { send(c, { type: 'guests', all: guestsToKnow() }); if (who.guest) all({ type: 'guests', add: [who.id] }); }
      sendEnergy(c);
      sendWorld(c);
      sendRegion(c);
      if (terrainStamps().length) send(c, { type: 'terrain', all: [...terrainStamps()] });
      if (hillStamps().length) send(c, { type: 'hills', all: [...hillStamps()] });
      if (foliageStamps().length) send(c, { type: 'foliage', all: [...foliageStamps()] });
      if (SHARED) send(c, { type: 'photos', all: photos.all() });
      if (!SHARED) { sendDeals(); send(c, { type: 'goals', goals: world.goals.view(who.id) }); }
      seen.set(who.id, Date.now());
      announcePlayers();
      const earned = SHARED ? 0 : treasury.returned(who.id);
      if (Math.abs(earned) >= 1) send(c, { type: 'news', text: `While you were away your town ${earned >= 0 ? 'brought in' : 'cost you'} $${fmt(Math.abs(earned))}. (It keeps its books for ${MONEY.idleSeconds / 60} minutes after you leave.)` });
      console.log(`${who.name} joined (${clients.size} online)`);
      return;
    }
    if (!c) return;
    if (m.type === 'view') {
      const ok = [m.x0, m.x1, m.y0, m.y1].every((v) => Number.isFinite(v));
      c.view = ok ? { x0: m.x0 - 60, x1: m.x1 + 60, y0: m.y0 - 60, y1: m.y1 + 60 } : null; // (no numbers: the tab is in the background)
      if (!c.view) return;
      // Moved far enough that other chunks are in reach (or out of it): send the buildings there.
      const key = SEND_ALL ? '' : JSON.stringify(interest(c.view));
      if (c.stale || key !== c.areaKey) { c.areaKey = key; sendWorld(c); }
    } else if (m.type === 'resync') {
      c.netRev = -1;
      sendWorld(c);
    } else if (m.type === 'report') {
      if (!SHARED || ![m.x, m.y].every(Number.isFinite)) return;
      // (a photo: reported where its pin stands, with who took it in the note)
      const pic = typeof m.photo === 'string' ? photos.get(m.photo) : undefined;
      const note = pic ? `Photo by ${pic.name}${pic.caption ? `: "${pic.caption}"` : ''}. ${String(m.note ?? '')}`.trim() : String(m.note ?? '');
      const r = moderation.report({ x: pic?.x ?? m.x, y: pic?.y ?? m.y, note, by: c.id, byName: nameOf(c.id), ...(pic ? { photo: pic.id } : {}) }, nameOf);
      send(c, { type: 'result', ok: typeof r !== 'string', text: typeof r === 'string' ? r : 'Thanks. City Hall will take a look.' });
      if (typeof r !== 'string') console.log(`Report ${r.id} from ${nameOf(c.id)} at ${Math.round(r.x)}, ${Math.round(r.y)}: ${r.note}`);
    } else if (m.type === 'photo') {
      if (!SHARED) return;
      const r = photos.add({ id: c.id, name: nameOf(c.id), guest: c.guest }, m);
      if (typeof r === 'string') { send(c, { type: 'result', ok: false, text: r }); return; }
      for (const o of clients) send(o, { type: 'photos', add: [r.photo], ...(r.dropped.length ? { remove: r.dropped } : {}) });
      send(c, { type: 'result', ok: true, text: 'Photo posted: everyone can see it on the Photos layer.' });
      console.log(`Photo ${r.photo.id} from ${r.photo.name} at ${r.photo.x}, ${r.photo.y}${r.photo.caption ? `: ${r.photo.caption}` : ''}`);
    } else if (m.type === 'photoDelete') {
      if (!SHARED || typeof m.id !== 'string') return;
      if (photos.remove(m.id, c.id)) { photosGone([m.id]); send(c, { type: 'result', ok: true, text: 'Photo taken down.' }); }
    } else if (m.type === 'place') {
      if (![m.x, m.y].every(Number.isFinite)) return;
      send(c, { type: 'place', x: m.x, y: m.y, info: placeInfo(m.x, m.y, c.id, c.guest, Number.isInteger(m.line) ? m.line : undefined) });
    } else if (m.type === 'where') {
      if (![m.x, m.y].every(Number.isFinite)) return;
      send(c, { type: 'where', x: m.x, y: m.y, ...whereInfo(m.x, m.y) });
    } else if (m.type === 'find') {
      const q = String(m.q ?? '').trim().slice(0, 40);
      if (q.length < 2 || Date.now() - c.foundAt < 250) return; // (a search as you type: at most four a second)
      c.foundAt = Date.now();
      send(c, { type: 'found', q, players: findPlayers(q) });
    } else if (m.type === 'stats') {
      if (!SHARED || Date.now() - (c.statsAt ?? 0) < 1000) return; // (the menu asks every few seconds: at most one a second)
      c.statsAt = Date.now();
      send(c, { type: 'stats', you: c.id, rows: statsFor(c.id) });
    } else if (m.type === 'cmd') {
      plots.as(c.id);
      plots.actorGuest = c.guest; // (a guest may bulldoze only their own; signed in, a guest's too: shared.ts mayClear)
      // The shared world: each edit takes energy (shared.ts, energyCost), and the shared world does only so much.
      const cost = SHARED && m.cmd && typeof m.cmd === 'object' ? energyCost(m.cmd) : 0;
      if (cost === null) { send(c, { type: 'result', ok: false, text: 'The shared world does not do that. Advanced mode (single player) has every tool.' }); return; }
      if (cost > 0) {
        const e = energyOf(c.id, c.guest);
        if (cost > e.max) { send(c, { type: 'result', ok: false, text: `That takes ${cost} energy, more than your bar holds (${e.max}). Build it in parts${c.guest ? ', or sign in for a bigger bar' : ''}.` }); return; }
        if (e.now < cost) { send(c, { type: 'result', ok: false, text: `That takes ${cost} energy; you have ${e.now}. One comes back every minute${c.guest ? ' (sign in for a bigger bar)' : ''}.` }); sendEnergy(c); return; }
      }
      // (the terrain and planting brushes: so many dabs a minute each, however the strokes are sent, the largest brushes counting for more)
      const brush = SHARED && m.cmd && typeof m.cmd === 'object' ? brushDabs(m.cmd) : null;
      if (brush !== null && !dabs.take(c.id, brush)) { send(c, { type: 'result', ok: false, text: 'Working the ground that fast is more than the shared world takes: wait a moment, then carry on.' }); return; }
      // (out of room for what this brush makes: see whether any can be had)
      if (brush !== null && m.cmd.t === 'plants' && foliageNearlyFull(c.id)) compactStamps('foliage');
      else if (brush !== null && m.cmd.t === 'sculpt' && m.cmd.mode !== 'fill' && m.cmd.mode !== 'dig' && hillsNearlyFull(c.id)) compactStamps('hills');
      const stampsWere = [terrainStamps().length, hillStamps().length, foliageStamps().length];
      let r: ReturnType<typeof applyCommand>;
      let at: { x: number; y: number } | null = null; // (where it was: found first, as a discontinued line is gone after)
      try { at = SHARED ? whereOf(m.cmd) : null; r = applyCommand(world, m.cmd); } catch (e) { r = { ok: false, text: 'That did not work.' }; console.error('command failed', m.cmd, e); }
      if (SHARED && r.ok) {
        spendEnergy(c.id, cost);
        sendEnergy(c);
        if (at) {
          moderation.log({ at: Date.now(), who: c.id, t: m.cmd.t, x: Math.round(at.x), y: Math.round(at.y) });
          // The automatic check: many short roads with loose ends, close together, laid quickly, look like a drawing.
          if ((m.cmd.t === 'road' || m.cmd.t === 'blueprint') && !moderation.alreadyFlagged(c.id, at)) {
            const d = drawingSuspect(world.net, c.id, { x0: at.x - 250, x1: at.x + 250, y0: at.y - 250, y1: at.y + 250 }, Date.now() - 30 * 60_000);
            if (d.suspect) {
              const rep = moderation.report({ x: at.x, y: at.y, note: `Automatic check: ${d.pieces} road pieces with ${d.deadEnds} loose ends laid close together in half an hour. Could be a drawing.`, by: '', byName: 'Automatic check', auto: true }, nameOf);
              if (typeof rep !== 'string') console.log(`Automatic report ${rep.id}: ${nameOf(c.id)} at ${Math.round(at.x)}, ${Math.round(at.y)}`);
            }
          }
        }
      }
      if (r.ok && r.terrain) { // the shoreline, the hills or the woods changed: nothing for the traffic to hear about, so no full update
        // (only the stamps just made, one or a stroke's worth: sending them all at every dab of a brush grew with every stroke, and made each player rebuild every hill)
        all(r.foliage ? { type: 'foliage', add: foliageStamps().slice(stampsWere[2]) } : r.hills ? { type: 'hills', add: hillStamps().slice(stampsWere[1]) } : { type: 'terrain', add: terrainStamps().slice(stampsWere[0]) });
        clearTimeout(saveSoon);
        saveSoon = setTimeout(save, 10_000);
        compactor.note(r.foliage ? foliageStamps().slice(stampsWere[2]) : r.hills ? hillStamps().slice(stampsWere[1]) : []);
        const mine = undos.get(c.id) ?? undos.set(c.id, []).get(c.id)!;
        mine.push({ at: Date.now(), undo: r.undo!, terrain: true, hills: r.hills, foliage: r.foliage });
        if (mine.length > UNDO_KEEP) mine.shift();
      } else if (r.ok) {
        // (a cargo port on a road along the shore fills in the ground under its yard: everyone gets the new land too)
        if (terrainStamps().length > stampsWere[0]) all({ type: 'terrain', add: terrainStamps().slice(stampsWere[0]) });
        world.commit();
        const renamed = m.cmd.t === 'rename' ? world.buildingAt(m.cmd.p)?.id : undefined;
        const changed = renamed !== undefined ? [renamed] : r.resend;
        if (changed) resend(changed);
        if (m.cmd.t === 'claim') announcePlayers();
        if (m.cmd.t === 'deal') sendDeals();
        if (m.cmd.t === 'skip' || m.cmd.t === 'claim') send(c, { type: 'goals', goals: world.goals.view(c.id) });
        if (r.undo) {
          const mine = undos.get(c.id) ?? undos.set(c.id, []).get(c.id)!;
          mine.push({ at: Date.now(), undo: r.undo, energy: SHARED ? cost : 0, resend: changed });
          if (mine.length > UNDO_KEEP) mine.shift();
        }
      }
      if (r.text) send(c, { type: 'result', ok: r.ok, text: r.text });
    } else if (m.type === 'undo') {
      const last = undos.get(c.id)?.pop();
      if (!last || Date.now() - last.at > UNDO_MS) { undos.delete(c.id); send(c, { type: 'result', ok: false, text: 'Nothing to undo. (Edits can be taken back for ten minutes; claims, bulldozed roads, roundabouts and interchanges cannot.)' }); return; }
      plots.as(c.id);
      const groundWas = terrainStamps();
      let err: string | null;
      try { err = last.undo(); } catch (e) { err = 'That could not be undone.'; console.error('undo failed', e); }
      if (!err && last.terrain) all(last.foliage ? { type: 'foliage', all: [...foliageStamps()] } : last.hills ? { type: 'hills', all: [...hillStamps()] } : { type: 'terrain', all: [...terrainStamps()] });
      // (also on an error: a long stroke's later pieces may have gone before an earlier one couldn't)
      else if (!last.terrain) {
        // (a cargo port taken back takes the ground it filled in with it: everyone gets the water back)
        if (terrainStamps() !== groundWas) all({ type: 'terrain', all: [...terrainStamps()] });
        world.commit();
      }
      if (!err && last.resend) resend(last.resend);
      // A player waiting to see their edit go: out on the next tick, not after the edits gathered up (see tickBody).
      syncAt = 0;
      if (!err && last.energy) { spendEnergy(c.id, -last.energy); sendEnergy(c); }
      send(c, { type: 'result', ok: !err, text: err ?? (SHARED ? (UNLIMITED ? 'Undone.' : 'Undone. The energy is back.') : 'Undone. The money is back in your treasury.') });
    }
  });
  ws.on('close', () => {
    if (!c) return;
    clients.delete(c);
    seen.set(c.id, Date.now());
    announcePlayers();
    console.log(`${names.get(c.id)} left (${clients.size} online)`);
  });
});
server.listen(PORT, () => console.log(`One More Lane server on http://localhost:${PORT}`));
