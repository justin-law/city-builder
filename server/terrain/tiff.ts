import fs from 'node:fs';
import zlib from 'node:zlib';

/**
 * Just enough TIFF for the land's colour (docs/LAND_COLOUR.md): one 8-bit band, tiled, uncompressed, LZW or deflate, with the GeoTIFF
 * tags that say where its pixels are on a latitude-longitude grid. That is the Köppen-Geiger map (LZW) and ESA WorldCover (cloud-optimised,
 * deflate, with overviews). Read by byte ranges, so a file on another server is only fetched where it is looked at.
 */

/** Somewhere bytes can be read from, a range at a time. */
export interface ByteSource { read(offset: number, length: number): Promise<Uint8Array> }

export const fileSource = (file: string): ByteSource => ({
  async read(offset, length) {
    const fd = await fs.promises.open(file, 'r');
    try {
      const b = Buffer.alloc(length);
      const { bytesRead } = await fd.read(b, 0, length, offset);
      return b.subarray(0, bytesRead);
    } finally { await fd.close(); }
  },
});

export const bytesSource = (bytes: Uint8Array): ByteSource => ({ read: async (offset, length) => bytes.subarray(offset, offset + length) });

/** Over HTTP by Range. `missing`: what a 404 means (a WorldCover tile that isn't there is open sea). */
export function httpSource(url: string, fetcher: typeof fetch = fetch): ByteSource {
  return {
    async read(offset, length) {
      for (let attempt = 0; ; attempt++) {
        try {
          const r = await fetcher(url, { headers: { Range: `bytes=${offset}-${offset + length - 1}` }, signal: AbortSignal.timeout(60_000) });
          if (r.status === 404) throw Object.assign(new Error(`Not found: ${url}`), { code: 'ENOENT' });
          if (r.status !== 206 && r.status !== 200) throw new Error(`HTTP ${r.status} for ${url}`);
          const b = new Uint8Array(await r.arrayBuffer());
          return r.status === 200 ? b.subarray(offset, offset + length) : b;
        } catch (e) {
          if ((e as { code?: string }).code === 'ENOENT' || attempt >= 2) throw e;
          await new Promise((res) => setTimeout(res, 1000 * (attempt + 1)));
        }
      }
    },
  };
}

/** One image in the file (the full one, or an overview of it). */
export interface TiffImage {
  width: number; height: number; tileWidth: number; tileHeight: number;
  compression: number; predictor: number;
  /** Where each tile is, row by row, and how long; read when first needed. */
  offsets: number[]; counts: number[];
}

export interface Tiff {
  images: TiffImage[];
  /** Degrees per pixel of the first image, and the corner its top-left pixel's corner sits at. */
  geo: { scaleX: number; scaleY: number; left: number; top: number } | null;
  noData: number | null;
}

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8 };
const HEAD = 65536;

