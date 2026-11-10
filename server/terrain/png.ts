import zlib from 'node:zlib';

/**
 * Just enough PNG for elevation tiles and previews: 8-bit RGB, RGBA or palette, not interlaced, read into plain RGB.
 * (The game has no image library on the server, and Terrarium tiles are all of this kind.)
 */
export interface Rgb { width: number; height: number; rgb: Uint8Array }

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

export function decodePng(buf: Uint8Array): Rgb {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  if (b.length < 8 || SIGNATURE.some((v, i) => b[i] !== v)) throw new Error('Not a PNG.');
  let width = 0, height = 0, depth = 0, type = 0, interlace = 0, palette: Buffer | null = null;
  const idat: Buffer[] = [];
  for (let p = 8; p + 8 <= b.length;) {
    const len = b.readUInt32BE(p), name = b.toString('latin1', p + 4, p + 8), data = b.subarray(p + 8, p + 8 + len);
    if (name === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; type = data[9]; interlace = data[12]; }
    else if (name === 'PLTE') palette = data;
    else if (name === 'IDAT') idat.push(data);
    else if (name === 'IEND') break;
    p += 12 + len;
  }
  const channels = type === 2 ? 3 : type === 6 ? 4 : type === 3 ? 1 : 0;
  if (depth !== 8 || !channels || interlace || (type === 3 && !palette)) throw new Error(`Unsupported PNG (depth ${depth}, type ${type}, interlace ${interlace}).`);
  const raw = zlib.inflateSync(Buffer.concat(idat)), stride = width * channels;
  if (raw.length < (stride + 1) * height) throw new Error('PNG is cut short.');
  const px = new Uint8Array(stride * height);
  for (let r = 0; r < height; r++) {
    const filter = raw[r * (stride + 1)], from = r * (stride + 1) + 1, at = r * stride;
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? px[at + i - channels] : 0, up = r ? px[at + i - stride] : 0, corner = r && i >= channels ? px[at + i - stride - channels] : 0;
      let add = 0;
      if (filter === 1) add = left;
      else if (filter === 2) add = up;
      else if (filter === 3) add = (left + up) >> 1;
      else if (filter === 4) {
        const e = left + up - corner, da = Math.abs(e - left), db = Math.abs(e - up), dc = Math.abs(e - corner);
        add = da <= db && da <= dc ? left : db <= dc ? up : corner;
      } else if (filter !== 0) throw new Error(`Bad PNG filter ${filter}.`);
      px[at + i] = (raw[from + i] + add) & 255;
    }
  }
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0, n = width * height; i < n; i++) {
    if (type === 3) { const c = px[i] * 3; rgb[i * 3] = palette![c]; rgb[i * 3 + 1] = palette![c + 1]; rgb[i * 3 + 2] = palette![c + 2]; }
    else { rgb[i * 3] = px[i * channels]; rgb[i * 3 + 1] = px[i * channels + 1]; rgb[i * 3 + 2] = px[i * channels + 2]; }
  }
  return { width, height, rgb };
}

const CRC = Int32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); return c; });
const crc = (b: Buffer) => { let c = ~0; for (const v of b) c = CRC[(c ^ v) & 255] ^ (c >>> 8); return ~c >>> 0; };
function chunk(name: string, data: Buffer): Buffer {
  const head = Buffer.alloc(4), body = Buffer.concat([Buffer.from(name, 'latin1'), data]), tail = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  tail.writeUInt32BE(crc(body));
  return Buffer.concat([head, body, tail]);
}

/** An RGB image as a PNG. */
export function encodePng({ width, height, rgb }: Rgb): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let r = 0; r < height; r++) raw.set(rgb.subarray(r * width * 3, (r + 1) * width * 3), r * (width * 3 + 1) + 1);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from(SIGNATURE), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** An RGBA image as a PNG, each row filtered whichever way leaves the smallest numbers (the usual guess at what packs best). */
export function encodePngRgba({ width, height, rgba }: { width: number; height: number; rgba: Uint8Array }): Buffer {
  const stride = width * 4, raw = Buffer.alloc((stride + 1) * height), trial = Buffer.alloc(stride);
  for (let r = 0; r < height; r++) {
    const at = r * (stride + 1), row = rgba.subarray(r * stride, (r + 1) * stride), above = r ? rgba.subarray((r - 1) * stride, r * stride) : null;
    let best = -1, bestSum = Infinity;
    for (let f = 0; f <= 4; f++) {
      let sum = 0;
      for (let i = 0; i < stride; i++) {
        const left = i >= 4 ? row[i - 4] : 0, up = above ? above[i] : 0, corner = above && i >= 4 ? above[i - 4] : 0;
        let pred = 0;
        if (f === 1) pred = left; else if (f === 2) pred = up; else if (f === 3) pred = (left + up) >> 1;
        else if (f === 4) { const e = left + up - corner, da = Math.abs(e - left), db = Math.abs(e - up), dc = Math.abs(e - corner); pred = da <= db && da <= dc ? left : db <= dc ? up : corner; }
        const v = (row[i] - pred) & 255;
        trial[i] = v;
        sum += v < 128 ? v : 256 - v;
      }
      if (sum < bestSum) { bestSum = sum; best = f; trial.copy(raw, at + 1); }
    }
    raw[at] = best;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from(SIGNATURE), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
