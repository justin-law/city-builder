// The whole Earth's ground for the globe and the far map (docs/LAND_COLOUR.md), baked once into src/globe/:
//   node --import tsx scripts/bake-ground-globe.mts [--cache data/terrain-cache] [--year 2024] [--zoom 4]
// ground-cover-4096.png and ground-cover-2048.png: the four shares (bare, grass, trees, ice) from MODIS land cover (IGBP, NASA GIBS);
// ground-climate.png: dryness, warmth and the bare ground's flavour from the Köppen-Geiger map at 0.1 degree (Beck et al. 2023).
// Everything fetched is kept in the cache, so baking again touches no network.
import fs from 'node:fs';
import path from 'node:path';
import { TerrainCache } from '../server/terrain/cache';
import { Gibs, IGBP } from '../server/terrain/gibs';
import { climateGrid, foldIgbp } from '../server/terrain/groundGlobe';
import { Koppen, koppenFile, KOPPEN_COARSE } from '../server/terrain/koppen';
import { encodePngRgba } from '../server/terrain/png';
import { fileSource } from '../server/terrain/tiff';

const args = process.argv.slice(2), arg = (k: string) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
const cacheDir = path.resolve(arg('cache') ?? 'data/terrain-cache'), year = arg('year') ?? '2024', zoom = Number(arg('zoom') ?? 4), out = path.resolve(arg('out') ?? 'src/globe');
const t0 = Date.now(), gibs = new Gibs(new TerrainCache(cacheDir));

let last = 0;
const igbp = await gibs.world(IGBP, `${year}-01-01`, zoom, 4, (done, all) => { if (Date.now() - last > 3000 || done === all) { last = Date.now(); console.log(`land cover: ${done} of ${all} tiles`); } });
console.log(`land cover ${igbp.width} x ${igbp.height} in ${Math.round((Date.now() - t0) / 1000)} s`);
for (const width of [4096, 2048]) {
  const t = Date.now(), rgba = foldIgbp(igbp, width, width / 2), png = encodePngRgba({ width, height: width / 2, rgba });
  fs.writeFileSync(path.join(out, `ground-cover-${width}.png`), png);
  console.log(`ground-cover-${width}.png: ${Math.round(png.length / 1024)} kB, ${Date.now() - t} ms`);
}

const koppen = await Koppen.open(fileSource(await koppenFile(cacheDir, fetch, KOPPEN_COARSE)));
const at = await koppen.region({ south: -90, north: 90, west: -180, east: 180 });
{
  const t = Date.now(), width = 1024, rgba = climateGrid((lat, lon) => at({ lat, lon }), width, width / 2), png = encodePngRgba({ width, height: width / 2, rgba });
  fs.writeFileSync(path.join(out, 'ground-climate.png'), png);
  console.log(`ground-climate.png: ${Math.round(png.length / 1024)} kB, ${Date.now() - t} ms`);
}
console.log(`baked in ${Math.round((Date.now() - t0) / 1000)} s`);
