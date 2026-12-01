/**
 * The front's side of the shards: one worker thread per city, started from the registry. A thread that dies takes only
 * its own city down: its players are hung up on (their browsers try again by themselves) and the thread is started again
 * after a pause, unless its world never came up at all, which a restart would not mend (a save file that won't load is
 * left for a person to look at, and the other cities carry on).
 *
 * A city with nobody in it doesn't run: it starts asleep, and after a while with no players it saves and stops, its thread and
 * all its memory gone, and its clock stopped. It wakes when someone joins, or when City Hall asks it something.
 */
import { Worker } from 'node:worker_threads';
import type { MapRecord } from '../src/world/maps';
import type { ShardEntry } from './registry';
import type { Call, FromWorker, People, ToWorker, WorkerStart } from './shardProtocol';

export type ShardState = 'asleep' | 'loading' | 'ready' | 'sleeping' | 'down' | 'stopped';

export interface ShardEvents {
  /** It has written how it looks from far off. */
  overview?(entry: ShardEntry): void;
  /** The accounts as they stand, for a thread starting. */
  people(): People;
  /** Energy is off (nothing costs any, the bar is hidden), so a world never says the energy is back. */
  energyOff?(): boolean;
  ready(s: Shard, map: MapRecord, players: string[]): void;
  send(conn: number, data: string | ArrayBuffer, text?: boolean): void;
  close(conn: number): void;
  refund(id: string, n: number): void;
  /** The thread has gone (it may come back): hang up on everyone in this city. */
  lost(s: Shard): void;
  /** A tick in this city took over a second (its log line). */
  slowTick?(s: Shard, line: string): void;
}

const CALL_MS = 30_000;
/** How long a city stays down before its thread is started again: doubled for each crash in a row, up to a minute. */
const RESTART_MS = 1000, RESTART_MAX = 60_000;
/** A thread up for this long has mended whatever it was: the next crash starts the count again. */
const STABLE_MS = 10 * 60_000;
/**
 * The most memory one city's thread may hold (MB of V8 heap; CITY_HEAP_MB). A city past it is stopped and started again
 * from its last save, like any city that crashes, and says so in the log: without a limit, one city growing would take
 * the whole server down with it when the host runs out of memory, and say nothing at all.
 */
// (1536: at 640, New York, at 10k buildings and 94k vehicles, ran past it on waking on 2026-11-13 from ~250 MB in a few seconds;
// the container has 8 GB, and the memory guard in front.ts puts empty cities to sleep long before the cities together reach it)
export const CITY_HEAP_MB = Number(process.env.CITY_HEAP_MB) || 1536;

/**
 * A --max-old-space-size given to node (on its command line or in NODE_OPTIONS), in MB, or null. It is V8's, for the whole
 * process, and wins over each city thread's own limit: on Railway the Dockerfile's 256 held every city to 470 MB of heap
 * whatever CITY_HEAP_MB said, and New York, past that a few seconds after each start, stayed down from 2026-11-14.
 */
export function processHeapCap(argv: readonly string[] = process.execArgv, nodeOptions = process.env.NODE_OPTIONS ?? ''): number | null {
  for (const a of [...argv, ...nodeOptions.split(/\s+/)]) {
    const m = /^--max[-_]old[-_]space[-_]size=(\d+)$/.exec(a);
    if (m) return Number(m[1]);
  }
  return null;
}
const HEAP_CAP = processHeapCap();
if (HEAP_CAP !== null) console.warn(`node was started with --max-old-space-size=${HEAP_CAP}: that holds every city's thread to about that much heap, whatever CITY_HEAP_MB (${CITY_HEAP_MB}) says. Leave it out.`);

export class Shard {
  state: ShardState = 'asleep';
  /** When someone last wanted this city: a player leaving, or City Hall asking. */
  lastWanted = Date.now();
  private worker!: Worker;
  private sleeping?: Promise<boolean>;
  private nextCall = 1;
  private calls = new Map<number, { resolve(v: unknown): void; reject(e: Error): void; timer: ReturnType<typeof setTimeout> }>();
  private crashes = 0;
  private readyAt = 0;
  private restart?: ReturnType<typeof setTimeout>;
  private onSaved?: (ok: boolean) => void;

