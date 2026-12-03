import type { Districts } from '../world/districts';
import type { PackedLot } from '../world/savePack';
import type { HillStamp } from '../world/hills';
import type { FoliageStamp } from '../world/foliage';
import type { NetSnapshot } from '../net/network';
import { N_FLEETS } from '../sim/fleets';
import type { SimStats } from '../sim/traffic';
import type { Building } from '../world/buildings';
import type { Mood } from '../world/economy';
import type { PlantUtility, RegionBooks, RegionSummary } from '../world/living';
import type { GoalsView } from '../world/goals';
import type { Deal } from '../world/growth';
import type { MapTown, PlaceScopes } from '../world/placeBook';
import type { MetroRegion } from '../world/metroLock';
import type { Plots } from '../world/plots';
import type { Mode } from '../world/trams';
import type { Flow } from '../world/treasury';
import type { Stamp } from '../world/water';
import type { BusRoute } from '../world/world';
import type { BridgeStyle } from '../net/bridges';
import type { Command } from './commands';
import type { MapId, MapRecord } from '../world/maps';
import type { OutlinesData } from '../world/outlines';
import type { Junctions, NetDelta } from './interest';
import type { PlayerStat } from './playerStats';
import type { PhotoCamera, PhotoMeta } from './photos';
import type { Pin } from '../world/settlements';
import type { Board } from '../world/leaderboard';

/** Messages between a player's browser and the server (JSON, except car positions, which are binary). */
export type ToServer =
  /** First message: the session token from signing in (POST /api/signin or /api/signup). */
  | { type: 'hello'; token: string; /** A random id this browser keeps (bans cover the device as well as the account). */ device?: string; /** It takes a world's buildings packed (`lots`): a browser from before this doesn't say so, and gets them whole. */ packed?: boolean }
  | { type: 'cmd'; cmd: Command }
  /** Take back my last edit (see Result.undo in commands.ts). */
  | { type: 'undo' }
  /**
   * The patch of ground this player is looking at: only vehicles there are sent.
   * A tab in the background sends a view with no numbers in it, and is sent next to nothing until it is looked at again.
   */
  | { type: 'view'; x0: number; x1: number; y0: number; y1: number }
  /** The road network did not come out as the server's after its changes were applied (netCheck): send it whole. */
  | { type: 'resync' }
  /** The shared world: report what is at a spot to City Hall (the Report button on a place card). */
  | { type: 'report'; x: number; y: number; note: string; /** a photo (photos.ts) being reported */ photo?: string }
  /** The shared world: post a photo (photos.ts): the picture as base64 JPEG, its size, where the camera was, a caption. */
  | { type: 'photo'; jpg: string; w: number; h: number; cam: PhotoCamera; caption?: string }
  /** Take down one of my photos. */
  | { type: 'photoDelete'; id: string }
  /** The shared world: who made what is at a spot, and when (a place card); `line`: that line's card, wherever it is. */
  | { type: 'place'; x: number; y: number; line?: number }
  /** The shared world: players whose names hold this text, and where they built (search). */
  | { type: 'find'; q: string }
  /** The shared world: what the middle of the map is (the search bar, while not searching). */
  | { type: 'where'; x: number; y: number }
  /** The shared world: every player's figures (the side menu's Player stats, asked for every few seconds while it is open). */
  | { type: 'stats' }
  // ---- on the world line (see server/front.ts): what isn't one cell's
  /** What these cells are (see Cell below): an untouched one is surveyed on being asked about. */
  | { type: 'cells'; ids: string[]; /** Where the camera is heading, nearest first: surveyed ahead of it, if there is time, and nothing said about them yet. */ ahead?: string[] }
  /**
   * An edit in the browser's window coordinates: (wx, wy) is the window's middle on the plane. The front cuts it up by cell.
   * `id`: the cell a command naming something by number (a line, a bridge) is about, and in that cell's own numbering.
   */
  | { type: 'edit'; wx: number; wy: number; /** its scale: a window keeps its own across rows (world/plane.ts) */ wk?: number; cmd: Command; cell?: string }
  /** Take back my last edit, every piece of it. */
  | { type: 'editUndo' }
  /** Name this place (world/settlements.ts). */
  | { type: 'pinAdd'; lat: number; lon: number; name: string }
  /** My pin: another name, or gone. */
  | { type: 'pinEdit'; id: string; name?: string; remove?: boolean }
  /** What are this place's figures? (Its card: answered with `placeInfo`.) */
  | { type: 'placeAsk'; id: string }
  /** The towns round here, for the Places map view: answered with `placesMap`. */
  | { type: 'placesAsk'; lat: number; lon: number }
  /** The towns ranked by people and by size (world/leaderboard.ts): answered with `leaderboard`. */
  | { type: 'leaderboardAsk' }
  /** Merging two towns: `id` is the smaller. Offer (`into`: the bigger, mine), or answer, take back or undo. */
  | { type: 'pinMerge'; act: 'offer' | 'accept' | 'decline' | 'withdraw' | 'undo'; id: string; into?: string }
  /**
   * My friend group (server/groups.ts): start one (`name`), join one by its invite code, leave, remove a member (`id`: the group's
   * owner only), or a new invite code (the owner only). `ask`: what is my group? Answered with `group`, and a `result`.
   */
  | { type: 'group'; act: GroupAct; name?: string; code?: string; id?: string };