/** The file's layout: every image's size and where its tiles are. */
export async function openTiff(src: ByteSource): Promise<Tiff> {
  const head = await src.read(0, HEAD);
  // Bytes from the start (a cloud-optimised file keeps all of its layout there), or read on their own where they lie further in.
  const at = async (offset: number, length: number): Promise<DataView> => {
    if (offset + length > head.length) return new DataView((await src.read(offset, length)).slice().buffer);
    return new DataView(head.buffer, head.byteOffset + offset, length);
  };
  const first = new DataView(head.buffer, head.byteOffset, 8);
  const le = first.getUint16(0) === 0x4949;
  if (first.getUint16(0) !== 0x4949 && first.getUint16(0) !== 0x4d4d) throw new Error('Not a TIFF.');
  if (first.getUint16(2, le) !== 42) throw new Error('BigTIFF is not read here.');
  const images: TiffImage[] = [];
  let geo: Tiff['geo'] = null, noData: number | null = null;
  for (let ifd = first.getUint32(4, le), guard = 0; ifd && guard < 32; guard++) {
    const n = (await at(ifd, 2)).getUint16(0, le), entries = await at(ifd + 2, n * 12 + 4);
    const tags = new Map<number, { type: number; count: number; values: () => Promise<number[]>; text: () => Promise<string> }>();
    for (let i = 0; i < n; i++) {
      const e = i * 12, tag = entries.getUint16(e, le), type = entries.getUint16(e + 2, le), count = entries.getUint32(e + 4, le), size = (TYPE_SIZE[type] ?? 1) * count;
      const where = size <= 4 ? ifd + 2 + e + 8 : entries.getUint32(e + 8, le);
      const one = (d: DataView, j: number) => type === 3 ? d.getUint16(j * 2, le) : type === 4 ? d.getUint32(j * 4, le) : type === 12 ? d.getFloat64(j * 8, le) : type === 11 ? d.getFloat32(j * 4, le) : d.getUint8(j);
      tags.set(tag, {
        type, count,
        values: async () => { const d = await at(where, size); return Array.from({ length: count }, (_, j) => one(d, j)); },
        text: async () => { const d = await at(where, size); let s = ''; for (let j = 0; j < count; j++) { const c = d.getUint8(j); if (c) s += String.fromCharCode(c); } return s; },
      });
    }
    const one = async (tag: number, dflt: number) => (tags.has(tag) ? (await tags.get(tag)!.values())[0] : dflt);
    if ((await one(258, 8)) !== 8 || (await one(277, 1)) !== 1) throw new Error('Only one 8-bit band is read here.');
    if (!tags.has(322) || !tags.has(324)) throw new Error('Only tiled TIFFs are read here.');
    images.push({
      width: await one(256, 0), height: await one(257, 0), tileWidth: await one(322, 0), tileHeight: await one(323, 0),
      compression: await one(259, 1), predictor: await one(317, 1),
      offsets: await tags.get(324)!.values(), counts: await tags.get(325)!.values(),
    });
    if (images.length === 1) {
      if (tags.has(33550) && tags.has(33922)) {
        const s = await tags.get(33550)!.values(), t = await tags.get(33922)!.values();
        geo = { scaleX: s[0], scaleY: s[1], left: t[3] - t[0] * s[0], top: t[4] + t[1] * s[1] };
      }
      if (tags.has(42113)) { const v = Number(await tags.get(42113)!.text()); if (Number.isFinite(v)) noData = v; }
    }
    ifd = entries.getUint32(n * 12, le);
  }
  return { images, geo, noData };
}

/** TIFF's LZW: codes from 9 to 12 bits, most significant bit first, widening one code early. */
export function lzwDecode(input: Uint8Array, expect: number): Uint8Array {
  const out = new Uint8Array(expect);
  let o = 0, bitPos = 0, width = 9;
  const prefix = new Int32Array(4096), suffix = new Uint8Array(4096), lengthOf = new Uint16Array(4096), first = new Uint8Array(4096);
  for (let i = 0; i < 256; i++) { prefix[i] = -1; suffix[i] = i; lengthOf[i] = 1; first[i] = i; }
  let next = 258, old = -1;
  const total = input.length * 8;
  const write = (code: number) => {
    const len = lengthOf[code];
    if (o + len > expect) { o = expect; return; }
    for (let c = code, k = o + len - 1; k >= o; k--) { out[k] = suffix[c]; c = prefix[c]; }
    o += len;
  };
  while (bitPos + width <= total && o < expect) {
    let code = 0;
    for (let k = 0; k < width; k++, bitPos++) code = (code << 1) | ((input[bitPos >> 3] >> (7 - (bitPos & 7))) & 1);
    if (code === 256) { next = 258; width = 9; old = -1; continue; }
    if (code === 257) break;
    if (old < 0) { write(code); old = code; continue; }
    if (code < next) {
      write(code);
      if (next < 4096) { prefix[next] = old; suffix[next] = first[code]; lengthOf[next] = lengthOf[old] + 1; first[next] = first[old]; next++; }
    } else {
      if (next < 4096) { prefix[next] = old; suffix[next] = first[old]; lengthOf[next] = lengthOf[old] + 1; first[next] = first[old]; next++; }
      write(code);
    }
    old = code;
    if (next + 1 >= 1 << width && width < 12) width++;
  }
  return out;
}

