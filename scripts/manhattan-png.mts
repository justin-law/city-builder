// Draw New York's Manhattan as built (water, roads, buildings, stations) to a PNG, for checking the layout by eye:
//   node --import tsx scripts/manhattan-png.mts out.png [x0 y0 x1 y1 width] [out2.png x0 y0 x1 y1 width ...]
// (with no box, the whole island and the near shores)
import fs from 'node:fs';
import zlib from 'node:zlib';
import { bez } from '../src/net/geometry';
import { setMap } from '../src/world/maps';
import { buildNYC } from '../src/world/region';
import { waterDepth } from '../src/world/water';
import { World } from '../src/world/world';

const args = process.argv.slice(2);
setMap('nyc');
const w = new World();
const t0 = performance.now();
buildNYC(w, { fullManhattan: true });
console.log(`built in ${Math.round(performance.now() - t0)} ms: ${w.net.segs.size} segments, ${w.buildings.size} buildings, ${w.routes.length} lines`);
const crc = (b: Buffer) => { let c = ~0; for (const v of b) { c ^= v; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
const chunk = (t: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
for (let g = 0; g < Math.max(1, Math.ceil(args.length / 6)); g++) {
const [out = 'manhattan.png', ...rest] = args.slice(g * 6, g * 6 + 6);
const [x0, y0, x1, y1] = rest.length >= 4 ? rest.slice(0, 4).map(Number) : [-4500, -200, 5800, 16600];
const W = Number(rest[4] ?? 1200), H = Math.round((W * (y1 - y0)) / (x1 - x0));
const px = Buffer.alloc((W * 3 + 1) * H);
const put = (c: number, r: number, col: number[]) => { if (c >= 0 && c < W && r >= 0 && r < H) px.set(col, r * (W * 3 + 1) + 1 + c * 3); };
const toPx = (x: number, y: number) => [Math.round(((x - x0) / (x1 - x0)) * W), Math.round(((y1 - y) / (y1 - y0)) * H)];
for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
  const x = x0 + ((c + 0.5) / W) * (x1 - x0), y = y1 - ((r + 0.5) / H) * (y1 - y0), d = waterDepth(x, y);
  put(c, r, d > 0 ? [120, 170, 215] : [236, 233, 222]);
}
const KIND: Record<string, number[]> = { tower: [70, 80, 110], office: [70, 80, 110], smalloffice: [110, 120, 150], apartments: [190, 120, 90], walkup: [205, 150, 110], rowhouse: [215, 170, 120], storefront: [120, 160, 200], shops: [120, 160, 200], park: [110, 180, 100] };
for (const b of w.buildings.values()) {
  const col = KIND[b.kind] ?? [160, 160, 160];
  for (let i = 0; i <= b.w; i += 2) for (let j = 0; j <= b.d; j += 2) {
    const x = b.ox + b.ux * (i - b.w / 2) + b.vx * j, y = b.oy + b.uy * (i - b.w / 2) + b.vy * j;
    const [c, r] = toPx(x, y); put(c, r, col);
  }
}
const ROAD: Record<string, number[]> = { street: [40, 40, 40], avenue: [20, 20, 120], stroad: [120, 0, 120], highway: [200, 120, 40], ramp: [220, 160, 60], ring: [90, 90, 90] };
for (const s of w.net.segs.values()) {
  const c = w.net.cubic(s), col = s.tunnel ? [150, 60, 150] : s.bridge ? [180, 60, 60] : ROAD[s.type];
  const L = Math.hypot(c.p3.x - c.p0.x, c.p3.y - c.p0.y), n = Math.max(2, Math.ceil(L / 3));
  const thick = s.type === 'street' ? 0 : 1;
  for (let k = 0; k <= n; k++) { const p = bez(c, k / n), [cc, rr] = toPx(p.x, p.y); for (let a = -thick; a <= thick; a++) for (let b = -thick; b <= thick; b++) put(cc + a, rr + b, col); }
}
for (const r of w.routes) {
  const col = [parseInt(r.color.slice(1, 3), 16), parseInt(r.color.slice(3, 5), 16), parseInt(r.color.slice(5, 7), 16)];
  r.stops.forEach((s, k) => {
    const nx = r.stops[(k + 1) % r.stops.length];
    for (let i = 0; i <= 60; i++) { const [c, rr] = toPx(s.x + ((nx.x - s.x) * i) / 60, s.y + ((nx.y - s.y) * i) / 60); put(c, rr, col); }
    const [c, rr] = toPx(s.x, s.y);
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) put(c + a, rr + b, col);
  });
}
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
fs.writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(px)), chunk('IEND', Buffer.alloc(0))]));
console.log(`wrote ${out} (${W}x${H})`);
}
