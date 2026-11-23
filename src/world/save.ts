import { RoadNetwork, type NetSnapshot } from '../net/network';
import { landfillDocks, reattach, setNextBuildingId, terminalDocks, type Building } from './buildings';
import { mergeOverlaps } from './overlaps';
import { attachRamps } from '../net/auxLanes';
import { Career } from './career';
import type { World, BusRoute } from './world';
import { currentMap, isMapId, isMapRecord, MAPS, mapId, setMap, type MapId, type MapRecord } from './maps';
import { towerZoneFor, type ZoneId } from './zoning';

/**
 * Save games: the whole world as versioned JSON. Drivers are not saved; they
 * wake up at home and pick up their schedules at the saved time of day.
 */
export const SAVE_VERSION = 11;
/**
 * How to bring an older save up to date, one version at a time: MIGRATIONS[n]
 * turns a version-n save into version n + 1. When the format changes, raise
 * SAVE_VERSION and add the step here, so old cities (and the shared region's
 * file on the server) still load.
 */
const MIGRATIONS: Record<number, (d: SaveData) => void> = {
  // 10 -> 11: tower zones (see moveToTowerZones: it goes by the save's towerZones mark, not by this number). On main, 9 -> 10 did nothing, so a live save can be at 11 with no record: mapOfSave takes it by its map's id.
  10: () => {},
  // 9 -> 10: a save holds its map's whole record (maps.ts), with its place on Earth and its scale.
  9: (d) => { if (isMapId(d.map)) d.mapRecord = structuredClone(MAPS[d.map]); },
  // 8 -> 9: worlds are on a map (maps.ts): the 10 km region, or New York. Everything saved before was the region.
  8: (d) => { d.map = 'region'; },
  // 7 -> 8: commercial zoning split by density. The one commercial zone becomes 'com-med' (shops, strip malls
  // and big boxes, as it was; small offices may come too); 'com-low' (corner shops) and 'com-high' (the CBD) are new.
  7: (d) => { for (const s of d.net.segs) for (const k of ['l', 'r'] as const) if (s.zones?.[k] === 'commercial') s.zones[k] = 'com-med'; },
  // 6 -> 7: hills (world.hills), districts with policies (world.districts) and tram lines (routes[].tram) arrived.
  // All are optional when read: an older save simply has none.
  6: () => {},
  // 1 -> 2: terraforming (world.terrain) and per-player money (plots.cashes) arrived. Both are optional when read.
  1: () => {},
  // 2 -> 3: parking garages' inner block stopped level with the top deck, and the two roofs flickered.
  // 5 -> 6: ramp ends lying on their highways become speed-change lanes and gores (net/auxLanes).
  5: (d) => {
    const net = RoadNetwork.fromSnapshot(d.net);
    if (attachRamps(net)) d.net = net.snapshot();
  },
  // 4 -> 5: roads drawn on top of roads (a street along an avenue) are merged into one (world/overlaps.ts).
  4: (d) => {
    const net = RoadNetwork.fromSnapshot(d.net);
    if (!mergeOverlaps(net)) return;
    d.net = net.snapshot();
    reattach(net, d.buildings);
  },
  // 3 -> 4: landfills got bays for their garbage trucks.
  3: (d) => { for (const b of d.buildings) if (b.kind === 'landfill' && !b.spaces.some((s) => s.truck)) landfillDocks(b); },
  2: (d) => { for (const b of d.buildings) for (const k of b.blocks ?? []) if (k.color === '#4b4f57' && k.plain && Math.abs(k.h / 3.1 - Math.round(k.h / 3.1)) < 1e-6) k.h -= 0.45; },
};

/**
 * The tallest towers got zones of their own, and high-density land stopped growing them. The side of a road that a
 * grown skyscraper already stands on becomes its tower zone, so the skyline is as zoned as it looks. (One a player
 * placed by hand says nothing about the land round it; and buildings themselves are left as they are.) Run once, for
 * any save without the towerZones mark, whatever its version: two branches used the same version number for different
 * things, and this must happen whichever of them wrote the save. Running it twice changes nothing.
 */
function moveToTowerZones(d: SaveData): void {
  const segs = new Map(d.net.segs.map((s) => [s.id, s]));
  for (const b of d.buildings) {
    const s = b.access ? segs.get(b.access.seg) : undefined, side = b.access?.side === 1 ? 'r' : 'l';
    if (!s?.zones || !b.blocks || b.handPlaced) continue;
    const to = towerZoneFor(s.zones[side] as ZoneId | undefined, b);
    if (to) s.zones[side] = to;
  }
  d.towerZones = 1;
}

