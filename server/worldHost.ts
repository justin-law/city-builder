/**
 * One world on the server: simulated here and nowhere else. A host owns everything about its world (the map, the
 * simulation, the clock, the players in it and what each has been sent, the world's save file, its action log and
 * reports). The accounts and the energy bars are not the world's: whoever runs the host (front.ts) signs players in,
 * checks what a command costs, and hands over a socket.
 *
 * The players send commands (src/online/commands.ts); the host checks them against the land rules, applies them to
 * the world and tells everyone. The city grows and the traffic runs whether or not anyone is connected, at normal
 * speed. The world is saved to <dataDir>/region.json ten seconds after any change, every few minutes, and on exit.
 *
 * Each player is sent only the part of the world round where they are looking (src/online/interest.ts), so a big map
 * with many players costs in proportion to what each one sees. SYNC=all sends everything to everyone, as before there
 * was interest management (to compare).
 *
 * Maps, hills and terraforming are module globals (world/maps.ts), so a thread holds one host at most.
 */
import fs from 'node:fs';
import { Palette, packLot } from '../src/world/savePack';
import path from 'node:path';
import { lotCorners } from '../src/world/buildings';
import { classOfBuilding } from './paintCell';
import { clearOverview, hasOverview, overviewOf, writeOverview } from './overview';
import { cell as planeCell, cellToPlane } from '../src/world/plane';
import { GROWTH_PULSE, MAP_HALF, ONLINE_GROWTH, SIM_DT, TICK_MS } from '../src/config';
import { applyCommand } from '../src/online/commands';
import { ROAD_TYPES } from '../src/net/roadTypes';
import { closeGaps, layPieces, type RoadPiece } from '../src/world/repair';
import { packVehicles, type FromServer, type PlayerInfo, type ToServer } from '../src/online/protocol';
import { VehicleIds } from '../src/online/vehicleIds';
import { streamOf } from '../src/online/vehicleStream';
import { junctionInfo, occupancies, parkedIn, segVolumes, signalLights, type HeadRefs } from '../src/sim/report';
import { fleetOf, N_FLEETS } from '../src/sim/fleets';
import { TrafficSim } from '../src/sim/traffic';
import type { Looker } from '../src/sim/unseenTraffic';
import { MONEY, NO_MATES, PLOT, splitAtPlotBorders } from '../src/world/plots';
import { AMENITIES, PERKS, type RegionBooks } from '../src/world/living';
import { densityGrid, densityPeople } from '../src/world/density';
import { census } from '../src/world/growth';
import { flowNet, perRealHour, Treasury, type Flow } from '../src/world/treasury';
import { fmt } from '../src/world/economy';
import { addMissingServices, buildStart, DOWNTOWN_DESIGN, rebuildDowntown } from '../src/world/region';
import { fromSave, SAVE_VERSION, toSave, type SaveData } from '../src/world/save';
import { transplantToNYC } from '../src/world/transplant';
import { TIER_INFLUENCE, TIERS } from '../src/world/goals';
import { Backups } from './backups';
import { CATCH_UP, missedPulses } from './catchUp';
import { repairBrooklyn } from './brooklynRepair';
import { repairCornerStumps } from '../src/world/cornerRepair';
import { isWater, setTerrain, setWaterSource, terrainStamps, type WaterSource } from '../src/world/water';
import { reconcileWater, type OwnerNote, type Reconciled } from '../src/world/reconcile';
import { hillStamps } from '../src/world/hills';
import { foliageStamps } from '../src/world/foliage';
import { World } from '../src/world/world';
import { currentMap, mapId, setMap, type MapRecord } from '../src/world/maps';
import { forceRegion } from '../src/world/regions';
import { countPeople } from '../src/world/settlements';
import { packMemory, placeRoads, surveyPlaces, unpackMemory, type PlaceMemory, type PlaceReport, type SavedPlaceMemory } from '../src/world/places';
import { DOWNTOWN, restoreFirstManhattan } from '../src/world/region';
import { boxDist, boxOf, CHUNK, chunkOf, chunksIn, chunksNear, indexSnapshot, INTEREST, inRect, interest, junctionCheck, junctionDelta, netCheck, netDelta, segOrderCheck, VehicleGrid, type ChunkRect, type Junctions, type NetDelta, type NetIndex } from '../src/online/interest';
import type { NetSnapshot } from '../src/net/network';
import { centreOf, type Building, type BuildingKind } from '../src/world/buildings';
import { ZONING_RULES } from '../src/world/rules';
import { ONLINE_UNLOCKS } from '../src/world/unlocks';
import { buildingOwner, DabBudget, homeHappiness, lineAt, plantInfo, lineInfo, markHandPlaced, mayClearBuilding, mayClearRoad, ownsBuilding, ownWork } from '../src/online/shared';
import { creditOf, playerStats, topStats, type PlayerStat } from '../src/online/playerStats';
import { Photos } from './photos';
import { serverLog } from './admin';
import type { Accounts } from './accounts';
import { madeBy, madeWhere, rollbackArea, undoPlayer, type Cleanup } from '../src/online/rollback';
import { drawingSuspect } from '../src/online/moderation';
import { Moderation } from './moderation';
import { KINDS, towerScaleNow } from '../src/world/buildings';
import { FOUND_CELL, type FoundPlayer, type PlaceInfo } from '../src/online/protocol';
import type { Command } from '../src/online/commands';
import type { V2 } from '../src/net/geometry';
import { adoptPieces } from '../src/world/borderCut';
import type { CellPieces } from '../src/world/nycPlane';
import { insane } from './sane';
import { mergedCount, mergeOwners, type Merged } from '../src/online/mergeOwner';
import { MetroLock, type MetroRegion } from '../src/world/metroLock';

/**
 * The shared world (src/online/shared.ts, docs/SHARED_WORLD.md): one map for everyone, no plots, an energy bar.
 * WORLD_RULES=plots runs the old plot-based region instead (the world file is the same either way).
 */
const SHARED = process.env.WORLD_RULES !== 'plots';
/** Vehicles are only sent to a player whose view is narrower than this, and at most this many. */
const MAX_VIEW = 4500, MAX_VEHICLES = 4000;
/** A tick longer than this is written to the log (at most once a minute). */
const SLOW_TICK_MS = 1000;
/** `all`: every player is sent the whole world (the old way, kept for comparison: see scripts/load-test.mts). */
const SEND_ALL = process.env.SYNC === 'all';
/** Players who build anywhere, other players' metros too (world/metroLock.ts): account ids, comma-separated. City Hall's own tools are never held back. */
const METRO_ADMINS: ReadonlySet<string> = new Set((process.env.ADMIN_PLAYERS ?? '').split(',').map((s) => s.trim()).filter(Boolean));
/**
 * The most buildings one world message brings in (whole chunks, nearest the view first, at least one): the rest follow every
 * BATCH_TICKS ticks. Zoomed out over New York a view wants 8,000 buildings, 14 to 34 MB of JSON in one message, which the
 * front (a 256 MB heap) has to hold and compress whole, and the browser parse and draw in one stall.
 */
export const BATCH_BUILDINGS = 600, BATCH_TICKS = 2;
/** Over this many bytes waiting on a player's line, no more buildings are sent them until it has caught up (as with vehicles). */
const BACKED_UP = 2e6;

/** The little of a socket a host uses. A real one fits (ws), and so does a worker's stand-in for one. */
export interface PlayerSocket {
  readonly readyState: number;
  readonly OPEN: number;
  /** Bytes waiting to go out: over 2 MB, a player's vehicles wait. */
  readonly bufferedAmount: number;
  send(data: string | ArrayBuffer, opts?: { binary?: boolean; compress?: boolean }): void;
  close(): void;
}

/** A player signed in by the front. */
export interface Player { id: string; name: string; guest: boolean; /** The browser takes buildings packed (savePack.ts): a quarter of the bytes and the parsing. */ packed?: boolean }

/** What a player's browser sends, once signed in; a command comes with the energy the front has taken for it. */
export type ToHost = Exclude<ToServer, { type: 'hello' } | { type: 'cmd' }> | { type: 'cmd'; cmd: Command; cost?: number };

export interface HostOptions {
  /** Where this world's files are: region.json, backups. */
  dataDir: string;
  /** It has written how it looks from far off. */
  overviewWritten?(): void;
  /** What players are called now, over what its save remembers: it may have been asleep when a guest signed up. */
  currentNames?: [id: string, name: string][];
  /** Guests who have joined an account (guest id -> account id): what they built here is moved over as the world loads. */
  merged?: [string, string][];
  /** The map of a new world (a saved world stays on the map it was made on). */
  map: MapRecord;
  /** Sent to each player before the welcome: what their browser must know to play this map at all (see 'outlines' in protocol.ts). */
  first?: FromServer;
  /** The action log and reports of this world. */
  moderation: Moderation;
  /** Energy taken for a command that failed, or for an edit since undone: give it back. */
  refund(id: string, energy: number): void;
  /** Energy is off (nothing costs any, the bar is hidden): an undo doesn't say the energy is back. */
  energyOff?: boolean;
  /** What the accounts say about a player: the front's to know. */
  isGuest(id: string): boolean;
  isBanned(id: string): boolean;
  /** Everyone in this player's friend group, themselves too (server/groups.ts): the front's to know. */
  mates?(id: string): ReadonlySet<string>;
  /** A tick took over a second: the line the log was (or would have been) given, for the front to keep the last few of. */
  slowTick?(line: string): void;
}