/** What can be done about a friend group (the 'group' message). */
export type GroupAct = 'ask' | 'create' | 'join' | 'leave' | 'kick' | 'code';

/** A player's friend group as they see it: everyone in it may change what the others made (online/shared.ts ownWork). */
export interface GroupInfo {
  id: string; name: string;
  /** The invite code: whoever has it may join. Any member may pass it on. */
  code: string;
  /** Who started it, or was handed it: they may remove members and make a new code. */
  owner: string;
  /** Longest in it first. */
  members: { id: string; name: string; online: boolean; guest: boolean }[];
  /** The most a group holds. */
  max: number;
}

/**
 * A cell of the plane as the server knows it: nothing yet, its water being made, its water made but nobody has built in it,
 * or built (a world of its own: `shard` is the socket to ask for). Its water comes with it, for a browser to draw before there is a world.
 */
export type CellState = 'untouched' | 'surveying' | 'surveyed' | 'built' | 'failed';
export interface CellInfo { type: 'cell'; id: string; state: CellState; shard?: string; water?: { name: string; map: Pick<MapRecord, 'half' | 'origin' | 'scale' | 'cell'>; outlines: OutlinesData; sea: boolean; /** Only to go on with: the survey hasn't come in (server/cells.ts). */ coarse?: boolean }; why?: string }

