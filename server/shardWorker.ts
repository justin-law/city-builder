/**
 * A shard's thread: one world (worldHost.ts), and a stand-in for each player's socket. The map, the water, the hills and
 * the terraforming are module globals (world/maps.ts), which is why a world needs a thread of its own.
 *
 * It talks only to the front (shardPool.ts), which holds the real sockets. Messages from the front that arrive while the
 * world is loading simply wait in the port, so a player who joins early is welcomed once it is up.
 */
import fs from 'node:fs';
import path from 'node:path';
import v8 from 'node:v8';
import { peopleRules } from './people';
import { parentPort, workerData } from 'node:worker_threads';
import type { V2 } from '../src/net/geometry';
import type { Command } from '../src/online/commands';
import type { FromServer } from '../src/online/protocol';
import type { CellPieces } from '../src/world/nycPlane';
import type { WorkPoint } from '../src/world/ownWork';
import { currentMap, registerWater } from '../src/world/maps';
import { isRegionInfo, type RegionInfo } from '../src/world/regions';
import type { OutlinesData } from '../src/world/outlines';
import { surveyFellBack, worldWater } from '../src/world/terrainMap';
import { setWaterGuessed } from '../src/world/water';
import { Moderation } from './moderation';
import type { FromWorker, ToWorker, WorkerStart } from './shardProtocol';
import { createWorldHost, type PlayerSocket } from './worldHost';

const { entry, dataDir, people, energyOff } = workerData as WorkerStart;
const port = parentPort!;
const post = (m: FromWorker, transfer: ArrayBuffer[] = []) => port.postMessage(m, transfer);

// (in the logs and City Hall, which city said it)
for (const k of ['log', 'warn', 'error'] as const) {
  const say = console[k].bind(console);
  console[k] = (...a: unknown[]) => say(`[${entry.id}]`, ...a);
}

/**
 * A line for each step of a start, with the heap it holds then (of its limit) and the time since the thread began. On
 * 2026-11-14 New York ran out of memory on every start for days, and its log said only that it had loaded.
 */
const started = performance.now();
function step(what: string): void {
  const h = v8.getHeapStatistics();
  console.log(`Start: ${what}, ${Math.round((performance.now() - started) / 100) / 10} s in, heap ${Math.round(h.used_heap_size / 1e6)} of ${Math.round(h.heap_size_limit / 1e6)} MB`);
}

const dir = path.dirname(path.resolve(dataDir, entry.save));
const waiting = path.join(dataDir, 'cells', entry.id, 'pieces.json');
fs.mkdirSync(dir, { recursive: true });
// Before the save is read: a world can't load on a map whose water has no name yet.
let first: FromServer | undefined;
if (entry.terrain) {
  const { outlines, sea = true, coarse, report } = JSON.parse(fs.readFileSync(path.resolve(dataDir, entry.terrain), 'utf8')) as { outlines: OutlinesData; sea?: boolean; coarse?: boolean; report?: Parameters<typeof surveyFellBack>[0] };
  const guessed = !!coarse || !!entry.pending || surveyFellBack(report);
  setWaterGuessed(guessed);
  const water = { map: { half: entry.map.half, origin: entry.map.origin, scale: entry.map.scale, cell: entry.map.cell }, outlines, sea };
  // (water that is only a guess: the world stands on dry land until the survey comes in; players are still sent the outlines)
  registerWater(entry.map.water, () => worldWater(water, guessed));
  first = { type: 'outlines', water: entry.map.water, ...water };
}

step('water in');
/** What the accounts say about players: from the front, which tells us when it changes. */
const rules = peopleRules(people);
const host = createWorldHost({
  isGuest: rules.isGuest, isBanned: rules.isBanned, mates: rules.mates, currentNames: people.names, merged: people.merged,
  dataDir: dir, map: entry.map, first, moderation: new Moderation(dir), energyOff,
  refund: (id, n) => post({ t: 'refund', id, n }),
  overviewWritten: () => post({ t: 'overview' }),
  slowTick: (line) => post({ t: 'slowTick', line }),
});
step('world loaded');

