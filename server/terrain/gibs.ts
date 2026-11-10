import { TerrainCache } from './cache';
import { decodePng } from './png';

/**
 * NASA's Global Imagery Browse Services (GIBS, https://gibs.earthdata.nasa.gov): MODIS layers as coloured tiles on a latitude-longitude grid,
 * open to all with no login (its capabilities say "Fees: none, AccessConstraints: none"). Each layer's colours stand for values by a published
 * colour map, one colour each, so a tile's pixels can be read back as the values. Tiles and colour maps are kept in the terrain cache under gibs/.
 *
 * NASA asks for this acknowledgement: "We acknowledge the use of imagery provided by services from NASA's Global Imagery Browse Services (GIBS),
 * part of NASA's Earth Science Data and Information System (ESDIS)."
 */
export const GIBS = 'https://gibs.earthdata.nasa.gov';

export interface GibsLayer {
  id: string;
  /** Its grid of tiles ('500m', '1km', '2km'), and its colour map's file. */
  matrix: string; colormap: string;
}
export const IGBP: GibsLayer = { id: 'MODIS_Combined_L3_IGBP_Land_Cover_Type_Annual', matrix: '500m', colormap: 'MODIS_IGBP_Land_Cover_Type' };
export const NDVI: GibsLayer = { id: 'MODIS_Terra_L3_NDVI_Monthly', matrix: '1km', colormap: 'MODIS_L3_NDVI' };
export const SNOW: GibsLayer = { id: 'MODIS_Terra_L3_Snow_Cover_Monthly_Average_Pct', matrix: '2km', colormap: 'MODIS_NDSI_Snow_Cover' };

/** Degrees a pixel at a zoom of the EPSG:4326 grid: 0.5625 at 0 (a 512 px tile is 288 degrees), half that each zoom in. */
export const degreesAt = (z: number): number => 0.5625 / 2 ** z;
/** Tiles across and down at a zoom (the last ones run past the edge of the Earth). */
export const tilesAt = (z: number): { across: number; down: number } => ({ across: Math.ceil(360 / (512 * degreesAt(z))), down: Math.ceil(180 / (512 * degreesAt(z))) });

/**
 * A colour map read: each colour to its value. A value is the class's number (1 up, in the order listed) for a map of classes, or the middle of
 * its range ("[0.5701,0.5776)") or the number itself ("[42]"). Transparent colours (no data) are left out.
 */
export function parseColormap(xml: string): Map<number, number> {
  const out = new Map<number, number>();
  let k = 0;
  for (const m of xml.matchAll(/<ColorMapEntry\s+([^>]*?)\/?>/g)) {
    const at = (name: string) => new RegExp(`${name}="([^"]*)"`).exec(m[1])?.[1];
    const rgb = at('rgb')?.split(',').map(Number), value = at('value');
    k++;
    if (!rgb || rgb.length !== 3 || at('transparent') === 'true') continue;
    let v = k;
    if (value !== undefined) {
      const nums = value.replace(/[[\]()]/g, '').split(',').map(Number);
      v = nums.length === 2 ? (nums[0] + nums[1]) / 2 : nums[0];
    }
    out.set((rgb[0] << 16) | (rgb[1] << 8) | rgb[2], v);
  }
  return out;
}

export class Gibs {
  private maps = new Map<string, Promise<Map<number, number>>>();
  constructor(private readonly cache: TerrainCache, private readonly fetcher: typeof fetch = fetch) {}

  private async get(url: string, rel: string): Promise<Uint8Array | null> {
    const had = this.cache.read(rel);
    if (had) return had.length ? new Uint8Array(had) : null;
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await this.fetcher(url, { signal: AbortSignal.timeout(60_000) });
        // (a tile with nothing in it, or a date the layer lacks: kept as empty, so it isn't asked for again)
        if (r.status === 404 || r.status === 400) { this.cache.write(rel, new Uint8Array(0)); return null; }
        if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
        const b = new Uint8Array(await r.arrayBuffer());
        this.cache.write(rel, b);
        return b;
      } catch (e) {
        if (attempt >= 2) throw e;
        await new Promise((res) => setTimeout(res, 1500 * (attempt + 1)));
      }
    }
  }

  colormap(layer: GibsLayer): Promise<Map<number, number>> {
    let p = this.maps.get(layer.colormap);
    if (!p) {
      p = this.get(`${GIBS}/colormaps/v1.0/${layer.colormap}.xml`, `gibs/colormaps/${layer.colormap}.xml`).then((b) => {
        if (!b) throw new Error(`No colour map for ${layer.id}.`);
        return parseColormap(Buffer.from(b).toString('utf8'));
      });
      p.catch(() => this.maps.delete(layer.colormap));
      this.maps.set(layer.colormap, p);
    }
    return p;
  }

  /** One tile's values, 512 x 512 row by row from the north-west (NaN where there is no data), or null if the tile has none. */
  async tile(layer: GibsLayer, time: string, z: number, row: number, col: number): Promise<Float32Array | null> {
    const png = await this.get(`${GIBS}/wmts/epsg4326/best/${layer.id}/default/${time}/${layer.matrix}/${z}/${row}/${col}.png`, `gibs/${layer.id}/${time}/${z}/${row}/${col}.png`);
    if (!png) return null;
    const map = await this.colormap(layer), img = decodePng(png), out = new Float32Array(img.width * img.height);
    for (let i = 0; i < out.length; i++) {
      const v = map.get((img.rgb[i * 3] << 16) | (img.rgb[i * 3 + 1] << 8) | img.rgb[i * 3 + 2]);
      out[i] = v === undefined ? NaN : v;
    }
    return out;
  }

  /**
   * A whole layer at a zoom as one grid of values, the Earth from -180 to 180 and 90 to -90, `degreesAt(z)` a pixel. `ask` tiles at a time.
   */
  async world(layer: GibsLayer, time: string, z: number, ask = 4, onTile?: (done: number, all: number) => void): Promise<{ width: number; height: number; values: Float32Array }> {
    const d = degreesAt(z), width = Math.round(360 / d), height = Math.round(180 / d), values = new Float32Array(width * height).fill(NaN), { across, down } = tilesAt(z);
    const jobs: [number, number][] = [];
    for (let r = 0; r < down; r++) for (let c = 0; c < across; c++) jobs.push([r, c]);
    let done = 0;
    const run = async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const [r, c] = job, t = await this.tile(layer, time, z, r, c);
        if (t) for (let y = 0; y < 512; y++) {
          const gy = r * 512 + y;
          if (gy >= height) break;
          for (let x = 0; x < 512; x++) { const gx = c * 512 + x; if (gx < width) values[gy * width + gx] = t[y * 512 + x]; }
        }
        onTile?.(++done, across * down);
      }
    };
    await Promise.all(Array.from({ length: ask }, run));
    return { width, height, values };
  }
}
