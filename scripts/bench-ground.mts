/**
 * What the ground between buildings costs: triangles of every lot's mesh (in full, and at the plainer levels drawn from further
 * away: see buildingMesh.ts plainOne), the downtown ground's (render/urban.ts) triangles, and how long it takes to work out, all at
 * once and after one building goes. For before-and-after numbers on the ground treatment (docs/ART_STYLE.md, "The ground").
 *
 *   node --import tsx scripts/bench-ground.mts [manhattan|region] [cacheFile]
 */
import fs from 'node:fs';
import { buildingParts } from '../src/render/buildingMesh';
import { buildUrbanGround, UrbanGround } from '../src/render/urban';
import { setMap } from '../src/world/maps';
import { buildNYC, buildRegion } from '../src/world/region';
import { fromSave, toSave, type SaveData } from '../src/world/save';
import { World } from '../src/world/world';
import type * as THREE from 'three';

const which = process.argv[2] ?? 'manhattan', cache = process.argv[3];
const w = new World();
if (which !== 'region') setMap('nyc');
if (cache && fs.existsSync(cache)) fromSave(JSON.parse(fs.readFileSync(cache, 'utf8')) as SaveData, w);
else {
  if (which === 'region') buildRegion(w);
  else buildNYC(w, { fullManhattan: true });
  if (cache) fs.writeFileSync(cache, JSON.stringify(toSave(w, which === 'region' ? 'region' : 'blank', 6 * 3600)));
}
const tris = (g: THREE.BufferGeometry) => g.getAttribute('position').count / 3;
const time = <T>(f: () => T): [T, number] => { const t = performance.now(); const r = f(); return [r, Math.round((performance.now() - t) * 10) / 10]; };

const parts = buildingParts(w.buildings.values());
let full = 0, lod1 = 0, lod2 = 0;
const [, fullMs] = time(() => { for (const p of parts.values()) for (const g of p.build()) { full += tris(g); g.dispose(); } });
for (const p of parts.values()) { const a = p.lod!(1), b = p.lod!(2); lod1 += tris(a); lod2 += tris(b); a.dispose(); b.dispose(); }

const urban = new UrbanGround();
const [cells, urbanMs] = time(() => urban.update(w.buildings.values()));
const ground = buildUrbanGround(urban);
const victim = [...w.buildings.values()][Math.floor(w.buildings.size / 2)];
w.buildings.delete(victim.id);
const [, editMs] = time(() => urban.update(w.buildings.values()));
w.buildings.set(victim.id, victim);
const [, backMs] = time(() => urban.update(w.buildings.values()));

console.log(JSON.stringify({
  which, buildings: w.buildings.size,
  lotTris: { full, lod1, lod2 }, lotBuildMs: fullMs,
  urban: { cells: cells.size, tris: tris(ground), firstMs: urbanMs, oneGoneMs: editMs, oneBackMs: backMs },
}, null, 1));
