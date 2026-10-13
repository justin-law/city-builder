/**
 * How does the shared region's traffic hold up? Builds the region, optionally
 * adds test suburbs along the west and north avenues, runs a morning and
 * prints the speed downtown and across the region every half hour.
 *
 *   npm run measure                 downtown alone, 06:00 to 10:00
 *   npm run measure -- 10           with ten plots of suburbs (about 190 houses each)
 *   npm run measure -- 10 6 12      ...from 06:00 to 12:00
 *
 * This is the yardstick the downtown was designed against (docs/TRAFFIC.md, 6b).
 */
import { SIM_DT } from '../src/config';
import { straight } from '../src/net/geometry';
import { TrafficSim } from '../src/sim/traffic';
import { DOWNTOWN, buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

const plots = Number(process.argv[2] ?? 0), from = Number(process.argv[3] ?? 6), to = Number(process.argv[4] ?? 10);
const w = new World();
buildRegion(w);

// Test suburbs: per plot, a collector avenue off the regional avenue with four streets of houses across it.
for (let k = 0; k < plots; k++) {
  const west = k % 2 === 0, mid = 1450 + Math.floor(k / 2) * 500, side = Math.floor(k / 2) % 2 ? 1 : -1;
  const at = (along: number, out: number) => (west ? { x: DOWNTOWN.x - along, y: out } : { x: DOWNTOWN.x + out, y: along });
  w.addRoad(straight(at(mid, 0), at(mid, side * 460)), 'avenue', 0);
  for (let j = 0; j < 4; j++) w.addRoad(straight(at(mid - 230, side * (80 + j * 110)), at(mid + 230, side * (80 + j * 110))), 'street', 0);
}
w.commit();
for (const s of [...w.net.segs.values()]) { const p = w.net.pointAt(s, 0.5); if (s.type === 'street' && Math.hypot(p.x - DOWNTOWN.x, p.y) > 1000) w.subdivide(s); }
w.commit();

let households = 0, jobs = 0;
for (const b of w.buildings.values()) { households += b.households; jobs += b.jobs; }
const sim = new TrafficSim();
sim.setWorld(w.simData());
sim.gameTime = from * 3600;
console.log(`${households} households, ${jobs} jobs, ${sim.nCars} cars, ${w.net.segs.size} road segments, ${plots} test plots of suburbs`);

const P = new Float32Array(sim.n * 4), state = (sim as unknown as { state: Uint8Array }).state, v = (sim as unknown as { v: Float32Array }).v;
let next = sim.gameTime + 1800, sum = 0, n = 0, worst = Infinity;
while (sim.gameTime < to * 3600) {
  sim.step(SIM_DT);
  if (sim.gameTime < next) continue;
  next += 1800;
  const s = sim.stats();
  sim.writePositions(P);
  let dn = 0, dv = 0;
  for (let i = 0; i < sim.nCars; i++) if (state[i] === 1 && Math.hypot(P[i * 4] - DOWNTOWN.x, P[i * 4 + 2]) < 750) { dn++; dv += v[i]; }
  const kmh = s.avgSpeed * 3.6, h = sim.gameTime / 3600;
  if (s.driving > 30) { sum += kmh; n++; worst = Math.min(worst, kmh); }
  console.log(`${String(Math.floor(h)).padStart(2, '0')}:${h % 1 ? '30' : '00'}  region ${String(s.driving).padStart(5)} cars ${kmh.toFixed(1).padStart(5)} km/h   downtown ${String(dn).padStart(5)} cars ${(dn ? (dv / dn) * 3.6 : 0).toFixed(1).padStart(5)} km/h   trips ${s.tripsToday}, on foot ${sim.walked}`);
}
console.log(`mean ${(sum / Math.max(1, n)).toFixed(1)} km/h, worst ${worst.toFixed(1)} km/h, ${sim.stats().failedParking} failed to park`);