export type FromServer =
  /**
   * `mapRecord`: the map the world is on, whole (world/maps.ts), which is all the browser goes by. `map`: its id alone, for
   * a tab still open from an older build, which knows no records. A server from before maps sends neither (the region).
   */
  | { type: 'welcome'; you: string; name: string; players: PlayerInfo[]; map?: MapId; mapRecord?: MapRecord;
      /** 'shared': the shared world's rules (online/shared.ts): no plots, no money, an energy bar. */ rules?: 'shared'; guest?: boolean;
      /** One of the players who build in anyone's metro (ADMIN_PLAYERS): the browser's metro check lets them, as the server's does. */ metroAdmin?: boolean }
  /**
   * A generated map's water, before the welcome: a record naming water this build has no name for can't be played
   * until the browser has it (world/maps.ts). Not sent for the maps every build carries.
   */
  | { type: 'outlines'; water: string; map: Pick<MapRecord, 'half' | 'origin' | 'scale' | 'cell'>; outlines: OutlinesData;
      /** Is any of it the sea (whose shores are beaches)? Without this, every riverbank and lake shore would be a beach. */ sea: boolean }
  /** The city asked for (?shard=) isn't on this server. */
  | { type: 'nocity' }
  /** Who is a guest (for previewing what a signed-in player may clear): `all` on joining, then those who came (`add`) or made an account (`remove`). */
  | { type: 'guests'; all?: string[]; add?: string[]; remove?: string[] }
  /** Banned from the shared world by City Hall. */
  | { type: 'banned'; why: string }
  /** The energy bar: points now, the most it holds, and milliseconds until the next point (sent when it changes). */
  | { type: 'energy'; now: number; max: number; next: number; /** energy is off: nothing costs any (the bar is hidden) */ unlimited?: boolean }
  /** What is at a spot, for a place card. */
  | { type: 'place'; x: number; y: number; info: PlaceInfo }
  /** Players whose names hold `q` (the search bar), each with where they built. */
  | { type: 'found'; q: string; players: FoundPlayer[] }
  /** What is at (x, y), for the search bar: the area's name, and who built most of it ('' for the map's own). */
  | { type: 'where'; x: number; y: number; label: string; by: string }
  /** The Photos layer's pins (photos.ts): all of them on joining, then the ones posted (`add`) and taken down (`remove`). */
  | { type: 'photos'; all?: PhotoMeta[]; add?: PhotoMeta[]; remove?: string[] }
  /** What each player has made (playerStats.ts), and which of them is this player. */
  | { type: 'stats'; you: string; rows: PlayerStat[] }
  /**
   * Who is building now (the last ten minutes): how many players, how many of them near this player's view, and
   * the busiest spot with its busiest builder (sent when it changes).
   */
  | { type: 'activity'; builders: number; near: number; hot?: { x: number; y: number; n: number; name: string } }
  /** The token wasn't accepted: sign in again. */
  | { type: 'denied' }
  /**
   * The world as this player needs it. Buildings: those in the chunks round where they are looking (see
   * interest.ts), as changes since the last message (`full` = start from nothing); `remove` includes those
   * now too far away to keep. Roads: whole (`net`), or as the changes since the last network this client was
   * sent (`netDelta`, in order); `netCheck` lets the browser make sure it ended up with the server's network.
   */
  | { type: 'world'; full: boolean; netVersion: number; add: Building[]; remove: number[]; routes: BusRoute[];
      /** The buildings packed (src/world/savePack.ts), to a browser that said it takes them: `add` is empty, and the browser unpacks these into it as they arrive (client.ts). */
      lots?: PackedLot[]; palette?: string[];
      /**
       * The highest building id in the world as this was sent, and which of `remove` were knocked down (the rest only
       * left this player's view): buildings that only came into view or left it go up or down without scaffolding or dust.
       */
      top?: number; razed?: number[];
      /** From the plane (online/planeConnection.ts): which of these only came into view or left it, and that none of this is news: no scaffolding or dust. */
      arrived?: number[]; left?: number[]; quiet?: boolean; /** All of it is as it was, at other numbers: the window has only moved on. */ shifted?: boolean;
      netDelta?: NetDelta[]; netCheck?: number; /** (see junctionCheck) */ junctionCheck?: number;
      /** From the plane: the ids in `netDelta` say which cell's part of the order they belong in. */ slotted?: boolean;
      /** Districts and their policies (small: sent whole every time). */
      districts?: ReturnType<Districts['save']>;
      /** The roads (with their zoning and junctions): sent whole only to a client without them, or out of step: otherwise as `netDelta`. */
      net?: NetSnapshot; junctions?: Junctions;
      /** Who holds which plot: only when that has changed. */
      plots?: ReturnType<Plots['save']> }
  | { type: 'result'; ok: boolean; text: string }
  | { type: 'news'; text: string; /** From City Hall's Announce: shown even where city news is muted (the shared world). */ hall?: boolean }
  | { type: 'players'; players: PlayerInfo[] }
  | { type: 'tick'; stats: SimStats; approval: number; mood: Mood; demand: { r: number; c: number; o: number; i: number }; /** How tall downtown builds (see setTowerScale): the Build menu's previews are drawn at it. */ towerScale?: number; influence: number; lights: number[]; money: Money; /** (only when they have changed) */ books?: RegionBooks }
  /** The corporate offers open to this player (sent when they change). */
  | { type: 'deals'; deals: Deal[] }
  /** This player's town: its tier, what the next one needs, and the residents' request (hourly, and when it changes). */
  | { type: 'goals'; goals: GoalsView }
  /** Terraforming: discs just filled or dug (`add`), or the whole list (`all`, on arrival and after an undo). */
  | { type: 'terrain'; add?: Stamp[]; all?: Stamp[] }
  /** All the hills (on joining, or after an undo), or the ones a brush has just added. */
  | { type: 'hills'; all?: HillStamp[]; add?: HillStamp[] }
  /** Planted and cleared foliage: the whole list (on arrival, and whenever it changes). */
  | { type: 'foliage'; all?: FoliageStamp[]; add?: FoliageStamp[] }
  /**
   * Every few seconds: how each road direction is flowing, in the order the lane graph lists them
   * (each segment forwards, then backwards if it is two-way). Speed as a share of the limit, 0-255;
   * cars on it now, in tenths. `netVersion` says which road network the list belongs to.
   */
  | { type: 'edges'; netVersion: number; speed: number[]; cars: number[];
      /** When given, the lists above are for these road directions only (the ones near this player), out of `count`; the rest are flowing freely as far as this player knows. */
      idx?: number[]; count?: number;
      /** Whose traffic: the towns (player ids; a road's `who` is an index into this plus one, 0 = downtown and nobody's), which town most of each road's cars live in (255 = no cars), and how many cars each has on the road now. */
      towns: string[]; who: number[]; load: number[] }
  /** Every few seconds: the buildings where cars have lately been finding no space (the Parking view), as [id, cars an hour in tenths] pairs. */
  | { type: 'parking'; miss: number[] }
  /** With the edges: cars parked at the buildings in view that have spaces, as [id, used] pairs (the building inspector). */
  | { type: 'parked'; parked: number[] }
  /** With the edges: rides on every bus, tram and subway line, as [route id, rides on the last whole day (-1: none yet), rides today] triples. */
  | { type: 'rides'; rides: number[];
      /** And for the same lines in the same order, [rides the whole day before the last (-1: none), people on board now, waiting at its stops now] triples (absent from an older server). */
      more?: number[];
      /** And people on board each line in its busiest hour, same order (absent from an older server: see TrafficSim.lineBusiest). */
      busy?: number[] }
  /** Once a game hour: every home's income band and desirability, as [id, band, desirability] triples. */
  | { type: 'homes'; homes: number[] }
  | ({ type: 'region' } & RegionSummary)
  /** On the world line: the named places. All of them on joining, then those new or changed (`add`) and those gone (`remove`). */
  | { type: 'pins'; all?: Pin[]; add?: Pin[]; remove?: string[] }
  /** On the world line: this player has just built where nothing near has a name. */
  | { type: 'pinAsk'; lat: number; lon: number }
  /** On the world line: a place's card. */
  | PlaceInfoMessage
  /** On the world line: the towns round where was asked about. */
  | { type: 'placesMap'; towns: MapTown[] }
  /** The metros only their owners build in (world/metroLock.ts), near the cells a browser is looking at: all of them, each time. */
  | { type: 'metros'; regions: MetroRegion[] }
  /** On the world line: the leaderboard, for this player. */
  | ({ type: 'leaderboard' } & Board)
  /** The player's friend group, or null if they are in none: on joining, and whenever it changes. */
  | { type: 'group'; group: GroupInfo | null }
  /** On the world line: what a cell is, when asked and whenever that changes. */
  | CellInfo;

