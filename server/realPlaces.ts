/**
 * Real places to search for: the gazetteer scripts/build-places.mts makes from Overture Maps' divisions (server/realPlaces.tsv.gz:
 * countries, regions, towns and cities, big neighbourhoods), searched by world/placeSearch.ts. GET /api/places?q=lond&near=lat,lon
 * answers the best few, the nearer a little ahead of the farther.
 *
 * It is kept in a thread of its own (realPlacesWorker.ts), started the first time someone searches and stopped after a while with
 * nobody searching: it takes a second to read and 40 MB of heap for 120,000 places (in columns rather than an object a place), which
 * the front's own small heap needn't carry, and a search there (up to 50 ms) never holds up the front.
 */
import fs from 'node:fs';
import { Worker } from 'node:worker_threads';
import zlib from 'node:zlib';
import { greatCircle, type LatLon } from '../src/world/geo';
import { createSearchIndex, type SearchIndex } from '../src/world/placeSearch';

export type PlaceKind = 'country' | 'region' | 'town' | 'hood';
const KINDS: PlaceKind[] = ['country', 'region', 'town', 'hood'];

/** A real place, as the search bar is sent it. */
export interface RealPlace {
  kind: PlaceKind;
  name: string;
  /** Its name in its own script, or its English one, whichever isn't `name`. */
  other?: string;
  /** Where it is: "Ontario, Canada". */
  context: string;
  lat: number;
  lon: number;
  /** How far out to show it (half height on screen, metres): a country or region whole, as far as the plane goes; a town by its size. */
  reach: number;
}

/**
 * How far out a place picked in search is shown. Its people decide a town's, here: the search never sends a real place's population,
 * as the game has nobody living there unless players build it.
 */
export const reachOf = (kind: PlaceKind, people: number): number =>
  kind === 'country' ? 75000 : kind === 'region' ? 40000 : kind === 'hood' ? 1500 : Math.round(Math.min(20000, Math.max(1200, 600 + 20 * Math.sqrt(people))));

const FILE = new URL('./realPlaces.tsv.gz', import.meta.url);
/** How far a place's rank (about log10 of its people) is lifted for being near the camera, and out to how far (km). */
const NEAR_LIFT = 0.5, NEAR_KM = 500;
/**
 * Rank given for what a place is, over its people: a country is found before a town of its name, and a city before the region
 * named after it (Sao Paulo, New York, Tokyo), and a town before a neighbourhood.
 */
const KIND_LIFT: Record<PlaceKind, number> = { country: 1.5, region: -1, town: 0, hood: -0.5 };
/** People taken for a region that doesn't say. */
const REGION_PEOPLE = 1e6;

/** A gazetteer: its places by number, in columns. */
export class RealPlaces {
  readonly size: number;
  private readonly kind: Uint8Array;
  private readonly names: string[];
  private readonly others = new Map<number, string>();
  /** Each place's context line, by number in `contexts` (they are shared: "California, United States"). */
  private readonly ctx: Uint32Array;
  private readonly contexts: string[] = [];
  private readonly lat: Float32Array;
  private readonly lon: Float32Array;
  private readonly people: Float64Array;
  private readonly rank: Float32Array;
  readonly index: SearchIndex;

  /** From the gazetteer's text: a place a line (kind, name, other name, context, lon, lat, people), # lines left out. */
  constructor(text: string) {
    const lines = text.split('\n').filter((l) => l && !l.startsWith('#'));
    const n = lines.length, ctxIds = new Map<string, number>();
    this.kind = new Uint8Array(n); this.names = new Array(n); this.ctx = new Uint32Array(n);
    this.lat = new Float32Array(n); this.lon = new Float32Array(n); this.people = new Float64Array(n); this.rank = new Float32Array(n);
    let k = 0;
    for (const line of lines) {
      const [kind, name, other, context, lon, lat, people] = line.split('\t');
      const kd = KINDS.indexOf(kind as PlaceKind);
      if (kd < 0 || !name) continue;
      let c = ctxIds.get(context ?? '');
      if (c === undefined) { ctxIds.set(context ?? '', (c = this.contexts.length)); this.contexts.push(context ?? ''); }
      const pop = Number(people) || 0;
      this.kind[k] = kd; this.names[k] = name; this.ctx[k] = c; this.lat[k] = Number(lat); this.lon[k] = Number(lon); this.people[k] = pop;
      this.rank[k] = Math.log10(Math.max(10, pop || (kind === 'region' ? REGION_PEOPLE : 10))) + KIND_LIFT[kind as PlaceKind];
      if (other) this.others.set(k, other);
      k++;
    }
    this.size = k;
    this.names.length = k;
    this.index = createSearchIndex({ size: k, name: (i) => this.names[i], alt: (i) => this.others.get(i), context: (i) => this.contexts[this.ctx[i]], rank: (i) => this.rank[i] });
  }

