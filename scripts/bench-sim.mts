/**
 * What a game second costs, piece by piece: the traffic step, a rebuild of the simulation after an
 * edit (setWorld), the books (economy.update) and the hourly round (living conditions and growth),
 * on the maps players play. Run with --cpu-prof for a profile.
 *
 *   node --import tsx scripts/bench-sim.mts [region|nyc|manhattan|sandbox] [steps=600]
 */
import { SIM_DT } from '../src/config';
import { occupancies } from '../src/sim/report';
import { TrafficSim } from '../src/sim/traffic';
import { buildDemoTown } from '../src/world/demo';
import { setMap } from '../src/world/maps';
import { buildNYC, buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

const which = process.argv[2] ?? 'region', steps = Number(process.argv[3] ?? 600);
const w = new World();
let t = performance.now();
if (which === 'region') buildRegion(w);
else if (which === 'nyc') { setMap('nyc'); buildNYC(w); }
else if (which === 'manhattan') { setMap('nyc'); buildNYC(w, { fullManhattan: true }); }
else buildDemoTown(w);
const buildMs = performance.now() - t;
const sim = new TrafficSim();
t = performance.now();
sim.setWorld(w.simData());
const setWorldMs = performance.now() - t;
// Warm up: let the drivers get on the road.
for (let k = 0; k < 300; k++) sim.step(SIM_DT);
const stepMs: number[] = [];
for (let k = 0; k < steps; k++) { const a = performance.now(); sim.step(SIM_DT); stepMs.push(performance.now() - a); }
stepMs.sort((a, b) => a - b);
t = performance.now();
const ids = Int32Array.from(sim.buildings, (b) => b.id);
for (let k = 0; k < 20; k++) w.economy.update(sim.stats(), sim.visits, ids, occupancies(sim), w.net, w.buildings, w.version);
const econMs = (performance.now() - t) / 20;
const segVolume = new Map<number, number>();
sim.g.edges.forEach((e, i) => segVolume.set(e.seg, (segVolume.get(e.seg) ?? 0) + sim.edgeVol[i]));
t = performance.now();
w.living.hour({ segVolume, avgTrip: sim.stats().avgTrip, homeTrips: sim.homeTrips() });
const livingMs = performance.now() - t;
t = performance.now();
w.growth.hour(1, { drivers: sim.stats().drivers, employed: sim.stats().employed, approval: w.economy.approval, segVolume });
const growthMs = performance.now() - t;
t = performance.now();
const data = w.simData();
const simDataMs = performance.now() - t;
t = performance.now();
sim.setWorld(data);
const setWorld2Ms = performance.now() - t;
const q = (p: number) => stepMs[Math.min(stepMs.length - 1, Math.floor(stepMs.length * p))].toFixed(2);
const mean = stepMs.reduce((a, b) => a + b, 0) / stepMs.length;
console.log(JSON.stringify({
  map: which, buildings: w.buildings.size, segs: w.net.segs.size, vehicles: sim.n, drivers: sim.stats().drivers,
  buildMs: Math.round(buildMs), setWorldMs: Math.round(setWorldMs), setWorldAgainMs: Math.round(setWorld2Ms), simDataMs: Math.round(simDataMs),
  stepMean: +mean.toFixed(2), stepP50: q(0.5), stepP95: q(0.95), stepMax: q(1 - 1e-9),
  economyUpdateMs: +econMs.toFixed(1), livingHourMs: Math.round(livingMs), growthHourMs: Math.round(growthMs),
}));