/** A named place's stats card (world/placeBook.ts). */
export interface PlaceInfoMessage {
  type: 'placeInfo';
  id: string; name: string; by: string; mine: boolean;
  /** When it was named (ms since 1970). */
  made: number | null;
  /** Its place among all the towns by people, and how many there are. A neighbourhood has none. */
  rank: number | null; ranked: number;
  /** People it has: a town's, or round it if it is too small to be one yet. */
  people: number;
  scopes: PlaceScopes | null;
  /** Neighbourhood of this town. */
  of?: { id: string; name: string };
  hoods: { id: string; name: string; people: number }[];
  /** A bigger town's offer, for this place's owner to answer. */
  offer?: { id: string; name: string; by: string };
  /** Smaller towns this place's owner could offer to take in. */
  offerTo: { id: string; name: string }[];
  /** Offers this place has made that are waiting. */
  waiting: { id: string; name: string }[];
  /** Can this player undo its merge? */
  canUndo: boolean;
}

/** A place card: what stands at a spot in the shared world, who made it and when (ms since 1970), and the last edits near it. */
export interface PlaceInfo {
  what: string; kind: 'building' | 'road' | 'line' | 'ground';
  by?: string; made?: number;
  /** Theirs to change: their own, or a friend's in their group (`friend`: then `by` is that friend). */
  mine?: boolean; friend?: boolean;
  /** May this player bulldoze it? Their own, or (signed in) a guest's. */
  bulldoze?: boolean;
  /** A road of theirs (or a guest's) that the Move tool takes. */
  move?: boolean;
  /** It was made by a guest. */
  guest?: boolean;
  /** A building its owner has named (`what` is that name): what it would be called otherwise. */
  usual?: string;
  /** The road's name or type, its lanes, and how busy it is (cars on it now). */
  detail?: string;
  history: { name: string; t: string; at: number }[];
  /** A transit line (a stop or a vehicle of it was tapped): its card's numbers, and whether this player may change it. */
  line?: LineInfo;
  /** A bridge (a piece of it was tapped): that piece, to rebuild the crossing from, and its style. */
  bridge?: { seg: number; style: BridgeStyle };
  /** A home: its households' desirability out of 100, and (once it has been scored) each part of it, in living.ts DESIRE_KEYS order. */
  happy?: { score: number; why: number[] | null; wealthy?: WealthyInfo };
  /** A power plant, waterworks, landfill and the like: what it makes, and supply against demand for the town it serves and the region. */
  plant?: PlantUtility[];
}

