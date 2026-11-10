import path from 'node:path';
import zlib from 'node:zlib';
import { climateOf, flavourAt } from '../../src/world/climate';
import type { LatLon } from '../../src/world/geo';
import { TerrainCache } from './cache';
import { fileSource, httpSource, openTiff, TileReader, type ByteSource, type Tiff } from './tiff';

/**
 * The Köppen-Geiger climate classes of Beck et al. (2023), 1991 to 2020 at 1 km (CC BY 4.0, https://www.gloh2o.org/koppen/). The archive is
 * 130 MB; the one map used is a 7 MB entry in it, which is read out of the archive by byte range, once per server, into the terrain cache
 * (koppen/koppen_1991_2020_1km.tif, 12.5 MB).
 */
export const KOPPEN_ZIP = 'https://ndownloader.figshare.com/files/61012822';
export const KOPPEN_ENTRY = '1991_2020/koppen_geiger_0p00833333.tif';
const CACHED = 'koppen/koppen_1991_2020_1km.tif';
/** The same map at 0.1 degree (217 kB), for the whole Earth at once (scripts/bake-ground-globe.mts). */
export const KOPPEN_COARSE = { entry: '1991_2020/koppen_geiger_0p1.tif', cached: 'koppen/koppen_1991_2020_0p1.tif' };