export function migrate(d: SaveData): SaveData {
  if (!Number.isInteger(d.version) || d.version < 1) throw new Error('This is not a One More Lane save file.');
  if (d.version > SAVE_VERSION) throw new Error(`This save is from a newer version of the game (save format ${d.version}; this build reads up to ${SAVE_VERSION}).`);
  while (d.version < SAVE_VERSION) { MIGRATIONS[d.version](d); d.version++; }
  if (!d.towerZones) moveToTowerZones(d);
  // (ports, yards and airports built before they kept more trucks get them: on every load, as it changes nothing twice)
  for (const b of d.buildings) terminalDocks(b);
  return d;
}

export interface SaveData {
  version: number;
  /** The map the world is on (maps.ts). */
  map: MapId;
  /** That map: where it is on Earth, its scale, its size. A world stays as its save says, even if MAPS moves on. */
  mapRecord: MapRecord;
  mode: string;
  clock: number;
  savedAt: number;
  net: NetSnapshot;
  buildings: Building[];
  routes: BusRoute[];
  world: ReturnType<World['saveState']>;
  economy: ReturnType<World['economy']['save']>;
  career: ReturnType<Career['save']> | null;
  growth: ReturnType<World['growth']['save']>;
  /** Each transit line's rides a day so far (see TrafficSim.lineDays); absent from older saves. */
  lineDays?: number[];
  /** Set once skyscrapers standing on high-density land have been moved to tower zones (see moveToTowerZones). */
  towerZones?: 1;
  /** What the player called it (a save the game made by itself has none). */
  name?: string;
}

export function toSave(w: World, mode: string, clock: number, lineDays?: number[]): SaveData {
  return {
    version: SAVE_VERSION, towerZones: 1, map: mapId(), mapRecord: currentMap(), mode, clock, savedAt: Date.now(),
    net: w.net.snapshot(),
    buildings: [...w.buildings.values()],
    routes: w.routes,
    world: w.saveState(),
    economy: w.economy.save(),
    career: w.career?.save() ?? null,
    growth: w.growth.save(),
    ...(lineDays ? { lineDays } : {}),
  };
}

/** The map a save (brought up to date) is on: its own record, or an error if this build could not play it. */
function mapOfSave(d: Partial<SaveData>): MapRecord {
  if (isMapRecord(d.mapRecord) && d.mapRecord.id === d.map) return d.mapRecord;
  if (isMapId(d.map)) return MAPS[d.map];
  throw new Error(`This save is on a map this build does not know (${String(d.map)}).`);
}

/** Load a save into a fresh world. */
export function fromSave(d: SaveData, w: World): void {
  migrate(d);
  setMap(mapOfSave(d)); // (before anything else: the world's grids and its terraforming are the map's)
  w.net = RoadNetwork.fromSnapshot(d.net);
  w.buildings = new Map(d.buildings.map((b) => [b.id, b]));
  setNextBuildingId(d.buildings.reduce((m, b) => Math.max(m, b.id), 0) + 1); // (not a spread: a big city has more ids than a call takes arguments)
  w.routes = d.routes;
  w.loadState(d.world);
  w.economy.load(d.economy);
  w.growth.load(d.growth);
  if (d.career) { w.career = new Career(d.career.start); w.career.load(d.career); }
  const hollow = dropHollowBuildings(w);
  if (hollow.length) console.warn(`Dropped ${hollow.length} building(s) with no walls: ${hollow.join(', ')}`);
}

/**
 * Take out buildings with nothing of them left to draw (no blocks at all: every kind lays out some), as a wedge lot too tight for
 * them left a hand-placed police station at Easthollow (23 November), which froze the map. Taken out as though they had never been
 * built (not bulldozed: nobody grieves for them). Returns what was dropped, named for the log.
 */
export function dropHollowBuildings(w: Pick<World, 'buildings'>): string[] {
  const out: string[] = [];
  for (const b of [...w.buildings.values()]) if (!b.blocks?.length) { w.buildings.delete(b.id); out.push(`${b.kind} ${b.id} at ${Math.round(b.ox)}, ${Math.round(b.oy)}`); }
  return out;
}

