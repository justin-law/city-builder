/**
 * How fully do lots fill? Lays a downtown grid (150 m blocks of avenues),
 * zones it (CBD in the middle, shops, then apartments round it, houses at the
 * edge), builds every zone out until no more lots fit, and prints, for each zone,
 * how much of the land between the roads is under a building (roof cover)
 * and inside some lot (lot cover). The region's own downtown is measured too.
 *
 *   node --import tsx scripts/measure-lots.mts [misses]
 *
 * (misses: how many placements in a row must fail before a zone counts as built out; default 30)
 */
import { straight } from '../src/net/geometry';
import type { Building } from '../src/world/buildings';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';
import { setZone, zoneOf, type ZoneId } from '../src/world/zoning';
import { coverage } from '../src/world/lotfill';

// ---- a grown downtown
const w = new World();
const X0 = -1500, N = 8, B = 150; // 8 x 8 blocks, 150 m apart, centred on (-900, 0)
for (let k = 0; k <= N; k++) {
  w.addRoad(straight({ x: X0 + k * B, y: -600 }, { x: X0 + k * B, y: 600 }), 'avenue', 0);
  w.addRoad(straight({ x: X0, y: -600 + k * B }, { x: X0 + N * B, y: -600 + k * B }), 'avenue', 0);
}
w.commit();
const C = { x: X0 + (N * B) / 2, y: 0 };
const ring = (p: { x: number; y: number }) => Math.max(Math.abs(p.x - C.x), Math.abs(p.y - C.y));
const zoneAt = (p: { x: number; y: number }): ZoneId => { const r = ring(p); return r < 150 ? 'com-high' : r < 300 ? 'com-med' : r < 450 ? 'res-high' : 'res-low'; };
// (each side of a road takes the zone of the block it faces)
for (const s of w.net.segs.values()) for (const side of [1, -1] as const) {
  const c = w.net.cubic(s), m = w.net.pointAt(s, 0.5), dx = c.p3.x - c.p0.x, dy = c.p3.y - c.p0.y, l = Math.hypot(dx, dy);
  setZone(s, side, zoneAt({ x: m.x + (dy / l) * 30 * side, y: m.y - (dx / l) * 30 * side })); // (side 1 is the right: see right() in geometry.ts)
}
w.commit();
// Build every zone out until developers can find no more room (what a built-up city looks like), then fill the gaps.
const g = w.growth;
const MISSES = Number(process.argv[2] ?? 30);
const saturate = (place: () => unknown) => { for (let miss = 0; miss < MISSES;) { if (place()) { miss = 0; w.commit(); } else miss++; } };
saturate(() => g.placeCommercial('tower', undefined, 500, undefined, 'com-high') ?? g.placeCommercial('office', undefined, 500, undefined, 'com-high'));
saturate(() => g.placeCommercial(['smalloffice', 'shops', 'storefront'][w.buildings.size % 3] as 'shops') ?? g.placeCommercial('shops') ?? g.placeCommercial('smalloffice'));
saturate(() => g.placeCommercial('apartments'));
saturate(() => g.placeHome());
g.demand = { r: 1, c: 1, o: 1, i: 1 };
saturate(() => g.infill() ?? (g.deepenGardens() || null));

const zoneOfB = (b: Building) => (b.access ? zoneOf(w.net.segs.get(b.access.seg)!, b.access.side) : undefined);
console.log(`Built-out downtown: ${w.buildings.size} buildings`);
for (const z of ['com-high', 'res-high', 'com-med', 'res-low'] as ZoneId[]) {
  // the blocks wholly inside this zone's band
  const blocks: { x0: number; y0: number }[] = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const c = { x: X0 + i * B + B / 2, y: -600 + j * B + B / 2 };
    if (zoneAt(c) === z) blocks.push({ x0: X0 + i * B, y0: -600 + j * B });
  }
  const list = [...w.buildings.values()].filter((b) => zoneOfB(b) === z);
  const cv = coverage(w.net, list, blocks.map((b) => ({ x0: b.x0, y0: b.y0, x1: b.x0 + B, y1: b.y0 + B })));
  const kinds = new Map<string, number>(); for (const b of list) { const k = `${b.kind}${b.size ? `:${b.size}` : ''}`; kinds.set(k, (kinds.get(k) ?? 0) + 1); } // (kind:size for models other than the standard one)
  const jobs = list.reduce((a, b) => a + b.jobs, 0), homes = list.reduce((a, b) => a + b.households, 0);
  console.log(`  ${z.padEnd(9)} ${String(blocks.length).padStart(2)} blocks  roof ${(cv.roof * 100).toFixed(0).padStart(3)}%  lot ${(cv.lot * 100).toFixed(0).padStart(3)}%  jobs ${String(jobs).padStart(5)}  homes ${String(homes).padStart(5)}   ${[...kinds].map(([k, n]) => `${k} ${n}`).join(', ')}`);
}

const stats = new Map<string, number[]>();
for (const b of w.buildings.values()) { const a = stats.get(b.kind) ?? [0, 0, 0, 0]; a[0]++; a[1] += b.w; a[2] += b.d; a[3] += b.blocks.length; stats.set(b.kind, a); }
console.log('  average lot (w x d) and blocks: ' + [...stats].map(([k, a]) => `${k} ${(a[1] / a[0]).toFixed(0)}x${(a[2] / a[0]).toFixed(0)} ${(a[3] / a[0]).toFixed(0)}`).join(', '));

// ---- the region's downtown, as it stands on day one
const r = new World();
buildRegion(r);
const XS = [-950, -800, -650, -500, -350, -200, -50], YS = [-450, -300, -150, 0, 150, 300, 450];
const rb: { x0: number; y0: number; x1: number; y1: number }[] = [];
for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) rb.push({ x0: XS[i], y0: YS[j], x1: XS[i + 1], y1: YS[j + 1] });
const cv = coverage(r.net, [...r.buildings.values()], rb);
console.log(`Region downtown (36 blocks): roof ${(cv.roof * 100).toFixed(0)}%  lot ${(cv.lot * 100).toFixed(0)}%`);
