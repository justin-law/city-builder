/**
 * Does the city's heap grow with rebuilds alone? Loads a world, then over and over: a short street, a rebuild of the
 * simulation (sim.setWorld), some steps, the street taken away, a rebuild again; the heap after a full collection every
 * so often. Level: the rebuilds keep nothing. Climbing: something is kept per rebuild.
 *
 *   node --expose-gc --import tsx scripts/leak-rebuild.mts <dataDir/shards/nyc/region.json> [rounds=200] [snapshots=0|1]
 */
import fs from 'node:fs';
import v8 from 'node:v8';
import { straight } from '../src/net/geometry';
import { TrafficSim } from '../src/sim/traffic';
import { SIM_DT } from '../src/config';
import { fromSave, type SaveData } from '../src/world/save';
import { ZONING_RULES } from '../src/world/rules';
import { ONLINE_UNLOCKS } from '../src/world/unlocks';
import { World } from '../src/world/world';

const [file, roundsArg, snapArg] = process.argv.slice(2);
const ROUNDS = Number(roundsArg ?? 200), SNAP = snapArg === '1', KEEP = process.env.KEEP === '1';
const gc = (globalThis as { gc?: () => void }).gc!;
const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as { save: SaveData };
const w = new World();
w.zoningRules = ZONING_RULES.online;
w.unlocks = ONLINE_UNLOCKS;
fromSave(saved.save, w);
const sim = new TrafficSim();
sim.setWorld(w.simData());
const heap = () => { gc(); return Math.round(v8.getHeapStatistics().used_heap_size / 1048576); };
console.log(`${w.buildings.size} buildings, ${sim.n} vehicles, heap ${heap()} MB`);
for (let k = 0; k < 50; k++) sim.step(SIM_DT);
console.log(`round 0: heap ${heap()} MB`);
if (SNAP) v8.writeHeapSnapshot('leak-0.heapsnapshot');
const t0 = performance.now();
for (let r = 1; r <= ROUNDS; r++) {
  // (a street in the open, here and there, then gone again: the network ends as it began)
  const x = -12000 + (r % 20) * 300, y = 9000 + (Math.floor(r / 20) % 5) * 300 + (KEEP ? Math.floor(r / 100) * 37 : 0);
  const before = new Set(w.net.segs.keys());
  w.addRoad(straight({ x, y }, { x: x + 120, y }), 'street', 0);
  w.commit();
  sim.setWorld(w.simData());
  for (let k = 0; k < 5; k++) sim.step(SIM_DT);
  // (KEEP=1: the streets stay, crossing one another, as the bots' did: what a road costs to keep)
  if (!KEEP) {
    for (const id of [...w.net.segs.keys()]) if (!before.has(id)) w.net.removeSeg(id);
    w.commit();
    sim.setWorld(w.simData());
    for (let k = 0; k < 5; k++) sim.step(SIM_DT);
  }
  if (r % 25 === 0) console.log(`round ${r}: heap ${heap()} MB, ${w.net.segs.size} road pieces, ${Math.round((performance.now() - t0) / r)} ms a round`);
}
if (SNAP) v8.writeHeapSnapshot('leak-end.heapsnapshot');