// ------------------------------------------------------------------ what a save is called

/** What each mode is called on the menus. */
export const MODE_NAMES: Record<string, string> = { sandbox: 'Sprawlville', model: 'Model City', moses: 'Master Builder', blank: 'Blank map', region: 'The Region', nyc: 'New York', tutorial: 'Tutorial town' };

/** The slots the game fills by itself, and what they are called. Every other slot is one the player named. */
export const AUTO_SLOTS: Record<string, string> = { resume: 'Last played', autosave: 'Autosave', manual: 'Saved game', import: 'Imported city' };

/** A save without its world: enough to list it. */
export interface SaveInfo { slot: string; name: string; savedAt: number; mode: string; map: MapId; clock: number }

/** "Sprawlville", or "Blank map · New York" for a mode played on a map other than its own. */
export function worldName(mode: string, map: MapId): string {
  const name = MODE_NAMES[mode] ?? mode;
  return map === 'nyc' && mode !== 'nyc' ? `${name} · New York` : name;
}

export function infoOf(slot: string, d: SaveData): SaveInfo {
  // (saves from before maps, version 8 and older, were all on the region)
  return { slot, name: d.name || AUTO_SLOTS[slot] || slot, savedAt: d.savedAt, mode: d.mode, map: typeof d.map === 'string' ? d.map : 'region', clock: d.clock };
}

/** A fresh slot for a city the player saves under a name of their own. */
export const newSlot = (): string => `city-${Date.now().toString(36)}`;

/**
 * A save file read back (an export, or anything else someone picks): checked and brought up to date, or an
 * error that says what is wrong with it, so a bad file never gets as far as the loading screen.
 */
export function parseSave(text: string): SaveData {
  let o: unknown;
  try { o = JSON.parse(text); } catch { throw new Error('This file is not a One More Lane save (it is not JSON).'); }
  const d = o as Partial<SaveData> | null;
  if (!d || typeof d !== 'object' || typeof d.version !== 'number' || typeof d.mode !== 'string' || !d.net || !Array.isArray(d.buildings) || !d.world || !d.economy || !d.growth) throw new Error('This file is not a One More Lane save.');
  migrate(d as SaveData);
  mapOfSave(d);
  return d as SaveData;
}

// ------------------------------------------------------------------ browser storage (IndexedDB)

/** Saves in one store; in the other, what each is called and when it was saved, so listing them never reads a whole city. */
const DB = 'one-more-lane', STORE = 'saves', META = 'meta';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 2);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META); // (version 2: saves made before are described the first time they are listed)
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/** Run one transaction over both stores and wait for it to finish. */
async function inTx<T>(mode: IDBTransactionMode, work: (saves: IDBObjectStore, meta: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction([STORE, META], mode);
      const r = work(tx.objectStore(STORE), tx.objectStore(META));
      tx.oncomplete = () => resolve(r ? r.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('The browser would not store the save (is it out of space?).'));
    });
  } finally { db.close(); }
}

export async function putSave(slot: string, d: SaveData): Promise<void> {
  await inTx('readwrite', (saves, meta) => { saves.put(d, slot); meta.put(infoOf(slot, d), slot); });
}

export async function getSave(slot: string): Promise<SaveData | null> {
  return ((await inTx('readonly', (saves) => saves.get(slot))) as SaveData | undefined) ?? null;
}

export async function deleteSave(slot: string): Promise<void> {
  await inTx('readwrite', (saves, meta) => { saves.delete(slot); meta.delete(slot); });
}

/** Every save in this browser, the latest first. */
export async function listSaves(): Promise<SaveInfo[]> {
  const infos = ((await inTx('readonly', (_s, meta) => meta.getAll())) ?? []) as SaveInfo[];
  const keys = ((await inTx('readonly', (saves) => saves.getAllKeys())) ?? []).map(String);
  const known = new Set(infos.map((i) => i.slot));
  for (const slot of keys) {
    if (known.has(slot)) continue;
    // (saved before the list was kept: read it once and describe it)
    const d = await getSave(slot).catch(() => null);
    if (!d) continue;
    const info = infoOf(slot, d);
    infos.push(info);
    await inTx('readwrite', (_s, meta) => { meta.put(info, slot); }).catch(() => {});
  }
  const live = new Set(keys);
  return infos.filter((i) => live.has(i.slot)).sort((a, b) => b.savedAt - a.savedAt);
}
