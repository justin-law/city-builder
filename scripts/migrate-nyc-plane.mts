/**
 * Move a copy of a New York world at the Earth's scale to its cell of the plane (src/world/nycPlane.ts), and say what happened.
 *
 *   node --import tsx scripts/migrate-nyc-plane.mts <in region.json> <out region.json>
 *
 * The roads and buildings that came out in neighbouring cells go in <out>.pieces.json. A server does this itself on its first
 * start (server/planeMigration.ts): this is for looking at what it would do. It never touches <in>.
 */
import fs from 'node:fs';
import { cubicLength } from '../src/net/geometry';
import { RoadNetwork } from '../src/net/network';
import { moveToPlane, nycCell } from '../src/world/nycPlane';
import type { SaveData } from '../src/world/save';

const [from, to] = process.argv.slice(2);
if (!from || !to) { console.error('Usage: migrate-nyc-plane.mts <in> <out>'); process.exit(1); }
const file = JSON.parse(fs.readFileSync(from, 'utf8')) as { save: SaveData };
const t0 = Date.now(), count = { segs: file.save.net.segs.length, buildings: file.save.buildings.length, nodes: file.save.net.nodes.length };
const r = moveToPlane(file.save);
const metres = (segs: Parameters<RoadNetwork['cubic']>[0][], nodes: SaveData['net']['nodes']) => { const n = RoadNetwork.fromSnapshot({ nodes, segs }); return segs.reduce((m, s) => m + cubicLength(n.cubic(s)), 0); };
console.log(`Moved in ${Date.now() - t0} ms. Cell half ${nycCell().half.toFixed(2)} m.`);
console.log(`Before: ${count.segs} road pieces, ${count.buildings} buildings. After: ${file.save.net.segs.length} road pieces, ${file.save.buildings.length} buildings.`);
console.log(`Largest shift ${r.largestShift.toFixed(1)} m at ${r.shiftAt.x.toFixed(0)}, ${r.shiftAt.y.toFixed(0)}. Worst stretch of a road over 100 m: ${(r.worstStretch * 100).toFixed(3)}%.`);
console.log(`Roads cut at the border: ${r.cut}. Buildings moved to a neighbour: ${r.buildingsMoved}. Footprints astride a border: ${r.astride}. Lots with no road left: ${r.noAccess}. Line stops outside: ${r.stopsOut}. Stamps outside: ${r.stampsOut}.`);
for (const [id, p] of r.out) console.log(`  to ${id}: ${p.segs.length} road pieces (${Math.round(metres(p.segs, p.nodes))} m), ${p.buildings.length} buildings.`);
for (const w of r.warnings) console.warn(w);
fs.writeFileSync(to, JSON.stringify(file));
fs.writeFileSync(`${to}.pieces.json`, JSON.stringify([...r.out]));
