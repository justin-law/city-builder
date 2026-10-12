/// <reference lib="webworker" />
import { SIM_DT, TICK_MS } from '../config';
import { CONTROL_CODE } from '../net/lanes';
import { TrafficSim, type WorldData } from './traffic';

export type ToWorker =
  | { type: 'world'; world: WorldData }
  | { type: 'speed'; speed: number }
  | { type: 'return'; buf: ArrayBuffer }
  | { type: 'clock'; t: number };

export type FromWorker =
  | { type: 'cars'; buf: ArrayBuffer; n: number; nCars: number; nPeople: number; simMs: number; lights: Uint8Array }
  | { type: 'stats'; stats: ReturnType<TrafficSim['stats']>; edgeRatio: Float32Array; edgeVol: Float32Array; occupancy: Int32Array; jDelay: Float32Array; jQueue: Float32Array; visits: Int32Array; buildingIds: Int32Array; lineRides: Int32Array; lineIds: Int32Array }
  | { type: 'junctions'; info: JunctionInfo };

/** Junction layout for the main thread: node ids, resolved control, and signal heads. */
export interface JunctionInfo {
  nodes: Int32Array;
  control: Uint8Array;
  /** x, y, height, angle per signal head */
  heads: Float32Array;
}

const sim = new TrafficSim();
let speed = 1;
let ready = false;
let dirty = true; // send positions even while paused after a world change
const pool: ArrayBuffer[] = [];
let ticks = 0;

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.type === 'world') {
    sim.setWorld(m.world);
    ready = true;
    dirty = true;
    sendJunctions();
  } else if (m.type === 'speed') speed = m.speed;
  else if (m.type === 'clock') sim.gameTime = m.t; // loaded game: drivers pick up their schedules at this time
  else if (m.type === 'return') pool.push(m.buf);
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
    const msg: FromWorker = { type: 'cars', buf, n: sim.n, nCars: sim.nCars, nPeople: sim.nPeople, simMs, lights: lights() };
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
  const occ = new Int32Array(sim.buildings.length * 2);
  for (let b = 0; b < sim.buildings.length; b++) {
    const o = sim.occupancy(b);
    occ[b * 2] = o.used;
    occ[b * 2 + 1] = o.total;
  }
  const jDelay = sim.jDelay.slice(), jQueue = sim.jQueue.slice();
  const visits = sim.visits.slice(), buildingIds = Int32Array.from(sim.buildings, (b) => b.id);
  const lineRides = sim.lineRides.slice(), lineIds = Int32Array.from(sim.lineIds());
  const msg: FromWorker = { type: 'stats', stats: sim.stats(), edgeRatio: ratio, edgeVol: vol, occupancy: occ, jDelay, jQueue, visits, buildingIds, lineRides, lineIds };
  (self as DedicatedWorkerGlobalScope).postMessage(msg, [ratio.buffer, vol.buffer, occ.buffer, jDelay.buffer, jQueue.buffer, visits.buffer, buildingIds.buffer, lineRides.buffer, lineIds.buffer]);
}

/** Signal heads in junction order: (junction, phase) for each. */
let headRefs: [number, number][] = [];

function sendJunctions() {
  const J = sim.g.junctions;
  headRefs = [];
  const heads: number[] = [];
  J.forEach((j, ji) => { for (const h of j.heads) { headRefs.push([ji, h.phase]); heads.push(h.x, h.y, h.h, h.a); } });
  const info: JunctionInfo = {
    nodes: Int32Array.from(J.map((j) => j.node)),
    control: Uint8Array.from(J.map((j) => CONTROL_CODE[j.control])),
    heads: Float32Array.from(heads),
  };
  const msg: FromWorker = { type: 'junctions', info };
  (self as DedicatedWorkerGlobalScope).postMessage(msg);
}

/** 0 red, 1 amber, 2 green per signal head. */
function lights(): Uint8Array {
  const out = new Uint8Array(headRefs.length);
  for (let k = 0; k < headRefs.length; k++) {
    const [j, ph] = headRefs[k];
    out[k] = sim.sigPhase[j] !== ph || sim.sigStage[j] === 2 ? 0 : sim.sigStage[j] === 1 ? 1 : 2;
  }
  return out;
}

setInterval(tick, TICK_MS);
