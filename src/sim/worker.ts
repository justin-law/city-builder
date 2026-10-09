/// <reference lib="webworker" />
import { SIM_DT, TICK_MS } from '../config';
import { TrafficSim, type WorldData } from './traffic';

export type ToWorker =
  | { type: 'world'; world: WorldData }
  | { type: 'speed'; speed: number }
  | { type: 'return'; buf: ArrayBuffer };

export type FromWorker =
  | { type: 'cars'; buf: ArrayBuffer; n: number; simMs: number }
  | { type: 'stats'; stats: ReturnType<TrafficSim['stats']>; edgeRatio: Float32Array; edgeVol: Float32Array; occupancy: Int32Array };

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
  } else if (m.type === 'speed') speed = m.speed;
  else if (m.type === 'return') pool.push(m.buf);
};

function tick() {
  if (!ready) return;
  const t0 = performance.now();
  for (let k = 0; k < speed; k++) sim.step(SIM_DT);
  const simMs = performance.now() - t0;
  if (speed > 0 || dirty) {
    dirty = false;
    const need = Math.max(16, sim.n * 16);
    let buf = pool.pop();
    if (!buf || buf.byteLength < need) buf = new ArrayBuffer(need * 1.25);
    sim.writePositions(new Float32Array(buf, 0, sim.n * 4));
    const msg: FromWorker = { type: 'cars', buf, n: sim.n, simMs };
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
  const msg: FromWorker = { type: 'stats', stats: sim.stats(), edgeRatio: ratio, edgeVol: vol, occupancy: occ };
  (self as DedicatedWorkerGlobalScope).postMessage(msg, [ratio.buffer, vol.buffer, occ.buffer]);
}

setInterval(tick, TICK_MS);
