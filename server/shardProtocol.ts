import type { FromServer } from '../src/online/protocol';
import type { MapRecord } from '../src/world/maps';
import type { MetroRegion } from '../src/world/metroLock';
import type { ShardEntry } from './registry';
import type { Player, ToHost } from './worldHost';

/** What a shard's thread is started with. */
export interface WorkerStart { entry: ShardEntry; dataDir: string; people: People; /** energy is off (the bar is hidden): no word of energy coming back */ energyOff?: boolean }

/** Who has signed up and who is banned, for a world that needs to know (who may bulldoze what, who is listed). Anyone else is a guest (people.ts). */
export interface People { signedIn: string[]; banned: string[]; /** What those signed in are called now. */ names?: [id: string, name: string][]; /** Guests who have joined an account: guest id -> account id (their work is the account's: see mergeOwner.ts). */ merged?: [string, string][]; /** The friend groups, each its members (server/groups.ts): a groupmate's work is as good as one's own. */ groups?: string[][] }

/** What the front asks of a world and gets an answer to (see shardWorker.ts). */
export type Call = 'state' | 'moderation' | 'act' | 'saveFile' | 'debug' | 'health' | 'prepare' | 'commit' | 'abort' | 'undoEdit' | 'reconcile' | 'census' | 'places' | 'heap' | 'merge' | 'region' | 'work';

/** From the front to a shard's thread. A `conn` is the front's number for a player's socket. */
export type ToWorker =
  | { t: 'connect'; conn: number; who: Player; then?: FromServer }
  | { t: 'msg'; conn: number; m: ToHost }
  | { t: 'gone'; conn: number }
  /** This player's line is backed up (or no longer is): hold their vehicles back. */
  | { t: 'slow'; conn: number; slow: boolean }
  | { t: 'upgraded'; id: string; name: string }
  /** An account has become a guest, or been banned, or the ban lifted. */
  | { t: 'person'; id: string; guest?: boolean; banned?: boolean }
  | { t: 'call'; call: number; what: Call; arg?: unknown }
  /** The metros near this world, which only their owners build in (world/metroLock.ts): all of them, each time. */
  | { t: 'metros'; regions: MetroRegion[] }
  /** The friend groups (server/groups.ts), each its members: all of them, each time one changes. */
  | { t: 'groups'; groups: string[][] }
  /** The server is stopping: save, and say so. */
  | { t: 'stop' };

/** From a shard's thread to the front. */
export type FromWorker =
  /** The world is up, on this map; these are the players it has ever known. */
  | { t: 'ready'; map: MapRecord; players: string[] }
  /** `text`: data is a text message's UTF-8 bytes (a big one: moved to the front, not copied). */
  | { t: 'send'; conn: number; data: string | ArrayBuffer; text?: boolean }
  | { t: 'close'; conn: number }
  /** Energy taken for a command that failed, or an edit since undone. */
  | { t: 'refund'; id: string; n: number }
  | { t: 'reply'; call: number; ok: boolean; value: unknown }
  | { t: 'saved'; ok: boolean }
  /** It has written how it looks from far off: its picture can be painted (server/painter.ts). */
  | { t: 'overview' }
  /** A tick took over a second: its log line, for the front to keep the last few of (written out if the server goes down). */
  | { t: 'slowTick'; line: string };
