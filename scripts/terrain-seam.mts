// How well two generated cities meet: node --import tsx scripts/terrain-seam.mts a.json b.json
// Walks the edges facing each other and, where both squares draw the same place on Earth, compares water and height.
// Also says how far the squares overlap or leave a wedge: they are flat squares in frames turned against each other.
import fs from 'node:fs';
import { fromLocal, toLocal, type LatLon } from '../src/world/geo';
import { dome, HILLS } from '../src/world/hills';
import { terrainWater, type GeneratedTerrain } from '../src/world/terrainMap';

const [a, b] = process.argv.slice(2, 4).map((f) => JSON.parse(fs.readFileSync(f, 'utf8')) as GeneratedTerrain);
const height = (t: GeneratedTerrain, p: LatLon) => {
  const q = toLocal(t.map.origin, p, t.map.scale);
  return Math.min(HILLS.maxH, t.stamps.reduce((s, m) => s + m.h * dome(Math.hypot(q.x - m.x, q.y - m.y), m.r), 0));
};
const wa = terrainWater(a), wb = terrainWater(b);
const depth = (t: GeneratedTerrain, s: typeof wa, p: LatLon) => { const q = toLocal(t.map.origin, p, t.map.scale); return s.grid(q.x, q.y, 1, 1, 1)[0]; };
const on = (t: GeneratedTerrain, p: LatLon) => { const q = toLocal(t.map.origin, p, t.map.scale); return Math.abs(q.x) <= t.map.half && Math.abs(q.y) <= t.map.half; };

let both = 0, wet = 0, hilly = 0, worstH = 0, worstW = 0, shoreFlips = 0, widest = 0;
for (const [m, o] of [[a, b], [b, a]] as const) {
  const c = toLocal(m.map.origin, o.map.origin, m.map.scale), east = Math.abs(c.x) > Math.abs(c.y), h = m.map.half;
  for (let k = 0; k <= 1000; k++) {
    const along = -h + (k / 1000) * 2 * h, side = (east ? Math.sign(c.x) : Math.sign(c.y)) * (h - 0.5);
    const p = fromLocal(m.map.origin, east ? { x: side, y: along } : { x: along, y: side }, m.map.scale);
    const q = toLocal(o.map.origin, p, o.map.scale);
    widest = Math.max(widest, (east ? Math.abs(q.x) : Math.abs(q.y)) - o.map.half);
    if (!on(o, p)) continue;
    both++;
    const da = depth(a, wa, p), db = depth(b, wb, p), ha = height(a, p), hb = height(b, p);
    if (da > 0 || db > 0) wet++;
    if (ha > HILLS.flat) hilly++;
    if (da > 0 !== db > 0) shoreFlips++;
    worstW = Math.max(worstW, Math.abs(da - db));
    worstH = Math.max(worstH, Math.abs(ha - hb));
  }
}
console.log(JSON.stringify({ a: a.map.id, b: b.map.id, comparedPoints: both, wetPoints: wet, hillyPoints: hilly, worstHeightMetres: +worstH.toFixed(3), worstWaterDepthMetres: +worstW.toFixed(3), wetDryDisagreements: shoreFlips, widestWedgeMapMetres: +widest.toFixed(1) }, null, 1));
