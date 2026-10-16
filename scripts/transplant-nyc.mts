/**
 * Move some players' towns from a saved world onto Staten Island in a new New York world (src/world/transplant.ts).
 * Reads and writes the server's file format ({ save, players, seen }); the input is not changed.
 *
 *   node --import tsx scripts/transplant-nyc.mts <region.json in> <region.json out> <player id> [<player id> ...]
 *
 * On the live server the same thing is the admin action `move-to-nyc` (server/main.ts).
 */
import fs from 'node:fs';
import { transplantToNYC } from '../src/world/transplant';
import type { SaveData } from '../src/world/save';

const [from, to, ...ids] = process.argv.slice(2);
if (!from || !to || !ids.length) { console.error('usage: transplant-nyc.mts <in> <out> <player id>...'); process.exit(1); }
const d = JSON.parse(fs.readFileSync(from, 'utf8')) as { save: SaveData; players: [string, string][]; seen?: [string, number][] };
const t = performance.now();
const { save, report } = transplantToNYC(d.save, ids);
fs.writeFileSync(to, JSON.stringify({ save, players: d.players.filter(([id]) => ids.includes(id)), seen: (d.seen ?? []).filter(([id]) => ids.includes(id)) }));
const name = new Map(d.players);
for (const p of report.players) console.log(name.get(p.id) ?? p.id, JSON.stringify(p));
console.log(`Wrote ${to} in ${Math.round(performance.now() - t)} ms: ${save.buildings.length} buildings, ${save.net.segs.length} road segments`);
