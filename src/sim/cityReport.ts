import { SIM_DT } from '../config';
import { centreOf, isHome } from '../world/buildings';
import { buildDemoTown } from '../world/demo';
import { buildModelCity } from '../world/modelCity';
import { World } from '../world/world';
import { occupancies, segVolumes } from './report';
import { TrafficSim } from './traffic';

/** A city's figures after a run (see measureCity). */
export interface CityReport {
  households: number;
  jobs: number;
  /** Average desirability of homes, 0 to 100. */
  desirability: number;
  /** Traffic flow: average speed as a share of the limit, %, weighted by cars and averaged over the hours run. */
  flowPct: number;
  /** Average trip, minutes of driving (game minutes, as the top bar shows it). */
  tripMin: number;
  approval: number;
  /** The last full day's budget: taxes, fares and tolls in; upkeep and transit out; and what is left (building costs and deals left out). */
  income: number;
  upkeep: number;
  dayNet: number;
  /** Income per household per day. */
  perHousehold: number;
  /** Pollution at people's homes, weighted by households: air, ground and noise, 0 (none) and up. */
  airAtHomes: number;
  groundAtHomes: number;
  noiseAtHomes: number;
  /** Share of households in the high-income band, %. */
  highIncomePct: number;
  /** The supply chain: shop customers served (the rest found bare shelves), %; shops bare at the end; truckloads delivered. */
  servedPct: number;
  bareShops: number;
  loadsDelivered: number;
}

/** Build a starting map: 'sandbox' (Sprawlville) or 'model' (Model City). */
export function buildCity(mode: string): World {
  const w = new World();
  if (mode === 'model') buildModelCity(w);
  else buildDemoTown(w);
  return w;
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Run a city from 06:00 for `hours` game hours the way the server runs the
 * shared region: the traffic every step, the books every second of game
 * time, living conditions and (if `growth`) the city's own growth every game
 * hour. Then report its figures.
 */
export function measureCity(mode: string, hours = 30, growth = true): CityReport {
  const w = buildCity(mode);
  const sim = new TrafficSim();
  let dirty = true;
  w.onChange = () => { dirty = true; };
  sim.gameTime = 6 * 3600;
  let flowSum = 0, flowWeight = 0, tripSum = 0, tripN = 0;
  w.economy.onHour = (h) => {
    const segVolume = segVolumes(sim), s = sim.stats();
    w.living.hour({ segVolume, avgTrip: s.avgTrip });
    // Traffic flow this hour, weighted by the cars on each road (an empty road at night hardly counts).
    sim.g.edges.forEach((e, i) => { const cars = sim.edgeVol[i]; flowSum += Math.min(1, sim.edgeSpeed[i] / e.speed) * cars; flowWeight += cars; });
    if (s.driving > 20) { tripSum += s.avgTrip; tripN++; }
    if (!growth) return;
    const before = w.buildingsKey(), nv = w.net.version;
    w.growth.hour(h, { drivers: s.drivers, employed: s.employed, approval: w.economy.approval, segVolume });
    if (w.buildingsKey() !== before || w.net.version !== nv) w.commit(); // (and the traffic picks up what was built)
  };
  const end = sim.gameTime + hours * 3600;
  let tick = 0;
  while (sim.gameTime < end) {
    if (dirty) { dirty = false; sim.setWorld(w.simData()); }
    sim.step(SIM_DT);
    if (tick++ % 10) continue;
    w.economy.update(sim.stats(), sim.visits, Int32Array.from(sim.buildings, (b) => b.id), occupancies(sim), w.net, w.buildings, w.version);
  }
  const L = w.living;
  L.hour({ segVolume: segVolumes(sim), avgTrip: sim.stats().avgTrip });
  let households = 0, jobs = 0, air = 0, ground = 0, noise = 0;
  for (const b of w.buildings.values()) {
    households += b.households; jobs += b.jobs;
    if (!isHome(b.kind) || !b.households) continue;
    const p = centreOf(b);
    air += L.pollutionAt(p) * b.households; ground += L.groundAt(p) * b.households; noise += L.noiseAt(p) * b.households;
  }
  const day = w.economy.yesterday ?? w.economy.today;
  const income = day.property + day.sales + day.fuel + day.tolls + day.fares + (day.trade ?? 0);
  const fr = sim.stats().freight!;
  const bands = L.bands[0] + L.bands[1] + L.bands[2];
  return {
    households, jobs,
    desirability: r1(L.desirability),
    flowPct: r1(flowWeight ? (flowSum / flowWeight) * 100 : 100),
    tripMin: r1((tripN ? tripSum / tripN : sim.stats().avgTrip) / 60),
    approval: r1(w.economy.approval),
    income: Math.round(income), upkeep: Math.round(day.upkeep + day.transit), dayNet: Math.round(income - day.upkeep - day.transit),
    perHousehold: r1(households ? income / households : 0),
    airAtHomes: r2(households ? air / households : 0), groundAtHomes: r2(households ? ground / households : 0), noiseAtHomes: r2(households ? noise / households : 0),
    highIncomePct: r1(bands ? (L.bands[2] / bands) * 100 : 0),
    servedPct: r1(fr.sold + fr.missed ? (fr.sold / (fr.sold + fr.missed)) * 100 : 100), bareShops: fr.bare, loadsDelivered: Math.round(fr.delivered),
  };
}