/** The longest a waking city waits for the players already in to say where they are looking, before building its simulation. */
const LET_IN_MS = 1000;

/** Over this many characters, a message to a player goes to the front as bytes (see Socket.send). */
const BIG_TEXT = 64 * 1024, utf8 = new TextEncoder();

class Socket implements PlayerSocket {
  readonly OPEN = 1;
  readyState = 1;
  /** The front says when this player's line is backed up. */
  bufferedAmount = 0;
  constructor(private readonly conn: number) {}
  send(data: string | ArrayBuffer): void {
    if (this.readyState !== 1) return;
    // (a big message, a world on joining, goes as its bytes, moved: a string would be copied into the front's heap, and stay there a while)
    if (typeof data === 'string' && data.length > BIG_TEXT) { const b = utf8.encode(data); post({ t: 'send', conn: this.conn, data: b.buffer as ArrayBuffer, text: true }, [b.buffer as ArrayBuffer]); }
    else if (typeof data === 'string') post({ t: 'send', conn: this.conn, data });
    else post({ t: 'send', conn: this.conn, data }, [data]);
  }
  close(): void {
    post({ t: 'close', conn: this.conn });
  }
}

const players = new Map<number, { sock: Socket; c: ReturnType<typeof host.connect> }>();

function answer(what: string, arg: unknown): unknown {
  switch (what) {
    case 'state': return host.state(arg as Parameters<typeof host.state>[0]);
    case 'moderation': return host.moderation(arg as string[]);
    case 'act': return host.act(arg as Record<string, unknown>);
    case 'saveFile': return host.saveFile();
    case 'debug': return host.debug();
    case 'health': return host.health();
    // (the thread's heap, after a full collection when node was started with --expose-gc: scripts/soak.mts watches it for leaks)
    case 'heap': { (globalThis as { gc?: () => void }).gc?.(); const h = v8.getHeapStatistics(); return { used: h.used_heap_size, total: h.total_heap_size }; }
    case 'prepare': { const a = arg as { who: { id: string; guest: boolean; name: string }; cmd: Command; ends?: V2[]; work?: WorkPoint[] }; return host.prepare(a.who, a.cmd, a.ends, a.work); }
    case 'work': return host.work(arg as V2[]);
    case 'commit': host.commit(); return true;
    case 'abort': host.abort(); return true;
    case 'undoEdit': return host.undoEdit(arg as string);
    case 'merge': { const a = arg as { from: string; to: string; name: string }; return host.merge(a.from, a.to, a.name); }
    case 'census': { const a = arg as { pts: { id: string; x: number; y: number }[]; reach: number }; return host.census(a.pts, a.reach); }
    case 'places': { const a = arg as { pts: { id: string; x: number; y: number }[]; half: number; force?: boolean }; return host.places(a.pts, a.half, a.force); }
    case 'region': { // (its country looked up after it was built: new buildings take its region's styles from now on)
      const r = arg as RegionInfo;
      if (!isRegionInfo(r)) throw new Error('Not a region.');
      currentMap().region = entry.map.region = r;
      return true;
    }
    case 'reconcile': {
      const a = arg as { outlines: OutlinesData; sea: boolean; guessed?: boolean; region?: RegionInfo };
      if (a.region && isRegionInfo(a.region)) currentMap().region = entry.map.region = a.region; // (the survey looked its country up)
      const water = { map: { half: entry.map.half, origin: entry.map.origin, scale: entry.map.scale, cell: entry.map.cell }, outlines: a.outlines, sea: a.sea }, src = worldWater(water, !!a.guessed);
      registerWater(entry.map.water, () => src);
      setWaterGuessed(!!a.guessed);
      // (and so what a player joining now is told)
      if (first?.type === 'outlines') { first.outlines = a.outlines; first.sea = a.sea; }
      return host.reconcile(src);
    }
  }
  throw new Error(`No such call: ${what}`);
}

