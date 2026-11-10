// The whole Earth's ground for the globe and the far map (docs/LAND_COLOUR.md), baked once into src/globe/:
//   node --import tsx scripts/bake-ground-globe.mts [--cache data/terrain-cache] [--year 2024] [--zoom 4]
// ground-cover-4096.png and ground-cover-2048.png: the four shares (bare, grass, trees, ice) from MODIS land cover (IGBP, NASA GIBS);
// ground-climate.png: dryness, warmth and the bare ground's flavour from the Köppen-Geiger map at 0.1 degree (Beck et al. 2023).
// ground-season.png: 12 months of browning and snow from NASA MODIS monthly NDVI and snow cover (GIBS), for the seasons far off.
// Everything fetched is kept in the cache, so baking again touches no network.
import fs from 'node:fs';
import path from 'node:path';
import { TerrainCache } from '../server/terrain/cache';
import { Gibs, IGBP, NDVI, SNOW } from '../server/terrain/gibs';
import { ATLAS_COLS, ATLAS_ROWS, climateGrid, foldIgbp, seasonAtlas } from '../server/terrain/groundGlobe';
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
// The seasons: 12 months of NASA's monthly NDVI and snow (2024; a month GIBS lacks from 2023), zoom 1 (0.28 degree), into one atlas.
{
  const t = Date.now(), ndvi = [], snow = [];
  for (let m = 1; m <= 12; m++) {
    const month = async (layer: typeof NDVI) => {
      for (const y of [2024, 2023]) { const g = await gibs.world(layer, `${y}-${String(m).padStart(2, '0')}-01`, 1); if (g.values.some(Number.isFinite)) return g; }
      throw new Error(`No ${layer.id} for month ${m}.`);
    };
    ndvi.push(await month(NDVI));
    snow.push(await month(SNOW));
  }
  const w = 512, h = 256, rgba = seasonAtlas(ndvi, snow, w, h), png = encodePngRgba({ width: w * ATLAS_COLS, height: h * ATLAS_ROWS, rgba });
  fs.writeFileSync(path.join(out, 'ground-season.png'), png);
  console.log(`ground-season.png: ${Math.round(png.length / 1024)} kB, ${Math.round((Date.now() - t) / 1000)} s`);
}
console.log(`baked in ${Math.round((Date.now() - t0) / 1000)} s`);
