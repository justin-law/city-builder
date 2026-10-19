/**
 * What a change to the world costs the page that draws it: each piece of the scenery rebuilt in
 * main.ts's world.onChange, timed on its own (first build, then again with nothing changed, then
 * after one building has gone). Manhattan takes the better part of a minute to build, so the world
 * is kept in a save file and loaded from there next time.
 *
 *   node --import tsx scripts/bench-scenery.mts [manhattan|region|nyc] [cacheFile]
 */
import fs from 'node:fs';
import { buildingParts } from '../src/render/buildingMesh';
import { ChunkLayer } from '../src/render/chunks';
import { Life } from '../src/render/life';
import { roadParts } from '../src/render/roadMesh';
import { Streetlights } from '../src/render/streetlights';
import { buildTransit } from '../src/render/transitMesh';
import { Trees } from '../src/render/trees';
import { buildUrbanGround, UrbanGround } from '../src/render/urban';
import { snapshot } from '../src/world/undo';
import { setMap } from '../src/world/maps';
import { buildNYC, buildRegion } from '../src/world/region';
import { fromSave, toSave, type SaveData } from '../src/world/save';
import { World } from '../src/world/world';
import * as THREE from 'three';

const which = process.argv[2] ?? 'manhattan', cache = process.argv[3];
const w = new World();
if (cache && fs.existsSync(cache)) fromSave(JSON.parse(fs.readFileSync(cache, 'utf8')) as SaveData, w);
else {
  if (which === 'region') buildRegion(w);
  else { setMap('nyc'); buildNYC(w, { fullManhattan: which === 'manhattan' }); }
  if (cache) fs.writeFileSync(cache, JSON.stringify(toSave(w, which === 'region' ? 'region' : 'blank', 6 * 3600)));
}
const mat = new THREE.MeshBasicMaterial();
const roads = new ChunkLayer([{ material: mat }, { material: mat }, { material: mat }]);
const lots = new ChunkLayer([{ material: mat }]);
const trees = new Trees(), life = new Life(), lights = new Streetlights(), urban = new UrbanGround();
for (const k of ['markLots', 'markRoads', 'refresh', 'plant'] as const) { const P = Trees.prototype as any, f = P[k]; P[k] = function (...a: unknown[]) { const t = performance.now(); const r = f.apply(this, a); treeParts[k] = (treeParts[k] ?? 0) + performance.now() - t; return r; }; }
const treeParts: Record<string, number> = {};
const time = (f: () => unknown) => { const t = performance.now(); f(); return Math.round(performance.now() - t); };
function round(): Record<string, number> {
  const snap = w.net.snapshot();
  const r: Record<string, number> = {};
  r.netSnapshot = time(() => w.net.snapshot());
  r.undoSnapshot = time(() => snapshot(w, snap));
  r.roadParts = time(() => roads.update(roadParts(snap)));
  r.buildingParts = time(() => lots.update(buildingParts(w.buildings.values())));
  let cells = new Set<number>();
  r.urbanCells = time(() => { cells = urban.update(w.buildings.values()); });
  r.urbanGround = time(() => buildUrbanGround(cells));
  r.trees = time(() => trees.update(w.net, w.buildings, `${w.buildings.size}:${urban.version}`, cells, []));
  r.transit = time(() => buildTransit(w.routes, w.net));
  r.streetlights = time(() => lights.update(snap));
  r.life = time(() => life.update(snap, w.buildings.values()));
  for (const k in treeParts) { r['trees.' + k] = Math.round(treeParts[k]); delete treeParts[k]; }
  return r;
}
console.log(which, w.buildings.size, 'buildings', w.net.segs.size, 'segments');
console.log('first   ', JSON.stringify(round()));
w.version++;
console.log('no-op   ', JSON.stringify(round()));
const some = [...w.buildings.keys()].slice(100, 103);
for (const id of some) w.buildings.delete(id);
w.version++;
console.log('3 gone  ', JSON.stringify(round()));