/** A home's income band (0 low, 1 middle, 2 high) and which of living.ts WEALTHY_NEEDS it has well in reach. */
export interface WealthyInfo { band: 0 | 1 | 2; needs: { label: string; ok: boolean }[] }

/** A line's place card: what it is, how many stops and vehicles, and (`edit`) whether this player may change it, or why not. */
/** A transit line's card. `shuttle`: a subway line set to Line (two ends, trains back and forth) rather than Loop. */
export interface LineInfo { id: number; name: string; color: string; mode: Mode; stops: number; vehicles: number; max: number; edit: boolean; shuttle?: boolean; why?: string }

/**
 * A player found by name: how much they made, and where, as the squares of the map (FOUND_CELL metres a side,
 * by their south-west corner) that hold their work, busiest first.
 */
export interface FoundPlayer { id: string; name: string; online: boolean; roads: number; buildings: number; last: number; cells: { x: number; y: number; n: number }[] }
export const FOUND_CELL = 200;

/** A player's treasury: what is in it, and what comes in and goes out in a real hour. */
export interface Money { cash: number; hour: Flow }

export interface PlayerInfo { id: string; name: string; online: boolean; plots: number; tier: string }

/**
 * Vehicles, binary, ten times a second. Bytes out are what a server costs to
 * run, so the message says as little as it can:
 *
 * - **moving** vehicles in the player's view are listed in full every time;
 * - a vehicle that is **standing** (parked, or stopped at a light) is sent
 *   once, when it comes to rest or comes into view, and the browser keeps it
 *   until it is listed as moving again or named in **gone**;
 * - moving vehicles further out from the middle of the view are **far**: listed
 *   every second tick, and the browser holds them between (see vehicleStream.ts);
 * - each vehicle is ten bytes: its id and heading in four, and its position
 *   in six, as whole steps from the middle of the view.
 *
 * Layout (little-endian): flags u8 (1 = forget every vehicle first), pad u8,
 * gone count u16, origin x i32, origin z i32, moving counts u16 for each fleet
 * (see sim/fleets.ts), standing counts likewise; then the moving records, the
 * standing records, and the gone ids (u32 each). If there are any far vehicles,
 * then after all that their counts and their records.
 */
export const VEHICLE_FLOATS = 5;
const HEADER = 12 + N_FLEETS * 4, RECORD = 10, XZ = 8, H = 20;
/** One vehicle as the simulation knows it: id, x, height, z, heading (radians). */
export type VehicleList = number[] | Float32Array;
export interface VehicleMessage { reset: boolean; moving: Float32Array[]; standing: Float32Array[]; gone: Uint32Array; far: Float32Array[] }

