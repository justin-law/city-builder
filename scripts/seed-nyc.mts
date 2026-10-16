/**
 * A big shared New York world for testing the server at scale: the day-one city (Midtown and the
 * regional avenues) plus a town for each of PLAYERS mayors, spread along the shared roads over the
 * whole map. Each town is two plots with a grid of streets, lined with houses, and a shopping street.
 * Then the city grows for a few game hours. Written where the server reads it:
 *
 *   node --import tsx scripts/seed-nyc.mts [players=40] [dataDir=data-nyc]
 *   DATA_DIR=data-nyc npm start
 *
 * (The mayors have no accounts: they hold land, as players who have gone home do.)
 */
import fs from 'node:fs';
import path from 'node:path';
import { straight } from '../src/net/geometry';
import { applyCommand } from '../src/online/commands';
import { TrafficSim } from '../src/sim/traffic';
import { SIM_DT } from '../src/config';
import { setMap } from '../src/world/maps';
import { PLOT, plotsOnSharedRoads } from '../src/world/plots';
import { buildNYC } from '../src/world/region';
import { ZONING_RULES } from '../src/world/rules';
import { toSave } from '../src/world/save';
import { ONLINE_UNLOCKS } from '../src/world/unlocks';
import { waterDepth } from '../src/world/water';
import { World } from '../src/world/world';

const PLAYERS = Number(process.argv[2] ?? 40), DATA = path.resolve(process.argv[3] ?? 'data-nyc');
setMap('nyc');
const w = new World();
w.zoningRules = ZONING_RULES.online;
w.unlocks = ONLINE_UNLOCKS;
let t = performance.now();
buildNYC(w);
console.log(`New York built: ${w.buildings.size} buildings, ${w.net.segs.size} road segments (${Math.round(performance.now() - t)} ms)`);
const plots = w.plots!;

// Plots on the shared roads, dry and away from downtown, spread out: every few along the list.
const n = Math.round(40000 / PLOT);
const dry = (k: number) => { const c = plots.corner(k); let wet = 0; for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) if (waterDepth(c.x + 60 + a * 125, c.y + 60 + b * 125) > -10) wet++; return wet === 0; };
const candidates = [...plotsOnSharedRoads()].filter((k) => plots.classOf(k) !== 'core' && dry(k) && dry(k + 1)).sort((a, b) => a - b);
const step = Math.max(1, Math.floor(candidates.length / PLAYERS));
const names: [string, string][] = [];
let made = 0;
t = performance.now();
for (let p = 0; p < PLAYERS && p * step < candidates.length; p++) {
  const id = `seed-${p}`, k = candidates[p * step];
  names.push([id, `Mayor ${p + 1}`]);
  plots.as(id);
  plots.grant(id, 500);
  plots.pay(id, 50_000_000);
  if (!applyCommand(w, { t: 'claim', plot: k }).ok) continue;
  if (k % n < n - 1) applyCommand(w, { t: 'claim', plot: k + 1 });
  const c = plots.corner(k);
  // Streets: three running north-south through each plot, two east-west across both.
  const streets = [
    ...[125, 250, 375, 625, 750, 875].map((dx) => straight({ x: c.x + dx, y: c.y + 15 }, { x: c.x + dx, y: c.y + PLOT - 15 })),
    ...[170, 330].map((dy) => straight({ x: c.x + 15, y: c.y + dy }, { x: c.x + 2 * PLOT - 15, y: c.y + dy })),
  ];
  for (const s of streets) applyCommand(w, { t: 'road', c: s, type: 'street', level: 0, bridge: 'auto' });
  w.commit();
  // Houses along the north-south streets, shops on the first east-west one.
  for (const dx of [125, 250, 375, 625, 750, 875]) for (const dy of [80, 250, 420]) applyCommand(w, { t: 'subdivide', p: { x: c.x + dx, y: c.y + dy } });
  for (const dx of [60, 200, 450, 560, 700, 940]) applyCommand(w, { t: 'zone', p: { x: c.x + dx, y: c.y + 170 }, zone: 'com-low' });
  w.commit();
  made++;
}
console.log(`${made} towns laid out: ${w.buildings.size} buildings, ${w.net.segs.size} road segments (${Math.round(performance.now() - t)} ms)`);

// A few game hours, so the shops come and the traffic settles.
const sim = new TrafficSim();
sim.setWorld(w.simData());
t = performance.now();
const HOURS = Number(process.env.HOURS ?? 3);
for (let h = 0; h < HOURS; h++) {
  for (let k = 0; k < 3600 / 15 / SIM_DT; k++) sim.step(SIM_DT); // (the day clock runs 15 times faster than the cars)
  const s = sim.stats(), before = w.buildings.size;
  w.growth.hour(Math.floor(sim.gameTime / 3600), { drivers: s.drivers, employed: s.employed, approval: 60, segVolume: new Map() }); // (the absolute hour, and approval in %)
  if (w.buildings.size !== before) { w.commit(); sim.setWorld(w.simData()); }
  console.log(`hour ${h + 1}: ${w.buildings.size} buildings, ${s.drivers} drivers, ${sim.n} vehicles, step ${sim.lastStepMs.toFixed(1)} ms`);
}
console.log(`grown in ${Math.round((performance.now() - t) / 1000)} s`);

fs.mkdirSync(DATA, { recursive: true });
fs.writeFileSync(path.join(DATA, 'region.json'), JSON.stringify({ save: toSave(w, 'region', sim.gameTime), players: names, seen: [] }));
console.log(`Wrote ${path.join(DATA, 'region.json')}`);
