/// <reference lib="webworker" />
import { SIM_DT, TICK_MS } from '../config';
import { junctionInfo, occupancies, signalLights, type HeadRefs, type JunctionInfo } from './report';
import { TrafficSim, type WorldData } from './traffic';
import type { CitizenInfo } from './citizens';

export type ToWorker =
  | { type: 'world'; world: WorldData }
  | { type: 'speed'; speed: number }
  | { type: 'return'; buf: ArrayBuffer }
  /** A loaded game's clock, and its lines' rides a day (TrafficSim.lineDays: put back with the world that follows). */
  | { type: 'clock'; t: number; lineDays?: number[] }
  /** Follow a citizen (by key), pick the one whose car is nearest a point, or stop following (null). */
  | { type: 'follow'; key: string | null }
  | { type: 'pick'; x: number; y: number };

export type FromWorker =
  | { type: 'cars'; buf: ArrayBuffer; n: number; nCars: number; nPeople: number; /** where each fleet ends (see fleets.ts) */ ends: number[]; simMs: number; lights: Uint8Array;
      /** The citizen being followed, if any (null: they are gone, or there was nobody there to pick). */
      follow?: CitizenInfo | null }
  | { type: 'stats'; stats: ReturnType<TrafficSim['stats']>; edgeRatio: Float32Array; edgeVol: Float32Array; occupancy: Int32Array; jDelay: Float32Array; jQueue: Float32Array; visits: Int32Array; buildingIds: Int32Array; /** cars an hour finding no space, per building (see TrafficSim.parkingMisses) */ parkMiss: Float32Array; lineRides: Int32Array; lineRidesDay: Int32Array; lineRidesToday: Int32Array; /** the whole day before lineRidesDay, then people on board and waiting now, per line */ lineRidesPrev: Int32Array; lineOnBoard: Int32Array; lineWaiting: Int32Array; /** on board in each line's busiest hour (TrafficSim.lineBusiest) */ lineBusy: Float32Array; lineIds: Int32Array; /** TrafficSim.lineDays, for a save */ lineDays: number[];
      /** What each building has in stock (see sim/supply.ts: Supply.report). */
      supply: Float32Array;
      /** Each building's residents' mean last trip, s (0: nobody living there has made one yet), in `buildingIds` order. */
      homeTrips: Float32Array }
  | { type: 'junctions'; info: JunctionInfo };

const sim = new TrafficSim();
let speed = 1;
let ready = false;
let dirty = true; // send positions even while paused after a world change
const pool: ArrayBuffer[] = [];
let ticks = 0;
/** The citizen being followed (their key), and whether the page has to hear that they could not be found. */
let follow: string | null = null, lost = false;
/** A loaded game's rides a day on each line, for the world on its way. */
let lineDays: number[] | null = null;

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.type === 'world') {
    sim.setWorld(m.world);
    if (lineDays) { sim.restoreLineDays(lineDays); lineDays = null; }
    ready = true;
    dirty = true;
    sendJunctions();
  } else if (m.type === 'speed') speed = m.speed;
  else if (m.type === 'clock') { sim.gameTime = m.t; lineDays = m.lineDays ?? null; } // loaded game: drivers pick up their schedules at this time
  else if (m.type === 'return') pool.push(m.buf);
  else if (m.type === 'follow') { follow = m.key; lost = !!m.key; dirty = true; }
  else if (m.type === 'pick') { follow = sim.pickCitizen(m.x, m.y); lost = true; dirty = true; }
};

function tick() {
  if (!ready) return;
  const t0 = performance.now();
  // Fast speeds run as many steps as fit in the tick (a big city at 32x slows down instead of freezing).
  for (let k = 0; k < speed; k++) { sim.step(SIM_DT); if (performance.now() - t0 > TICK_MS * 0.75) break; }
  const simMs = performance.now() - t0;
  if (speed > 0 || dirty) {
    dirty = false;
    const need = Math.max(16, sim.n * 16);
    let buf = pool.pop();
    if (!buf || buf.byteLength < need) buf = new ArrayBuffer(need * 1.25);
    sim.writePositions(new Float32Array(buf, 0, sim.n * 4));
    const msg: FromWorker = { type: 'cars', buf, n: sim.n, nCars: sim.nCars, nPeople: sim.nPeople, ends: sim.fleetEnds, simMs, lights: lights() };
    if (follow || lost) {
      const info = follow ? sim.citizen(follow) : null;
      msg.follow = info;
      lost = false;
      if (!info) follow = null;
    }
    (self as DedicatedWorkerGlobalScope).postMessage(msg, [buf]);
  }
  if (ticks++ % 10 === 0) sendStats();
}

function sendStats() {
  const ne = sim.g.edges.length;
  const ratio = new Float32Array(ne), vol = new Float32Array(ne);
  for (let e = 0; e < ne; e++) {
    ratio[e] = sim.edgeSpeed[e] / sim.g.edges[e].speed;
    vol[e] = sim.edgeVol[e];
  }
  const occ = occupancies(sim);
  const jDelay = sim.jDelay.slice(), jQueue = sim.jQueue.slice();
  const visits = sim.visits.slice(), buildingIds = Int32Array.from(sim.buildings, (b) => b.id), parkMiss = sim.parkingMisses();
  const lineRides = sim.lineRides.slice(), lineIds = Int32Array.from(sim.lineIds());
  const lineRidesDay = sim.lineRidesDay.slice(), lineRidesToday = sim.lineRidesToday.slice(), lineRidesPrev = sim.lineRidesPrev.slice();
  const { onBoard: lineOnBoard, waiting: lineWaiting } = sim.lineLoads(), lineBusy = sim.lineBusiest();
  const supply = sim.supply.report();
  const trips = sim.homeTrips(), homeTrips = Float32Array.from(buildingIds, (id) => trips.get(id) ?? 0);
  const msg: FromWorker = { type: 'stats', stats: sim.stats(), edgeRatio: ratio, edgeVol: vol, occupancy: occ, jDelay, jQueue, visits, buildingIds, parkMiss, lineRides, lineRidesDay, lineRidesToday, lineRidesPrev, lineOnBoard, lineWaiting, lineBusy, lineIds, lineDays: sim.lineDays(), supply, homeTrips };
  (self as DedicatedWorkerGlobalScope).postMessage(msg, [ratio.buffer, vol.buffer, occ.buffer, jDelay.buffer, jQueue.buffer, visits.buffer, buildingIds.buffer, parkMiss.buffer, lineRides.buffer, lineRidesDay.buffer, lineRidesToday.buffer, lineRidesPrev.buffer, lineOnBoard.buffer, lineWaiting.buffer, lineBusy.buffer, lineIds.buffer, supply.buffer, homeTrips.buffer]);
}

/** Which junction and phase each signal head belongs to. */
let headRefs: HeadRefs = [];

function sendJunctions() {
  const { info, refs } = junctionInfo(sim);
  headRefs = refs;
  const msg: FromWorker = { type: 'junctions', info };
  (self as DedicatedWorkerGlobalScope).postMessage(msg);
}

const lights = () => signalLights(sim, headRefs);

setInterval(tick, TICK_MS);
