/**
 * How soon a city's buildings show when they come into view (see ChunkLayer.quick): the time until every chunk over a
 * close-up view of the densest part of the map, and over the whole map, has something drawn, built in full as before
 * or as plain boxes first; and what the full detail then costs on top.
 *
 *   node --import tsx scripts/bench-quick-chunks.mts [manhattan|region|nyc] [cacheFile] [before|after]
 */
import fs from 'node:fs';
import * as THREE from 'three';
import { buildingParts } from '../src/render/buildingMesh';
import { chunkCentre, chunkOf, ChunkLayer, type ChunkPart } from '../src/render/chunks';
import { setMap } from '../src/world/maps';
import { buildNYC, buildRegion } from '../src/world/region';
import { fromSave, toSave, type SaveData } from '../src/world/save';
import { World } from '../src/world/world';

const which = process.argv[2] ?? 'manhattan', cache = process.argv[3];
const w = new World();
if (which !== 'region') setMap('nyc');
if (cache && fs.existsSync(cache)) fromSave(JSON.parse(fs.readFileSync(cache, 'utf8')) as SaveData, w);
else {
  if (which === 'region') buildRegion(w);
  else buildNYC(w, { fullManhattan: which === 'manhattan' });
  if (cache) fs.writeFileSync(cache, JSON.stringify(toSave(w, which === 'region' ? 'region' : 'blank', 6 * 3600)));
}
const all = buildingParts(w.buildings.values());
// The close-up view: the 3 x 3 chunks round the one with the most buildings in it.
const counts = new Map<number, number>();
for (const b of w.buildings.values()) { const k = chunkOf(b.ox + b.vx * b.d / 2, b.oy + b.vy * b.d / 2); counts.set(k, (counts.get(k) ?? 0) + 1); }
const dense = [...counts].sort((a, b) => b[1] - a[1])[0][0];
const c = chunkCentre(dense), R = 768;
const near = (k: number) => { const p = chunkCentre(k); return Math.abs(p.x - c.x) < R && Math.abs(p.y - c.y) < R; };

/** Time until every chunk shows something, and then until all have their full detail. */
function run(parts: Map<number, ChunkPart>, quick: boolean): { shown: number; detail: number } {
  const l = new ChunkLayer([{ material: new THREE.MeshBasicMaterial(), lod: true }]);
  l.quick = quick;
  let t = performance.now();
  l.update(parts);
  const shown = performance.now() - t;
  t = performance.now();
  while (l.pumpDetail(Infinity));
  return { shown: Math.round(shown), detail: Math.round(performance.now() - t) };
}
// Each in its own process (`mode`): the full builds are cached per building, so a second run would be warm.
const mode = process.argv[4] ?? 'after', quick = mode === 'after';
const view = new Map([...all].filter(([k]) => near(k)));
console.log(which, w.buildings.size, 'buildings,', all.size, 'building chunks;', view.size, 'chunks in a close-up view with', [...view.keys()].reduce((n, k) => n + (counts.get(k) ?? 0), 0), 'buildings');
const v = run(view, quick);
console.log(`${mode}: close-up view shows in ${v.shown} ms${quick ? `, full detail ${v.detail} ms after` : ''}`);
const m = run(buildingParts(w.buildings.values()), quick);
console.log(`${mode}: whole map shows in ${m.shown} ms${quick ? `, full detail ${m.detail} ms after` : ''}${quick ? '' : " (the view's buildings already cached)"}`);
