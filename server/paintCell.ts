import zlib from 'node:zlib';
import type { WaterSource } from '../src/world/water';

/**
 * A cell's real look from far off, as data rather than colours (the browser colours it, so that one picture is right by day and by night, on the map
 * and on the globe): red is water, blue how built up, green what kind of building. Drawn from its survey and its buildings, with no graphics card.
 * Three sizes: footprints show in the first; in the others a city is a soft patch whose strength goes by how much of it there is.
 */
export const REAL_SIZES = { built: [2048, 512, 128], open: [1024, 512, 128] } as const;

/** A building's class in the picture's green. */
export const RESIDENTIAL = 0, COMMERCIAL = 128, INDUSTRIAL = 255;
const INDUSTRY = new Set(['warehouse', 'factory', 'seaport', 'railyard', 'airport', 'mine', 'forestry', 'power', 'waterworks', 'sewage', 'landfill', 'recycling', 'incinerator', 'nuclear', 'watertreatment', 'sewageplant', 'wastepark', 'datacenter']);
const COMMERCE = new Set(['megamart', 'office', 'tower', 'strip', 'shops', 'burger', 'gas', 'college', 'school', 'primary', 'hospital']);
export const classOfBuilding = (kind: string): number => (INDUSTRY.has(kind) ? INDUSTRIAL : COMMERCE.has(kind) ? COMMERCIAL : RESIDENTIAL);

/** A building as the painter wants it: [class, then its four corners in the cell's metres]. */
export type Footprint = number[];

/** What the first level comes out as: its pixels, row 0 at the north. */
export function paintCell(half: number, water: WaterSource | null, footprints: Footprint[], size: number): Uint8Array {
  const rgb = new Uint8Array(size * size * 3), step = (half * 2) / size;
  if (water) {
    const ROWS = 64;
    for (let j0 = 0; j0 < size; j0 += ROWS) {
      const rows = Math.min(ROWS, size - j0), g = water.grid(-half + step / 2, -half + (j0 + 0.5) * step, step, size, rows);
      for (let j = 0; j < rows; j++) {
        const out = (size - 1 - (j0 + j)) * size * 3;
        // (metres inside the water, to how much of a pixel is: a shore comes out soft)
        for (let i = 0; i < size; i++) rgb[out + i * 3] = Math.max(0, Math.min(255, Math.round((g[j * size + i] / step + 0.5) * 255)));
      }
    }
  }
  const px = (x: number) => (x + half) / step, py = (y: number) => (half - y) / step;
  for (const f of footprints) {
    const cls = f[0], xs = [px(f[1]), px(f[3]), px(f[5]), px(f[7])], ys = [py(f[2]), py(f[4]), py(f[6]), py(f[8])];
    let drawn = false;
    const y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(size - 1, Math.ceil(Math.max(...ys)));
    for (let y = y0; y <= y1; y++) {
      // (a convex shape: where its edges cross this row)
      let lo = Infinity, hi = -Infinity;
      const c = y + 0.5;
      for (let k = 0; k < 4; k++) {
        const a = k, b = (k + 1) % 4;
        if ((ys[a] <= c) === (ys[b] <= c)) continue;
        const x = xs[a] + ((c - ys[a]) / (ys[b] - ys[a])) * (xs[b] - xs[a]);
        lo = Math.min(lo, x); hi = Math.max(hi, x);
      }
      for (let x = Math.max(0, Math.round(lo)); x < Math.min(size, Math.round(hi)); x++) { const q = (y * size + x) * 3; rgb[q + 1] = cls; rgb[q + 2] = 255; drawn = true; }
    }
    // (smaller than a pixel: still there)
    if (!drawn) {
      const x = Math.floor((xs[0] + xs[1] + xs[2] + xs[3]) / 4), y = Math.floor((ys[0] + ys[1] + ys[2] + ys[3]) / 4);
      if (x >= 0 && y >= 0 && x < size && y < size) { const q = (y * size + x) * 3; rgb[q + 1] = cls; rgb[q + 2] = 255; }
    }
  }
  return rgb;
}

/**
 * A smaller level: water on average, and blue the square root of how much is built, so that a dense city shows from far off and a lone house barely
 * does. Green goes by what is built there.
 */
export function shrink(rgb: Uint8Array, size: number, to: number): Uint8Array {
  const f = Math.round(size / to), out = new Uint8Array(to * to * 3), n = f * f;
  for (let j = 0; j < to; j++) for (let i = 0; i < to; i++) {
    let r = 0, b = 0, g = 0;
    for (let y = j * f; y < (j + 1) * f; y++) for (let x = i * f; x < (i + 1) * f; x++) {
      const q = (y * size + x) * 3;
      r += rgb[q];
      if (rgb[q + 2]) { b += rgb[q + 2]; g += rgb[q + 1] * rgb[q + 2]; }
    }
    const q = (j * to + i) * 3;
    out[q] = Math.round(r / n);
    out[q + 1] = b ? Math.round(g / b) : 0;
    out[q + 2] = Math.round(Math.sqrt(b / n / 255) * 255);
  }
  return out;
}

const CRC = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
const crc = (b: Uint8Array) => { let c = -1; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const body = Buffer.concat([head.subarray(4), data]), tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc(body), 0);
  return Buffer.concat([head.subarray(0, 4), body, tail]);
}

/** A picture as a PNG: nothing but what the file needs, with each row as the difference from the one before (land and sea are mostly the same as the row above). */
export function encodePng(rgb: Uint8Array, size: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; // (8 bits, red green blue)
  const stride = size * 3, raw = Buffer.alloc((stride + 1) * size);
  for (let j = 0; j < size; j++) {
    const at = j * (stride + 1), row = j * stride;
    raw[at] = j ? 2 : 0;
    for (let i = 0; i < stride; i++) raw[at + 1 + i] = j ? (rgb[row + i] - rgb[row - stride + i]) & 255 : rgb[row + i];
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', new Uint8Array(0))]);
}
