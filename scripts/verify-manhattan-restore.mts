/**
 * Check the one-time return to the first Manhattan on a copy of a server's New York save, the way the server
 * loads it (server/main.ts): fromSave, restoreFirstManhattan, then the tidy-up every load does. Everything on
 * land a player holds (the plots and who holds them, the roads on and along them with their zoning, the
 * buildings, each player's money, influence and standing, their own lines) must come through the same; and
 * loading the result again must not restore again. Given the same world as it was before Manhattan was built
 * street by street, it also compares what nobody holds. Reads the files only; prints counts, not anybody's data.
 *
 *   node --import tsx scripts/verify-manhattan-restore.mts <copy of region.json> [<the same world before>]
 */
import fs from 'node:fs';
import { restoreFirstManhattan } from '../src/world/region';
import { fromSave, toSave, type SaveData } from '../src/world/save';
import { splitAtPlotBorders } from '../src/world/plots';
import { World } from '../src/world/world';

const [file, firstFile] = process.argv.slice(2);
if (!file) { console.error('usage: verify-manhattan-restore.mts <region.json> [<region.json before>]'); process.exit(1); }
const read = (f: string) => (JSON.parse(fs.readFileSync(f, 'utf8')) as { save: SaveData }).save;

/** Load as the server does, optionally without the restore (to see the world as it is now). */
function load(save: SaveData, restore: boolean): { w: World; restored: boolean } {
  const w = new World();
  fromSave(JSON.parse(JSON.stringify(save)), w);
  const restored = restore ? restoreFirstManhattan(w) : false;
  splitAtPlotBorders(w.net);
  w.plots!.clearUnheldZones(w.net);
  w.commit();
  return { w, restored };
}

const r = (v: number) => Math.round(v * 100) / 100;
/** Everything on players' land, as text: equal text, equal land. */
function held(w: World): { plots: number; owners: number; segs: number; buildings: number; text: string } {
  const plots = w.plots!, mine = (p: { x: number; y: number }) => plots.ownerAt(p);
  const segs = [...w.net.segs.values()].filter((s) => { const a = w.net.nodes.get(s.a)!, b = w.net.nodes.get(s.b)!; return mine(a) || mine(b) || mine(w.net.pointAt(s, 0.5)); })
    .map((s) => { const a = w.net.nodes.get(s.a)!, b = w.net.nodes.get(s.b)!; return JSON.stringify([s.type, s.lanes, r(a.x), r(a.y), a.level, r(b.x), r(b.y), b.level, s.c1, s.c2, s.zones ?? null, s.oneWay ?? 0, s.bridge ?? '', !!s.tunnel, s.owner ?? '', a.control ?? '', b.control ?? '']); }).sort();
  const buildings = [...w.buildings.values()].filter((b) => mine({ x: b.ox, y: b.oy })).map((b) => JSON.stringify({ ...b, access: b.access ? { ...b.access, seg: 0 } : null })).sort();
  const save = plots.save() as unknown as Record<string, unknown>;
  const routes = w.routes.filter((x) => x.owner).map((x) => JSON.stringify(x)).sort();
  const text = JSON.stringify({ save, segs, buildings, routes, goals: w.goals.save(), districts: w.districts.save() });
  return { plots: plots.owner.size, owners: new Set(plots.owner.values()).size, segs: segs.length, buildings: buildings.length, text };
}

/** What nobody holds: how many road segments, how many metres of road, buildings and households, and lines. */
function shared(w: World): string {
  const plots = w.plots!, free = (p: { x: number; y: number }) => !plots.ownerAt(p);
  const segs = [...w.net.segs.values()].filter((s) => free(w.net.pointAt(s, 0.5)));
  const metres = segs.reduce((m, s) => m + Math.hypot(w.net.nodes.get(s.a)!.x - w.net.nodes.get(s.b)!.x, w.net.nodes.get(s.a)!.y - w.net.nodes.get(s.b)!.y), 0);
  const bs = [...w.buildings.values()].filter((b) => free({ x: b.ox, y: b.oy }));
  return `${segs.length} road segments (${Math.round(metres / 1000)} km), ${bs.length} buildings, ${bs.reduce((n, b) => n + b.households, 0)} households, ${w.routes.filter((x) => !x.owner).length} lines`;
}

const t = performance.now();
const save = read(file);
const before = load(save, false), b = held(before.w);
console.log(`as saved (${Math.round(fs.statSync(file).size / 1e6)} MB): ${before.w.buildings.size} buildings, ${before.w.net.segs.size} road segments, Manhattan design ${before.w.manhattanDesign}; players hold ${b.plots} plots (${b.owners} players), ${b.segs} road segments and ${b.buildings} buildings on them`);
console.log(`  nobody's: ${shared(before.w)}`);
const after = load(save, true), a = held(after.w);
const out = JSON.stringify({ save: toSave(after.w, 'region', save.clock) });
console.log(`restored: ${after.restored} in ${Math.round(performance.now() - t)} ms: ${after.w.buildings.size} buildings, ${after.w.net.segs.size} road segments, ${after.w.routes.length} lines, Manhattan design ${after.w.manhattanDesign}; saves to ${Math.round(out.length / 1e6)} MB`);
console.log(`  nobody's: ${shared(after.w)}`);
console.log(`players' land the same: ${a.text === b.text} (${a.plots} plots, ${a.owners} players, ${a.segs} road segments, ${a.buildings} buildings)`);
const again = load(JSON.parse(out).save as SaveData, true);
console.log(`loaded again, restored again: ${again.restored}; players' land still the same: ${held(again.w).text === b.text}`);
let ok = a.text === b.text && after.restored && !again.restored;
if (firstFile) {
  const first = load(read(firstFile), true);
  console.log(`the world before Manhattan was built street by street (restore there: ${first.restored}): ${first.w.buildings.size} buildings, ${first.w.net.segs.size} road segments`);
  console.log(`  nobody's: ${shared(first.w)}`);
  console.log(`  players' land the same as then: ${held(first.w).text === a.text}`);
  ok &&= !first.restored && held(first.w).text === a.text;
}
process.exit(ok ? 0 : 1);
