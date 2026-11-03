/**
 * Founding a city: its water made from the real place once (terrain/generate.ts), and kept with the city in
 * DATA_DIR/shards/<id>/terrain.json. A city's water is never made again: that would move the shore under what is built on it,
 * and the server needs no network to start. Hills are not used yet (Justin, 2026-11-03: water-only cities), so the file's
 * stamps are kept and nothing reads them: see docs/TERRAIN_GEN.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { MapRecord } from '../src/world/maps';
import type { OutlinesData } from '../src/world/outlines';
import { generateTerrain, type TerrainOptions, type TerrainRequest } from './terrain/generate';
import { Registry, savePath, seedRegistry, type ShardEntry } from './registry';

/** A city as it comes: `outlines` and `sea` are all the game plays from; anything else (stamps, a report) is kept beside them. */
export interface CityFile { map: MapRecord; outlines?: OutlinesData; sea?: boolean; [more: string]: unknown }

/** Put a city in the registry, with its water. Throws with the reason if it can't join. */
export function addCity(reg: Registry, dataDir: string, city: CityFile): ShardEntry {
  seedRegistry(reg, dataDir); // (a server not started yet: its first city comes first)
  const entry: ShardEntry = { id: city.map.id, name: city.map.name, map: city.map, save: savePath(city.map.id), ...(city.outlines ? { terrain: `shards/${city.map.id}/terrain.json` } : {}) };
  const why = reg.problem(entry);
  if (why) throw new Error(why);
  if (city.outlines) {
    const file = path.join(dataDir, entry.terrain!);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(city));
    fs.renameSync(file + '.tmp', file);
  }
  reg.add(entry);
  return entry;
}

/** Make a place's water (or read it from the cache, the first time for this city) and add the city. */
export async function foundCity(reg: Registry, dataDir: string, req: TerrainRequest, opts: TerrainOptions = {}): Promise<ShardEntry> {
  const terrain = await generateTerrain(req, { cacheDir: path.join(dataDir, 'terrain-cache'), ...opts });
  return addCity(reg, dataDir, terrain as unknown as CityFile);
}
