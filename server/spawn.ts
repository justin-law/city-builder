/**
 * Where a new guest comes down (world/spawn.ts): the land from the globe's own ground cover (src/globe/ground-cover-2048.png, made by
 * scripts/bake-ground-globe.mts), whose texels' shares add up to how much is land. Ice is in the alpha channel, which isn't read, so it
 * counts as no land. Read once, on the first guest, and kept as one byte a texel (2 MB).
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { LatLon } from '../src/world/geo';
import { inland, pickSpawn, type LandGrid } from '../src/world/spawn';
import { decodePng } from './terrain/png';

const COVER = fileURLToPath(new URL('../src/globe/ground-cover-2048.png', import.meta.url));
/** How many of the last guests' places are kept, so two guests a minute apart don't come down side by side. */
const RECENT = 200;

/** The land grid from the ground cover's RGB (bare, grass, trees). */
export function landFromCover(png: Uint8Array): LandGrid {
  const { width, height, rgb } = decodePng(png), land = new Uint8Array(width * height);
  for (let i = 0; i < land.length; i++) land[i] = Math.min(255, rgb[i * 3] + rgb[i * 3 + 1] + rgb[i * 3 + 2]);
  return { width, height, land };
}

export class Spawns {
  private grid: LandGrid | null | undefined;
  private recent: LatLon[] = [];

  constructor(private readonly file = COVER) {}

  private land(): LandGrid | null {
    if (this.grid === undefined) {
      try { this.grid = landFromCover(fs.readFileSync(this.file)); } catch (e) {
        console.warn(`Could not read the land for guests (${this.file}): they start at the first city.`, e);
        this.grid = null;
      }
    }
    return this.grid;
  }

  /** A place for a new guest, clear of what is `taken`; `fallback` if the land can't be read or nowhere is found. */
  pick(taken: readonly LatLon[], fallback: LatLon): LatLon {
    const g = this.land();
    if (!g) return fallback;
    const r = pickSpawn({ land: (at) => inland(g, at), taken: [...taken, ...this.recent], fallback });
    if (!r.found) { console.warn('Found no empty land for a guest: they start at the first city.'); return r.at; }
    this.recent.push(r.at);
    if (this.recent.length > RECENT) this.recent.shift();
    return r.at;
  }
}