/**
 * Pack a vehicle message. `moving`, `standing` and `far` are a list for each fleet
 * of five numbers per vehicle; `origin` is the middle of the view.
 */
export function packVehicles(reset: boolean, origin: { x: number; z: number }, moving: VehicleList[], standing: VehicleList[], gone: number[], far: VehicleList[] = []): ArrayBuffer {
  const pad = (l: VehicleList[]) => Array.from({ length: N_FLEETS }, (_, k) => l[k] ?? []);
  moving = pad(moving); standing = pad(standing); far = pad(far);
  const count = (ls: VehicleList[]) => ls.reduce((m, l) => m + l.length / VEHICLE_FLOATS, 0);
  const n = count(moving) + count(standing), nFar = count(far);
  const buf = new ArrayBuffer(HEADER + n * RECORD + gone.length * 4 + (nFar ? N_FLEETS * 2 + nFar * RECORD : 0)), d = new DataView(buf);
  const ox = Math.round(origin.x), oz = Math.round(origin.z);
  d.setUint8(0, reset ? 1 : 0);
  d.setUint16(2, gone.length, true);
  d.setInt32(4, ox, true);
  d.setInt32(8, oz, true);
  let o = HEADER;
  const records = (l: VehicleList) => {
    for (let i = 0; i < l.length; i += VEHICLE_FLOATS) {
      const turn = ((l[i + 4] / (Math.PI * 2)) % 1 + 1) % 1;
      d.setUint32(o, ((l[i] << 8) | (Math.round(turn * 256) & 255)) >>> 0, true);
      d.setInt16(o + 4, Math.max(-32768, Math.min(32767, Math.round((l[i + 1] - ox) * XZ))), true);
      d.setInt16(o + 6, Math.max(-32768, Math.min(32767, Math.round((l[i + 3] - oz) * XZ))), true);
      d.setInt16(o + 8, Math.max(-32768, Math.min(32767, Math.round(l[i + 2] * H))), true);
      o += RECORD;
    }
  };
  [...moving, ...standing].forEach((l, k) => {
    d.setUint16(12 + k * 2, l.length / VEHICLE_FLOATS, true);
    records(l);
  });
  for (const id of gone) { d.setUint32(o, id, true); o += 4; }
  if (nFar) {
    const counts = o;
    o += N_FLEETS * 2;
    far.forEach((l, k) => {
      d.setUint16(counts + k * 2, l.length / VEHICLE_FLOATS, true);
      records(l);
    });
  }
  return buf;
}

export function unpackVehicles(buf: ArrayBuffer): VehicleMessage {
  const d = new DataView(buf), ox = d.getInt32(4, true), oz = d.getInt32(8, true);
  let o = HEADER;
  const records = (n: number) => {
    const l = new Float32Array(n * VEHICLE_FLOATS);
    for (let i = 0; i < n; i++, o += RECORD) {
      const a = d.getUint32(o, true);
      l[i * 5] = a >>> 8;
      l[i * 5 + 1] = ox + d.getInt16(o + 4, true) / XZ;
      l[i * 5 + 2] = d.getInt16(o + 8, true) / H;
      l[i * 5 + 3] = oz + d.getInt16(o + 6, true) / XZ;
      l[i * 5 + 4] = ((a & 255) / 256) * Math.PI * 2;
    }
    return l;
  };
  const lists: Float32Array[] = [];
  for (let k = 0; k < N_FLEETS * 2; k++) lists.push(records(d.getUint16(12 + k * 2, true)));
  const gone = new Uint32Array(d.getUint16(2, true));
  for (let i = 0; i < gone.length; i++, o += 4) gone[i] = d.getUint32(o, true);
  const far: Float32Array[] = [];
  if (o < buf.byteLength) {
    const counts = o;
    o += N_FLEETS * 2;
    for (let k = 0; k < N_FLEETS; k++) far.push(records(d.getUint16(counts + k * 2, true)));
  } else for (let k = 0; k < N_FLEETS; k++) far.push(new Float32Array(0));
  return { reset: d.getUint8(0) === 1, moving: lists.slice(0, N_FLEETS), standing: lists.slice(N_FLEETS), gone, far };
}
