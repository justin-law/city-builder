/**
 * Add a city to a server's registry (server/registry.ts). Restart the server for it to come up.
 *
 *   DATA_DIR=./data node --import tsx scripts/add-city.mts --lat 37.77 --lon -122.42 --name "San Francisco"
 *   DATA_DIR=./data node --import tsx scripts/add-city.mts --cell -7,551 --name Somewhere
 *   DATA_DIR=./data node --import tsx scripts/add-city.mts <city.json>
 *
 * The first two make the water from the real place, for the whole cell of the grid it falls in (world/grid.ts), which takes
 * the network; a running server is not involved. city.json is what that makes (scripts/gen-terrain.mts writes one):
 * { map, outlines, sea }, where `map.water` is a name of your own for the outlines; leave out `outlines` if the map's water
 * is one every build carries. Either way the water is kept with the city, and never made again.
 * A city on the globe must fill a cell, at scale 1 with half width 25000: off the grid it is refused, with the nearest cell's
 * middle to use instead. It isn't moved for you, as its downtown and outlines were made for where it says it is.
 */
import fs from 'node:fs';
import path from 'node:path';
import { addCity, foundCity, type CityFile } from '../server/foundCity';
import { Registry } from '../server/registry';

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const data = path.resolve(process.env.DATA_DIR ?? 'data');
const reg = new Registry(data);
const lat = arg('lat'), lon = arg('lon'), cell = arg('cell')?.split(',').map(Number), name = arg('name');
try {
  const made = cell ? await foundCity(reg, data, { row: cell[0], col: cell[1], name }, { log: console.log })
    : lat && lon ? await foundCity(reg, data, { lat: Number(lat), lon: Number(lon), name }, { log: console.log })
    : { entry: addCity(reg, data, JSON.parse(fs.readFileSync(process.argv[2], 'utf8')) as CityFile), warnings: [] };
  for (const w of made.warnings) console.warn(`Warning: ${w}`);
  console.log(`${made.entry.name} (${made.entry.id}) added to ${path.join(data, 'shards.json')}. Restart the server for it to come up.`);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
