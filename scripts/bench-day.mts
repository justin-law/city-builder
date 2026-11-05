/**
 * The traffic step through a weekday on a saved world, hour by hour, and what the city did in it (trips, km,
 * the average trip): to see what a change to the simulation costs, and that the city still moves the same.
 * One player looks on from `x,y` (default: the middle of the city) unless `full` is given, in which case
 * everything is worked out in full, as it is with nobody saying who is looking (see unseenTraffic.ts).
 *
 *   node --import tsx scripts/bench-day.mts <data/region.json> [full|x,y] [fromHour=4] [toHour=28] [out.json]
 */
import fs from 'node:fs';
import { TrafficSim } from '../src/sim/traffic';
import { fromSave } from '../src/world/save';
import { World } from '../src/world/world';

const [file, who = '', fromArg = '4', toArg = '28', out] = process.argv.slice(2);
if (!file) { console.error('usage: bench-day.mts <region.json> [full|x,y] [fromHour] [toHour] [out.json]'); process.exit(1); }
const from = Number(fromArg), to = Number(toArg);
const d = JSON.parse(fs.readFileSync(file, 'utf8'));
const w = new World();
fromSave(d.save, w);
w.commit();
const sim = new TrafficSim();
sim.setWorld(w.simData());
// (the Monday of the saved week)
sim.gameTime = (Math.floor((d.save.clock ?? 0) / 86400 / 7) * 7 + 1) * 86400 + from * 3600;
if (who !== 'full') {
  const mid = (k: 'x' | 'y') => sim.buildings.map((b) => b[k]).sort((a, b) => a - b)[sim.buildings.length >> 1];
  const [x, y] = who ? who.split(',').map(Number) : [mid('x'), mid('y')];
  sim.setLookers([{ x, y, r: 1000 }]);
}
const rows: Record<string, unknown>[] = [], all: number[] = [];
let trips = 0, was = 0, km = sim.metres / 1000, searches = 0;
for (let h = from; h < to; h++) {
  const ms: number[] = [];
  let driving = 0, n = 0, hourTrips = 0;
  for (let k = 0; k < 3600 / 15 / 0.1; k++) {
    const t = performance.now();
    sim.step(0.1);
    ms.push(performance.now() - t);
    if (k % 60 === 0) {
      const st = sim.stats();
      driving += st.driving; n++;
      hourTrips += st.tripsToday >= was ? st.tripsToday - was : st.tripsToday;
      was = st.tripsToday;
    }
  }
  all.push(...ms);
  ms.sort((a, b) => a - b);
  const st = sim.stats(), u = sim.unseenStats();
  trips += hourTrips;
  rows.push({ h, p50: +ms[ms.length >> 1].toFixed(1), p95: +ms[Math.floor(ms.length * 0.95)].toFixed(1), driving: Math.round(driving / n), near: u.driving ? Math.round((100 * u.near) / u.driving) : 0, trips: hourTrips, km: Math.round(sim.metres / 1000 - km), searches: sim.searches - searches, avgTrip: Math.round(st.avgTrip) });
  console.log(JSON.stringify(rows[rows.length - 1]));
  km = sim.metres / 1000; searches = sim.searches;
}
all.sort((a, b) => a - b);
const s = sim.stats();
const summary = { p50: +all[all.length >> 1].toFixed(2), p95: +all[Math.floor(all.length * 0.95)].toFixed(2), trips, km: Math.round(s.metres / 1000), walked: sim.walked, rides: s.rides, taxis: s.taxis, failedParking: s.failedParking, searches: sim.searches, ...sim.unseenStats() };
console.log(JSON.stringify(summary));
if (out) fs.writeFileSync(out, JSON.stringify({ rows, summary }, null, 1));
process.exit(0);
