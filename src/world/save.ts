import { RoadNetwork, type NetSnapshot } from '../net/network';
import { landfillDocks, reattach, setNextBuildingId, type Building } from './buildings';
import { mergeOverlaps } from './overlaps';
import { attachRamps } from '../net/auxLanes';
import { Career } from './career';
import type { World, BusRoute } from './world';
import { isMapId, mapId, setMap, type MapId } from './maps';

/**
 * Save games: the whole world as versioned JSON. Drivers are not saved; they
 * wake up at home and pick up their schedules at the saved time of day.
 */
export const SAVE_VERSION = 9;
/**
 * How to bring an older save up to date, one version at a time: MIGRATIONS[n]
 * turns a version-n save into version n + 1. When the format changes, raise
 * SAVE_VERSION and add the step here, so old cities (and the shared region's
 * file on the server) still load.
 */
const MIGRATIONS: Record<number, (d: SaveData) => void> = {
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

export function migrate(d: SaveData): SaveData {
  if (!Number.isInteger(d.version) || d.version < 1) throw new Error('This is not a One More Lane save file.');
  if (d.version > SAVE_VERSION) throw new Error(`This save is from a newer version of the game (save format ${d.version}; this build reads up to ${SAVE_VERSION}).`);
  while (d.version < SAVE_VERSION) { MIGRATIONS[d.version](d); d.version++; }
  return d;
}

export interface SaveData {
  version: number;
  /** The map the world is on (maps.ts). */
  map: MapId;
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
}

export function toSave(w: World, mode: string, clock: number): SaveData {
  return {
    version: SAVE_VERSION, map: mapId(), mode, clock, savedAt: Date.now(),
    net: w.net.snapshot(),
    buildings: [...w.buildings.values()],
    routes: w.routes,
    world: w.saveState(),
    economy: w.economy.save(),
    career: w.career?.save() ?? null,
    growth: w.growth.save(),
  };
}

/** Load a save into a fresh world. */
export function fromSave(d: SaveData, w: World): void {
  migrate(d);
  if (!isMapId(d.map)) throw new Error(`This save is on a map this build does not know (${String(d.map)}).`);
  setMap(d.map); // (before anything else: the world's grids and its terraforming are the map's)
  w.net = RoadNetwork.fromSnapshot(d.net);
  w.buildings = new Map(d.buildings.map((b) => [b.id, b]));
  setNextBuildingId(Math.max(0, ...d.buildings.map((b) => b.id)) + 1);
  w.routes = d.routes;
  w.loadState(d.world);
  w.economy.load(d.economy);
  w.growth.load(d.growth);
  if (d.career) { w.career = new Career(d.career.start); w.career.load(d.career); }
}

// ------------------------------------------------------------------ browser storage (IndexedDB)

const DB = 'one-more-lane', STORE = 'saves';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export async function putSave(slot: string, d: SaveData): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(d, slot);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function getSave(slot: string): Promise<SaveData | null> {
  const db = await open();
  const d = await new Promise<SaveData | null>((resolve, reject) => {
    const r = db.transaction(STORE).objectStore(STORE).get(slot);
    r.onsuccess = () => resolve((r.result as SaveData) ?? null);
    r.onerror = () => reject(r.error);
  });
  db.close();
  return d;
}

/** Saved slots with when they were saved. */
export async function listSaves(): Promise<{ slot: string; savedAt: number; mode: string; clock: number }[]> {
  const out: { slot: string; savedAt: number; mode: string; clock: number }[] = [];
  for (const slot of ['autosave', 'manual']) {
    const d = await getSave(slot).catch(() => null);
    if (d) out.push({ slot, savedAt: d.savedAt, mode: d.mode, clock: d.clock });
  }
  return out;
}
