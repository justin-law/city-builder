/**
 * The front of the server: the one process a browser talks to. It listens (HTTP and WebSocket, on one port), serves the
 * built game, and keeps what belongs to a player rather than a city: accounts, energy bars and bans. The cities are in
 * the registry (registry.ts), each a world in a thread of its own (shardPool.ts, shardWorker.ts).
 *
 * A browser picks its city with ?shard=<id> on the WebSocket (no shard: the first city). The front checks who it is,
 * then relays between the socket and the city's thread. Commands stop here first, to pay for them.
 * A city with nobody in it isn't running (shardPool.ts): joining wakes it.
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Command } from '../src/online/commands';
import type { FromServer, GroupInfo, ToServer } from '../src/online/protocol';
import { energyCost } from '../src/online/shared';
import { mergedCount, nothingMerged, type Merged } from '../src/online/mergeOwner';
import { pointsOf, routeEdit, type CellEdit } from '../src/online/windowEdit';
import { commandFootprint } from '../src/online/metroFootprint';
import { OWN_REACH, type WorkPoint } from '../src/world/ownWork';
import { ASK_WITHIN, PIN_REACH, type Pin } from '../src/world/settlements';
import { Pins } from './pins';
import { Places } from './places';
import { nearOf, RealPlacesSearch } from './realPlaces';
import { mapTowns, peopleByWorld, type MapTown } from '../src/world/placeBook';
import { regionNearCell, signedInOwners, type MetroRegion, type PinOwner } from '../src/world/metroLock';
import type { PlaceReport } from '../src/world/places';
import { leaderboard } from '../src/world/leaderboard';
import { reconcileNote, type OwnerNote, type Reconciled } from '../src/world/reconcile';
import { surveyFellBack } from '../src/world/terrainMap';
import { cell as planeCell, cellAt, cellId, cellNamed, cellOf, cellToCell, fromCell, toCell, unmerc, windowToPlane, type PlaneCell, type PlaneWindow } from '../src/world/plane';
import { greatCircle, type LatLon } from '../src/world/geo';
import { Accounts } from './accounts';
import { handleAdmin, serverLog, type AdminContext } from './admin';
import { Backups } from './backups';
import { capCaches, diskLimit, makeRoom, shortText, softLimit, type Short } from './diskBudget';
import { Energy } from './energy';
import { FeedbackBox } from './feedback';
import { carryOn, faults, slowTick, steady } from './faults';
import { insane } from './sane';
import { AHEAD, Cells } from './cells';
import { fetchDivision } from './terrain/overture';
import { lookUpRegion } from './terrain/regionLookup';
import { regionById } from '../src/world/regions';
import { Moderation } from './moderation';
import { seasonNow, serveGround } from './ground';
import { overviewIndex, serveOverview, serveReal } from './overview';
import { paintedUpToDate, Painter } from './painter';
import { Registry, seedRegistry, type ShardEntry } from './registry';
import { Shard } from './shardPool';
import { Spawns } from './spawn';
import { GROUP_MAX, Groups, type GroupResult } from './groups';
import type { TerrainOptions } from './terrain/generate';
import type { Call, ToWorker } from './shardProtocol';
import type { ToHost, WorldHost } from './worldHost';

const SHARED = process.env.WORLD_RULES !== 'plots';
/** Is this one of the players who build in anyone's metro (as worldHost.ts METRO_ADMINS)?: told so in their welcome, so the browser's own metro check lets them too. */
const metroAdmin = (id: string): boolean => (process.env.ADMIN_PLAYERS ?? '').split(',').some((s) => s.trim() === id);
const DIST = path.resolve('dist');
/** Over this many bytes waiting on a player's socket, their vehicles wait. */
const SLOW_BYTES = 2e6;
/** How long the cities get to save when the server is stopped. */
const SHUTDOWN_MS = 25_000;
/** How long a city runs on with nobody in it. */
const IDLE_MS = 5 * 60_000;
/** The most cells awake: past it, the one looked at longest ago with nobody in it goes to sleep. */
const MAX_AWAKE = 6;
/**
 * The memory the host gives the server (MEMORY_MB, else the container's limit if it has one). Past MEMORY_SOFT of it, cities
 * with nobody in them go to sleep early, so the host doesn't kill the server for running out (Railway, 5 November: twice in an hour).
 */
const MEMORY_LIMIT = Number(process.env.MEMORY_MB) * 1e6 || (() => { const c = process.constrainedMemory(); return c > 0 && c < os.totalmem() ? c : 0; })();
const MEMORY_SOFT = 0.8;
/** How often the log gets a line on how the server is doing. */
const HEALTH_LOG_MS = 60_000;
/** A message to one player bigger than this is written to the log (at most once a minute). */
const BIG_MESSAGE = 2e6;
/** How often the worlds awake are asked about their towns (each does the work only once a game day, or if the pins near it have changed). */
const CENSUS_MS = 60_000;
/** A card opened asks the worlds it is in to look again, at most this often: a game day is an hour and a half, and a player has just built something. */
const CARD_FRESH_MS = 2 * 60_000;
/** How far from where a browser is looking the Places map view is told of towns: past the most its window can show. */
const TOWNS_REACH = 120_000;
/** The edits that start a place, so that building there asks for its name (not a brush, a bulldozer or a change to what is there). */
const FOUNDING = new Set<Command['t']>(['road', 'zone', 'place', 'subdivide', 'blueprint']);
/** How long an edit stays on a player's list for undo (the worlds keep theirs for as long). */
const UNDO_MS = 10 * 60_000, UNDO_KEEP = 20;
/** A socket whose messages keep failing (more than this many in a minute) is hung up on: the browser comes back by itself. */
const FAILS_TO_CLOSE = 5;
/** Errors browsers report (POST /api/clientError): so many a minute from one address, so big, and the last so many kept. */
const CLIENT_ERRORS_PER_MIN = 10, CLIENT_ERROR_BYTES = 8192, CLIENT_ERRORS_KEPT = 50;
/** Searches for real places one address may make a minute (GET /api/places): a search a keystroke, typed fast, for a while. */
const PLACE_SEARCHES_PER_MIN = 120;

interface Conn { num: number; ws: WebSocket; shard: Shard; id: string; guest: boolean; energySent: string; slow: boolean }
/** A player's line to the front itself. */
interface Line { ws: WebSocket; id: string; name: string; guest: boolean; energySent: string; /** the metros it was last sent */ metrosSent?: string; watching: Set<string>; ahead: Set<string>; undo: { at: number; shards: string[]; cost: number }[]; /** where it has asked this player to name a place already */ asked: LatLon[] }

export interface FrontOptions {
  /** 0: any free port. */
  port: number;
  dataDir: string;
  energy?: Energy;
  shutdownMs?: number;
  /** How long a city runs on with nobody in it (5 minutes). */
  idleMs?: number;
  /** Start every city now, not when someone first joins (for tests). */
  awake?: boolean;
  /** Look up the countries of worlds built before architecture regions, at startup (the real server: tests leave it off, as it goes to S3). */
  lookUpRegions?: boolean;
  /** How a cell's survey gets its data (tests stand in for the network). */
  terrain?: TerrainOptions;
  /** The most surveyed cells to keep, in bytes (50 MB). */
  surveyCap?: number;
  /** The most cells awake (6). */
  maxAwake?: number;
}
export interface Front {
  port: number;
  registry: Registry;
  shards: Map<string, Shard>;
  cells: Cells;
  pins: Pins;
  /** Have the worlds awake survey their towns, now. */
  census(): Promise<void>;
  places: Places;
  /** Have every city save, and stop. Resolves with those that did not say they had saved. */
  shutdown(): Promise<string[]>;
  /** How the server stands, for the log: memory, players, each city awake. */
  healthLine(): string;
}

