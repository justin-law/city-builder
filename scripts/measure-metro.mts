/**
 * Does a subway take cars off the road? Builds Sprawlville, runs the same
 * morning rush twice, without and with one subway line laid where the homes
 * and jobs are, and prints cars on the road, their speed and trips by subway.
 *
 *   npm run metro                  06:00 to 10:00
 *   npm run metro -- 6 12          ...from 06:00 to 12:00
 *   CITY=dense npm run metro       a district of apartment blocks commuting to the region's downtown
 *   CITY=region npm run metro      the region's downtown alone
 */
import { SIM_DT } from '../src/config';
import { straight, type V2 } from '../src/net/geometry';
import { TrafficSim } from '../src/sim/traffic';
import { buildDemoTown } from '../src/world/demo';
import { buildRegion } from '../src/world/region';
import { DOWNTOWN } from '../src/world/plots';
import { World } from '../src/world/world';

const from = Number(process.argv[2] ?? 6), to = Number(process.argv[3] ?? 10);
/** Which city: Sprawlville (the default), or the region's high-density downtown (CITY=region). */
const CITY = process.env.CITY ?? 'sprawlville';

/**
 * CITY=dense: a district of apartment blocks west of the region's downtown, 1.5 to 3.5 km out on a grid of avenues,
 * whose people work downtown: the high-density commute a subway is for.
 */
function denseDistrict(w: World): void {
  const x0 = DOWNTOWN.x - 3500, x1 = DOWNTOWN.x - 1500, y0 = -900, y1 = 900;
  for (let y = y0; y <= y1; y += 300) w.addRoad(straight({ x: x0, y }, { x: x1, y }), 'avenue', 0);
  for (let x = x0; x <= x1; x += 400) w.addRoad(straight({ x, y: y0 }, { x, y: y1 }), 'avenue', 0);
  w.commit();
  let placed = 0;
  for (let y = y0; y <= y1; y += 300) for (let x = x0 + 40; x < x1; x += 55) for (const side of [-1, 1]) {
    const plan = w.planAt('apartments', { x, y: y + side * 30 });
    if (plan?.ok) { w.place(plan.b); placed++; }
  }
  w.commit();
  if (process.env.DBG) console.log(`dense district: ${placed} apartment blocks`);
}

/** Station sites: greedily where the most homes and jobs lie within a walk, at least 900 m apart, in a loop. */
function stations(w: World, n: number, spacing: number): V2[] {
  const all = [...w.buildings.values()].filter((b) => CITY === 'sprawlville' || Math.hypot(b.ox - DOWNTOWN.x, b.oy - DOWNTOWN.y) < (CITY === 'dense' ? 4000 : 2500)).map((b) => ({ x: b.ox, y: b.oy, k: b.households + b.jobs })).filter((b) => b.k > 0);
  const picked: V2[] = [];
  for (let s = 0; s < n; s++) {
    let best: V2 | null = null, bestK = 0;
    for (const c of all) {
      if (picked.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < spacing)) continue;
      const k = all.reduce((m, b) => m + (Math.hypot(b.x - c.x, b.y - c.y) < 800 ? b.k : 0), 0);
      if (k > bestK) { bestK = k; best = { x: c.x, y: c.y }; }
    }
    if (!best) break;
    picked.push(best);
  }
  const cx = picked.reduce((m, p) => m + p.x, 0) / picked.length, cy = picked.reduce((m, p) => m + p.y, 0) / picked.length;
  return picked.sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
}

function run(metro: boolean | 'placebo', seed: number, n = 7, spacing = 900) {
  const w = new World();
  if (CITY === 'region' || CITY === 'dense') buildRegion(w); else buildDemoTown(w);
  if (CITY === 'dense') denseDistrict(w);
  if (metro === 'placebo') w.addRoute([{ x: 4000, y: 4000 }, { x: 4200, y: 4000 }], 6, false, true); // (a line nobody lives near: the same simulation, no riders)
  else if (metro) { const st = stations(w, n, spacing); w.addRoute(st, 6, false, true); }
  const sim = new TrafficSim();
  (sim as unknown as { rngState: number }).rngState = seed; // (several mornings, each a little different)
  sim.setWorld(w.simData());
  sim.gameTime = from * 3600;
  const st = sim as unknown as { state: Uint8Array; v: Float32Array };
  let samples = 0, driving = 0, speed = 0, peak = 0;
  const steps = Math.round(((to - from) * 3600) / 15 / SIM_DT);
  for (let k = 0; k < steps; k++) {
    sim.step();
    if (k % 50) continue;
    let d = 0, v = 0;
    for (let i = 0; i < sim.nCars; i++) if (st.state[i] === 1) { d++; v += st.v[i]; }
    samples++; driving += d; speed += d ? v / d : 0; peak = Math.max(peak, d);
  }
  const s = sim.stats();
  return { cars: sim.nCars, driving: driving / samples, peak, kmh: (speed / samples) * 3.6, trips: s.tripsToday, rides: s.rides, avgTrip: s.avgTrip };
}

const SEEDS = [11, 22, 33, 44];
const avg = (f: (seed: number) => ReturnType<typeof run>) => {
  const rs = SEEDS.map(f), m = (k: keyof ReturnType<typeof run>) => rs.reduce((x, r) => x + r[k], 0) / rs.length;
  return { cars: rs[0].cars, driving: m('driving'), peak: m('peak'), kmh: m('kmh'), trips: m('trips'), rides: m('rides'), avgTrip: m('avgTrip') };
};
// The comparison is against a subway line nobody lives near, so both runs are the same simulation but for the riders.
const n = Number(process.env.STATIONS ?? 12), spacing = Number(process.env.SPACING ?? 650);
const a = avg((sd) => run('placebo', sd)), b = avg((sd) => run(true, sd, n, spacing));
const pct = (x: number, y: number) => `${y >= x ? '+' : ''}${Math.round(((y - x) / x) * 100)}%`;
console.log(`${CITY === 'region' ? 'The region downtown' : CITY === 'dense' ? 'A dense apartment district commuting downtown' : 'Sprawlville'}, ${from}:00 to ${to}:00, ${a.cars} cars, a ${n}-station subway (stations ${spacing} m apart or more), average of ${SEEDS.length} mornings`);
console.log(`                     no subway   subway`);
console.log(`cars on the road     ${a.driving.toFixed(0).padStart(9)}  ${b.driving.toFixed(0).padStart(7)}  (${pct(a.driving, b.driving)})`);
console.log(`peak on the road     ${a.peak.toFixed(0).padStart(9)}  ${b.peak.toFixed(0).padStart(7)}  (${pct(a.peak, b.peak)})`);
console.log(`average speed km/h   ${a.kmh.toFixed(1).padStart(9)}  ${b.kmh.toFixed(1).padStart(7)}  (${pct(a.kmh, b.kmh)})`);
console.log(`trips finished       ${a.trips.toFixed(0).padStart(9)}  ${b.trips.toFixed(0).padStart(7)}`);
console.log(`of them by subway    ${a.rides.toFixed(0).padStart(9)}  ${b.rides.toFixed(0).padStart(7)}`);
console.log(`average trip, s      ${a.avgTrip.toFixed(0).padStart(9)}  ${b.avgTrip.toFixed(0).padStart(7)}`);