  constructor(public entry: ShardEntry, private readonly dataDir: string, private readonly events: ShardEvents, awake = false) {
    if (awake) this.start();
  }

  /** Someone wants this city: start it if it is asleep. */
  wake(): void {
    this.lastWanted = Date.now();
    if (this.state === 'asleep') this.start();
  }

  /** Save and stop until someone wants it. Resolves with whether it said it had saved. */
  sleep(ms: number): Promise<boolean> {
    if (this.state !== 'ready') return Promise.resolve(true);
    this.state = 'sleeping';
    console.log(`City ${this.id} has nobody in it: saving, and stopping until someone comes.`);
    this.sleeping = this.saveAndEnd(ms, true).then((saved) => {
      if (!saved) console.error(`City ${this.id} did not say it had saved before stopping.`);
      // (the server may have been stopped meanwhile)
      if (this.state === 'sleeping') this.state = 'asleep';
      return saved;
    });
    return this.sleeping;
  }

  get id(): string {
    return this.entry.id;
  }

  private start(): void {
    this.state = 'loading';
    this.readyAt = 0;
    // (tsx again for the thread: under `node --import tsx` it would inherit that, but under anything else it would not)
    this.worker = new Worker(new URL('./shardWorker.ts', import.meta.url), { execArgv: ['--import', 'tsx', ...process.execArgv.filter((a) => a.startsWith('--cpu-prof'))], workerData: { entry: this.entry, dataDir: this.dataDir, people: this.events.people(), energyOff: this.events.energyOff?.() } satisfies WorkerStart, resourceLimits: { maxOldGenerationSizeMb: CITY_HEAP_MB } });
    this.worker.on('message', (m: FromWorker) => this.onMessage(m));
    this.worker.on('error', (e) => {
      const m = process.memoryUsage(), oom = (e as { code?: string }).code === 'ERR_WORKER_OUT_OF_MEMORY';
      console.error(`City ${this.id} failed${oom ? `: it used up its ${HEAP_CAP === null ? `${CITY_HEAP_MB} MB (CITY_HEAP_MB)` : `heap, held to about ${HEAP_CAP} MB by node's --max-old-space-size`}` : ''}, up ${this.readyAt ? Math.round((Date.now() - this.readyAt) / 1000) : 0} s, server at ${Math.round(m.rss / 1e6)} MB:`, e);
    });
    this.worker.on('exit', (code) => this.onExit(code));
  }

  private onMessage(m: FromWorker): void {
    switch (m.t) {
      case 'ready':
        this.state = 'ready';
        this.readyAt = Date.now();
        this.events.ready(this, m.map, m.players);
        break;
      case 'send': this.events.send(m.conn, m.data, m.text); break;
      case 'close': this.events.close(m.conn); break;
      case 'refund': this.events.refund(m.id, m.n); break;
      case 'reply': {
        const c = this.calls.get(m.call);
        if (!c) break;
        this.calls.delete(m.call);
        clearTimeout(c.timer);
        if (m.ok) c.resolve(m.value); else c.reject(new Error(String(m.value)));
        break;
      }
      case 'saved': this.onSaved?.(m.ok); break;
      case 'overview': this.events.overview?.(this.entry); break;
      case 'slowTick': this.events.slowTick?.(this, m.line); break;
    }
  }

