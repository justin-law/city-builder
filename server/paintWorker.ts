import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { parentPort, workerData } from 'node:worker_threads';
import { nycPlaneWater } from '../src/world/nyc';
import { terrainWater } from '../src/world/terrainMap';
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

const job = workerData as PaintJob, t0 = performance.now();
let water: WaterSource | null = null;
if (job.terrain && fs.existsSync(job.terrain)) {
  const t = JSON.parse(fs.readFileSync(job.terrain, 'utf8')) as Parameters<typeof terrainWater>[0] & { map: { half: number; origin: unknown; scale: number; cell?: unknown }; outlines: unknown; sea?: boolean };
  water = terrainWater({ map: { half: t.map.half, origin: t.map.origin, scale: t.map.scale, cell: t.map.cell }, outlines: t.outlines, sea: t.sea ?? true } as Parameters<typeof terrainWater>[0]);
} else if (job.nyc) water = nycPlaneWater();
let footprints: Footprint[] = [];
const input = path.join(job.dir, 'real-input.json.gz');
if (fs.existsSync(input)) footprints = JSON.parse(zlib.gunzipSync(fs.readFileSync(input)).toString()) as Footprint[];

const sizes = footprints.length ? REAL_SIZES.built : REAL_SIZES.open;
const first = paintCell(job.half, water, footprints, sizes[0]);
let bytes = 0;
sizes.forEach((size, lod) => {
  const png = encodePng(lod ? shrink(first, sizes[0], size) : first, size), f = path.join(job.dir, `real-${lod}.png`);
  fs.writeFileSync(`${f}.tmp`, png);
  fs.renameSync(`${f}.tmp`, f);
  bytes += png.length;
});
parentPort?.postMessage({ bytes, ms: Math.round(performance.now() - t0), buildings: footprints.length });
