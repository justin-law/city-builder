// Draw the current map's water (coarse grid) to a PNG, for checking a map by eye: node --import tsx scripts/map-png.mts nyc out.png [x0 y0 x1 y1]
import fs from 'node:fs';
import zlib from 'node:zlib';
import { isMapId, setMap, seaEntries } from '../src/world/maps';
import { waterDepth, coarseDepth } from '../src/world/water';
import { MAP_HALF } from '../src/config';
import { SHARED } from '../src/world/plots';
const [id = 'nyc', out = 'map.png', ...box] = process.argv.slice(2);
if (isMapId(id)) setMap(id);
const [x0, y0, x1, y1] = box.length === 4 ? box.map(Number) : [-MAP_HALF, -MAP_HALF, MAP_HALF, MAP_HALF];
const W = 1000, H = Math.round(W * (y1 - y0) / (x1 - x0)), fine = (x1 - x0) / W < 40;
const px = Buffer.alloc((W * 3 + 1) * H);
for (let r = 0; r < H; r++) {
  px[r * (W * 3 + 1)] = 0;
  for (let c = 0; c < W; c++) {
    const x = x0 + ((c + 0.5) / W) * (x1 - x0), y = y1 - ((r + 0.5) / H) * (y1 - y0);
    const d = fine ? waterDepth(x, y) : coarseDepth(x, y);
    const col = d > 28 ? [44, 130, 198] : d > 9 ? [63, 166, 220] : d > 0 ? [108, 203, 230] : d > -7 ? [227, 210, 154] : [134, 186, 104];
    px.set(col, r * (W * 3 + 1) + 1 + c * 3);
  }
}
const dot = (x: number, y: number, col: number[], s = 2) => {
  const c = Math.round(((x - x0) / (x1 - x0)) * W), r = Math.round(((y1 - y) / (y1 - y0)) * H);
  for (let a = -s; a <= s; a++) for (let b = -s; b <= s; b++) if (c + a >= 0 && c + a < W && r + b >= 0 && r + b < H) px.set(col, (r + b) * (W * 3 + 1) + 1 + (c + a) * 3);
};
for (const line of SHARED.lines) for (let i = 0; i < line.length - 1; i++) for (let k = 0; k <= 200; k++) dot(line[i].x + (line[i + 1].x - line[i].x) * k / 200, line[i].y + (line[i + 1].y - line[i].y) * k / 200, [90, 90, 90], 0);
for (const e of seaEntries()) dot(e.x, e.y, [220, 30, 30], 5);
const crc = (b: Buffer) => { let c = ~0; for (const v of b) { c ^= v; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
const chunk = (t: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
fs.writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(px)), chunk('IEND', Buffer.alloc(0))]));
console.log(`wrote ${out} (${W}x${H})`);
