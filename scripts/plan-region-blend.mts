/**
 * A picture of blending at a region border (world/regions.ts regionAt): over the last 8 km of a cell on the Saarland's border, with France
 * across its east edge, which region's styles a building at each spot takes (by a seed of its own), in patches. Into
 * data/terrain-out/screens/regions/<label>-blend.png.
 *
 *   node --import tsx scripts/plan-region-blend.mts <label> --playwright <path to a node_modules/playwright>
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { MAPS, setMap } from '../src/world/maps';
import { cellOf } from '../src/world/plane';
import { regionAt, regionIdOf } from '../src/world/regions';

const argv = process.argv.slice(2), label = argv[0] ?? 'p3';
const pw = argv.includes('--playwright') ? path.resolve(argv[argv.indexOf('--playwright') + 1]) : 'playwright';
const c = cellOf({ lat: 49.5, lon: 6.8 }), german = regionIdOf('centralEurope'), french = regionIdOf('westernEurope');
setMap({ ...MAPS.region, id: 'border', name: 'border', onGlobe: true, origin: { lat: c.lat, lon: c.lon }, cell: { row: c.row, col: c.col }, half: c.half, region: { id: german, from: 'survey', edges: [german, french, german, german] } });
const W = 400, H = 800, x0 = c.half - 8000, span = 8000, cells: number[] = [];
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) cells.push(regionAt({ x: x0 + (i / W) * span, y: ((H / 2 - j) / H) * 2 * span }, (i * 7919) ^ (j * 104729)) === french ? 1 : 0);
const { chromium } = createRequire(import.meta.url)(pw) as typeof import('playwright');
const browser = await chromium.launch({ channel: 'chrome' }), page = await browser.newPage({ viewport: { width: W * 2 + 40, height: H + 60 } });
await page.setContent(`<canvas id=c width=${W} height=${H} style="width:${W * 2}px;height:${H}px;image-rendering:pixelated"></canvas><div style="font:14px sans-serif">red: France's styles (east edge, right) · grey: Germany's · 8 km of a cell to its border</div>`);
await page.evaluate(({ cells, W, H }) => {
  const g = (document.getElementById('c') as HTMLCanvasElement).getContext('2d')!, im = g.createImageData(W, H);
  cells.forEach((v, k) => { im.data.set(v ? [200, 70, 60, 255] : [150, 150, 145, 255], k * 4); });
  g.putImageData(im, 0, 0);
}, { cells, W, H });
const out = path.resolve('data/terrain-out/screens/regions');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, `${label}-blend.png`), await page.screenshot());
await browser.close();
