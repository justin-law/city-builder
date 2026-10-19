/**
 * What one edit costs the game server: a road built, then the simulation rebuilt round it (sim.setWorld)
 * and the world message a player in view would be sent. Loads a server data file (region.json).
 *
 *   node --import tsx scripts/bench-edit.mts <dataDir/region.json> [--cpu-prof]
 */
import fs from 'node:fs';
import { straight } from '../src/net/geometry';
import { TrafficSim } from '../src/sim/traffic';
import { SIM_DT } from '../src/config';
import { fromSave, type SaveData } from '../src/world/save';
import { ZONING_RULES } from '../src/world/rules';
import { ONLINE_UNLOCKS } from '../src/world/unlocks';
import { World } from '../src/world/world';

const file = process.argv[2];
const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as { save: SaveData };
const w = new World();
w.zoningRules = ZONING_RULES.online;
w.unlocks = ONLINE_UNLOCKS;
fromSave(saved.save, w);
const sim = new TrafficSim();
let t = performance.now();
sim.setWorld(w.simData());
console.log(`${w.buildings.size} buildings, ${w.net.segs.size} segments, ${sim.n} vehicles; first setWorld ${Math.round(performance.now() - t)} ms`);
for (let k = 0; k < 100; k++) sim.step(SIM_DT);
for (let k = 0; k < 5; k++) {
  // A short street somewhere in the open, as a player would draw one.
  const x = -12000 + k * 300, y = 9000;
  t = performance.now();
  w.addRoad(straight({ x, y }, { x: x + 120, y }), 'street', 0);
  w.commit();
  const editMs = performance.now() - t;
  t = performance.now();
  const data = w.simData();
  const dataMs = performance.now() - t;
  t = performance.now();
  sim.setWorld(data);
  const setMs = performance.now() - t;
  t = performance.now();
  const snapLen = JSON.stringify(w.net.snapshot()).length;
  console.log(`edit ${editMs.toFixed(1)} ms, simData ${dataMs.toFixed(1)} ms, setWorld ${setMs.toFixed(0)} ms, whole network as JSON ${(snapLen / 1e6).toFixed(2)} MB`);
}
