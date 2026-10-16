import { CONTROL_CODE } from '../net/lanes';
import type { TrafficSim } from './traffic';

/**
 * What the simulation reports to whoever is drawing it: the browser's worker
 * (worker.ts) and the game server (server/main.ts) both use these.
 */

/** Junction layout: node ids, resolved control (see CONTROL_CODE), and x, y, height, angle per signal head. */
export interface JunctionInfo {
  nodes: Int32Array;
  control: Uint8Array;
  heads: Float32Array;
}

/** For each signal head, in the order of `JunctionInfo.heads`: its junction and the phase it shows green on. */
export type HeadRefs = [junction: number, phase: number][];

export function junctionInfo(sim: TrafficSim): { info: JunctionInfo; refs: HeadRefs } {
  const J = sim.g.junctions, refs: HeadRefs = [], heads: number[] = [];
  J.forEach((j, ji) => { for (const h of j.heads) { refs.push([ji, h.phase]); heads.push(h.x, h.y, h.h, h.a); } });
  return {
    info: { nodes: Int32Array.from(J, (j) => j.node), control: Uint8Array.from(J, (j) => CONTROL_CODE[j.control]), heads: Float32Array.from(heads) },
    refs,
  };
}

/** 0 red, 1 amber, 2 green per signal head. */
export function signalLights(sim: TrafficSim, refs: HeadRefs): Uint8Array {
  const out = new Uint8Array(refs.length);
  for (let k = 0; k < refs.length; k++) {
    const [j, ph] = refs[k];
    out[k] = sim.sigPhase[j] !== ph || sim.sigStage[j] === 2 ? 0 : sim.sigStage[j] === 1 ? 1 : 2;
  }
  return out;
}

/** Cars on each road segment right now (both directions together). */
export function segVolumes(sim: TrafficSim): Map<number, number> {
  const out = new Map<number, number>();
  sim.g.edges.forEach((e, i) => out.set(e.seg, (out.get(e.seg) ?? 0) + (sim.edgeVol[i] ?? 0)));
  return out;
}

/** Parked cars and capacity per building, as [used, total] pairs in building order. */
export function occupancies(sim: TrafficSim): Int32Array {
  const occ = new Int32Array(sim.buildings.length * 2);
  for (let b = 0; b < sim.buildings.length; b++) {
    const o = sim.occupancy(b);
    occ[b * 2] = o.used;
    occ[b * 2 + 1] = o.total;
  }
  return occ;
}

/** Parked cars per building id, from `occupancies` and the building ids in the same order (what the building inspector reads). */
export function parkedById(ids: ArrayLike<number>, occ: Int32Array): Map<number, number> {
  const out = new Map<number, number>();
  for (let k = 0; k < ids.length; k++) out.set(ids[k], occ[k * 2]);
  return out;
}

/** Online: parked cars in the buildings with spaces inside a player's view, as [id, used] pairs (their inspector has no simulation of its own). */
export function parkedIn(sim: TrafficSim, occ: Int32Array, v: { x0: number; x1: number; y0: number; y1: number }): number[] {
  const out: number[] = [];
  sim.buildings.forEach((b, k) => {
    if (occ[k * 2 + 1] && b.x >= v.x0 && b.x <= v.x1 && b.y >= v.y0 && b.y <= v.y1) out.push(b.id, occ[k * 2]);
  });
  return out;
}