export type WorldHost = ReturnType<typeof createWorldHost>;

interface Client {
  ws: PlayerSocket; id: string; known: Set<number>;
  /** Buildings this player holds that have changed where they stand (renamed, credited, a garden grown): to be sent again (see resend). */
  again: Set<number>;
  view: { x0: number; x1: number; y0: number; y1: number } | null; deals: string;
  /** Are vehicles being sent to this player now, and which standing ones do they hold (id -> the tick it was last seen standing)? */
  streaming: boolean; standing: Map<number, number>;
  /** The roads and the land this player was last sent (see netRev, plotsKey); `stale` = the world changed while their tab was hidden. */
  netRev: number; plotsKey: string; stale: boolean;
  /** The chunks this player holds the buildings of, and the chunks round their view when last worked out (see interest.ts). */
  chunks: Set<number>; areaKey: string;
  /** Bytes sent to this player (text counted before compression). */
  bytes: number;
  /** A guest. */
  guest: boolean;
  /** Sent its buildings packed (see Player.packed). */
  packed: boolean;
  /** When this player last searched for players (a limit), and last asked for the player stats. */
  foundAt: number;
  statsAt?: number;
  /** How many times this browser has asked for the roads whole (its copy came out unlike the server's). */
  resyncs: number;
  /** Buildings round the view are still to be sent (see BATCH_BUILDINGS): another world message follows. */
  more: boolean;
}