  private onExit(code: number): void {
    for (const c of this.calls.values()) { clearTimeout(c.timer); c.reject(new Error(`${this.entry.name} stopped before it could answer.`)); }
    this.calls.clear();
    if (this.state === 'stopped' || this.state === 'sleeping' || this.state === 'asleep') return;
    const cameUp = this.readyAt > 0, upFor = cameUp ? Date.now() - this.readyAt : 0;
    this.state = 'down';
    this.events.lost(this);
    if (!cameUp) { console.error(`City ${this.id} did not come up (exit code ${code}), and stays down until the server is restarted. The other cities carry on.`); return; }
    if (upFor > STABLE_MS) this.crashes = 0;
    const wait = Math.min(RESTART_MAX, RESTART_MS * 2 ** this.crashes++);
    if (code !== 0) console.error(`City ${this.id} stopped (exit code ${code}). Starting it again in ${wait / 1000} s.`);
    this.restart = setTimeout(() => this.start(), code === 0 ? 0 : wait); // (exit code 0: it meant to, after a restore)
  }

  post(m: ToWorker): void {
    if (this.state === 'loading' || this.state === 'ready') this.worker.postMessage(m);
  }

  /** Ask the world something (waking it, if it is asleep). */
  call<T>(what: Call, arg?: unknown, ms = CALL_MS): Promise<T> {
    this.wake();
    return this.ask(what, arg, ms);
  }

  private ask<T>(what: Call, arg: unknown, ms: number): Promise<T> {
    if (this.state !== 'loading' && this.state !== 'ready') return Promise.reject(new Error(`${this.entry.name} is not running just now: try again in a minute.`));
    return new Promise((resolve, reject) => {
      const call = this.nextCall++;
      const timer = setTimeout(() => { this.calls.delete(call); reject(new Error(`City ${this.id} did not answer in time.`)); }, ms);
      this.calls.set(call, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.worker.postMessage({ t: 'call', call, what, arg } satisfies ToWorker);
    });
  }

  /**
   * Try a piece of an edit. A world too busy to answer in time still gets to it: told it failed, the player would draw the road again, on top of one
   * nobody could see yet. So the piece is taken back too, as soon as it has been tried (messages to a thread are handled in order).
   */
  prepare(arg: unknown): Promise<{ ok: boolean; text: string; undo?: boolean; line?: { name: string; color: string } }> {
    return this.call<{ ok: boolean; text: string; undo?: boolean; line?: { name: string; color: string } }>('prepare', arg).catch((e: Error) => {
      this.call('abort').catch(() => {});
      return { ok: false, text: e.message };
    });
  }

  /** Ask a world that is up something, without waking it or counting as wanting it (City Hall's overview): null if it isn't up or doesn't answer. */
  peek<T>(what: Call, arg?: unknown, ms = 5000): Promise<T | null> {
    if (this.state !== 'ready') return Promise.resolve(null);
    return this.ask<T>(what, arg, ms).catch(() => null);
  }

  /** How the city is doing (its /health figures), for the log: only if it is up, and without counting as wanting it, so it can still go to sleep. */
  stats(ms = 5000): Promise<Record<string, unknown> | null> {
    if (this.state !== 'ready') return Promise.resolve(null);
    return this.ask<Record<string, unknown>>('health', undefined, ms).catch(() => null);
  }

  /** Save and stop. Resolves with whether the world said it had saved (false: not within `ms`). */
  async stop(ms: number): Promise<boolean> {
    clearTimeout(this.restart);
    if (this.state === 'sleeping') { const saved = await this.sleeping!; this.state = 'stopped'; return saved; }
    if (this.state !== 'loading' && this.state !== 'ready') { this.state = 'stopped'; return true; } // (asleep or down: nothing in memory to save)
    const wasReady = this.state === 'ready';
    this.state = 'stopped';
    return this.saveAndEnd(ms, wasReady);
  }

  /** (`mustSave` false: still loading. The stop waits behind the load, and nothing has changed yet that a save would keep.) */
  private async saveAndEnd(ms: number, mustSave: boolean): Promise<boolean> {
    const saved = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(!mustSave), ms);
      this.onSaved = (ok) => { clearTimeout(timer); resolve(ok); };
      this.worker.postMessage({ t: 'stop' } satisfies ToWorker);
    });
    await this.worker.terminate();
    return saved;
  }
}
