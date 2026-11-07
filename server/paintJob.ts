import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { nycPlaneWater } from '../src/world/nyc';
import { surveyFellBack, terrainWater } from '../src/world/terrainMap';
import type { WaterSource } from '../src/world/water';
import { encodePng, paintCell, REAL_SIZES, shrink, type Footprint } from './paintCell';

/** One cell's pictures, on a thread of their own that ends when they are done: nothing about it holds up a world, or wakes one. See painter.ts. */
export interface PaintJob {
  dir: string;
  half: number;
  /** Its survey's file, if it has one; if not, whether it is the New York of the code. */
  terrain: string | null;
  nyc: boolean;
}

/**
 * Beside a cell's pictures while they have no water in them, because its survey hasn't come in: its water so far is the server's coarse guess
 * (terrain/generate.ts coarseTerrain), or a survey made without OpenStreetMap (surveyFellBack), plain land up a river. The browser keeps the tiles' own water there until it goes (overview.ts overviewIndex).
 */
export const NO_WATER_FILE = 'real-no-water';

/** Paint a cell's pictures and write them, each whole or not at all. */
export function paintPictures(job: PaintJob): { bytes: number; buildings: number } {
  let water: WaterSource | null = null, coarse = false;
  if (job.terrain && fs.existsSync(job.terrain)) {
    const t = JSON.parse(fs.readFileSync(job.terrain, 'utf8')) as Parameters<typeof terrainWater>[0] & { map: { half: number; origin: unknown; scale: number; cell?: unknown }; outlines: unknown; sea?: boolean; coarse?: boolean; report?: { overpassFailed?: boolean; warnings?: string[] } };
    coarse = !!t.coarse || surveyFellBack(t.report);
    // (a guess draws no water: the tiles know better until the survey is in)
    if (!coarse) water = terrainWater({ map: { half: t.map.half, origin: t.map.origin, scale: t.map.scale, cell: t.map.cell }, outlines: t.outlines, sea: t.sea ?? true } as Parameters<typeof terrainWater>[0]);
  } else if (job.nyc) water = nycPlaneWater();
  let footprints: Footprint[] = [];
  const input = path.join(job.dir, 'real-input.json.gz'), marker = path.join(job.dir, NO_WATER_FILE);
  if (fs.existsSync(input)) footprints = JSON.parse(zlib.gunzipSync(fs.readFileSync(input)).toString()) as Footprint[];

  // (the mark goes before pictures without water, and after pictures with it: between the two, the tiles' water and the picture's are both drawn, which does no harm)
  if (coarse) fs.writeFileSync(marker, '');
  const sizes = footprints.length ? REAL_SIZES.built : REAL_SIZES.open;
  const first = paintCell(job.half, water, footprints, sizes[0]);
  let bytes = 0;
  sizes.forEach((size, lod) => {
    const png = encodePng(lod ? shrink(first, sizes[0], size) : first, size), f = path.join(job.dir, `real-${lod}.png`);
    fs.writeFileSync(`${f}.tmp`, png);
    fs.renameSync(`${f}.tmp`, f);
    bytes += png.length;
  });
  if (!coarse) fs.rmSync(marker, { force: true });
  return { bytes, buildings: footprints.length };
}