export function createWorldHost(o: HostOptions) {
  const DATA = o.dataDir;
  const FILE = path.join(DATA, 'region.json');

  // ---------------------------------------------------------------- the world
  // Which map: the saved world's (it stays on the map it was made on), or the given one for a new one.
  const backups = new Backups(DATA);
  type Saved = { save: SaveData; players: [string, string][]; seen?: [string, number][]; places?: SavedPlaceMemory; /** real time it was written (older saves: none) */ savedAt?: number };
  function readSaved(): Saved | null {
    if (!fs.existsSync(FILE)) return null;
    // Before anything is changed or written: a bad deploy can always be rolled back. (But a disk gone full is no reason not to load
    // the city: on 2026-11-13 New York stayed down all evening because its start backup couldn't be written.)
    backups.tryTake('start');
    // (a city may sleep through any timer: one a day counts from when it wakes)
    if (!backups.list().some((b) => b.kind === 'daily' && Date.now() - b.at < 24 * 3600 * 1000)) backups.tryTake('daily');
    try {
      return JSON.parse(fs.readFileSync(FILE, 'utf8')) as Saved;
    } catch (e) {
      // Never start a fresh world over one that failed to load: stop, and leave the file for a person to look at.
      console.error(`Could not read ${FILE}. The file has been left alone; a copy is in ${path.join(DATA, 'backups')}.`, e);
      process.exit(1);
    }
  }
  const saved = readSaved();
  if (saved && (saved.save.map ?? 'region') !== o.map.id) console.warn(`The registry says ${o.map.id}, but the saved world is on the ${saved.save.map ?? 'region'} map: carrying on with the saved world. (Move ${FILE} away to start a new one.)`);
  if (!saved) setMap(o.map);
  // (FORCE_REGION=nordic: every world here builds in that region's styles, for a look: world/regions.ts)
  if (process.env.FORCE_REGION && !forceRegion(process.env.FORCE_REGION)) console.warn(`No region called ${process.env.FORCE_REGION}.`);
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
    for (const [id, name] of o.currentNames ?? []) if (names.has(id)) names.set(id, name);
    for (const [id, t] of d.seen ?? []) seen.set(id, t);
    // (a world saved before regions, or before its country was looked up: the registry's, once it has one)
    if (!currentMap().region && o.map.region) currentMap().region = o.map.region;
    // (guests who signed in to an account while this world was asleep: their work is the account's, under its name)
    const moved = mergeOwners(world, new Map(o.merged));
    if (mergedCount(moved)) {
      const current = new Map(o.currentNames);
      for (const [from, to] of o.merged ?? []) if (names.has(from) && !names.has(to) && current.has(to)) names.set(to, current.get(to)!);
      console.log(`Guests' work moved to the accounts they joined while this world was asleep: ${JSON.stringify(moved)}`);
    }
    startClock = d.save.clock;
    console.log(`Loaded ${FILE}: the ${mapId()} map, ${world.buildings.size} buildings, ${world.net.segs.size} road segments, ${names.size} players`);
  } else {
    buildStart(world);
    console.log(`New world built: ${currentMap().name}`);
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
  // Corner buildings their side-street wing left as stumps before 25 November: laid out again (cornerRepair.ts).
  if (saved) {
    const t = performance.now(), fixed = repairCornerStumps(world);
    if (fixed.length) console.log(`Rebuilt ${fixed.length} corner buildings left as stumps (${Math.round(performance.now() - t)} ms): ${fixed.slice(0, 20).join(', ')}${fixed.length > 20 ? ', ...' : ''}`);
  }
  // A highway in Brooklyn built twice, half of it nobody's: see brooklynRepair.ts.
  if (saved && mapId() === 'nyc') {
    const r = repairBrooklyn(world);
    if (r.owned.length || r.removed.length) console.log(`Repaired the Brooklyn highway built twice: roads ${r.owned.join(', ') || 'none'} now ${r.owner}'s, roads ${r.removed.join(', ') || 'none'} removed`);
    if (r.why) console.warn(`Brooklyn highway repair: ${r.why}`);
  }
  const plots = world.plots!;
  plots.sharedWorld = SHARED;
  world.growth.boom = SHARED; // the shared world is a sandbox: every zone is wanted, all the time
  plots.isGuest = o.isGuest;
  plots.mates = (id) => o.mates?.(id) ?? NO_MATES;
  const treasury = new Treasury(world);
  fs.mkdirSync(DATA, { recursive: true });
  const moderation = o.moderation;
  /** The shared world's photos (photos.ts): pinned where they were taken, on everyone's Photos layer. */
  const photos = new Photos(DATA);
  // Worlds saved before roads were cut at plot borders: cut them now, and clear zoning that had spilled
  // onto frontage nobody holds (a long shared avenue used to be zoned as one piece). Not in the shared world,
  // where nobody holds land and all zoning is wanted.
  if (!SHARED) {
    const cuts = splitAtPlotBorders(world.net), cleared = plots.clearUnheldZones(world.net);
    if (cuts || cleared) console.log(`Tidied the road network: ${cuts} cuts at plot borders, ${cleared} unheld zoned sides cleared`);
  }
  let changed = true; // the world differs from what the simulation and the players have
  /** Someone edited it (as against the city growing on its own): worth a save soon. */
  let edited = false, growing = false;
  world.onChange = () => { changed = true; if (!growing) edited = true; };
  world.commit();
  if (startClock !== null) sim.gameTime = startClock;
  // (each line's rides a day, as they stood: the Transit view's figures carry on across a restart instead of starting from 0)
  if (saved?.save.lineDays) sim.restoreLineDays(saved.save.lineDays);

  /** What the last survey of this world's towns left (world/places.ts): kept with the world, as a world goes to sleep and wakes. */
  let placesMemory: PlaceMemory | null = saved?.places ? unpackMemory(saved.places) : null, placesDay = -1, placesKey = '';

  /** The world on disk is no longer this one (see the admin action move-to-nyc): stop the clock and never save over it. */
  let frozen = false;
  /** (A disk gone full is no reason to stop the city: what was last saved stays whole, and City Hall shows the disk.) */
  function save(): void {
    try { saveNow(); } catch (e) { console.error('Could not save the world.', e); }
  }
  function saveNow(): void {
    if (frozen) return;
    fs.mkdirSync(DATA, { recursive: true });
    const tmp = FILE + '.tmp';
    const text = JSON.stringify({ save: toSave(world, 'region', sim.gameTime, sim.lineDays()), players: [...names], seen: [...seen], savedAt: Date.now(), ...(placesMemory ? { places: packMemory(placesMemory) } : {}) });
    // (a write the disk had no room for leaves no half file behind, taking up the room the next save needs)
    try { fs.writeFileSync(tmp, text); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
    fs.renameSync(tmp, FILE);
    savedAt = Date.now();
    refreshOverview();
  }

  // ---- how this cell looks from far off (server/overview.ts): worked out as it saves, not more than every few minutes, and only if it has changed
  const OVERVIEW_EVERY_MS = 3 * 60 * 1000;
  let overviewOfWorld = '', overviewAt = -Infinity;
  function refreshOverview(force = false): void {
    if (!o.map.cell || frozen) return;
    const now = Date.now(), key = `${world.net.version}/${world.buildings.size}`;
    if (key === overviewOfWorld || (!force && now - overviewAt < OVERVIEW_EVERY_MS)) return;
    overviewOfWorld = key;
    overviewAt = now;
    if (!world.net.segs.size && !world.buildings.size) { clearOverview(DATA); return; }
    const t0 = performance.now(), levels = overviewOf(world.net, planeCell(o.map.cell.row, o.map.cell.col)), footprints: number[][] = [];
    for (const b of world.buildings.values()) {
      const c = lotCorners(b), f = [classOfBuilding(b.kind)];
      for (const p of c.slice(0, 4)) f.push(Math.round(p.x), Math.round(p.y));
      footprints.push(f);
    }
    const ms = performance.now() - t0;
    void writeOverview(DATA, levels, footprints).then((bytes) => {
      console.log(`${o.map.id}: overview of ${world.net.segs.size} road pieces and ${footprints.length} buildings, ${Math.round(bytes / 1024)} KB on disk, ${Math.round(ms)} ms to work out`);
      o.overviewWritten?.();
    }).catch((e) => console.error('Could not write the overview.', e));
  }
  // (a world that has never had one, as soon as it is up)
  setTimeout(() => { if (!hasOverview(DATA)) refreshOverview(true); }, 3000);

  let savedAt = 0;
  // (a backup that can't be written, the disk full say, is no reason to stop the city either: thrown from a timer, it would end its thread)
  setInterval(() => { save(); try { backups.take('daily'); } catch (e) { console.error('Could not take the daily backup.', e); } }, 24 * 3600 * 1000);

  /** Each player's last few edits that can still be taken back (for UNDO_MS: older ones are let go each minute). */
  /** The terrain brushes' allowance, per player (shared.ts SCULPT.perMinute). */
  const dabs = new DabBudget();
  const undos = new Map<string, { at: number; undo: () => string | null; terrain?: boolean; hills?: boolean; foliage?: boolean; energy?: number; /** buildings renamed or credited (see resend) */ resend?: number[] }[]>();
  const UNDO_KEEP = 20, UNDO_MS = 10 * 60 * 1000;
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
    return [...ids].filter((id) => o.isGuest(id));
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

  let junctions: Junctions = { nodes: [], control: [], heads: [], counts: [] }, junctionCheckNow = junctionCheck(junctions);
  let headRefs: HeadRefs = [];
  /** A number for every vehicle that stays the same for as long as the server runs. */
  const vehicleNumbers = new VehicleIds();
  let vehicleIds = new Int32Array(0), vehicleKeys: readonly string[] = [];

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
      add = [...world.buildings.values()].filter((b) => !c.known.has(b.id) || c.again.has(b.id));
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
      // (byChunk is brought up to date in sync(), which waits a little after edits: a building knocked down since is not sent)
      add = [...want].filter((id) => (!c.known.has(id) || c.again.has(id)) && world.buildings.has(id)).map((id) => world.buildings.get(id)!);
      remove = [...c.known].filter((id) => !want.has(id));
      add = batch(c, add);
    }
    for (const b of add) { c.known.add(b.id); c.again.delete(b.id); }
    for (const id of remove) { c.known.delete(id); c.again.delete(id); }
    // The roads and the land are sent only when they have changed: most updates are a building or two going up.
    // Roads go as the changes since the network this player has (while those are still kept), else whole.
    const key = SHARED ? '' : [...plots.owner].join(), land = !SHARED && c.plotsKey !== key;
    let roads: { net: NetSnapshot; junctions: Junctions } | { netDelta: NetDelta[]; netCheck: number; junctionCheck: number } | object = {};
    if (c.netRev !== netRev) {
      const steps: NetDelta[] = [];
      for (let r = c.netRev + 1; r <= netRev && c.netRev >= 0 && !SEND_ALL; r++) { const d = netDeltas.get(r); if (!d) break; steps.push(d); }
      roads = steps.length && steps.length === netRev - c.netRev ? { netDelta: steps, netCheck: netCheckNow, junctionCheck: junctionCheckNow } : { net: world.net.snapshot(), junctions };
    }
    c.netRev = netRev; c.plotsKey = key; c.stale = false;
    let top = 0;
    for (const id of world.buildings.keys()) if (id > top) top = id;
    const razed = remove.filter((id) => !world.buildings.has(id));
    // (packed: each lot's blocks and parking as short lists of centimetres, its colours once: a quarter of the size, and of the parsing)
    const palette = c.packed && add.length ? new Palette() : null, packed = palette ? { add: [], lots: add.map((b) => packLot(b, palette)), palette: palette.list } : { add };
    send(c, { type: 'world', full, netVersion: netVersionTold, ...packed, remove, top, razed, routes: world.routes, districts: world.districts.save(), ...roads, ...(land ? { plots: plots.save() } : {}) });
  }
  /**
   * Of the buildings a player is still to be sent, those that go now: whole chunks, nearest the middle of their view first, up
   * to BATCH_BUILDINGS (and none while their line is backed up). What is left is sent on the next ticks (`more`): it isn't
   * counted as known until it has gone, so it is never sent twice, nor told to go before it has come.
   */
  function batch(c: Client, add: Building[]): Building[] {
    const room = c.ws.bufferedAmount > BACKED_UP ? 0 : BATCH_BUILDINGS;
    c.more = add.length > room;
    if (!c.more) return add;
    const v = c.view, cx = v ? (v.x0 + v.x1) / 2 : DOWNTOWN.x, cy = v ? (v.y0 + v.y1) / 2 : DOWNTOWN.y;
    const groups = new Map<number, Building[]>();
    for (const b of add) { const k = chunkOfBuilding.get(b.id) ?? -1; (groups.get(k) ?? groups.set(k, []).get(k)!).push(b); }
    const dist = (list: Building[]) => { const p = centreOf(list[0]); return Math.hypot(p.x - cx, p.y - cy); };
    const out: Building[] = [];
    for (const list of [...groups.values()].sort((a, b) => dist(a) - dist(b))) {
      if (out.length >= room || (out.length && out.length + list.length > room * 1.5)) break;
      out.push(...list);
    }
    if (room === 0) out.length = 0;
    return out;
  }
  /** Buildings changed in a way their ids don't show (renamed, credited): send them again to everyone who has them. */
  /**
   * (They stay known meanwhile: forgotten as sent, one knocked down before the next update was never told gone, and stood
   * on in that browser for good.) Returns who holds any of them.
   */
  function resend(ids: number[]): Client[] {
    const holders: Client[] = [];
    for (const c of clients) {
      let held = false;
      for (const id of ids) if (c.known.has(id)) { c.again.add(id); held = true; }
      if (held) holders.push(c);
    }
    return holders;
  }
  /**
   * After the city has grown: the houses whose gardens grew where they stand (Growth.deepenGardens) go again to whoever holds
   * them. They kept their numbers, so no browser was ever sent them again: it showed the garden as it was, and its previews let
   * a lot be placed on ground the server then refused. (No rebuild for it: with nothing else changed, only the buildings are sent.)
   */
  function grownInPlace(): void {
    const ids = world.growth.takeChanged();
    if (!ids.length) return;
    for (const c of resend(ids)) {
      if (changed) continue; // (everyone is sent the world on the next tick anyway)
      if (c.view) sendWorld(c); else c.stale = true;
    }
  }
  /** Goes up whenever the roads, their zoning or their junctions change; the changes that made each revision are kept a while. */
  let netRev = 0, netIndex: NetIndex = { nodes: new Map(), segs: new Map() }, netCheckNow = 0;
  /**
   * The roads' version number when the players were last sent a change to them: what a world message and the road speeds say
   * they are for. Not the roads' own number as it stands: that also moves on when a command is refused part way and taken back
   * (the roads the same as before), and a browser drops road speeds that say they are for roads it doesn't hold.
   */
  let netVersionTold = world.net.version;
  const netDeltas = new Map<number, NetDelta>();

  /** Push the world into the simulation and out to the players. */
  function sync(): void {
    changed = false;
    const t0 = performance.now();
    sim.setWorld(world.simData());
    syncTime.simMs = performance.now() - t0;
    const j = junctionInfo(sim);
    headRefs = j.refs;
    const counts = new Array<number>(j.info.nodes.length).fill(0);
    for (const [junction] of j.refs) counts[junction]++;
    const nowJunctions: Junctions = { nodes: [...j.info.nodes], control: [...j.info.control], heads: [...j.info.heads], counts };
    const jd = junctionDelta(junctions, nowJunctions);
    junctions = nowJunctions;
    // (the same list of vehicles as last time, unless the buildings or the lines changed)
    if (sim.keys !== vehicleKeys) {
      vehicleKeys = sim.keys;
      vehicleIds = vehicleNumbers.of(sim.keys);
    }
    const snap = world.net.snapshot(), next = indexSnapshot(snap), d = netDelta(netIndex, snap, next);
    if (d.nodes.length || d.segs.length || d.nodesGone.length || d.segsGone.length || jd) {
      netRev++;
      netDeltas.set(netRev, jd ? { ...d, junctions: jd } : d);
      netDeltas.delete(netRev - 30);
      netIndex = next;
      netCheckNow = netCheck(snap);
      if (d.nodes.length || d.segs.length || d.nodesGone.length || d.segsGone.length) netVersionTold = world.net.version;
      if (jd) junctionCheckNow = junctionCheck(junctions);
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
    // Save soon after an edit (as well as every few minutes), so a crash loses little. Not after the city grew on its
    // own: a big city grows every few seconds, and writing it out is a stall of some hundreds of milliseconds each time.
    if (edited) {
      edited = false;
      clearTimeout(saveSoon);
      saveSoon = setTimeout(save, 10_000);
    }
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
  /**
   * The hour's work (and the day's save), each piece in a tick of its own (see tickBody): on New York the living conditions
   * take a third of a second and more, the growth hour up to half, and all of it in the tick that rang the hour held it
   * for a second. In the same order as ever, a tenth of a second apart.
   */
  const hourJobs: (() => void)[] = [];
  world.economy.onHour = (h) => {
    let segVolume = new Map<number, number>(), s = sim.stats(), news: string[] = [];
    hourJobs.push(
      () => {
        segVolume = segVolumes(sim);
        s = sim.stats();
        world.living.hour({ segVolume, avgTrip: s.avgTrip, homeTrips: sim.homeTrips() });
      },
      () => {
        world.stats.measureFlow(sim.g.edges.map((e, i) => ({ seg: e.seg, ratio: sim.edgeSpeed[i] / e.speed, cars: sim.edgeVol[i] })));
        const before = world.buildingsKey(), nv = world.net.version;
        news = world.growth.hour(h, { drivers: s.drivers, employed: s.employed, approval: world.economy.approval, segVolume });
        world.growth.deals = world.growth.deals.filter((d) => d.for); // (an offer for land nobody holds has nobody to take it)
        if (world.buildingsKey() !== before || world.net.version !== nv) { growing = true; world.commit(); growing = false; }
        grownInPlace();
      },
      () => {
        for (const text of news) if (!/offer for you/.test(text)) growthNews(text);
        sendDeals();
        plots.hour(online());
        goalsHour();
      },
      () => {
        // (each player hears about the homes they hold)
        for (const c of clients) {
          const homes: number[] = [];
          for (const id of c.known) { const b = world.buildings.get(id); if (b && b.households > 0) homes.push(b.id, b.wealth ?? 1, b.desire ?? 60); }
          send(c, { type: 'homes', homes });
        }
      },
      () => {
        region = null;
        for (const c of clients) sendRegion(c);
      },
    );
  };
  /** The whole region's income bands, desirability, density and census, worked out once an hour: each player has only the buildings near them to count. */
  let region: FromServer | null = null;
  function sendRegion(c: Client): void {
    const L = world.living;
    region ??= { type: 'region', bands: L.bands, desirability: L.desirability, density: densityPeople(densityGrid(world.buildings.values(), MAP_HALF)).map(Math.round), census: census(world.buildings.values()) };
    send(c, region);
  }
  world.economy.onDay = () => { hourJobs.push(() => save()); };

  /** Between the hourly rounds, zoned land fills a little every few game minutes (config.ts GROWTH_PULSE). */
  const PULSE = GROWTH_PULSE;
  let lastPulse = -1;
  function pulse(): void {
    const t0 = performance.now();
    growthPulse();
    catchUp(t0);
  }
  function growthPulse(): void {
    const k = Math.floor(sim.gameTime / PULSE);
    if (k === lastPulse) return;
    const first = lastPulse < 0;
    lastPulse = k;
    if (first) { world.growth.refreshDemand(sim.stats().drivers); return; } // the meters are right from the first second
    const segVolume = segVolumes(sim);
    const s = sim.stats(), before = world.buildingsKey();
    const news = world.growth.pulse({ drivers: s.drivers, employed: s.employed, approval: world.economy.approval, segVolume }, (ONLINE_GROWTH * PULSE) / 3600);
    if (world.buildingsKey() !== before) { growing = true; world.commit(); growing = false; }
    grownInPlace();
    for (const text of news) growthNews(text);
  }

  // ---- growth missed while the city slept (see catchUp.ts): a few extra pulses a second once it is up, their news one line at the end
  const missed = { pulses: saved?.savedAt ? missedPulses(Date.now() - saved.savedAt) : 0, homes: 0, idle: 0 };
  if (missed.pulses) console.log(`Asleep ${Math.round((Date.now() - saved!.savedAt!) / 60000)} min: ${missed.pulses} growth pulses to make up`);
  const households = () => { let n = 0; for (const b of world.buildings.values()) n += b.households; return n; };
  /** `t0`: when this second's growth began (the regular pulse counts towards CATCH_UP.ms). */
  function catchUp(t0: number): void {
    if (!missed.pulses || lastPulse < 0) return; // (not before the first pulse has set the meters)
    const s = sim.stats(), inp = { drivers: s.drivers, employed: s.employed, approval: world.economy.approval, segVolume: segVolumes(sim) };
    const before = world.buildingsKey();
    let homes = households();
    for (let k = 0; k < CATCH_UP.perSecond && missed.pulses > 0 && missed.homes < CATCH_UP.homes && performance.now() - t0 < CATCH_UP.ms; k++) {
      const stamp = world.buildingsStamp;
      world.growth.pulse(inp, (ONLINE_GROWTH * PULSE) / 3600); // (its news is dropped: one line below says it all)
      missed.pulses--;
      missed.idle = world.buildingsStamp === stamp ? missed.idle + 1 : 0;
      const now = households();
      missed.homes += Math.max(0, now - homes);
      homes = now;
    }
    if (world.buildingsKey() !== before) { growing = true; world.commit(); growing = false; }
    grownInPlace();
    if (missed.pulses > 0 && missed.homes < CATCH_UP.homes && missed.idle < CATCH_UP.idle) return;
    console.log(`Made up the growth missed while asleep: ${missed.homes} new households`);
    if (missed.homes > 0) all({ type: 'news', text: `While you were away: ${missed.homes} new home${missed.homes === 1 ? '' : 's'}.` });
    missed.pulses = 0;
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
  /** Is this player's view close enough to be sent vehicles? And was anyone's, on the last tick (the simulation holds how each was last drawn)? */
  const seesCars = (c: Client) => !!c.view && c.view.x1 - c.view.x0 <= MAX_VIEW && c.view.y1 - c.view.y0 <= MAX_VIEW;
  let posed = false;
  const grid = new VehicleGrid();
  /** How long each tick takes, all of it (the simulation and everything sent): smoothed, and the worst in the last ten seconds. */
  const tickTime = { ms: 0, maxMs: 0, worst: 0, sendMs: 0, at: 0 };
  /** Rebuilds of the simulation after edits: how long one takes (smoothed), and how many there have been. */
  const syncTime = { ms: 0, count: 0, simMs: 0, sendMs: 0, otherMs: 0 };
  const none = (): number[][] => Array.from({ length: N_FLEETS }, () => []);
  let ticks = 0;
  /** Ticks that threw (each skipped, the world carrying on), and when one was last written to the log. */
  const tickErrors = { count: 0, logged: -Infinity };
  /** Ticks begun since the world came up (the fuzz test watches it go on). */
  let tickCount = 0;
  function tick(): void {
    if (frozen) return;
    const t0 = performance.now();
    tickCount++;
    // (a tick that throws is skipped: one bad building or road mustn't take the whole city down, and every player with it)
    try { tickBody(); } catch (e) {
      tickErrors.count++;
      if (t0 - tickErrors.logged > 60_000) { tickErrors.logged = t0; console.error(`A tick failed and was skipped (${tickErrors.count} so far):`, e); }
    }
    const ms = performance.now() - t0;
    tickTime.ms = tickTime.ms * 0.95 + ms * 0.05;
    tickTime.worst = Math.max(tickTime.worst, ms);
    if (t0 - tickTime.at > 10_000) { tickTime.maxMs = tickTime.worst; tickTime.worst = 0; tickTime.at = t0; }
    // (in the logs, at most once a minute: what a stall was made of, for the next time the server falls over)
    if (ms > SLOW_TICK_MS) {
      const m = process.memoryUsage();
      const line = `Slow tick: ${Math.round(ms)} ms (simulation step ${Math.round(sim.lastStepMs)} ms, last rebuild ${Math.round(syncTime.simMs)} ms; the last growth ${Math.round(secondTime.pulse)} ms, economy ${Math.round(secondTime.economy)} ms, books ${Math.round(secondTime.books)} ms, a piece of the hour ${Math.round(secondTime.hour)} ms), ${clients.size} online, ${sim.n} vehicles, ${world.buildings.size} buildings, heap ${Math.round(m.heapUsed / 1e6)} MB`;
      // (every one to the front, which keeps the last few for when the server goes down)
      o.slowTick?.(`${new Date().toISOString()} ${line}`);
      if (t0 - slowLogged > 60_000) { slowLogged = t0; console.warn(line); }
    }
  }
  let slowLogged = -Infinity;
  /** What the once-a-second part of the last tick that had one took (for the slow-tick line). */
  let secondTime = { pulse: 0, economy: 0, books: 0, hour: 0 };
  /**
   * Rebuilding the simulation after an edit costs tens of milliseconds on a busy New York map (see TrafficSim.rebuildDrivers),
   * and more where an edit breaks many routes. So edits are gathered up: after a rebuild that took
   * t ms, the next waits 4t (at most three seconds), and however many players built meanwhile, one
   * rebuild takes them all. On a small world that is no wait at all.
   */
  let syncAt = 0;
  /** Everyone close enough to see cars, for the simulation: traffic far from all of them needn't be worked out so often. */
  function lookers(): Looker[] {
    const out: Looker[] = [];
    for (const { view: v } of clients) if (v && v.x1 - v.x0 <= MAX_VIEW && v.y1 - v.y0 <= MAX_VIEW) out.push({ x: (v.x0 + v.x1) / 2, y: (v.y0 + v.y1) / 2, r: Math.hypot(v.x1 - v.x0, v.y1 - v.y0) / 2 });
    return out;
  }
  function tickBody(): void {
    if (changed && performance.now() >= syncAt) {
      const t = performance.now();
      sync();
      const ms = performance.now() - t;
      syncAt = performance.now() + Math.min(3000, 4 * ms);
      syncTime.ms = syncTime.ms ? syncTime.ms * 0.8 + ms * 0.2 : ms;
      syncTime.count++;
    }
    sim.setLookers(SEND_ALL ? null : lookers());
    sim.step(SIM_DT);
    const t1 = performance.now();
    // Vehicles, to each player whose view is close enough to see them: the moving ones in the middle of it every time,
    // those further out every second time, the standing ones once (see VehicleStream, packVehicles). Bytes sent are most
    // of what this server costs to run.
    // (with nobody close enough to see a car, where each one is isn't worked out at all: on New York that and the grid are
    // 4 ms a tick, for every vehicle in the city, and most of what a tick costs while everyone is zoomed out or has the tab hidden)
    let watched = false;
    for (const c of clients) {
      if (seesCars(c)) { watched = true; continue; }
      // Looking from too far to see cars, or not looking at all: one message to clear them, then silence.
      if (c.streaming) { c.streaming = false; streamOf(c).clear(); c.ws.send(packVehicles(true, { x: 0, z: 0 }, none(), none(), []), { binary: true, compress: false }); }
    }
    if (!watched && posed) { posed = false; sim.forgetPoses(); }
    if (watched) {
      posed = true;
      if (positions.length < sim.n * 4) positions = new Float32Array(sim.n * 6);
      const P = positions;
      sim.writePositions(P.subarray(0, sim.n * 4));
      if (!SEND_ALL) grid.build(P, sim.n);
      const fresh = before.length !== sim.n * 4; // (the vehicles were renumbered: nothing to compare with)
      for (const c of clients) {
        const v = c.view;
        if (!v || !seesCars(c)) continue;
        if (c.ws.bufferedAmount > 2e6) continue;
        const reset = !c.streaming;
        c.streaming = true;
        const stream = streamOf(c);
        stream.begin(ticks, v, MAX_VEHICLES);
        const look = (i: number) => {
          const x = P[i * 4], h = P[i * 4 + 1], z = P[i * 4 + 2];
          if (h < -100 || x < v.x0 || x > v.x1 || -z < v.y0 || -z > v.y1) return;
          const moved = fresh ? Infinity : Math.abs(x - before[i * 4]) + Math.abs(z - before[i * 4 + 2]) + Math.abs(h - before[i * 4 + 1]);
          stream.look(vehicleIds[i], fleetOf(sim.fleetEnds, i), x, h, z, P[i * 4 + 3], moved);
        };
        // Only the vehicles in the cells under the view (see VehicleGrid), not every vehicle in the world.
        if (SEND_ALL) for (let i = 0; i < sim.n; i++) look(i); else grid.forEachIn(v, look);
        const { moving, far, standing, gone } = stream.finish();
        const msg = packVehicles(reset, { x: (v.x0 + v.x1) / 2, z: -(v.y0 + v.y1) / 2 }, moving, standing, gone, far);
        sent.vehicles += msg.byteLength;
        c.bytes += msg.byteLength;
        c.ws.send(msg, { binary: true, compress: false });
      }
      if (before.length !== sim.n * 4) before = new Float32Array(sim.n * 4);
      before.set(P.subarray(0, sim.n * 4));
    }
    // (the buildings round a view that didn't all fit in one message: the next of them)
    if (!SEND_ALL && ticks % BATCH_TICKS === 0) for (const c of clients) if (c.more && c.view && c.ws.bufferedAmount <= BACKED_UP) sendWorld(c);
    tickTime.sendMs = tickTime.sendMs * 0.95 + (performance.now() - t1) * 0.05;
    // Once a second, each in a tick of its own (growth, the city's economy and everyone's books each take tens of
    // milliseconds on New York, and now and then hundreds: all three in one tick held it for a second): growth on the
    // second, the economy three ticks on, the books six.
    const phase = ticks++ % 10;
    if (phase === 3) {
      const t = performance.now();
      world.economy.update(sim.stats(), sim.visits, Int32Array.from(sim.buildings, (b) => b.id), occupancies(sim), world.net, world.buildings, world.version);
      secondTime.economy = performance.now() - t;
      return;
    }
    if (phase === 6) {
      // Everyone's books: taxes in, upkeep out (for fifteen minutes after a mayor leaves, then they freeze).
      const t = performance.now(), now = Date.now(), lineIds = sim.lineIds();
      if (booksAt.clock >= 0 && sim.gameTime > booksAt.clock) {
        treasury.step(sim.gameTime - booksAt.clock, (now - booksAt.real) / 1000, online(), sim.buildings.map((b, k) => [b.id, sim.visits[k]] as [number, number]), lineIds.map((id, k) => [id, sim.lineRides[k]] as [number, number]));
      }
      booksAt = { clock: sim.gameTime, real: now };
      secondTime.books = performance.now() - t;
      return;
    }
    if (phase) {
      // (the rest of the second's ticks: the hour's work, a piece at a time)
      const job = hourJobs.shift();
      if (job) { const t = performance.now(); job(); secondTime.hour = performance.now() - t; }
      return;
    }
    // The second itself: growth, and the numbers for everyone's top bar.
    const s0 = performance.now(), stats = sim.stats();
    pulse();
    secondTime.pulse = performance.now() - s0;
    if (clients.size && ticks % 300 === 151 && !SHARED) refreshGoals(); // (every 30 s, off the beat of the other periodic messages)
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
        if (SEND_ALL) { send(c, { type: 'edges', netVersion: netVersionTold, speed, cars, towns, who, load: load.map((n) => Math.round(n)) }); continue; }
        // The road directions in the chunks this player holds; the rest of the world's roads are none of their business.
        const idx: number[] = [];
        for (const k of c.chunks) for (const e of edgesByChunk.get(k) ?? []) idx.push(e);
        idx.sort((a, b) => a - b);
        send(c, { type: 'edges', netVersion: netVersionTold, idx, count: E, speed: idx.map((e) => speed[e]), cars: idx.map((e) => cars[e]), towns, who: idx.map((e) => who[e]), load: load.map((n) => Math.round(n)) });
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
  // Edits past their ten minutes can't be taken back: let them go (each holds what its undo needs, and nothing else ever cleared them).
  setInterval(() => {
    const now = Date.now();
    for (const [id, list] of undos) {
      const keep = list.filter((u) => now - u.at <= UNDO_MS);
      if (!keep.length) undos.delete(id); else if (keep.length < list.length) undos.set(id, keep);
    }
  }, 60_000);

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
      deals: world.growth.deals.length, routes: world.routes.length, moneyPace: MONEY.pace,
      demand: world.growth.demand, growthRate: world.growth.rate(inp), speedKmh: world.economy.speedEma * 3.6, approval: world.economy.approval,
      utilities: world.living.utilities, zoned, lastPulse: world.growth.lastPulse, stepMs: sim.lastStepMs,
    };
  }

  /** What a tick costs, and what is being sent, for /health and the load test (scripts/load-test.mts). */
  function healthTimes() {
    const r = (v: number) => Math.round(v * 100) / 100;
    return { tickMs: r(tickTime.ms), tickMaxMs: r(tickTime.maxMs), sendMs: r(tickTime.sendMs), syncMs: r(syncTime.ms), syncs: syncTime.count, lastSync: { simMs: r(syncTime.simMs), otherMs: r(syncTime.otherMs), sendMs: r(syncTime.sendMs) }, sync: SEND_ALL ? 'all' : 'interest', memoryMb: Math.round(process.memoryUsage().rss / 1e6), heapMb: Math.round(process.memoryUsage().heapUsed / 1e6), sentBytes: sent.vehicles + sent.text, perPlayerBytes: [...clients].map((c) => c.bytes), chunkSize: CHUNK };
  }

  // ---------------------------------------------------------------- the admin page (see admin.ts)
  /** Rebuild everyone's view after a moderator has cleaned something up (backed up first). */
  function cleaned(what: string, r: Cleanup): string {
    world.commit();
    clearTimeout(saveSoon); saveSoon = setTimeout(save, 2000);
    return `${what}: ${r.roads} road piece${r.roads === 1 ? '' : 's'}, ${r.buildings} building${r.buildings === 1 ? '' : 's'}, ${r.zones} zoned side${r.zones === 1 ? '' : 's'} and ${r.routes} bus route${r.routes === 1 ? '' : 's'} taken away.`;
  }
  const nameOf = (id: string) => names.get(id) ?? id.slice(0, 8);
  /** Photos taken down: off everyone's Photos layer. */
  function photosGone(ids: string[]): void {
    if (ids.length) for (const c of clients) send(c, { type: 'photos', remove: ids });
  }

  const admin = {
    /** Everything City Hall shows of this world; the bans and the account count are the front's to add. */
    state(accountList: ReturnType<Accounts['list']>) {
      const on = online(), accts = new Map(accountList.map((a) => [a.id, a]));
      const ids = new Set([...names.keys(), ...(SHARED ? [] : plots.owner.values())]);
      const open = moderation.reports.filter((r) => !r.done);
      return {
        shared: SHARED,
        photos: photos.all().slice(-40).reverse(),
        reports: [...open].reverse().slice(0, 100).map((r) => ({ ...r, ...(r.photo ? { photoGone: !photos.get(r.photo) } : {}), suspects: r.suspects.map((s) => ({ ...s, made: madeBy(world, s.who), banned: !!accts.get(s.who)?.banned })) })),
        reportsDone: moderation.reports.filter((r) => r.done).slice(-20).reverse(),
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
    /**
     * Only what moderation needs (City Hall's overview asks every city awake for it, every few seconds): the open reports with who
     * built round each spot, and the newest photos. `banned`: the accounts banned, for the report's suspects.
     */
    moderation(banned: string[] = []) {
      const out = new Set(banned), open = moderation.reports.filter((r) => !r.done);
      return {
        reports: [...open].reverse().slice(0, 100).map((r) => ({ ...r, ...(r.photo ? { photoGone: !photos.get(r.photo) } : {}), suspects: r.suspects.map((s) => ({ ...s, made: madeBy(world, s.who), banned: out.has(s.who) })) })),
        photos: photos.all().slice(-40).reverse(),
      };
    },
    saveFile() { save(); return fs.readFileSync(FILE, 'utf8'); },
    act(a: Record<string, unknown>): string {
      const id = String(a.id ?? ''), name = names.get(id) ?? id.slice(0, 8), value = Number(a.value);
      const known = () => { if (!names.has(id) && ![...plots.owner.values()].includes(id)) throw new Error('No such player.'); };
      switch (a.act) {
        case 'save': save(); return 'Saved.';
        case 'backup': save(); return `Backed up as ${backups.take('manual')}.`;
        case 'announce': all({ type: 'news', text: String(a.value ?? '').slice(0, 200), hall: true }); return `Told ${clients.size} player${clients.size === 1 ? '' : 's'}.`;
        case 'cash': known(); if (!Number.isFinite(value)) throw new Error('Not a number.'); plots.pay(id, value - plots.cashOf(id)); return `${name}'s treasury is now $${fmt(value)}.`;
        case 'influence': known(); if (!Number.isFinite(value)) throw new Error('Not a number.'); plots.grant(id, value, true); return `${name}'s influence is now ${Math.floor(value)}.`;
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
        case 'release': { known(); const n = plots.release(id); world.commit(); announcePlayers(); return `${n} plot${n === 1 ? '' : 's'} of ${name}'s given back to the map.`; }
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

  /** Where a command acts (for the action log). */
  function whereOf(cmd: import('../src/online/commands').Command): { x: number; y: number } | null {
    if ('p' in cmd && cmd.p) return cmd.p;
    if (cmd.t === 'road') return { x: (cmd.c.p0.x + cmd.c.p3.x) / 2, y: (cmd.c.p0.y + cmd.c.p3.y) / 2 };
    if (cmd.t === 'route') return cmd.stops[0] ?? null;
    if (cmd.t === 'bus') return world.routes.find((r) => r.id === cmd.route)?.stops[0] ?? null;
    if (cmd.t === 'blueprint') return cmd.items[0] ? whereOf(cmd.items[0]) : null;
    if (cmd.t === 'sculpt') return cmd.pts[0] ?? null;
    if (cmd.t === 'restyle') { const s = world.net.segs.get(cmd.seg); return s ? world.net.pointAt(s, 0.5) : null; }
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
      statsMemo = { at: Date.now(), on: key, rows: playerStats(world, { nameOf, online: on, isGuest: o.isGuest, skip: o.isBanned }) };
    }
    return topStats(statsMemo.rows, 100, me);
  }

  /**
   * Players of this world whose names hold q (accounts, guests, and players from before accounts), with where they built:
   * those who built anything first, the busiest builders first. At most six.
   */
  function findPlayers(q: string): FoundPlayer[] {
    const lq = q.toLowerCase(), on = online(), hits = new Map<string, string>();
    for (const [id, n] of names) if (n.toLowerCase().includes(lq)) hits.set(id, n);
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
    if (rt) return { what: rt.name, kind: 'line', by: rt.owner ? nameOf(rt.owner) : undefined, mine: ownWork(world, rt.owner, me), ...(rt.owner && rt.owner !== me && ownWork(world, rt.owner, me) ? { friend: true } : {}), guest: !!rt.owner && o.isGuest(rt.owner), line: lineInfo(world, rt, me), history };
    if (b) {
      const by = buildingOwner(world, b), usual = b.sign?.text ?? KINDS[b.kind].name;
      return { what: b.name ?? usual, ...(b.name ? { usual } : {}), kind: 'building', by: by ? nameOf(by) : undefined, made: b.made, mine: ownsBuilding(world, b, me), ...(by && by !== me && ownWork(world, by, me) ? { friend: true } : {}), bulldoze: mayClearBuilding(world, b, me), guest: !!by && o.isGuest(by), detail: b.households ? `${b.households} household${b.households === 1 ? '' : 's'}` : b.jobs ? `${b.jobs} jobs` : undefined, ...homeHappiness(world, b), ...plantInfo(world, b, me), history };
    }
    const hit = world.net.nearestSeg(p, 8);
    if (hit) {
      const s = hit.seg, t = ROAD_TYPES[s.type];
      return { what: t.name, kind: 'road', by: s.owner ? nameOf(s.owner) : undefined, made: s.made, mine: ownWork(world, s.owner, me), ...(s.owner && s.owner !== me && ownWork(world, s.owner, me) ? { friend: true } : {}), bulldoze: mayClearRoad(world, s.owner, me), guest: !!s.owner && o.isGuest(s.owner), detail: `${s.lanes} lane${s.lanes === 1 ? '' : 's'}${t.oneWay || s.oneWay ? ' one way' : ' each way'}`, ...(s.bridge ? { bridge: { seg: s.id, style: s.bridge } } : {}), history };
    }
    return { what: 'Empty land', kind: 'ground', history };
  }

  /** A player signed in by the front arrives on a socket. `then` is sent straight after the welcome. */
  function connect(ws: PlayerSocket, who: Player, then?: FromServer): Client {
    names.set(who.id, who.name);
    const c: Client = { ws, id: who.id, known: new Set(), again: new Set(), view: null, deals: '[]', streaming: false, standing: new Map(), netRev: -1, plotsKey: '\u0000', stale: false, chunks: new Set(), areaKey: '', bytes: 0, guest: who.guest, packed: !!who.packed, foundAt: 0, resyncs: 0, more: false };
    clients.add(c);
    if (o.first) send(c, o.first);
    send(c, { type: 'welcome', you: who.id, name: who.name, players: playerList(), map: mapId(), mapRecord: currentMap(), ...(SHARED ? { rules: 'shared' as const, guest: who.guest } : {}) });
    if (SHARED) { send(c, { type: 'guests', all: guestsToKnow() }); if (who.guest) all({ type: 'guests', add: [who.id] }); }
    if (then) send(c, then);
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
    return c;
  }

  /** Messages turned away for their shape, or that threw (when one was last written to the log), and resyncs asked for. */
  const refused = { bad: 0, threw: 0, logged: -Infinity, resyncs: 0 };
  /** What a player has sent. Whatever it is, the world carries on: the player is told it didn't work. */
  function message(c: Client, m: ToHost): void {
    const bad = insane(m);
    const note = (why: string, e?: unknown) => {
      const now = performance.now();
      if (now - refused.logged < 10_000) return;
      refused.logged = now;
      const type = m && typeof m === 'object' && typeof (m as { type?: unknown }).type === 'string' ? String((m as { type: string }).type).slice(0, 32) : '?';
      console.error(`A ${type} message from ${nameOf(c.id)} ${why} (${refused.bad} turned away, ${refused.threw} failed so far)`, ...(e === undefined ? [] : [e]));
    };
    if (bad) {
      refused.bad++;
      note(`was turned away: ${bad}`);
      send(c, { type: 'result', ok: false, text: 'That did not work.' });
      return;
    }
    try { handle(c, m); } catch (e) {
      refused.threw++;
      note('failed', e);
      send(c, { type: 'result', ok: false, text: 'That did not work.' });
    }
  }
  function handle(c: Client, m: ToHost): void {
    if (m.type === 'view') {
      const ok = [m.x0, m.x1, m.y0, m.y1].every((v) => Number.isFinite(v));
      c.view = ok ? { x0: m.x0 - 60, x1: m.x1 + 60, y0: m.y0 - 60, y1: m.y1 + 60 } : null; // (no numbers: the tab is in the background)
      if (!c.view) return;
      // Moved far enough that other chunks are in reach (or out of it): send the buildings there.
      const key = SEND_ALL ? '' : JSON.stringify(interest(c.view));
      if (c.stale || key !== c.areaKey) { c.areaKey = key; sendWorld(c); }
    } else if (m.type === 'resync') {
      c.resyncs++;
      refused.resyncs++;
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
      const tried = attempt({ id: c.id, guest: c.guest }, m.cmd, m.cost ?? 0, (x) => send(c, x));
      if (tried) settle({ id: c.id, guest: c.guest }, tried, (x) => send(c, x));
    } else if (m.type === 'undo') {
      takeBack(c.id, (x) => send(c, x));
    }
  }

  /** A command tried on the world, not yet told to anyone. */
  interface Tried { cmd: Command; cost: number; r: ReturnType<typeof applyCommand>; at: { x: number; y: number } | null; stampsWere: number[] }

  /**
   * After a command was refused, or taken back before anyone was told of it: a stroke of road refused part way has already cut
   * the roads its first pieces crossed, and they stay cut. Everyone is told, and the traffic, as after any edit: left unsaid,
   * the browsers and the simulation went on with roads the world no longer had, until something else changed them.
   */
  function roadsLeftChanged(): void {
    if (segOrderCheck(world.net.segs.keys(), world.net.segs.size) !== netCheckNow) world.commit();
  }

  /** Apply a command for a player: null if it stopped before it reached the world. */
  function attempt(who: { id: string; guest: boolean }, cmd: Command, cost: number, tell: (m: FromServer) => void): Tried | null {
    plots.as(who.id);
    plots.actorGuest = who.guest; // (a guest may bulldoze only their own; signed in, a guest's too: shared.ts mayClear)
    // (the terrain brushes: so many dabs a minute each, however the strokes are sent)
    if (SHARED && cmd?.t === 'sculpt' && !dabs.take(who.id, Array.isArray(cmd.pts) ? cmd.pts.length : 1)) {
      if (cost) o.refund(who.id, cost);
      tell({ type: 'result', ok: false, text: 'Shaping the ground that fast is more than the shared world takes: wait a moment, then carry on.' });
      return null;
    }
    const stampsWere = [terrainStamps().length, hillStamps().length, foliageStamps().length];
    let r: ReturnType<typeof applyCommand>;
    let at: { x: number; y: number } | null = null; // (where it was: found first, as a discontinued line is gone after)
    try { at = SHARED ? whereOf(cmd) : null; r = applyCommand(world, cmd); } catch (e) { r = { ok: false, text: 'That did not work.' }; console.error('command failed', cmd, e); }
    return { cmd, cost, r, at, stampsWere };
  }

  /** What comes of a command tried: the log, everyone's picture, the undo. */
  function settle(who: { id: string; guest: boolean }, { cmd, cost, r, at, stampsWere }: Tried, tell: (m: FromServer) => void): void {
    if (!r.ok && cost) o.refund(who.id, cost);
    if (!r.ok) roadsLeftChanged();
    if (SHARED && r.ok) {
      if (at) {
        moderation.log({ at: Date.now(), who: who.id, t: cmd.t, x: Math.round(at.x), y: Math.round(at.y) });
        // The automatic check: many short roads with loose ends, close together, laid quickly, look like a drawing.
        if ((cmd.t === 'road' || cmd.t === 'blueprint') && !moderation.alreadyFlagged(who.id, at)) {
          const d = drawingSuspect(world.net, who.id, { x0: at.x - 250, x1: at.x + 250, y0: at.y - 250, y1: at.y + 250 }, Date.now() - 30 * 60_000);
          if (d.suspect) {
            const rep = moderation.report({ x: at.x, y: at.y, note: `Automatic check: ${d.pieces} road pieces with ${d.deadEnds} loose ends laid close together in half an hour. Could be a drawing.`, by: '', byName: 'Automatic check', auto: true }, nameOf);
            if (typeof rep !== 'string') console.log(`Automatic report ${rep.id}: ${nameOf(who.id)} at ${Math.round(at.x)}, ${Math.round(at.y)}`);
          }
        }
      }
    }
    if (r.ok && r.terrain) { // the shoreline, the hills or the woods changed: nothing for the traffic to hear about, so no full update
      // (only the stamps just made, one or a stroke's worth: sending them all at every dab of a brush grew with every stroke, and made each player rebuild every hill)
      all(r.foliage ? { type: 'foliage', add: foliageStamps().slice(stampsWere[2]) } : r.hills ? { type: 'hills', add: hillStamps().slice(stampsWere[1]) } : { type: 'terrain', add: terrainStamps().slice(stampsWere[0]) });
      clearTimeout(saveSoon);
      saveSoon = setTimeout(save, 10_000);
      const mine = undos.get(who.id) ?? undos.set(who.id, []).get(who.id)!;
      mine.push({ at: Date.now(), undo: r.undo!, terrain: true, hills: r.hills, foliage: r.foliage });
      if (mine.length > UNDO_KEEP) mine.shift();
    } else if (r.ok) {
      // (a cargo port on a road along the shore fills in the ground under its yard: everyone gets the new land too)
      if (terrainStamps().length > stampsWere[0]) all({ type: 'terrain', add: terrainStamps().slice(stampsWere[0]) });
      world.commit();
      const renamed = cmd.t === 'rename' ? world.buildingAt(cmd.p)?.id : undefined;
      const changed = renamed !== undefined ? [renamed] : r.resend;
      if (changed) resend(changed);
      if (cmd.t === 'claim') announcePlayers();
      if (cmd.t === 'deal') sendDeals();
      if (cmd.t === 'skip' || cmd.t === 'claim') tell({ type: 'goals', goals: world.goals.view(who.id) });
      if (r.undo) {
        const mine = undos.get(who.id) ?? undos.set(who.id, []).get(who.id)!;
        mine.push({ at: Date.now(), undo: r.undo, energy: SHARED ? cost : 0, resend: changed });
        if (mine.length > UNDO_KEEP) mine.shift();
      }
    }
    tell({ type: 'result', ok: r.ok, text: r.text }); // (always: an edit hears back, if only with nothing to say)
  }

  /** Take back a player's last edit. */
  function takeBack(id: string, tell: (m: FromServer) => void): boolean {
    const last = undos.get(id)?.pop();
    if (!last || Date.now() - last.at > UNDO_MS) { undos.delete(id); tell({ type: 'result', ok: false, text: SHARED ? 'Nothing to undo. (Edits can be taken back for ten minutes.)' : 'Nothing to undo. (Edits can be taken back for ten minutes; claims, bulldozed roads, roundabouts and interchanges cannot.)' }); return false; }
    plots.as(id);
    const groundWas = terrainStamps();
    let err: string | null;
    try { err = last.undo(); } catch (e) { err = 'That could not be undone.'; console.error('undo failed', e); }
    if (!err && last.terrain) {
      all(last.foliage ? { type: 'foliage', all: [...foliageStamps()] } : last.hills ? { type: 'hills', all: [...hillStamps()] } : { type: 'terrain', all: [...terrainStamps()] });
      // (saved soon, as the stroke itself was: it used to wait for the five-minute save, and a server stopped meanwhile brought the hill back)
      clearTimeout(saveSoon);
      saveSoon = setTimeout(save, 10_000);
    }
    // (also on an error: a long stroke's later pieces may have gone before an earlier one couldn't)
    else if (!last.terrain) {
      // (a cargo port taken back takes the ground it filled in with it: everyone gets the water back)
      if (terrainStamps() !== groundWas) all({ type: 'terrain', all: [...terrainStamps()] });
      world.commit();
    }
    if (!err && last.resend) resend(last.resend);
    // A player waiting to see their edit go: out on the next tick, not after the edits gathered up (see tickBody).
    syncAt = 0;
    if (!err && last.energy) o.refund(id, last.energy);
    tell({ type: 'result', ok: !err, text: err ?? (SHARED ? (o.energyOff ? 'Undone.' : 'Undone. The energy is back.') : 'Undone. The money is back in your treasury.') });
    return !err;
  }

  // ---------------------------------------------------------------- edits from the front's world line (server/front.ts)
  /** The piece of an edit this world has tried and not yet told anyone about. */
  let held: { who: { id: string; guest: boolean; name: string }; tried: Tried; ends: V2[] } | null = null;
  /**
   * Try this world's piece of an edit. It stands on this world's roads from here, as nothing is sent or simulated until it is
   * settled: commit tells everyone, abort takes it back. One at a time (the front holds a lock per cell).
   */
  function prepare(who: { id: string; guest: boolean; name: string }, cmd: Command, ends: V2[] = []): { ok: boolean; text: string; /** it can be taken back (undoEdit), once it stands */ undo?: boolean } {
    names.set(who.id, who.name);
    const told: FromServer[] = [], tried = attempt(who, cmd, 0, (m) => told.push(m));
    if (!tried) { const r = told.find((m) => m.type === 'result'); return { ok: false, text: r?.type === 'result' ? r.text : 'That did not work.' }; }
    if (!tried.r.ok) { roadsLeftChanged(); return { ok: false, text: tried.r.text }; }
    held = { who, tried, ends };
    return { ok: true, text: tried.r.text, undo: !!tried.r.undo };
  }
  /** It stands: mark its ends on the border, and tell everyone. */
  function commit(): void {
    if (!held) return;
    const { who, tried, ends } = held;
    held = null;
    for (const p of ends) { const n = world.net.nearestNode(p, 1); if (n) { n.border = true; world.net.version++; } }
    settle(who, tried, () => {});
    syncAt = 0; // (the player is waiting to see it)
  }
  /** Another cell said no: take it back. */
  function abort(): void {
    const h = held;
    held = null;
    if (!h || !h.tried.r.ok) return;
    // (what has no way back stands, as a bulldozed road does: everyone is told, or their picture and the world's would part)
    if (!h.tried.r.undo) { settle(h.who, h.tried, () => {}); syncAt = 0; return; }
    try {
      const err = h.tried.r.undo();
      if (err) console.error(`Could not take back part of an edit: ${err}`);
    } catch (e) { console.error('Could not take back part of an edit', e); }
    roadsLeftChanged();
  }
  /**
   * The survey of this cell has come in (server/cells.ts): this is its water from now on, and what is built here is fitted to it
   * (world/reconcile.ts). Says what happened to whose work.
   */
  function reconcile(water: WaterSource): { owners: [string, OwnerNote][]; report: Omit<Reconciled, 'owners'> } {
    const stamps = [...terrainStamps()];
    setWaterSource(water);
    if (stamps.length) setTerrain(stamps);
    const { owners, ...report } = reconcileWater(world);
    world.commit();
    syncAt = 0;
    all({ type: 'terrain', all: [...terrainStamps()] });
    save();
    return { owners: [...owners], report };
  }
  /** Take a player's last edit back, from the front's list. */
  function undoEdit(id: string): { ok: boolean; text: string } {
    let said = { ok: false, text: '' };
    takeBack(id, (m) => { if (m.type === 'result') said = { ok: m.ok, text: m.text }; });
    return said;
  }

  /** A player has gone. */
  function disconnect(c: Client): void {
    clients.delete(c);
    seen.set(c.id, Date.now());
    announcePlayers();
    console.log(`${names.get(c.id)} left (${clients.size} online)`);
  }

  /** A guest has become an account: their name changes, here and on their screen. */
  function upgraded(id: string, name: string): void {
    all({ type: 'guests', remove: [id] });
    if (!names.has(id)) return;
    names.set(id, name);
    for (const c of clients) if (c.id === id) { c.guest = false; send(c, { type: 'welcome', you: id, name, players: playerList(), map: mapId(), mapRecord: currentMap(), rules: 'shared', guest: false }); }
    announcePlayers();
  }

  /**
   * A guest has signed in to an account (or made one) and brought their work: everything of theirs here is the account's now
   * (mergeOwners), their undo goes, and everyone sees the new owner: the roads go as changes with the next update, the
   * buildings whose owner changed are sent again.
   */
  function merge(from: string, to: string, name: string): Merged {
    const credited = new Set<number>();
    for (const b of world.buildings.values()) if (buildingOwner(world, b) === from) credited.add(b.id);
    const moved = mergeOwners(world, new Map([[from, to]]));
    undos.delete(from);
    names.set(to, name);
    if (mergedCount(moved)) {
      world.commit();
      for (const c of resend([...credited])) if (c.view) sendWorld(c); else c.stale = true;
      save();
      console.log(`${names.get(from) ?? from.slice(0, 8)}'s work is ${name}'s now: ${JSON.stringify(moved)}`);
    }
    all({ type: 'guests', remove: [from] });
    announcePlayers();
    return moved;
  }

  return {
    /** The metros near this world, from the front: only their owners build in them (applyShared). */
    metros(regions: MetroRegion[]): void {
      const c = o.map.cell ? planeCell(o.map.cell.row, o.map.cell.col) : null;
      world.metroLock = c && regions.length ? new MetroLock(regions, (p) => cellToPlane(c, p), METRO_ADMINS, plots.mates) : null;
    },
    connect, message, disconnect, upgraded, merge, prepare, commit, abort, undoEdit, reconcile, adopt: (p: CellPieces) => { const n = adoptPieces(world, p); if (n) { world.commit(); save(); } return n; }, save: saveNow, saveFile: admin.saveFile, state: admin.state, moderation: admin.moderation, act: admin.act, debug: debugReport,
    /**
     * The first rebuild of the simulation, and its first step, before anyone is let in (shardWorker.ts, before it says it is
     * ready): on New York they take four or five seconds, which in the first tick froze everyone who had just joined.
     */
    warm(): number {
      const t0 = performance.now();
      if (changed) { sync(); syncTime.ms = performance.now() - t0; syncTime.count++; syncAt = performance.now(); }
      sim.step(SIM_DT);
      return performance.now() - t0;
    },
    /** The map this world is on (a saved world's own). */
    map: () => currentMap(),
    /** The players this world has ever known (a browser player from before accounts can be taken over by an account). */
    players: () => [...names.keys()],
    /** How many people live round each named place near this world (world/settlements.ts). */
    census: (pts: { id: string; x: number; y: number }[], reach: number) => countPeople(world.buildings.values(), pts, reach),
    /**
     * This world's towns (world/places.ts), once a game day, or sooner if the pins near it have changed or it is asked to. Null: as last time.
     * `half`: the world's own, as the front knows it.
     */
    places(pts: { id: string; x: number; y: number }[], half: number, force = false): PlaceReport | null {
      const day = Math.floor(sim.gameTime / 86400), key = pts.map((p) => p.id).sort().join();
      if (!force && day === placesDay && key === placesKey) return null;
      placesDay = day;
      placesKey = key;
      const commutes: [number, number][] = [];
      for (let i = 0; i < sim.nCars; i++) {
        const h = sim.buildings[sim.home[i]], w = sim.work[i] >= 0 ? sim.buildings[sim.work[i]] : undefined;
        if (h && w) commutes.push([h.id, w.id]);
      }
      const r = surveyPlaces({ buildings: world.buildings.values(), half, pins: pts, roads: placeRoads(world.net), isWater, day, memory: placesMemory, credit: (b) => creditOf(world, b as Building), parts: world.living.homeParts, trips: sim.homeTrips(), commutes });
      placesMemory = r.memory;
      for (const p of r.report.parts) for (const id of Object.keys(p.fig.builders)) (r.report.names ??= {})[id] = nameOf(id);
      return r.report;
    },
    health: () => ({ players: clients.size, map: mapId(), mapRecord: currentMap(), buildings: world.buildings.size, roads: world.net.segs.size, vehicles: sim.n, stepMs: sim.lastStepMs, ...healthTimes(), ticks: tickCount, tickErrors: tickErrors.count, resyncs: refused.resyncs, badMessages: refused.bad, failedMessages: refused.threw }),
  };
}