export async function startFront(o: FrontOptions): Promise<Front> {
  const DATA = path.resolve(o.dataDir);
  fs.mkdirSync(DATA, { recursive: true });
  const registry = new Registry(DATA);
  seedRegistry(registry, DATA);
  const accounts = new Accounts(path.join(DATA, 'accounts.json'));
  const energy = o.energy ?? new Energy();
  /** The bans (the actions and reports are each city's own: see worldHost.ts). */
  const moderation = new Moderation(DATA);
  const backups = new Backups(DATA, { files: ['accounts.json', 'settlements.json', 'groups.json'], dir: 'accounts-backups' });
  /** Friend groups (groups.ts): every city hears of each change. */
  const groups = new Groups(path.join(DATA, 'groups.json'));
  /** The places players have named: everybody's, whichever cells they are looking at. */
  const pins = new Pins(DATA);
  const spawns = new Spawns();
  /** Bugs and ideas players sent from the Feedback tab (feedback.ts), read in City Hall. */
  const feedback = new FeedbackBox(DATA);
  /** What the worlds last said about their towns. */
  const places = new Places(DATA);
  const lookedAt = new Map<string, number>();
  backups.tryTake('start'); // (a full disk is no reason not to start: see Backups.tryTake)
  /** How full the disk is, as last measured; over the soft limit, no new cities or photos. */
  const disk: { used: number; over: boolean; free: number | null; why: Short } = { used: 0, over: false, free: null, why: null };
  const measureDisk = () => {
    // (the caches that can be made again are kept small whatever the disk says: see diskBudget.ts)
    const capped = capCaches(DATA);
    const r = makeRoom(DATA);
    disk.used = r.used; disk.over = !r.fits; disk.free = r.free; disk.why = r.why;
    const freed = r.freed + capped;
    const line = `Disk: ${Math.round(r.used / 1e6)} MB used of ${Math.round(diskLimit() / 1e6)} MB${r.free !== null ? `, ${Math.round(r.free / 1e6)} MB free on the disk` : ''}${freed > 0 ? `, ${Math.round(freed / 1e6)} MB freed` : ''}${disk.over ? `. ${shortText(r)}: no new cities or photos.` : ''}`;
    if (disk.over) console.error(line); else console.log(line);
  };
  measureDisk();

  const conns = new Map<number, Conn>();
  let nextConn = 1, stopping = false;
  /** Players the cities have known, whose ids a new account may take over (see Accounts.signUp). */
  const known = new Set<string>();
  const raw = (ws: WebSocket, m: FromServer) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); };

  function sendEnergy(c: Pick<Conn, 'ws' | 'id' | 'guest' | 'energySent'>, first = false): FromServer | undefined {
    if (!SHARED) return undefined;
    const e = energy.of(c.id, c.guest), key = `${e.now}/${e.max}`;
    if (key === c.energySent && e.next > 0) return undefined;
    c.energySent = key;
    const m: FromServer = { type: 'energy', ...e, ...(energy.unlimited ? { unlimited: true } : {}) };
    if (!first) raw(c.ws, m);
    return m;
  }

  const newShard = (entry: ShardEntry, awake?: boolean) => new Shard(entry, DATA, {
    energyOff: () => energy.unlimited,
    people() { const all = accounts.list(); const signed = all.filter((a) => !a.guest); return { signedIn: signed.map((a) => a.id), banned: all.filter((a) => a.banned).map((a) => a.id), names: signed.map((a): [string, string] => [a.id, a.name]), merged: accounts.merged(), groups: groups.lists() }; },
    ready(s, map, players) {
      registry.setMap(s.id, map);
      for (const id of players) known.add(id);
      console.log(`City ${s.id} is up: ${map.name}`);
      metrosSent.delete(s.id);
      pushMetros([s]);
      carryOn(census([s]), `The census of ${s.id}`);
    },
    send(conn, data, text) {
      const c = conns.get(conn);
      if (!c || c.ws.readyState !== c.ws.OPEN) return;
      const size = typeof data === 'string' ? data.length : data.byteLength;
      if (size > BIG_MESSAGE && Date.now() - bigLogged > 60_000) {
        bigLogged = Date.now();
        console.warn(`Big message: ${Math.round(size / 1e3)} KB to a player in ${c.shard.id} (${typeof data === 'string' ? data.slice(0, 40) : text ? Buffer.from(data, 0, 40).toString() : 'vehicles'}), ${Math.round(c.ws.bufferedAmount / 1e3)} KB already waiting on their line`);
      }
      if (typeof data === 'string') c.ws.send(data);
      else if (text) c.ws.send(Buffer.from(data), { binary: false });
      else c.ws.send(data, { binary: true, compress: false });
      if (!c.slow && c.ws.bufferedAmount > SLOW_BYTES) { c.slow = true; c.shard.post({ t: 'slow', conn, slow: true }); }
    },
    close(conn) { conns.get(conn)?.ws.close(); },
    overview(entry) { if (entry.map.cell) paint(cellId(planeCell(entry.map.cell.row, entry.map.cell.col))); },
    refund(id, n) {
      energy.spend(id, -n);
      for (const c of conns.values()) if (c.id === id) sendEnergy(c);
      for (const l of lines) if (l.id === id) sendEnergy(l);
    },
    lost(s) { for (const c of conns.values()) if (c.shard === s) c.ws.close(); },
    slowTick(s, line) { slowTick(s.id, line); },
  }, awake);
  const shards = new Map(registry.list().map((entry) => [entry.id, newShard(entry, o.awake)] as const));
  /** The players' world lines: not to a cell, but for what isn't one cell's (see the note at the connection below). */
  const lines = new Set<Line>();
  const cells = new Cells(DATA, registry, {
    terrain: o.terrain, capBytes: o.surveyCap,
    wanted(id) { for (const l of lines) if (l.watching.has(id) || l.ahead.has(id)) return true; return false; },
    async arrived(c, terrain) {
      const id = cellId(c), s = shards.get(cells.shardOf(c)!.id)!;
      await holding([s.id], async () => {
        const r = await s.call<{ owners: [string, OwnerNote][]; report: Omit<Reconciled, 'owners'> }>('reconcile', { outlines: terrain.outlines, sea: terrain.sea, guessed: surveyFellBack(terrain.report), region: terrain.map.region }, 120_000);
        if (terrain.map.region) registry.setMap(s.id, { ...registry.get(s.id)!.map, region: terrain.map.region });
        console.log(`The survey of ${id} came in: ${JSON.stringify(r.report)}`);
        for (const [who, note] of r.owners) {
          if (note.energy) energy.spend(who, -note.energy);
          for (const l of lines) if (l.id === who) { sendEnergy(l); raw(l.ws, { type: 'result', ok: true, text: reconcileNote(note, !energy.unlimited) }); }
        }
      });
    },
    changed(id) {
      paint(id); // (if its survey has come in: painted once, whatever else is going on)
      const c = cellNamed(id);
      if (!c) return;
      const m = cells.info(c), s = JSON.stringify(m);
      for (const l of lines) if (l.watching.has(id)) raw2(l.ws, s);
    },
  });
  for (const e of registry.list()) if (e.pending && e.map.cell) setTimeout(() => cells.look(planeCell(e.map.cell!.row, e.map.cell!.col), false, 0), 0);
  // Worlds built before architecture regions: each one's country looked up, one at a time, and kept with its map (world/regions.ts). One
  // awake is told now; one asleep takes it as it wakes.
  const lookUp = !o.lookUpRegions ? false : o.terrain?.division ?? (o.terrain?.fetch || process.env.OVERTURE === 'off' ? false : fetchDivision);
  if (lookUp) void (async () => {
    for (const e of registry.list()) {
      if (!e.map.onGlobe || (e.map.region?.from === 'survey' && (e.map.region.edges || !e.map.cell))) continue;
      const region = await lookUpRegion(e.map, lookUp, (w) => console.warn(`${e.id}: ${w}`));
      registry.setMap(e.id, { ...e.map, region });
      const s = shards.get(e.id);
      if (s?.state === 'ready') await s.call('region', region).catch(() => {});
      console.log(`${e.id}: region ${regionById(region.id)?.name} (${region.division ?? region.country ?? 'by latitude'}), across its edges ${(region.edges ?? []).map((id) => regionById(id)?.key).join(', ')}`);
    }
  })();
  // (surveys made without OpenStreetMap, which have no rivers: again, in their turn)
  setTimeout(() => { const ids = cells.healAll(); if (ids.length) console.log(`Surveying again, as they were made without OpenStreetMap: ${ids.join(', ')}`); }, 0);
  const raw2 = (ws: WebSocket, s: string) => { if (ws.readyState === ws.OPEN) ws.send(s); };
  /** Tell everyone what has changed among the named places. */
  const pinsChanged = (add: Pin[], remove: string[] = []) => {
    if (!add.length && !remove.length) return;
    places.stale();
    const s = JSON.stringify({ type: 'pins', ...(add.length ? { add } : {}), ...(remove.length ? { remove } : {}) } satisfies FromServer);
    for (const l of lines) raw2(l.ws, s);
    pushMetros();
  };
  /**
   * Ask these worlds about their towns, if they are awake (a sleeping world's report stands, and nothing is woken for this), and put
   * together what they say. Each pin's size is then its people. `force`: now, not only when a new game day has come.
   */
  async function census(worlds: Iterable<Shard> = shards.values(), force = false): Promise<void> {
    const all = pins.list();
    let heard = false;
    for (const s of worlds) {
      const c = s.entry.map.cell ? planeCell(s.entry.map.cell.row, s.entry.map.cell.col) : null;
      if (!c || s.state !== 'ready') continue;
      // (a world with no pin near it still has places, unnamed for now, and they may join a town across a border)
      const pts = all.flatMap((p) => { const q = toCell(c, p); return Math.max(Math.abs(q.x), Math.abs(q.y)) <= c.half + PIN_REACH ? [{ id: p.id, x: q.x, y: q.y }] : []; });
      // (asking a world counts as wanting it: a count must not keep one from going to sleep)
      const wanted = s.lastWanted, asked = s.call<PlaceReport | null>('places', { pts, half: c.half, force }).catch(() => null);
      s.lastWanted = wanted;
      const report = await asked;
      if (report) { places.report(s.id, c, report); heard = true; }
    }
    if (heard) {
      places.write();
      tally();
      pushMetros();
    }
  }
  /** Each pin's size from the book as it stands, and everyone told. */
  function tally(): void {
    const list = pins.bookPins();
    pinsChanged(pins.tallied(peopleByWorld(places.book(list), places.worlds(), list)));
  }
  /** The worlds a place is in or might be, that haven't looked lately: asked to look now. */
  async function freshen(p: LatLon): Promise<void> {
    const now = Date.now(), due: Shard[] = [];
    for (const s of shards.values()) {
      const c = s.entry.map.cell ? planeCell(s.entry.map.cell.row, s.entry.map.cell.col) : null;
      if (!c || s.state !== 'ready' || now - (lookedAt.get(s.id) ?? 0) < CARD_FRESH_MS) continue;
      const q = toCell(c, p);
      if (Math.max(Math.abs(q.x), Math.abs(q.y)) > c.half + PIN_REACH) continue;
      lookedAt.set(s.id, now);
      due.push(s);
    }
    if (due.length) await census(due, true);
  }
  /** Each pin's owner, for the metros: those signed in only (the server's own accounts say who is a guest, not the browser). */
  const pinOwners = (): Map<string, PinOwner> => signedInOwners(pins.list(), (id) => accounts.isGuest(id));
  /** The metros only their owners build in (world/metroLock.ts), as the book stands. */
  const metroList = (): MetroRegion[] => places.metros(pins.bookPins(), pinOwners());
  /** What each world was last sent of them, so it is sent again only when it changes. */
  const metrosSent = new Map<string, string>();
  /** The parts of the metros near these cells (however big a city is, a world is sent only what is near it). */
  const metrosNear = (all: MetroRegion[], cells: PlaneCell[]) => all.flatMap((r) => cells.flatMap((c) => regionNearCell(r, c, 500) ?? []));
  /** Each world awake (or these) gets the metros near it, and each player those near the cells they are looking at, where they have changed. */
  function pushMetros(worlds: Iterable<Shard> = shards.values()): void {
    const all = metroList();
    for (const s of worlds) {
      const c = s.entry.map.cell ? planeCell(s.entry.map.cell.row, s.entry.map.cell.col) : null;
      if (!c || (s.state !== 'ready' && s.state !== 'loading')) continue;
      const regions = metrosNear(all, [c]), key = JSON.stringify(regions);
      if (metrosSent.get(s.id) === key) continue;
      metrosSent.set(s.id, key);
      s.post({ t: 'metros', regions });
    }
    for (const l of lines) sendMetros(l, all);
  }
  function sendMetros(l: Line, all = metroList()): void {
    const cells = [...l.watching].map((id) => cellNamed(id)).filter((c): c is PlaneCell => !!c);
    const m = JSON.stringify({ type: 'metros', regions: metrosNear(all, cells) } satisfies FromServer);
    if (m === l.metrosSent) return;
    l.metrosSent = m;
    raw2(l.ws, m);
  }
  /** Do these two towns share an urban area, so far as the book knows? */
  function touching(a: string, b: string): boolean {
    const book = places.book(pins.bookPins()), x = book.towns.get(a)?.area;
    return !!x && x === book.towns.get(b)?.area;
  }
  /** The towns near a place, for the Places map view: all a browser's window could see from there. */
  function townsNear(at: LatLon): MapTown[] {
    const list = pins.bookPins(), near = new Set(list.filter((p) => greatCircle(p, at) <= TOWNS_REACH).map((p) => p.id));
    return mapTowns(places.book(list), list.filter((p) => near.has(p.id)));
  }
  /** A place's card, for this player. */
  function placeCard(l: Line, id: string): FromServer | null {
    const p = pins.get(id);
    if (!p) return null;
    const list = pins.bookPins(), book = places.book(list), towns = pins.list().filter((o) => !o.of);
    const big = p.of ? pins.get(p.of) : null, offer = pins.offerOn(id), from = offer ? pins.get(offer) : null, mine = p.owner === l.id;
    const area = book.towns.get(id)?.area;
    const smaller = mine && !p.of && area ? pins.list().filter((o) => o.id !== id && !o.of && o.size <= p.size && book.towns.get(o.id)?.area === area && !pins.offerOn(o.id)) : [];
    return {
      type: 'placeInfo', id, name: p.name, by: p.by, mine, made: pins.made(id),
      rank: p.of ? null : towns.findIndex((o) => o.id === id) + 1, ranked: towns.length, people: p.size,
      scopes: places.scopes(id, list, (who) => (who === l.id ? 'You' : places.nameOf(who)), pinOwners()),
      ...(big ? { of: { id: big.id, name: big.name } } : {}),
      hoods: pins.neighbourhoods(id).map((o) => ({ id: o.id, name: o.name, people: o.size })),
      ...(from && mine ? { offer: { id: from.id, name: from.name, by: from.by } } : {}),
      offerTo: smaller.map((o) => ({ id: o.id, name: o.name })),
      waiting: pins.list().filter((o) => pins.offerOn(o.id) === id).map((o) => ({ id: o.id, name: o.name })),
      canUndo: !!big && (mine || big.owner === l.id) && touching(id, big.id),
    };
  }
  /** Somebody who isn't here is told the next time they are. */
  const tellOwner = (owner: string, text: string) => { for (const o of lines) if (o.id === owner) raw(o.ws, { type: 'result', ok: true, text }); };
  function pinMerge(l: Line, m: Extract<ToServer, { type: 'pinMerge' }>): void {
    const tell = (ok: boolean, text: string) => raw(l.ws, { type: 'result', ok, text });
    const small = pins.get(String(m.id));
    if (!small) return tell(false, 'That place has gone.');
    const after = (show: string) => {
      places.stale();
      tally();
      const card = placeCard(l, show);
      if (card) raw(l.ws, card);
    };
    switch (m.act) {
      case 'offer': {
        const into = String(m.into), big = pins.get(into), r = pins.offerMerge(l.id, into, small.id, touching(into, small.id));
        if (r !== 'offered' && r !== 'merged') return tell(false, r);
        if (r === 'offered') {
          tell(true, `${small.by} can now say yes or no to merging ${small.name} into ${big!.name}. Nothing changes unless they say yes.`);
          tellOwner(small.owner, `${big!.by} has offered to merge ${small.name} into ${big!.name}. Open ${small.name}'s card to answer.`);
        } else tell(true, `${small.name} is a neighbourhood of ${big!.name} now.`);
        pinsChanged([pins.get(small.id)!]);
        return after(into);
      }
      case 'accept': case 'decline': {
        const big = pins.offerOn(small.id), yes = m.act === 'accept', r = pins.answerMerge(l.id, small.id, yes);
        if (typeof r === 'string') return tell(false, r);
        const b = big ? pins.get(big) : null;
        tell(true, yes ? `${small.name} is a neighbourhood of ${b?.name} now.` : `You said no. ${small.name} stays its own town.`);
        if (b) tellOwner(b.owner, yes ? `${small.by} said yes: ${small.name} is a neighbourhood of ${b.name} now.` : `${small.by} said no to merging ${small.name} into ${b.name}.`);
        pinsChanged([pins.get(small.id)!]);
        return after(small.id);
      }
      case 'withdraw': {
        const big = pins.offerOn(small.id);
        if (!pins.withdrawMerge(l.id, small.id)) return tell(false, 'That offer is not yours to take back.');
        tell(true, `Offer taken back. ${small.name} stays its own town.`);
        return after(big ?? small.id);
      }
      case 'undo': {
        const big = small.of, r = pins.undoMerge(l.id, small.id, !!big && touching(small.id, big));
        if (r !== true) return tell(false, r);
        const b = big ? pins.get(big) : null;
        tell(true, `${small.name} is its own town again.`);
        for (const owner of new Set([small.owner, b?.owner])) if (owner && owner !== l.id) tellOwner(owner, `${small.name} is its own town again.`);
        pinsChanged([pins.get(small.id)!]);
        return after(small.id);
      }
    }
  }
  let bigLogged = 0, memoryWarned = 0;
  /** Past the cap, the cell looked at longest ago with nobody in it sleeps. If everyone awake has players, they all stay. */
  function enforceAwake(): void {
    const awake = [...shards.values()].filter((s) => s.state === 'ready' || s.state === 'loading');
    let over = awake.length - (o.maxAwake ?? MAX_AWAKE);
    // Running short of memory: one more of them sleeps each time round, down to those with players in.
    const rss = process.memoryUsage().rss;
    // (one at a time: what a city held is only given back once it has saved and stopped)
    if (MEMORY_LIMIT && rss > MEMORY_LIMIT * MEMORY_SOFT && !awake.some((s) => s.state === 'loading') && ![...shards.values()].some((s) => s.state === 'sleeping')) {
      over = Math.max(over, 1);
      if (Date.now() - memoryWarned > 60_000) {
        memoryWarned = Date.now();
        console.warn(`Memory: ${Math.round(rss / 1e6)} of ${Math.round(MEMORY_LIMIT / 1e6)} MB. Cities with nobody in them go to sleep early. ${healthLine()}`);
      }
    }
    if (over <= 0) return;
    const empty = awake.filter((s) => s.state === 'ready' && ![...conns.values()].some((c) => c.shard === s)).sort((a, b) => a.lastWanted - b.lastWanted);
    for (const s of empty) { if (over-- <= 0) break; carryOn(s.sleep(o.shutdownMs ?? SHUTDOWN_MS), `Putting ${s.id} to sleep`); }
  }
  /** One line for the log: the memory, the players, and each city awake. */
  function healthLine(stats: Map<string, Record<string, unknown> | null> = new Map()): string {
    const m = process.memoryUsage(), mb = (n: number) => Math.round(n / 1e6);
    const awake = [...shards.values()].filter((s) => s.state !== 'asleep' && s.state !== 'stopped');
    const cities = awake.map((s) => {
      let players = 0;
      for (const c of conns.values()) if (c.shard === s) players++;
      const h = stats.get(s.id);
      return `${s.id} ${s.state} ${players}p${h ? ` tick ${h.tickMs}/${h.tickMaxMs} ms heap ${h.heapMb} MB ${h.vehicles} vehicles ${h.buildings} buildings` : ''}`;
    });
    const trouble = [faults.unhandledRejections && `${faults.unhandledRejections} unhandled rejections`, faults.handlerErrors && `${faults.handlerErrors} handler errors`, clientErrors.count && `${clientErrors.count} browser errors`].filter(Boolean);
    return `rss ${mb(m.rss)}${MEMORY_LIMIT ? `/${mb(MEMORY_LIMIT)}` : ''} MB, front heap ${mb(m.heapUsed)}/${mb(m.heapTotal)} MB, external ${mb(m.external)} MB (buffers ${mb(m.arrayBuffers)}), up ${Math.round(process.uptime())} s; ${lines.size} browsers, ${conns.size} city sockets; ${awake.length} awake: ${cities.join('; ') || 'none'}${trouble.length ? `; ${trouble.join(', ')}` : ''}`;
  }
  async function logHealth(): Promise<void> {
    const ready = [...shards.values()].filter((s) => s.state === 'ready');
    const stats = new Map(await Promise.all(ready.map(async (s) => [s.id, await s.stats()] as const)));
    console.log(`Health: ${healthLine(stats)}`);
  }
  /** The city an address names by ?shard=, or the first. */
  const shardOf = (url: URL) => shards.get(url.searchParams.get('shard') ?? registry.first!.id);
  const toAll = (m: ToWorker) => { for (const s of shards.values()) s.post(m); };
  groups.onChange = () => toAll({ t: 'groups', groups: groups.lists() });

  // ---------------------------------------------------------------- friend groups
  /** Is this player here: a world line, or a socket to a city? */
  const online = (id: string) => { for (const l of lines) if (l.id === id) return true; for (const c of conns.values()) if (c.id === id) return true; return false; };
  /** A player's group as they see it. */
  function groupInfo(id: string): GroupInfo | null {
    const g = groups.of(id);
    return g ? { id: g.id, name: g.name, code: g.code, owner: g.owner, max: GROUP_MAX, members: g.members.map((m) => ({ id: m, name: nameOf(m), online: online(m), guest: accounts.isGuest(m) })) } : null;
  }
  /** Tell these players what their group is now, on every socket they have (the message is the whole group: twice does no harm). */
  function sendGroups(ids: Iterable<string>): void {
    const want = new Set(ids);
    if (!want.size) return;
    const of = new Map<string, FromServer>();
    const msg = (id: string) => of.get(id) ?? of.set(id, { type: 'group', group: groupInfo(id) }).get(id)!;
    for (const l of lines) if (want.has(l.id)) raw(l.ws, msg(l.id));
    for (const c of conns.values()) if (want.has(c.id)) raw(c.ws, msg(c.id));
  }
  /** A player has come or gone: their group's online dots. (Only when they came or went altogether, not another city's socket.) */
  function presence(id: string, was: boolean): void {
    if (online(id) === was) return;
    const g = groups.of(id);
    if (g) sendGroups(g.members.filter((m) => m !== id));
  }
  /** A 'group' message from a player. */
  function groupAct(ws: WebSocket, who: string, m: Extract<ToServer, { type: 'group' }>): void {
    if (m.act === 'ask') { raw(ws, { type: 'group', group: groupInfo(who) }); return; }
    const r: GroupResult = m.act === 'create' ? groups.create(who, m.name)
      : m.act === 'join' ? groups.join(who, m.code)
      : m.act === 'leave' ? groups.leave(who)
      : m.act === 'kick' ? groups.kick(who, m.id)
      : m.act === 'code' ? groups.recode(who)
      : { ok: false, text: 'No such change.' };
    raw(ws, { type: 'result', ok: r.ok, text: r.text });
    if (!r.ok) return;
    sendGroups(r.touched);
    if (m.act === 'kick' && typeof m.id === 'string') for (const o of lines) if (o.id === m.id) raw(o.ws, { type: 'result', ok: true, text: `You were removed from ${r.group?.name ?? 'your group'}.` });
    console.log(`Group: ${nameOf(who)} ${m.act}${r.group ? ` (${r.group.name})` : ''}`);
  }

  const timers = [
    // (each made safe: one that throws, with the disk full say, would end the server from inside its timer)
    setInterval(steady('Forgetting old guests', () => accounts.forgetGuests()), 6 * 3600_000),
    setInterval(steady('Measuring the disk', measureDisk), 10 * 60_000),
    setInterval(steady('The daily backup of the accounts', () => backups.tryTake('daily')), 24 * 3600 * 1000),
    // (not while a city is loading: nothing may reach a browser before the city's own first messages)
    setInterval(() => { for (const c of conns.values()) if (c.shard.state === 'ready') sendEnergy(c); for (const l of lines) sendEnergy(l); }, 1000),
    // A quiet connection (a tab in the background) is kept open with a ping, or the host's proxy would drop it.
    setInterval(() => { for (const c of [...conns.values(), ...lines]) if (c.ws.readyState === c.ws.OPEN) c.ws.ping(); }, 25_000),
    // No more than so many cells awake.
    setInterval(enforceAwake, 2000),
    setInterval(() => carryOn(logHealth(), 'The health line'), HEALTH_LOG_MS),
    setInterval(() => carryOn(census(), 'The census'), CENSUS_MS),
    // A city nobody has wanted for a while saves and stops.
    setInterval(() => {
      for (const s of shards.values()) {
        if (s.state !== 'ready' || Date.now() - s.lastWanted < (o.idleMs ?? IDLE_MS)) continue;
        let anyone = false;
        for (const c of conns.values()) if (c.shard === s) { anyone = true; break; }
        if (!anyone) carryOn(s.sleep(o.shutdownMs ?? SHUTDOWN_MS), `Putting ${s.id} to sleep`);
      }
    }, Math.min(30_000, Math.max(100, (o.idleMs ?? IDLE_MS) / 4))),
    // A player's line has caught up: their vehicles can go again.
    setInterval(() => { for (const c of conns.values()) if (c.slow && c.ws.bufferedAmount <= SLOW_BYTES) { c.slow = false; c.shard.post({ t: 'slow', conn: c.num, slow: false }); } }, 250),
  ];

  let filesSent = 0;
  const zipped = new Map<string, Buffer>();
  const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json' };
  /** POST /api/signup, /api/signin, /api/signout: JSON in, JSON out. (Open to other origins: no cookies are involved.) */
  // ---- how cells look from far off: painted from what is on disk, read from disk, and never waking one
  const painter = new Painter();
  /** Built cells, and those surveyed and not built. */
  function farCells(): { id: string; dir: string; built: boolean; terrain: string | null; nyc: boolean; half: number; pending?: boolean }[] {
    const out: { id: string; dir: string; built: boolean; terrain: string | null; nyc: boolean; half: number; pending?: boolean }[] = [], seen = new Set<string>();
    for (const e of registry.list()) {
      if (!e.map.cell) continue;
      const id = cellId(planeCell(e.map.cell.row, e.map.cell.col));
      seen.add(id);
      out.push({ id, dir: path.dirname(path.resolve(DATA, e.save)), built: true, terrain: e.terrain ? path.resolve(DATA, e.terrain) : null, nyc: e.map.water === 'nyc-plane', half: e.map.half, pending: e.pending });
    }
    const root = path.join(DATA, 'cells');
    for (const id of fs.existsSync(root) ? fs.readdirSync(root) : []) {
      const c = cellNamed(id), terrain = path.join(root, id, 'terrain.json');
      if (c && !seen.has(id) && cellId(c) === id && fs.existsSync(terrain)) out.push({ id, dir: path.join(root, id), built: false, terrain, nyc: false, half: c.half });
    }
    return out;
  }
  const paint = (id: string) => { const c = farCells().find((p) => p.id === id); if (c) painter.ask(id, { dir: c.dir, half: c.half, terrain: c.terrain, nyc: c.nyc }, c.built); };

  /** Where a browser that doesn't know where it was comes down on the plane: the first city's downtown (null: not on the plane). */
  const firstHome = (): LatLon | null => { const e = registry.first; return e?.map.cell ? fromCell(planeCell(e.map.cell.row, e.map.cell.col), e.map.downtown) : null; };
  /**
   * A random empty place on land for a new guest (world/spawn.ts): clear of every cell built on and every named place. The first city's
   * downtown if nowhere is found.
   */
  function guestSpawn(): LatLon | null {
    const home = firstHome();
    if (!home) return null;
    const taken: LatLon[] = pins.list().map((p) => ({ lat: p.lat, lon: p.lon }));
    for (const e of registry.list()) if (e.map.cell) taken.push(fromCell(planeCell(e.map.cell.row, e.map.cell.col), { x: 0, y: 0 }));
    return spawns.pick(taken, home);
  }

  function api(req: http.IncomingMessage, res: http.ServerResponse, what: string): void {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'OPTIONS') { res.end(); return; }
    // (on the plane, what is on the globe is what players have named: a cell is only a square of map)
    if (what === 'cities') { res.end(JSON.stringify(req.method !== 'GET' ? [] : registry.first?.map.cell ? pins.list().map((p) => ({ id: p.id, name: p.name, lat: p.lat, lon: p.lon, size: p.size })) : registry.cities())); return; }
    // (a server on the plane, where a browser that doesn't know where it was comes down; or one of the old kind, a world per address)
    // (Find empty land, from the tool bar in someone else's metro: somewhere new, picked the way a new guest's land is)
    if (what === 'emptyLand') { const at = req.method === 'GET' ? guestSpawn() : null; res.end(JSON.stringify(at ? { at } : {})); return; }
    if (what === 'world') { const at = firstHome(); res.end(JSON.stringify({ ...(at ? { plane: true, home: at } : { plane: false }), ...seasonNow() })); return; }
    // (a built cell from far off: read from disk, so that drawing it never wakes it)
    if (what === 'overview' || what.startsWith('overview/')) {
      if (what === 'overview') { res.setHeader('Cache-Control', 'no-cache'); res.end(JSON.stringify(overviewIndex(farCells()))); return; }
      const lod = Number(new URL(req.url ?? '/', 'http://x').searchParams.get('lod') ?? 0);
      serveOverview(req, res, farCells().find((p) => p.id === what.slice(9))?.dir ?? null, lod);
      return;
    }
    if (what.startsWith('real/')) {
      const lod = Number(new URL(req.url ?? '/', 'http://x').searchParams.get('lod') ?? 0);
      serveReal(req, res, farCells().find((p) => p.id === what.slice(5))?.dir ?? null, lod);
      return;
    }
    // (the colour of a cell's ground: worked out from the place alone, on demand)
    if (what.startsWith('ground/')) { serveGround(req, res, DATA, what.slice(7)); return; }
    // (the low-resolution world, if a browser can't get map tiles: what this server keeps anyway. 10 MB once, and only then)
    if (what === 'natural-earth') {
      const file = path.join(DATA, 'terrain-cache', 'ne', 'ne_10m_land.geojson');
      if (!fs.existsSync(file)) { res.statusCode = 404; res.end('{}'); return; }
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.setHeader('Content-Encoding', 'gzip');
      fs.createReadStream(file).pipe(zlib.createGzip()).pipe(res);
      return;
    }
    if (what === 'clientError') { clientError(req, res); return; }
    if (what === 'feedback') { sendFeedback(req, res); return; }
    if (what === 'places') { placeSearch(req, res); return; }
    if (req.method !== 'POST') { res.statusCode = 405; res.end('{}'); return; }
    let body = '';
    req.on('data', (d) => { body += d; if (body.length > 4096) req.destroy(); });
    req.on('end', () => guarded(res, `POST /api/${what}`, () => {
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
          for (const c of conns.values()) if (c.id === u.id) { c.guest = false; c.energySent = ''; sendEnergy(c); }
          toAll({ t: 'upgraded', id: u.id, name: u.name });
          // (and on their world line, which is where a browser on the plane takes its name and its rules from: the cells' welcomes
          // stop at the window. Without it the menu went on saying guest, and offering to make the account, until the page was reloaded)
          for (const l of lines) if (l.id === u.id) { l.name = u.name; l.guest = false; raw(l.ws, { type: 'welcome', you: u.id, name: u.name, players: [], ...(SHARED ? { rules: 'shared' as const, guest: false } : {}) }); }
          pinsChanged(pins.renameOwner(u.id, u.name));
          pushMetros(); // (their town is kept for them now)
          console.log(`A guest became ${u.name}`);
        }
        res.end(JSON.stringify(u));
        return;
      }
      const r = what === 'guest' ? accounts.guest(from) : what === 'signup'
        ? accounts.signUp(m.name, m.password, from, m.adopt, (id) => known.has(id))
        : accounts.signIn(m.name, m.password, from);
      // A guest leaving for an account from the menu sends its token along: what it built moves to the account (see mergeGuest).
      const guest = r.ok && (what === 'signin' || what === 'signup') ? accounts.takeGuest(m.guest, r.id) : null;
      if (guest && r.ok) {
        // (a new account: every running city hears it is signed in before the guest's work is moved to it. This used to come only below,
        // which a sign-up bringing a guest's work never reached, so the cities took the new account for a guest: docs/permissions-audit.md 4)
        if (what === 'signup') { toAll({ t: 'person', id: r.id, guest: false }); console.log(`New account: ${r.name}`); }
        mergeGuest(guest, { id: r.id, name: r.name }).then(
          (merged) => res.end(JSON.stringify({ ...r, merged: { roads: merged.roads, buildings: merged.buildings, lines: merged.lines, places: merged.places } })),
          (e: unknown) => { console.error(`Moving ${guest.name}'s work to ${r.name} failed:`, e); res.end(JSON.stringify(r)); },
        );
        return;
      }
      if (r.ok) { if (what === 'guest') { toAll({ t: 'person', id: r.id, guest: true }); console.log(`New guest: ${r.name}`); } if (what === 'signup') toAll({ t: 'person', id: r.id, guest: false }); if (what === 'signup') console.log(`New account: ${r.name}${r.id === m.adopt ? ' (took over a browser player)' : ''}`); }
      // (a new guest on the plane comes down somewhere of their own: see guestSpawn)
      const spawn = r.ok && what === 'guest' ? guestSpawn() : null;
      res.end(JSON.stringify(spawn ? { ...r, spawn } : r));
    }));
  }

  /**
   * A guest has joined an account (Accounts.takeGuest has deleted it): it is put off the server, its named places are the
   * account's, and every world awake moves its work over now (a world asleep does so as it wakes: People.merged). The totals.
   */
  async function mergeGuest(g: { id: string; name: string }, to: { id: string; name: string }): Promise<Merged & { places: number }> {
    console.log(`${g.name} merged into ${to.name}`);
    for (const c of conns.values()) if (c.id === g.id) c.ws.close();
    for (const l of lines) if (l.id === g.id) l.ws.close();
    const moved = pins.moveOwner(g.id, to.id, to.name);
    sendGroups(groups.merged(g.id, to.id));
    pinsChanged(moved);
    const total = { ...nothingMerged(), places: moved.length };
    await Promise.all([...shards.values()].filter((s) => s.state === 'loading' || s.state === 'ready').map((s) => holding([s.id], async () => {
      const m = await s.call<Merged>('merge', { from: g.id, to: to.id, name: to.name }).catch((e: Error) => { console.warn(`${s.id} could not move ${g.name}'s work now (it will as it wakes): ${e.message}`); return null; });
      if (m) for (const k of Object.keys(m) as (keyof Merged)[]) total[k] += m[k];
    })));
    if (mergedCount(total) || total.places) carryOn(census(shards.values(), true), 'The census after a guest joined an account');
    return total;
  }

  /** A request handler that throws answers 500, and the server carries on. */
  function guarded(res: http.ServerResponse, what: string, work: () => void): void {
    try { work(); } catch (e) {
      faults.handlerErrors++;
      console.error(`${what} failed:`, e);
      if (!res.headersSent) res.statusCode = 500;
      if (!res.writableEnded) res.end('{}');
    }
  }

  /**
   * POST /api/clientError: an error in a player's browser (src/main.ts sends the first few of each page load). One line in
   * the log each, so many a minute from one address; the last few are kept, and /health counts them.
   */
  const clientErrors = { count: 0, last: [] as string[], from: new Map<string, { at: number; n: number }>() };
  function clientError(req: http.IncomingMessage, res: http.ServerResponse): void {
    if (req.method !== 'POST') { res.statusCode = req.method === 'OPTIONS' ? 200 : 405; res.end('{}'); return; }
    const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim(), now = Date.now();
    // (the addresses are forgotten now and then, so the list can't grow without end)
    if (clientErrors.from.size > 1000) clientErrors.from.clear();
    let rate = clientErrors.from.get(ip);
    if (!rate || now - rate.at > 60_000) clientErrors.from.set(ip, (rate = { at: now, n: 0 }));
    if (++rate.n > CLIENT_ERRORS_PER_MIN) { res.statusCode = 429; res.end('{}'); req.resume(); return; }
    // (too big: read to the end and dropped, so the answer gets back; far too big, the line is cut)
    let body = '', size = 0;
    req.on('data', (d: Buffer) => { size += d.length; if (size <= CLIENT_ERROR_BYTES) body += d; else if (size > 1 << 20) req.destroy(); });
    req.on('end', () => guarded(res, 'POST /api/clientError', () => {
      if (size > CLIENT_ERROR_BYTES) { res.statusCode = 413; res.end('{}'); return; }
      let m: Record<string, unknown> | null;
      try { m = JSON.parse(body) as Record<string, unknown> | null; } catch { m = null; }
      if (!m || typeof m !== 'object') { res.statusCode = 400; res.end('{}'); return; }
      const str = (v: unknown, n: number) => (typeof v === 'string' ? v : v === undefined || v === null ? '' : JSON.stringify(v)).replace(/\s+/g, ' ').slice(0, n);
      const line = `Client error: ${str(m.message, 300)} | build ${str(m.build, 40) || '?'} | city ${str(m.city, 40) || '?'} | zoom ${str(m.zoom, 20) || '?'} | ${m.online ? 'online' : 'offline'} | ${str(m.userAgent, 160)} | ${str(m.stack, 2048)}`;
      clientErrors.count++;
      clientErrors.last.push(`${new Date(now).toISOString()} ${line}`);
      if (clientErrors.last.length > CLIENT_ERRORS_KEPT) clientErrors.last.shift();
      console.warn(line);
      res.end('{"ok":true}');
    }));
  }

  /**
   * POST /api/feedback: a bug or an idea from the Feedback tab (src/ui/feedback.ts), with the player's session token. Kept for
   * City Hall's Feedback section (feedback.ts), so many a while from one player or address.
   */
  function sendFeedback(req: http.IncomingMessage, res: http.ServerResponse): void {
    if (req.method !== 'POST') { res.statusCode = req.method === 'OPTIONS' ? 200 : 405; res.end('{}'); return; }
    const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
    const answer = (ok: boolean, text: string) => res.end(JSON.stringify({ ok, text }));
    // (a screenshot is a few hundred KB as base64: more than a megabyte isn't one of ours)
    let body = '', size = 0;
    req.on('data', (d: Buffer) => { size += d.length; if (size <= 1 << 20) body += d; else req.destroy(); });
    req.on('end', () => guarded(res, 'POST /api/feedback', () => {
      let m: Record<string, unknown> | null;
      try { m = JSON.parse(body) as Record<string, unknown> | null; } catch { m = null; }
      if (!m || typeof m !== 'object') { res.statusCode = 400; answer(false, 'That could not be read.'); return; }
      const who = accounts.check(m.token);
      if (!who) { answer(false, 'Sign in again to send feedback.'); return; }
      if (who.banned || moderation.bannedFrom(ip)) { answer(false, 'Banned players cannot send feedback.'); return; }
      const r = feedback.add(who, m, [`ip:${ip}`], disk.over);
      if (typeof r === 'string') { answer(false, r); return; }
      console.log(`Feedback (${r.kind}) from ${r.name}${r.city ? ` in ${r.city}` : ''}: ${r.text.replace(/\s+/g, ' ').slice(0, 120)}`);
      answer(true, 'Thanks! Your feedback went straight to the developer.');
    }));
  }

  /** GET /api/places?q=lond&near=lat,lon: real places by name (realPlaces.ts), for the search bar. */
  const realPlaces = new RealPlacesSearch(), placeAsks = new Map<string, { at: number; n: number }>();
  function placeSearch(req: http.IncomingMessage, res: http.ServerResponse): void {
    if (req.method !== 'GET') { res.statusCode = 405; res.end('[]'); return; }
    const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim(), now = Date.now();
    if (placeAsks.size > 1000) placeAsks.clear();
    let rate = placeAsks.get(ip);
    if (!rate || now - rate.at > 60_000) placeAsks.set(ip, (rate = { at: now, n: 0 }));
    if (++rate.n > PLACE_SEARCHES_PER_MIN) { res.statusCode = 429; res.end('[]'); return; }
    const u = new URL(req.url ?? '/', 'http://x');
    realPlaces.find(u.searchParams.get('q') ?? '', nearOf(u.searchParams.get('near'))).then(
      (list) => { res.setHeader('Cache-Control', 'public, max-age=3600'); res.end(JSON.stringify(list)); },
      (e: Error) => { if (!res.writableEnded) { res.statusCode = 503; res.end('[]'); } if (e.message !== 'busy') console.warn(`Place search failed: ${e.message}`); },
    );
  }

  // ---------------------------------------------------------------- the admin page (see admin.ts): one city at a time, by ?shard=
  const ask = <T>(url: URL, what: Call, arg?: unknown): Promise<T> => {
    const s = shardOf(url);
    return s ? s.call<T>(what, arg) : Promise.reject(new Error('No such city.'));
  };
  const nameOf = (id: string) => accounts.nameOf(id) ?? id.slice(0, 8);
  const admin: AdminContext = {
    async state(url) {
      // What the front knows itself, whether or not the city is running: the cities, the named places (each owner a guest or not,
      // for Give to account), the bans. A city asleep or down used to leave the whole page empty, its towns and guests with it.
      const own = {
        bans: { ...moderation.bans, accounts: accounts.list().filter((a) => a.banned).map((a) => ({ id: a.id, name: a.name, ...a.banned! })) },
        cities: [...shards.values()].map((c) => ({ id: c.id, name: c.entry.name, state: c.state })), city: shardOf(url)?.id,
        pins: pins.list().map((p) => ({ ...p, ownerGuest: accounts.isGuest(p.owner) })),
        disk: { usedMb: Math.round(disk.used / 1e6), limitMb: Math.round(diskLimit() / 1e6), softMb: Math.round(softLimit() / 1e6), over: disk.over, freeMb: disk.free === null ? null : Math.round(disk.free / 1e6), why: disk.why },
      };
      let s: ReturnType<WorldHost['state']>;
      try { s = await ask<ReturnType<WorldHost['state']>>(url, 'state', accounts.list()); } catch (e) { return { ...own, error: e instanceof Error ? e.message : String(e), log: serverLog.slice(-300) }; }
      s.server.sent.files = filesSent;
      return { ...s, world: { ...s.world, accounts: accounts.count }, log: [...serverLog, ...s.log].sort().slice(-300), ...own }; // (log lines start with the time)
    },
    /**
     * The whole server at a glance, for City Hall's front page: every city and how it stands, everyone with an account (online, and
     * where), the friend groups, the named towns and the metros, the bans, the reports and photos of the cities awake, and the
     * server's health. Nothing here wakes a city: what a sleeping city holds waits until someone opens it.
     */
    async overview() {
      const now = Date.now(), all = accounts.list(), bannedIds = all.filter((a) => a.banned).map((a) => a.id);
      const where = new Map<string, Set<string>>(), countIn = new Map<Shard, number>();
      for (const c of conns.values()) { (where.get(c.id) ?? where.set(c.id, new Set()).get(c.id)!).add(c.shard.id); countIn.set(c.shard, (countIn.get(c.shard) ?? 0) + 1); }
      for (const l of lines) if (!where.has(l.id)) where.set(l.id, new Set());
      const list = [...shards.values()];
      const peeked = await Promise.all(list.map(async (s) => [s, await s.peek<ReturnType<WorldHost['moderation']>>('moderation', bannedIds), await s.stats()] as const));
      const pinList = pins.list(), book = places.book(pins.bookPins()), pinsOf = new Map<string, number>(), groupOf = new Map<string, string>();
      for (const p of pinList) pinsOf.set(p.owner, (pinsOf.get(p.owner) ?? 0) + 1);
      for (const g of groups.all()) for (const m of g.members) groupOf.set(m, g.id);
      const km2 = (r: MetroRegion) => { let n = 0; for (const row of r.rows) for (let k = 0; k + 1 < row.length; k += 2) n += row[k + 1] - row[k]; return Math.round((n * r.step * r.step) / 1e4) / 100; };
      const mem = process.memoryUsage();
      return {
        now,
        cities: peeked.map(([s, , h]) => ({
          id: s.id, name: s.entry.name, state: s.state, players: countIn.get(s) ?? 0, cell: s.entry.map.cell ?? null, pending: !!s.entry.pending,
          wantedAgo: now - s.lastWanted, reports: 0, ...(h ? { health: h } : {}),
        })).map((c, i) => ({ ...c, reports: peeked[i][1]?.reports.length ?? 0 })),
        people: all.map((a) => ({ id: a.id, name: a.name, guest: a.guest, created: a.created, seen: a.seen, sessions: a.sessions, ...(a.banned ? { banned: a.banned } : {}), online: where.has(a.id), in: [...(where.get(a.id) ?? [])], group: groupOf.get(a.id) ?? null, places: pinsOf.get(a.id) ?? 0 })),
        groups: groups.all().map((g) => ({ id: g.id, name: g.name, code: g.code, owner: g.owner, created: g.created, members: g.members.map((m) => ({ id: m, name: nameOf(m), guest: accounts.isGuest(m), online: online(m) })) })),
        towns: pinList.map((p) => {
          const t = book.towns.get(p.id), area = t?.area ? book.areas.get(t.area) : undefined, metro = t?.metro ? book.areas.get(t.metro) : undefined, offer = pins.offerOn(p.id);
          return {
            id: p.id, name: p.name, by: p.by, owner: p.owner, ownerGuest: accounts.isGuest(p.owner), size: p.size, lat: p.lat, lon: p.lon, made: pins.made(p.id),
            households: t?.fig.households ?? 0, jobs: t?.fig.jobs ?? 0, km2: t ? Math.round(t.fig.km2 * 100) / 100 : 0,
            area: area?.name ?? null, metro: metro?.name ?? null, of: p.of ? pins.get(p.of)?.name ?? p.of : null, offer: offer ? pins.get(offer)?.name ?? offer : null,
          };
        }),
        metros: metroList().map((r) => ({ key: r.key, name: r.name, by: r.by, owners: r.owners, km2: km2(r) })),
        bans: { ...moderation.bans, accounts: all.filter((a) => a.banned).map((a) => ({ id: a.id, name: a.name, ...a.banned! })) },
        reports: peeked.flatMap(([s, m]) => (m?.reports ?? []).map((r) => ({ ...r, city: s.id, cityName: s.entry.name }))).sort((a, b) => b.at - a.at),
        photos: peeked.flatMap(([s, m]) => (m?.photos ?? []).map((p) => ({ ...p, city: s.id, cityName: s.entry.name }))).sort((a, b) => b.at - a.at).slice(0, 40),
        feedback: feedback.list().slice(0, 300), feedbackOpen: feedback.open,
        health: {
          uptime: process.uptime(), rssMb: Math.round(mem.rss / 1e6), heapMb: Math.round(mem.heapUsed / 1e6), limitMb: MEMORY_LIMIT ? Math.round(MEMORY_LIMIT / 1e6) : null,
          browsers: lines.size, sockets: conns.size, awake: list.filter((s) => s.state === 'ready' || s.state === 'loading').length, maxAwake: o.maxAwake ?? MAX_AWAKE,
          down: list.filter((s) => s.state === 'down').map((s) => s.entry.name), unhandledRejections: faults.unhandledRejections, handlerErrors: faults.handlerErrors,
          clientErrors: clientErrors.count, lastClientErrors: clientErrors.last.slice(-10).reverse(), cellsReached: cells.reach, lastSurvey: cells.lastSurvey, filesSent,
          energy: SHARED ? (energy.unlimited ? 'off' : 'on') : 'n/a', locked: !!process.env.ADMIN_KEY,
          disk: { usedMb: Math.round(disk.used / 1e6), limitMb: Math.round(diskLimit() / 1e6), softMb: Math.round(softLimit() / 1e6), over: disk.over, freeMb: disk.free === null ? null : Math.round(disk.free / 1e6), why: disk.why },
        },
        log: serverLog.slice(-300),
      };
    },
    // (a city that is down or asleep: its last save, as it is on the disk. On 2026-11-14 New York stayed down for days, running
    // out of memory on every start, and the copy needed to find out why could only come from a city that was up)
    feedbackShot: (id) => feedback.picture(id),
    saveFile: (url) => {
      const s = shardOf(url);
      if (!s) return Promise.reject(new Error('No such city.'));
      if (s.state === 'ready') return s.call<string>('saveFile');
      return fs.promises.readFile(path.resolve(DATA, s.entry.save), 'utf8');
    },
    /** What is about an account is done here, for every city; what is about a world, by that world. */
    act(a, url) {
      const id = String(a.id ?? ''), name = nameOf(id);
      const close = () => { for (const c of conns.values()) if (c.id === id) c.ws.close(); };
      switch (a.act) {
        case 'pin-remove': { const p = pins.get(id); if (!p || !pins.remove(id)) throw new Error('No such place.'); pinsChanged([], [id]); return `${p.name} is off the map.`; }
        case 'kick': close(); for (const l of lines) if (l.id === id) l.ws.close(); return `${name} disconnected (they can come straight back).`;
        // (feedback from the Feedback tab: looked at, open again, or gone)
        case 'feedback-done': case 'feedback-open': {
          const f = feedback.setDone(String(a.feedback ?? ''), a.act === 'feedback-done', typeof a.value === 'string' ? a.value : undefined);
          if (!f) throw new Error('No such feedback.');
          return a.act === 'feedback-done' ? `Marked done: ${f.name}'s ${f.kind}.` : `Open again: ${f.name}'s ${f.kind}.`;
        }
        case 'feedback-delete': if (!feedback.remove(String(a.feedback ?? ''))) throw new Error('No such feedback.'); return 'Feedback deleted.';
        // (a friend group: a member taken out, as if they had left; the last to go ends it)
        case 'group-remove': {
          const g = groups.of(id);
          if (!g) throw new Error(`${name} is not in a group.`);
          const r = groups.leave(id);
          if (!r.ok) throw new Error(r.text);
          sendGroups(r.touched);
          for (const l of lines) if (l.id === id) raw(l.ws, { type: 'result', ok: true, text: `City Hall took you out of ${g.name}.` });
          return `${name} is out of ${g.name}.`;
        }
        // (one message to everyone online: down each browser's world line, which reaches a player over empty land or on the
        // globe too, and in every city awake for anyone connected to a city alone; the browser drops the repeats)
        case 'announce-all': {
          const text = String(a.value ?? '').slice(0, 200);
          if (!text.trim()) throw new Error('Say something.');
          const people = new Set<string>();
          for (const l of lines) { raw(l.ws, { type: 'news', text, hall: true }); people.add(l.id); }
          const told = [...shards.values()].filter((s) => s.state === 'ready');
          return Promise.all(told.map((s) => s.peek<string>('act', { act: 'announce', value: text }))).then(() => `Told ${people.size} player${people.size === 1 ? '' : 's'} online (and everyone in ${told.length} cit${told.length === 1 ? 'y' : 'ies'} awake).`);
        }
        // A guest's work (named places, group place, roads and buildings in every city) given to an account, as if the guest had
        // signed in to it from its own menu (mergeGuest): for a guest whose browser is gone. `id` the guest, `to` the account.
        case 'merge-player': {
          // (`to`, or the page's `value`: the account's id or its name)
          const given = String(a.to ?? a.value ?? '').trim(), to = accounts.idOf(given) ?? given, g = accounts.giveGuest(id, to);
          if (typeof g === 'string') throw new Error(g);
          const into = { id: to, name: nameOf(to) };
          return mergeGuest(g, into).then((m) => `${g.name}'s work is ${into.name}'s now: ${m.places} named place${m.places === 1 ? '' : 's'}, ${m.roads} road pieces, ${m.buildings} buildings, ${m.lines} lines in the cities awake (the rest as they wake).`);
        }
        case 'reset': { const pw = accounts.resetPassword(id); if (!pw) throw new Error('No such account.'); close(); return `${name}'s new password: ${pw}`; }
        case 'delete': if (!accounts.remove(id)) throw new Error('No such account.'); close(); return `${name}'s account deleted. What they built is still on the map under their id.`;
        case 'ban': case 'unban': {
          const on = a.act === 'ban';
          if (!accounts.ban(id, on ? String(a.why ?? 'Broke the rules of the shared world.').slice(0, 200) : null)) throw new Error('No such account.');
          moderation.banPlaces(id, on);
          toAll({ t: 'person', id, banned: on });
          if (on) for (const c of conns.values()) if (c.id === id) { raw(c.ws, { type: 'banned', why: String(a.why ?? 'Broke the rules of the shared world.') }); c.ws.close(); }
          return on ? `${name} is banned, with the addresses and devices they played from.` : `${name} may play again.`;
        }
      }
      return ask<string>(url, 'act', a);
    },
  };

  /**
   * GET /health: 503 only when every city has failed, as cities are asleep until someone wants them. The figures are one
   * city's (?shard=, or the first), if it is running.
   */
  async function health(url: URL, res: http.ServerResponse): Promise<void> {
    const list = [...shards.values()], count = (s: Shard) => { let n = 0; for (const c of conns.values()) if (c.shard === s) n++; return n; };
    const s = shardOf(url);
    if (!s) { res.statusCode = 404; res.end('{}'); return; }
    res.statusCode = list.every((c) => c.state === 'down') ? 503 : 200;
    const figures = s.state === 'ready' ? await s.call<object>('health', undefined, 5000).catch(() => ({})) : {};
    const mem = process.memoryUsage();
    res.end(JSON.stringify({ ...figures, front: { rssMb: Math.round(mem.rss / 1e6), heapMb: Math.round(mem.heapUsed / 1e6) }, unhandledRejections: faults.unhandledRejections, handlerErrors: faults.handlerErrors, clientErrors: clientErrors.count, cellsReached: cells.reach, players: conns.size, disk: { usedMb: Math.round(disk.used / 1e6), limitMb: Math.round(diskLimit() / 1e6), over: disk.over }, shards: list.map((c) => ({ id: c.id, name: c.entry.name, state: c.state, players: count(c) })) }));
  }

  const server = http.createServer((req, res) => guarded(res, `${req.method} ${String(req.url).slice(0, 80)}`, () => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (handleAdmin(req, res, url, admin)) return;
    if (url.pathname.startsWith('/api/')) { api(req, res, url.pathname.slice(5)); return; }
    // A photo's picture (photos.ts): each city keeps its own, and a picture never changes once posted, so browsers keep it.
    const pic = /^\/photos\/([a-z0-9]+)\.jpg$/.exec(url.pathname);
    if (pic) {
      const f = registry.list().map((e) => path.join(path.dirname(path.resolve(DATA, e.save)), 'photos', `${pic[1]}.jpg`)).find((p) => fs.existsSync(p));
      if (!f) { res.statusCode = 404; res.end('Not found'); return; }
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      filesSent += fs.statSync(f).size;
      fs.createReadStream(f).pipe(res);
      return;
    }
    if (url.pathname === '/debug') {
      res.setHeader('Content-Type', 'application/json');
      ask<object>(url, 'debug').then((d) => res.end(JSON.stringify({ ...d, accounts: accounts.count }, null, 1)), (e: unknown) => { res.statusCode = 503; res.end(JSON.stringify({ error: String(e) })); });
      return;
    }
    if (url.pathname === '/health') { health(url, res).catch((e: unknown) => { console.error('GET /health failed:', e); if (!res.writableEnded) { res.statusCode = 500; res.end('{}'); } }); return; }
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
      filesSent += z.length;
      res.end(z);
      return;
    }
    filesSent += fs.statSync(file).size;
    fs.createReadStream(file).pipe(res);
  }));
  // Text messages (the world, road speeds) are compressed on the wire; the vehicle stream is already as small as it gets.
  const wss = new WebSocketServer({ server, maxPayload: 1 << 20, perMessageDeflate: { threshold: 512, serverNoContextTakeover: true, clientNoContextTakeover: true } });

  /**
   * May this command go ahead? Each edit in the shared world takes energy (shared.ts, energyCost), and the shared world
   * does only so much. Takes the energy if so, and returns how much (the city gives it back if the command fails, so two
   * commands in a row can't both spend the same points); if not, tells the player why and returns null.
   */
  function pay(c: Conn, cmd: unknown): number | null {
    const cost = SHARED && cmd && typeof cmd === 'object' ? energyCost(cmd as Parameters<typeof energyCost>[0]) : 0;
    const no = (text: string) => { raw(c.ws, { type: 'result', ok: false, text }); return null; };
    if (cost === null) return no('The shared world does not do that. Advanced mode (single player) has every tool.');
    if (cost > 0) {
      const e = energy.of(c.id, c.guest);
      if (cost > e.max) return no(`That takes ${cost} energy, more than your bar holds (${e.max}). Build it in parts${c.guest ? ', or sign in for a bigger bar' : ''}.`);
      if (e.now < cost) { no(`That takes ${cost} energy; you have ${e.now}. One comes back every minute${c.guest ? ' (sign in for a bigger bar)' : ''}.`); sendEnergy(c); return null; }
      energy.spend(c.id, cost);
      sendEnergy(c);
    }
    return cost;
  }

  // ---------------------------------------------------------------- the world line
  /** Each cell's lock: an edit in several cells holds them all, taken in the same order, so two can't wait on each other. */
  const locks = new Map<string, Promise<unknown>>();
  async function holding<T>(ids: string[], work: () => Promise<T>): Promise<T> {
    const order = [...new Set(ids)].sort(), mine: (() => void)[] = [];
    for (const id of order) {
      const was = locks.get(id) ?? Promise.resolve();
      let free!: () => void;
      const done = new Promise<void>((r) => { free = r; });
      locks.set(id, was.then(() => done));
      mine.push(free);
      await was;
    }
    try { return await work(); } finally { for (const f of mine) f(); }
  }
  /** The world of a cell, building it if this is the first edit there. Null, with the reason: it hasn't been surveyed. */
  function worldOf(c: PlaneCell): Shard | string {
    const e = cells.shardOf(c);
    if (e) return shards.get(e.id) ?? 'That part of the world is not running.';
    measureDisk();
    if (disk.over) return 'The server\'s disk is nearly full, so nothing new can be started there.';
    const entry = cells.build(c), s = newShard(entry);
    shards.set(entry.id, s);
    for (const l of lines) if (l.watching.has(cellId(c))) { const m = JSON.stringify(cells.info(c)); raw2(l.ws, m); }
    return s;
  }
  /** One player's edit: every shard involved checks its piece, then all of them apply, or none do. The energy is paid once. */
  async function edit(l: Line, wx: number, wy: number, wk: number | undefined, cmd: Command, named?: string): Promise<void> {
    const tell = (ok: boolean, text: string) => raw(l.ws, { type: 'result', ok, text });
    if (![wx, wy].every(Number.isFinite)) return tell(false, 'That did not work.');
    // (the window it was drawn in, from where its middle is: the same sums as the browser's)
    const row = cellAt({ x: wx, y: wy }), k = typeof wk === 'number' && Math.abs(wk / row.k - 1) < 0.1 ? wk : row.k, w: PlaneWindow = { x: wx, y: wy, k, half: row.half };
    const r = routeEdit(cmd, w, named ? cellNamed(named) : null);
    if ('error' in r) return tell(false, r.error);
    const cost = SHARED ? energyCost(cmd) : 0;
    if (cost === null) return tell(false, 'The shared world does not do that. Advanced mode (single player) has every tool.');
    if (cost > 0) {
      const e = energy.of(l.id, l.guest);
      if (cost > e.max) return tell(false, `That takes ${cost} energy, more than your bar holds (${e.max}). Build it in parts${l.guest ? ', or sign in for a bigger bar' : ''}.`);
      if (e.now < cost) { sendEnergy(l); return tell(false, `That takes ${cost} energy; you have ${e.now}. One comes back every minute${l.guest ? ' (sign in for a bigger bar)' : ''}.`); }
    }
    const worlds: Shard[] = [];
    for (const e of r.edits) {
      const s = worldOf(e.cell);
      if (typeof s === 'string') return tell(false, s);
      worlds.push(s);
    }
    await holding(worlds.map((s) => s.id), async () => {
      const who = { id: l.id, guest: l.guest, name: l.name };
      if (r.atomic) {
        // One piece per shard at a time: a stroke that goes back and forth has two in one shard, and those can't be held together.
        const seen = new Set<string>();
        for (const s of worlds) { if (seen.has(s.id)) return tell(false, 'That road crosses the same border twice: draw it in two strokes.'); seen.add(s.id); }
      }
      let done = 0, text = '', failed = '';
      // The worlds left holding something of this edit that can be taken back: an undo asks those, and no others. (A world whose
      // piece was refused, or can't be taken back, would take back whatever this player last made there instead.)
      const kept: string[] = [];
      for (let k = 0; k < r.edits.length; k++) {
        const work = await borderWork(r.edits[k], worlds[k].id);
        const a = await worlds[k].prepare({ who, cmd: r.edits[k].cmd, ends: r.edits[k].ends, ...(work.length ? { work } : {}) });
        // (a line across a border: the first cell names it, and its pieces in the others take that name and colour)
        if (a.ok && a.line) for (const e of r.edits.slice(k + 1)) if (e.cmd.t === 'route' && !e.cmd.label) e.cmd = { ...e.cmd, label: a.line };
        if (a.ok && a.undo) kept.push(worlds[k].id);
        if (!a.ok) { failed = a.text; if (!r.atomic && done) await worlds[k].call('abort').catch(() => {}); if (r.atomic) break; else continue; }
        if (!text || cmd.t !== 'route') text = a.text; // (a line: what the cell of its first stop said)
        done++;
        if (!r.atomic) await worlds[k].call('commit').catch(() => {});
      }
      if (r.atomic && failed) {
        for (let k = 0; k < done; k++) await worlds[k].call('abort').catch(() => {});
        return tell(false, failed);
      }
      if (r.atomic) await Promise.all(worlds.map((s) => s.call('commit').catch((e: Error) => console.error(`${s.id} could not finish an edit: ${e.message}`))));
      if (!done) return tell(false, failed || 'That did not work.');
      if (cost) { energy.spend(l.id, cost); sendEnergy(l); }
      if (kept.length) l.undo.push({ at: Date.now(), shards: kept, cost: cost ?? 0 });
      if (l.undo.length > UNDO_KEEP) l.undo.shift();
      if (r.atomic && r.edits[0].cmd.t === 'road') text = `Road built across the border into the next part of the map.`;
      if (r.atomic && cmd.t === 'route') text = text.replace(/ on this side of the border\.$/, ` in this part of the map, and it carries on across the border (${r.edits.length} parts in all).`);
      // (always an answer, if only an empty one, so the browser and the stress bots know the edit is done: a brush's dabs say nothing)
      tell(true, text);
      askForName(l, w, cmd);
    });
  }
  /**
   * Whose work stands in the cells next door within reach of an edit near a border, in the edited cell's metres: each cell knows only its
   * own, so a player's own street just over a border never opened the land round it in someone else's metro, though the browser (which
   * sees both sides) said it did (docs/permissions-audit.md 6). Only cells awake already are asked; none is woken for it.
   */
  async function borderWork(e: CellEdit, shard: string): Promise<WorkPoint[]> {
    const pts = commandFootprint(e.cmd).filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y));
    // (only where the cell has a metro near it: elsewhere nobody's work is asked about)
    const metros = metrosSent.get(shard);
    if (!pts.length || !metros || metros === '[]') return [];
    const reach = OWN_REACH * 2, c = e.cell, out: WorkPoint[] = [];
    // (only near a border: anything further in is out of reach of the next cell's work)
    if (pts.every((p) => Math.abs(p.x) < c.half - reach && Math.abs(p.y) < c.half - reach)) return [];
    for (const [dr, dc] of [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]]) {
      let nb: PlaneCell;
      try { nb = planeCell(c.row + dr, c.col + dc); } catch { continue; } // (beyond the last row)
      const entry = cells.shardOf(nb), s = entry ? shards.get(entry.id) : undefined;
      if (!s || s.state !== 'ready') continue;
      const there = pts.map((p) => cellToCell(p, c, nb)).filter((q) => Math.abs(q.x) < nb.half + reach && Math.abs(q.y) < nb.half + reach);
      if (!there.length) continue;
      try {
        const got = await s.call<WorkPoint[]>('work', there);
        for (const q of got) { const p = cellToCell(q, nb, c); out.push({ x: p.x, y: p.y, owner: q.owner }); }
      } catch { /* (a cell that doesn't answer: its work isn't counted, as before) */ }
    }
    return out;
  }
  /** The player has built something: if nothing near has a name (and they could name one), ask them to name it. */
  function askForName(l: Line, w: PlaneWindow, cmd: Command): void {
    const p = FOUNDING.has(cmd.t) ? pointsOf(cmd)[0] : undefined;
    if (!p || !pins.room(l.id, l.guest)) return;
    const at = unmerc(windowToPlane(w, p));
    if (pins.near(at, ASK_WITHIN) || l.asked.some((a) => greatCircle(a, at) < ASK_WITHIN)) return;
    l.asked.push(at);
    raw(l.ws, { type: 'pinAsk', lat: at.lat, lon: at.lon });
  }
  function pinAdd(l: Line, m: Extract<ToServer, { type: 'pinAdd' }>): void {
    const tell = (ok: boolean, text: string) => raw(l.ws, { type: 'result', ok, text });
    const at = { lat: Number(m.lat), lon: Number(m.lon) };
    if (!Number.isFinite(at.lat) || !Number.isFinite(at.lon)) return tell(false, 'That is nowhere on the map.');
    if (!cells.shardOf(cellOf(at))) return tell(false, 'Nothing is built here yet. Build something first, then name it.');
    const p = pins.add(l, m.name, at);
    if (typeof p === 'string') return tell(false, p);
    console.log(`${l.name} named a place ${p.name}, at ${at.lat.toFixed(4)}, ${at.lon.toFixed(4)}`);
    pinsChanged([p]);
    tell(true, `${p.name} is on the map. Anyone can find it in search.`);
    carryOn(census(undefined, true), 'The census');
  }
  function pinEdit(l: Line, m: Extract<ToServer, { type: 'pinEdit' }>): void {
    const tell = (ok: boolean, text: string) => raw(l.ws, { type: 'result', ok, text });
    const id = String(m.id);
    if (m.remove) {
      const was = pins.get(id);
      if (!was || !pins.remove(id, l.id)) return tell(false, 'Only whoever named a place can remove it.');
      pinsChanged([], [id]);
      return tell(true, `${was.name} is off the map.`);
    }
    const p = pins.rename(l.id, id, m.name);
    if (typeof p === 'string') return tell(false, p);
    pinsChanged([p]);
    tell(true, `It is called ${p.name} now.`);
  }
  /** Take back the player's last edit, every piece of it; the energy comes back once. */
  async function undoEdit(l: Line): Promise<void> {
    const last = l.undo.pop();
    if (!last || Date.now() - last.at > UNDO_MS) { l.undo.length = 0; raw(l.ws, { type: 'result', ok: false, text: 'Nothing to undo. (Edits can be taken back for ten minutes.)' }); return; }
    await holding(last.shards, async () => {
      const said = await Promise.all(last.shards.map((id) => shards.get(id)!.call<{ ok: boolean; text: string }>('undoEdit', l.id).catch((e: Error) => ({ ok: false, text: e.message }))));
      const bad = said.find((s) => !s.ok);
      if (!bad && last.cost) { energy.spend(l.id, -last.cost); sendEnergy(l); }
      raw(l.ws, { type: 'result', ok: !bad, text: bad?.text ?? (SHARED && !energy.unlimited ? 'Undone. The energy is back.' : 'Undone.') });
    });
  }
  /**
   * A socket's message handler, made safe: a message that throws is written to the log (its type and the player, nothing more),
   * the player is told it did not work, and the server carries on. A socket whose messages keep failing is hung up on.
   */
  function guard(ws: WebSocket, who: () => string, handle: (m: ToServer) => void): (data: unknown) => void {
    let fails = 0, since = 0;
    return (data) => {
      let m: ToServer;
      try { m = JSON.parse(String(data)) as ToServer; } catch { return; }
      try { handle(m); } catch (e) {
        faults.handlerErrors++;
        const type = m && typeof m === 'object' && typeof m.type === 'string' ? m.type.slice(0, 32) : '?';
        console.error(`A ${type} message from ${who()} failed:`, e);
        raw(ws, { type: 'result', ok: false, text: 'That did not work.' });
        if (Date.now() - since > 60_000) { since = Date.now(); fails = 0; }
        if (++fails > FAILS_TO_CLOSE) { console.warn(`Hanging up on ${who()}: ${fails} messages failed in a minute.`); ws.close(); }
      }
    };
  }

  function worldLine(ws: WebSocket, ip: string): void {
    let l: Line | null = null;
    ws.on('message', guard(ws, () => (l ? `${l.name} (world line)` : 'a browser not signed in'), (m) => {
      // (what no browser sends is turned away whole, before anything looks inside it)
      if (insane(m)) return;
      if (m.type === 'hello') {
        if (l) return;
        const who = accounts.check(m.token);
        if (!who) { raw(ws, { type: 'denied' }); ws.close(); return; }
        const device = typeof m.device === 'string' ? m.device.slice(0, 64) : '';
        if (who.banned || moderation.bannedFrom(ip, device)) { raw(ws, { type: 'banned', why: who.banned?.why ?? 'This device or network is banned from the shared world.' }); ws.close(); return; }
        l = { ws, id: who.id, name: who.name, guest: who.guest, energySent: '', watching: new Set(), ahead: new Set(), undo: [], asked: [] };
        const was = online(who.id);
        lines.add(l);
        raw(ws, { type: 'welcome', you: who.id, name: who.name, players: [], ...(SHARED ? { rules: 'shared' as const, guest: who.guest } : {}), ...(metroAdmin(who.id) ? { metroAdmin: true } : {}) });
        raw(ws, { type: 'group', group: groupInfo(who.id) });
        presence(who.id, was);
        const given = sendEnergy(l, true);
        if (given) raw(ws, given);
        raw(ws, { type: 'pins', all: pins.list() });
        // (an offer waits for as long as it takes: whoever it is for hears of it each time they come back)
        for (const p of pins.offersFor(who.id)) {
          const big = pins.get(pins.offerOn(p.id) ?? '');
          if (big) raw(ws, { type: 'result', ok: true, text: `${big.by} has offered to merge ${p.name} into ${big.name}. Open ${p.name}'s card to answer.` });
        }
        return;
      }
      if (!l) return;
      if (m.type === 'cells') {
        if (!Array.isArray(m.ids) || m.ids.length > 16) return;
        const named = m.ids.map((id) => Cells.named(id)).filter((c): c is PlaneCell => !!c), was = l.watching;
        // (first: a survey asks who is looking)
        l.watching = new Set(named.map(cellId));
        const ahead = (Array.isArray(m.ahead) ? m.ahead.slice(0, 8) : []).map((id) => Cells.named(id)).filter((c): c is PlaneCell => !!c);
        l.ahead = new Set(ahead.map(cellId));
        for (const c of named) {
          if (was.has(cellId(c))) continue;
          if (cells.state(c) === 'untouched') measureDisk();
          cells.reached(c);
          cells.look(c, disk.over);
          raw(ws, cells.info(c));
        }
        ahead.forEach((c, k) => cells.look(c, disk.over, AHEAD + k));
        sendMetros(l);
      } else if (m.type === 'edit') {
        void edit(l, m.wx, m.wy, m.wk, m.cmd, m.cell).catch((e: unknown) => { console.error('edit failed', e); raw(ws, { type: 'result', ok: false, text: 'That did not work.' }); });
      } else if (m.type === 'editUndo') {
        void undoEdit(l).catch((e: unknown) => console.error('undo failed', e));
      } else if (m.type === 'pinAdd') pinAdd(l, m);
      else if (m.type === 'pinEdit') pinEdit(l, m);
      else if (m.type === 'pinMerge') pinMerge(l, m);
      else if (m.type === 'group') groupAct(ws, l.id, m);
      else if (m.type === 'placesAsk') {
        const who = l, at = { lat: Number(m.lat), lon: Number(m.lon) };
        if (Number.isFinite(at.lat) && Number.isFinite(at.lon)) carryOn(freshen(at).catch(() => {}).then(() => raw(who.ws, { type: 'placesMap', towns: townsNear(at) })), 'The towns near a place');
      } else if (m.type === 'leaderboardAsk') {
        raw(ws, { type: 'leaderboard', ...leaderboard(pins.list(), places.book(pins.bookPins()), l.id) });
      } else if (m.type === 'placeAsk') {
        const who = l, p = pins.get(String(m.id));
        if (p) carryOn(freshen(p).catch(() => {}).then(() => { const card = placeCard(who, p.id); if (card) raw(who.ws, card); }), 'A place card');
      }
    }));
    ws.on('close', () => { if (l) { lines.delete(l); presence(l.id, true); } });
  }

  wss.on('connection', (ws, req) => {
    let c: Conn | null = null;
    const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
    // (a socket error, such as a message over the size limit, is that player's problem: unhandled, it ends the server)
    ws.on('error', (e) => { console.warn(`socket error: ${e.message}`); ws.terminate(); });
    // A browser holds a socket per cell it can see, and one more, the world line (?world), for what isn't any one cell's:
    // edits (which may be in several), what the cells are, and the energy bar.
    if (new URL(req.url ?? '/', 'http://x').searchParams.has('world')) { worldLine(ws, ip); return; }
    const shard = shardOf(new URL(req.url ?? '/', 'http://x'));
    if (!shard) { raw(ws, { type: 'nocity' }); ws.close(); return; }
    // (down, just going to sleep, or the server is stopping: the browser tries again by itself)
    if (stopping || shard.state === 'down' || shard.state === 'stopped' || shard.state === 'sleeping') { ws.close(); return; }
    ws.on('message', guard(ws, () => (c ? `${accounts.nameOf(c.id) ?? c.id.slice(0, 8)} in ${shard.id}` : `a browser not signed in, in ${shard.id}`), (m) => {
      if (!m || typeof m !== 'object' || typeof m.type !== 'string') return; // ('null' parses too)
      if (m.type === 'hello') {
        if (c) return;
        const who = accounts.check(m.token);
        if (!who) { raw(ws, { type: 'denied' }); ws.close(); return; }
        const device = typeof m.device === 'string' ? m.device.slice(0, 64) : '';
        moderation.saw(who.id, ip, device);
        if (who.banned || moderation.bannedFrom(ip, device)) { raw(ws, { type: 'banned', why: who.banned?.why ?? 'This device or network is banned from the shared world.' }); ws.close(); return; }
        // A city asleep wakes for a player who has said who they are, not for any socket that opens (a socket that never says
        // hello, or with a token that is no good, used to start a city: loading a save and catching up its growth).
        shard.wake();
        // (the city may have gone down since this socket opened: nothing would ever answer)
        if (shard.state !== 'loading' && shard.state !== 'ready') { ws.close(); return; }
        known.add(who.id);
        const was = online(who.id);
        c = { num: nextConn++, ws, shard, id: who.id, guest: who.guest, energySent: '', slow: false };
        conns.set(c.num, c);
        // (no group message here: the city's own come first, outlines then welcome; the browser asks for its group after the welcome)
        presence(who.id, was);
        shard.post({ t: 'connect', conn: c.num, who: { id: who.id, name: who.name, guest: who.guest, packed: m.packed === true }, then: sendEnergy(c, true) });
        return;
      }
      if (!c) return;
      if (m.type === 'view') shard.lastWanted = Date.now();
      if (m.type === 'photo' && disk.over) { raw(ws, { type: 'result', ok: false, text: 'The server\'s disk is nearly full, so no new photos for now.' }); return; }
      if (m.type === 'group') { groupAct(ws, c.id, m); return; }
      if (m.type === 'cmd') {
        const cost = pay(c, m.cmd);
        if (cost !== null) shard.post({ t: 'msg', conn: c.num, m: { ...m, cost } });
      } else shard.post({ t: 'msg', conn: c.num, m: m as ToHost });
    }));
    ws.on('close', () => {
      if (!c) return;
      conns.delete(c.num);
      presence(c.id, true);
      shard.lastWanted = Date.now();
      shard.post({ t: 'gone', conn: c.num });
    });
  });

  await new Promise<void>((resolve) => server.listen(o.port, resolve));
  const port = (server.address() as AddressInfo).port;
  // (what has changed, or never been painted, since this server last ran: one at a time, from now on)
  // (and what was painted from a guess at its water before pictures said so: a square of land over the tiles' rivers, healed with no one building there)
  for (const c of farCells()) if (!paintedUpToDate(c.dir, { noWater: c.pending || cells.fellBack(cellNamed(c.id)!) })) paint(c.id);
  console.log(`One More Lane server on http://localhost:${port}: ${registry.list().map((e) => e.name).join(', ')}`);

  return {
    port, registry, shards, cells, pins, places, census: () => census(undefined, true), healthLine: () => healthLine(),
    async shutdown() {
      stopping = true;
      painter.stop();
      realPlaces.stop();
      for (const t of timers) clearInterval(t);
      const list = [...shards.values()];
      const saved = await Promise.all(list.map((s) => s.stop(o.shutdownMs ?? SHUTDOWN_MS)));
      const failed = list.filter((_, k) => !saved[k]).map((s) => s.id);
      if (failed.length) console.error(`Stopped without a save from: ${failed.join(', ')}`);
      accounts.flush();
      groups.flush();
      moderation.save();
      for (const ws of wss.clients) ws.terminate();
      await new Promise((resolve) => server.close(resolve));
      return failed;
    },
  };
}
