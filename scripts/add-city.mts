/**
 * Add a city to a server's registry (server/registry.ts). Restart the server for it to come up.
 *
 *   DATA_DIR=./data node --import tsx scripts/add-city.mts <city.json>
 *
 * city.json: { "map": MapRecord, "outlines": { land: [...], water: [...], ... } }. `map.water` is a name of your own for
 * the outlines (world/outlines.ts); leave out `outlines` if the map's water is one every build carries.
 * A city on the globe must fill a cell of the grid (world/grid.ts), at scale 1 with half width 25000: off the grid it is refused, with the nearest cell's
 * middle to use instead. It isn't moved for you, as its downtown and outlines were made for where it says it is.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { MapRecord } from '../src/world/maps';
import type { OutlinesData } from '../src/world/outlines';
import { Registry, savePath, seedRegistry, type ShardEntry } from '../server/registry';

const data = path.resolve(process.env.DATA_DIR ?? 'data');
const city = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')) as { map: MapRecord; outlines?: OutlinesData };
const reg = new Registry(data);
seedRegistry(reg, data); // (a server not started yet: its first city comes first)
const entry: ShardEntry = { id: city.map.id, name: city.map.name, map: city.map, save: savePath(city.map.id), ...(city.outlines ? { outlines: `shards/${city.map.id}/outlines.json` } : {}) };
const why = reg.problem(entry);
if (why) { console.error(why); process.exit(1); }
if (city.outlines) {
  fs.mkdirSync(path.join(data, 'shards', entry.id), { recursive: true });
  fs.writeFileSync(path.join(data, entry.outlines!), JSON.stringify(city.outlines));
}
reg.add(entry);
console.log(`${entry.name} added to ${path.join(data, 'shards.json')}. Restart the server for it to come up.`);