/**
 * While the city wakes (between host.prime and host.warm) players come in, say where they are looking and leave, but anything else
 * (an edit, a question from City Hall, a stop) waits here for the simulation, and is handled in order once it is built.
 */
let held: ToWorker[] | null = null;
const handle = (m: ToWorker) => {
  // (whatever goes wrong with one message, the city carries on: an error thrown here would end the thread, and every player in it)
  try { onMessage(m); } catch (e) { console.error(`A ${m.t} message from the front failed:`, e); }
};
port.on('message', (m: ToWorker) => {
  if (held && !(m.t === 'connect' || m.t === 'gone' || m.t === 'slow' || (m.t === 'msg' && m.m.type === 'view'))) { held.push(m); return; }
  handle(m);
});

function onMessage(m: ToWorker): void {
  switch (m.t) {
    case 'connect': {
      const sock = new Socket(m.conn);
      players.set(m.conn, { sock, c: host.connect(sock, m.who, m.then) });
      break;
    }
    case 'msg': {
      const p = players.get(m.conn);
      if (p) host.message(p.c, m.m);
      break;
    }
    case 'gone': {
      const p = players.get(m.conn);
      if (!p) break;
      p.sock.readyState = 3;
      players.delete(m.conn);
      host.disconnect(p.c);
      break;
    }
    case 'slow': {
      const p = players.get(m.conn);
      if (p) p.sock.bufferedAmount = m.slow ? Infinity : 0;
      break;
    }
    case 'upgraded': rules.upgraded(m.id); host.upgraded(m.id, m.name); break;
    case 'person':
      rules.person(m.id, m.guest, m.banned);
      break;
    case 'metros': host.metros(m.regions); break;
    case 'groups': rules.groups(m.groups); break;
    case 'call':
      try { post({ t: 'reply', call: m.call, ok: true, value: answer(m.what, m.arg) }); }
      catch (e) { post({ t: 'reply', call: m.call, ok: false, value: e instanceof Error ? e.message : String(e) }); }
      break;
    case 'stop':
      try { host.save(); post({ t: 'saved', ok: true }); }
      catch (e) { console.error('Could not save on the way out', e); post({ t: 'saved', ok: false }); }
      break;
  }
}

// What came out of a neighbour into this cell when New York moved to the plane: in once, then gone.
if (fs.existsSync(waiting)) {
  const n = host.adopt(JSON.parse(fs.readFileSync(waiting, 'utf8')) as CellPieces);
  console.log(`Took in ${n} roads and buildings from a neighbour.`);
  fs.rmSync(path.dirname(waiting), { recursive: true, force: true });
}

// The players who asked for this city while it loaded are waiting in the port, each with where they are looking: let them in
// now, and send them its roads and buildings, before the simulation is rebuilt (on a big city that takes tens of seconds, and
// they used to see bare ground all that time). The city isn't ready yet, so the front sends it nothing else meanwhile.
host.prime();
held = [];
const letInFrom = performance.now();
while (performance.now() - letInFrom < LET_IN_MS) {
  await new Promise((r) => setTimeout(r, 20));
  if (!host.unlooked()) break;
}
step(`players let in (${players.size})`);
// (the first rebuild here, while the city is still loading: see WorldHost.warm)
const warmMs = host.warm();
console.log(`Simulation ready in ${Math.round(warmMs)} ms`);
{ const waited = held; held = null; for (const m of waited) handle(m); }
step('simulation ready');
// (and, for the first minute, a line each time the heap has grown by half again: what follows the start, the growth missed
// while asleep made up and the rebuilds it brings, is where New York ran out)
{
  let mark = v8.getHeapStatistics().used_heap_size * 1.5;
  const watch = setInterval(() => {
    const used = v8.getHeapStatistics().used_heap_size;
    if (used > mark) { mark = used * 1.5; step('heap growing'); }
  }, 250);
  watch.unref();
  setTimeout(() => clearInterval(watch), 60_000).unref();
}
post({ t: 'ready', map: host.map(), players: host.players() });
