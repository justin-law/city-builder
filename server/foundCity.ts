/**
 * Founding a city: its water made from the real place once (terrain/generate.ts), and kept with the city in
 * DATA_DIR/shards/<id>/terrain.json. A city's water is never made again: that would move the shore under what is built on it,
 * and the server needs no network to start: nothing here runs when it does. Cities are water on flat land for now (Justin,
 * 2026-11-03). Neighbours have to be made the same way, as with hills water can be left out, so a city with hills is refused:
 * see docs/TERRAIN_GEN.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { MapRecord } from '../src/world/maps';
import type { OutlinesData } from '../src/world/outlines';
import { clearFoundingCache, softLimit, usedBytes } from './diskBudget';
import { generateTerrain, type TerrainOptions, type TerrainRequest } from './terrain/generate';
import { Registry, savePath, seedRegistry, type ShardEntry } from './registry';

/** A city as it comes: `outlines` and `sea` are all the game plays from; anything else (a report) is kept beside them. */
export interface CityFile { map: MapRecord; outlines?: OutlinesData; sea?: boolean; stamps?: unknown[]; [more: string]: unknown }

/** Put a city in the registry, with its water. Throws with the reason if it can't join. */
export function addCity(reg: Registry, dataDir: string, city: CityFile): ShardEntry {
  if (city.stamps?.length) throw new Error(`${city.map.name} has hills, and cities are water only for now: make it again without them.`);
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

/**
 * Make a place's water and add the city. What was downloaded goes once the city has its water, except
 * Natural Earth (10 MB, once per server, if the disk has room). If that can't be had, a cell with no coast near comes out as land: the warnings say so.
 * `refresh`: the finished terrain is made again, so a founding after a failed download tries the download again.
 */
export async function foundCity(reg: Registry, dataDir: string, req: TerrainRequest & { hills?: false }, opts: TerrainOptions = {}): Promise<{ entry: ShardEntry; warnings: string[] }> {
  const terrain = await generateTerrain(req, { cacheDir: path.join(dataDir, 'terrain-cache'), refresh: true, ...opts });
  const entry = addCity(reg, dataDir, terrain as unknown as CityFile), warnings = [...terrain.report.warnings];
  clearFoundingCache(dataDir);
  if (usedBytes(dataDir) > softLimit()) {
    fs.rmSync(path.join(dataDir, 'terrain-cache'), { recursive: true, force: true });
    warnings.push('The disk is nearly full, so Natural Earth was not kept: the next city downloads it again.');
  }
  return { entry, warnings };
}
