/**
 * Check the one-time Manhattan rebuild on a copy of a server's New York save, the way the server loads it
 * (server/main.ts): fromSave, rebuildManhattan, then the tidy-up every load does. Everything on land a player
 * holds (the plots and who holds them, the roads on and along them with their zoning, the buildings, each
 * player's money, influence and standing, their own lines) must come through the same; and loading the result
 * again must not rebuild. Reads the file only; prints counts, not anybody's data.
 *
 *   node --import tsx scripts/verify-manhattan-rebuild.mts <copy of region.json>
 */
import fs from 'node:fs';
import { rebuildManhattan } from '../src/world/region';
import { fromSave, toSave, type SaveData } from '../src/world/save';
import { splitAtPlotBorders } from '../src/world/plots';
import { World } from '../src/world/world';

const file = process.argv[2];
if (!file) { console.error('usage: verify-manhattan-rebuild.mts <region.json>'); process.exit(1); }
const d = JSON.parse(fs.readFileSync(file, 'utf8')) as { save: SaveData };

/** Load as the server does, optionally without the rebuild (to see the world as it is now). */
function load(save: SaveData, rebuild: boolean): { w: World; rebuilt: boolean } {
  const w = new World();
  fromSave(JSON.parse(JSON.stringify(save)), w);
  const rebuilt = rebuild ? rebuildManhattan(w) : false;
  splitAtPlotBorders(w.net);
  w.plots!.clearUnheldZones(w.net);
  w.commit();
  return { w, rebuilt };
}

/** Everything on players' land, as text: equal text, equal land. */
function held(w: World): { plots: number; owners: number; segs: number; buildings: number; text: string } {
  const plots = w.plots!, mine = (p: { x: number; y: number }) => plots.ownerAt(p);
  const r = (v: number) => Math.round(v * 100) / 100;
  const segs = [...w.net.segs.values()].filter((s) => { const a = w.net.nodes.get(s.a)!, b = w.net.nodes.get(s.b)!; return mine(a) || mine(b) || mine(w.net.pointAt(s, 0.5)); })
    .map((s) => { const a = w.net.nodes.get(s.a)!, b = w.net.nodes.get(s.b)!; return JSON.stringify([s.type, s.lanes, r(a.x), r(a.y), a.level, r(b.x), r(b.y), b.level, s.c1, s.c2, s.zones ?? null, s.oneWay ?? 0, s.bridge ?? '', !!s.tunnel, s.owner ?? '', a.control ?? '', b.control ?? '']); }).sort();
  const buildings = [...w.buildings.values()].filter((b) => mine({ x: b.ox, y: b.oy })).map((b) => JSON.stringify({ ...b, access: b.access ? { ...b.access, seg: 0 } : null })).sort();
  const save = plots.save() as unknown as Record<string, unknown>;
  const routes = w.routes.filter((x) => x.owner).map((x) => JSON.stringify(x)).sort();
  const text = JSON.stringify({ save, segs, buildings, routes, goals: w.goals.save(), districts: w.districts.save() });
  return { plots: plots.owner.size, owners: new Set(plots.owner.values()).size, segs: segs.length, buildings: buildings.length, text };
}

const t = performance.now();
const before = load(d.save, false), b = held(before.w);
console.log(`as saved: ${before.w.buildings.size} buildings, ${before.w.net.segs.size} road segments, Manhattan design ${before.w.manhattanDesign}; players hold ${b.plots} plots (${b.owners} players), ${b.segs} road segments and ${b.buildings} buildings on them`);
const after = load(d.save, true), a = held(after.w);
console.log(`rebuilt: ${after.rebuilt} in ${Math.round(performance.now() - t)} ms: ${after.w.buildings.size} buildings, ${after.w.net.segs.size} road segments, ${after.w.routes.length} lines, Manhattan design ${after.w.manhattanDesign}`);
console.log(`players' land the same: ${a.text === b.text} (${a.plots} plots, ${a.owners} players, ${a.segs} road segments, ${a.buildings} buildings)`);
const again = load(toSave(after.w, 'region', d.save.clock), true);
console.log(`loaded again, rebuilt again: ${again.rebuilt}; players' land still the same: ${held(again.w).text === b.text}`);
process.exit(a.text === b.text && after.rebuilt && !again.rebuilt ? 0 : 1);