/** One file out of a zip archive by byte ranges: the directory at its end, then the entry. */
export async function zipEntry(src: ByteSource, size: number, name: string): Promise<Uint8Array> {
  const tailLen = Math.min(size, 65557), tail = await src.read(size - tailLen, tailLen), t = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let end = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (t.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error('Not a zip archive.');
  let dirLen = t.getUint32(end + 12, true), dirAt = t.getUint32(end + 16, true);
  // ZIP64: the real numbers are in the ZIP64 end record, which a locator just before this one points to.
  if (dirAt === 0xffffffff && end >= 20 && t.getUint32(end - 20, true) === 0x07064b50) {
    const recAt = Number(t.getBigUint64(end - 12, true)), rec = new DataView((await src.read(recAt, 56)).slice().buffer);
    dirLen = Number(rec.getBigUint64(40, true)); dirAt = Number(rec.getBigUint64(48, true));
  }
  const dir = await src.read(dirAt, dirLen), d = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  for (let p = 0; p + 46 <= dir.length;) {
    if (d.getUint32(p, true) !== 0x02014b50) break;
    const method = d.getUint16(p + 10, true), nameLen = d.getUint16(p + 28, true), extraLen = d.getUint16(p + 30, true), commentLen = d.getUint16(p + 32, true);
    let packed = d.getUint32(p + 20, true), local = d.getUint32(p + 42, true);
    const entry = Buffer.from(dir.subarray(p + 46, p + 46 + nameLen)).toString('utf8');
    if (entry === name) {
      // (sizes and offsets too big for 32 bits are in the ZIP64 extra field, in this order)
      for (let x = p + 46 + nameLen; x + 4 <= p + 46 + nameLen + extraLen;) {
        const id = d.getUint16(x, true), len = d.getUint16(x + 2, true);
        if (id === 1) {
          let q = x + 4;
          if (d.getUint32(p + 24, true) === 0xffffffff) q += 8;
          if (packed === 0xffffffff) { packed = Number(d.getBigUint64(q, true)); q += 8; }
          if (local === 0xffffffff) local = Number(d.getBigUint64(q, true));
        }
        x += 4 + len;
      }
      const head = new DataView((await src.read(local, 30)).slice().buffer);
      const at = local + 30 + head.getUint16(26, true) + head.getUint16(28, true), data = await src.read(at, packed);
      if (method === 0) return data;
      if (method === 8) return new Uint8Array(zlib.inflateRawSync(data));
      throw new Error(`Zip method ${method} is not read here.`);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error(`${name} is not in the archive.`);
}

/** The Köppen map in the cache, fetched first if it isn't there. Two asking at once share one download. */
const fetching = new Map<string, Promise<string>>();
export function koppenFile(cacheDir: string, fetcher: typeof fetch = fetch, which = { entry: KOPPEN_ENTRY, cached: CACHED }): Promise<string> {
  const cache = new TerrainCache(cacheDir), file = path.join(cacheDir, which.cached);
  if (cache.read(which.cached)) return Promise.resolve(file);
  let p = fetching.get(file);
  if (!p) {
    p = (async () => {
      // (its size, from a range of one byte: the archive's store is signed for reading, so a HEAD is refused)
      const r = await fetcher(KOPPEN_ZIP, { headers: { Range: 'bytes=0-0' }, signal: AbortSignal.timeout(60_000) });
      const size = Number(r.headers.get('content-range')?.split('/')[1]);
      await r.arrayBuffer();
      if (!r.ok || !size) throw new Error(`The Köppen archive can't be had (HTTP ${r.status}).`);
      // (the archive's signed address lasts seconds: each range is asked of the archive's own address, which sends it on)
      const bytes = await zipEntry(httpSource(KOPPEN_ZIP, fetcher), size, which.entry);
      cache.write(which.cached, bytes);
      return file;
    })().finally(() => fetching.delete(file));
    fetching.set(file, p);
  }
  return p;
}

/** Classes at places, from a Köppen map (the 1 km one in the cache, or any of the archive's). */
export class Koppen {
  private constructor(private readonly tiff: Tiff, private readonly reader: TileReader) {}

  static async open(src: ByteSource): Promise<Koppen> {
    const tiff = await openTiff(src);
    if (!tiff.geo) throw new Error('The Köppen map says nothing of where it is.');
    return new Koppen(tiff, new TileReader(src, tiff.images[0], 96));
  }
  static async fromCache(cacheDir: string, fetcher?: typeof fetch): Promise<Koppen> {
    const file = await koppenFile(cacheDir, fetcher);
    return (opened.get(file) ?? opened.set(file, Koppen.open(fileSource(file))).get(file))!;
  }

  /** The class at a place: 1 (Af) to 30 (EF), 0 at sea. */
  classAt(p: LatLon): Promise<number> {
    const g = this.tiff.geo!;
    let lon = p.lon - 360 * Math.round(p.lon / 360);
    if (lon < g.left) lon += 360;
    return this.reader.pixel(Math.floor((lon - g.left) / g.scaleX), Math.floor((g.top - p.lat) / g.scaleY));
  }

  /** The classes over a box of latitude and longitude, read in at once, to look up without waiting. (Sea beyond the map's edges.) */
  async region(box: { south: number; north: number; west: number; east: number }): Promise<(p: LatLon) => number> {
    const g = this.tiff.geo!, img = this.tiff.images[0];
    const col = (lon: number) => Math.floor((lon - g.left) / g.scaleX), row = (lat: number) => Math.floor((g.top - lat) / g.scaleY);
    // (round the Earth: a box across the date line is two)
    const spans: [number, number][] = box.west < -180 ? [[box.west + 360, 180], [-180, box.east]] : box.east > 180 ? [[box.west, 180], [-180, box.east - 360]] : [[box.west, box.east]];
    const parts = await Promise.all(spans.map(async ([w, e]) => {
      const x0 = Math.max(0, col(w)), x1 = Math.min(img.width - 1, col(e)), y0 = Math.max(0, row(box.north)), y1 = Math.min(img.height - 1, row(box.south));
      return { x0, y0, w: x1 - x0 + 1, h: y1 - y0 + 1, px: await this.reader.box(x0, y0, x1 - x0 + 1, y1 - y0 + 1) };
    }));
    return (p) => {
      const x = col(p.lon - 360 * Math.round(p.lon / 360)), y = row(p.lat);
      for (const q of parts) if (x >= q.x0 && x < q.x0 + q.w && y >= q.y0 && y < q.y0 + q.h) return q.px[(y - q.y0) * q.w + (x - q.x0)];
      return 0;
    };
  }

  /**
   * The climate of a square of ground, from classes at n x n places over it: dryness and warmth averaged over the land (so neighbouring classes
   * blend), the commonest class, and the bare ground's flavour. Null if all of it is sea.
   */
  async square(places: LatLon[]): Promise<{ koppen: number; dryness: number; warmth: number; flavour: number } | null> {
    const count = new Map<number, number>();
    let d = 0, w = 0, n = 0;
    for (const p of places) {
      const k = await this.classAt(p);
      if (!k) continue;
      const c = climateOf(k);
      d += c.dryness; w += c.warmth; n++;
      count.set(k, (count.get(k) ?? 0) + 1);
    }
    if (!n) return null;
    const koppen = [...count].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
    return { koppen, dryness: d / n, warmth: w / n, flavour: flavourAt(places[Math.floor(places.length / 2)]) };
  }
}
const opened = new Map<string, Promise<Koppen>>();