  place(i: number): RealPlace {
    const other = this.others.get(i), kind = KINDS[this.kind[i]];
    return { kind, name: this.names[i], ...(other ? { other } : {}), context: this.contexts[this.ctx[i]], lat: Math.round(this.lat[i] * 1e4) / 1e4, lon: Math.round(this.lon[i] * 1e4) / 1e4, reach: reachOf(kind, this.people[i]) };
  }

  /** The best few real places for what is typed, the nearer `near` a little ahead. */
  find(q: string, near: LatLon | null, limit = 6): RealPlace[] {
    if (q.trim().length < 2) return [];
    const lift = near ? (i: number) => { const km = greatCircle(near, { lat: this.lat[i], lon: this.lon[i] }) / 1000; return km < NEAR_KM ? NEAR_LIFT * (1 - km / NEAR_KM) : 0; } : undefined;
    return this.index.search(q.slice(0, 80), limit, lift).map(({ i }) => this.place(i));
  }
}

/** The gazetteer on disk, read (about a second); null if there is none. */
export function readRealPlaces(file: URL | string = FILE): RealPlaces | null {
  try {
    const t0 = Date.now(), p = new RealPlaces(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
    console.log(`Places to search: ${p.size.toLocaleString()}, read in ${Date.now() - t0} ms.`);
    return p;
  } catch (e) {
    console.warn(`No places to search: ${(e as Error).message}`);
    return null;
  }
}

/** The thread is stopped after this long with nobody searching; a search waits this long at most. */
const IDLE_MS = 10 * 60_000, ANSWER_MS = 5000;
/** The most searches waiting for the thread at once: past it, the answer is that it's busy. */
const MOST_WAITING = 32;

/** The front's way to the gazetteer: a search answered by its thread. */
export class RealPlacesSearch {
  private worker: Worker | null = null;
  private idle?: ReturnType<typeof setTimeout>;
  private asked = 0;
  private readonly waiting = new Map<number, { ok: (list: RealPlace[]) => void; no: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();

  constructor(private readonly file: URL | string = FILE) {}

  /** The best few places for what is typed; rejects if the thread is busy, late or can't read the gazetteer. */
  find(q: string, near: LatLon | null, limit = 6): Promise<RealPlace[]> {
    if (q.trim().length < 2) return Promise.resolve([]);
    if (this.waiting.size >= MOST_WAITING) return Promise.reject(new Error('busy'));
    const w = this.thread(), id = ++this.asked;
    clearTimeout(this.idle);
    return new Promise<RealPlace[]>((ok, no) => {
      const timer = setTimeout(() => { this.waiting.delete(id); no(new Error('late')); }, ANSWER_MS);
      this.waiting.set(id, { ok, no, timer });
      w.postMessage({ id, q: q.slice(0, 80), near, limit });
    }).finally(() => {
      if (!this.waiting.size) { this.idle = setTimeout(() => this.stop(), IDLE_MS); this.idle.unref?.(); }
    });
  }

  stop(): void {
    clearTimeout(this.idle);
    const w = this.worker;
    this.worker = null;
    void w?.terminate();
    for (const x of this.waiting.values()) { clearTimeout(x.timer); x.no(new Error('stopped')); }
    this.waiting.clear();
  }

  private thread(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./realPlacesWorker.ts', import.meta.url), { execArgv: ['--import', 'tsx'], workerData: { file: String(this.file) }, resourceLimits: { maxOldGenerationSizeMb: 160 } });
    w.on('message', (m: { id: number; list?: RealPlace[]; error?: string }) => {
      const x = this.waiting.get(m.id);
      if (!x) return;
      this.waiting.delete(m.id);
      clearTimeout(x.timer);
      if (m.list) x.ok(m.list); else x.no(new Error(m.error ?? 'no answer'));
    });
    const gone = (why: string) => { if (this.worker === w) { console.warn(`The places search thread stopped: ${why}`); this.stop(); } };
    w.on('error', (e: Error) => gone(e.message));
    w.on('exit', (code) => gone(`exit ${code}`));
    w.unref();
    return (this.worker = w);
  }
}

/** "near=lat,lon" as a place, if it is one. */
export function nearOf(s: string | null): LatLon | null {
  const m = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(s ?? '');
  if (!m) return null;
  const lat = Number(m[1]), lon = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}