/** One tile's pixels, row by row (tileWidth x tileHeight), or null where the file has none. */
export async function readTile(src: ByteSource, img: TiffImage, tx: number, ty: number): Promise<Uint8Array | null> {
  const across = Math.ceil(img.width / img.tileWidth), k = ty * across + tx, off = img.offsets[k], len = img.counts[k];
  if (!len) return null;
  const raw = await src.read(off, len), size = img.tileWidth * img.tileHeight;
  let px: Uint8Array;
  if (img.compression === 1) px = raw.slice(0, size);
  else if (img.compression === 5) px = lzwDecode(raw, size);
  else if (img.compression === 8 || img.compression === 32946) px = new Uint8Array(zlib.inflateSync(raw));
  else throw new Error(`TIFF compression ${img.compression} is not read here.`);
  if (img.predictor === 2) for (let r = 0; r < img.tileHeight; r++) for (let c = 1; c < img.tileWidth; c++) px[r * img.tileWidth + c] = (px[r * img.tileWidth + c] + px[r * img.tileWidth + c - 1]) & 255;
  return px;
}

/** Pixels of an image a tile at a time, keeping the last few it read. */
export class TileReader {
  private held = new Map<string, Promise<Uint8Array | null>>();
  constructor(private readonly src: ByteSource, readonly img: TiffImage, private readonly keep = 64) {}

  tile(tx: number, ty: number): Promise<Uint8Array | null> {
    const key = `${tx},${ty}`;
    let p = this.held.get(key);
    if (p) { this.held.delete(key); this.held.set(key, p); return p; }
    p = readTile(this.src, this.img, tx, ty);
    p.catch(() => this.held.delete(key));
    this.held.set(key, p);
    while (this.held.size > this.keep) this.held.delete(this.held.keys().next().value!);
    return p;
  }

  /** A pixel, or `outside` beyond the image or where a tile is missing. */
  async pixel(x: number, y: number, outside = 0): Promise<number> {
    if (x < 0 || y < 0 || x >= this.img.width || y >= this.img.height) return outside;
    const t = await this.tile(Math.floor(x / this.img.tileWidth), Math.floor(y / this.img.tileHeight));
    return t ? t[(y % this.img.tileHeight) * this.img.tileWidth + (x % this.img.tileWidth)] : outside;
  }

  /** A box of pixels (x0..x0+w, y0..y0+h), row by row; `outside` where there are none. */
  async box(x0: number, y0: number, w: number, h: number, outside = 0): Promise<Uint8Array> {
    const out = new Uint8Array(w * h).fill(outside), { tileWidth: tw, tileHeight: th } = this.img;
    const tx0 = Math.max(0, Math.floor(x0 / tw)), ty0 = Math.max(0, Math.floor(y0 / th));
    const tx1 = Math.min(Math.ceil(this.img.width / tw) - 1, Math.floor((x0 + w - 1) / tw)), ty1 = Math.min(Math.ceil(this.img.height / th) - 1, Math.floor((y0 + h - 1) / th));
    const jobs: Promise<void>[] = [];
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
      jobs.push(this.tile(tx, ty).then((t) => {
        if (!t) return;
        for (let r = Math.max(y0, ty * th); r < Math.min(y0 + h, (ty + 1) * th, this.img.height); r++)
          for (let c = Math.max(x0, tx * tw); c < Math.min(x0 + w, (tx + 1) * tw, this.img.width); c++) out[(r - y0) * w + (c - x0)] = t[(r - ty * th) * tw + (c - tx * tw)];
      }));
    }
    await Promise.all(jobs);
    return out;
  }
}
