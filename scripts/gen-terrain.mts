// Make the map for a real place, and draw what the game will make of it. Water on flat land, unless --hills:
//   node --import tsx scripts/gen-terrain.mts --lat 37.77 --lon -122.42 [--scale 1] [--name "San Francisco"] [--out dir] [--cache dir] [--refresh] [--no-preview] [--hills]
//   node --import tsx scripts/gen-terrain.mts --cell -3,-120 [--scale 1] [--name Next]
// A city is one whole 50 km cell of the grid (src/world/grid.ts): a place is snapped to the middle of the cell it is in.
// The JSON is what scripts/add-city.mts takes on the shard host: { map, outlines }, plus sea, a report and the hills' stamps.
// Those are empty without --hills, which also fetches elevation tiles and isn't ready for a whole cell (docs/TERRAIN_GEN.md).
// --plane: the cell of the plane (world/plane.ts) the place is in, as the live server makes them; --ground adds what the ground is made of,
// for its colour (docs/LAND_COLOUR.md), and writes <name>-ground.png beside the preview.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { bareColour, grassColour, KOPPEN, PALETTE, treeColour } from '../src/world/climate';
import { decodeRgbaPng } from '../src/world/groundMap';
import { encodePng } from '../server/terrain/png';
import { generateTerrain } from '../server/terrain/generate';
import { greatCircle, toLocal } from '../src/world/geo';
import { hillHeight, setHills } from '../src/world/hills';
import { setMap } from '../src/world/maps';
import { registerTerrain, terrainWater, type GeneratedTerrain } from '../src/world/terrainMap';
import { coarseDepth, waterDepth } from '../src/world/water';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const has = (name: string) => process.argv.includes(`--${name}`);

/** The map as the game itself reads it: its water and height functions, lit from the north-west. */
function preview(t: GeneratedTerrain, file: string): void {
  registerTerrain(t);
  setMap(t.map);
  const a = Date.now();
  setHills(t.stamps);
  console.log(`setHills: ${Date.now() - a} ms`);
  const W = 1000, half = t.map.half, m = (half * 2) / W, fine = m < 40, rgb = new Uint8Array(W * W * 3);
  for (let r = 0; r < W; r++) for (let c = 0; c < W; c++) {
    const x = -half + (c + 0.5) * m, y = half - (r + 0.5) * m;
    const d = fine ? waterDepth(x, y) : coarseDepth(x, y), h = hillHeight(x, y);
    let col: number[];
    if (d > 0) col = d > 28 ? [44, 130, 198] : d > 9 ? [63, 166, 220] : [108, 203, 230];
    else if (d > -7) col = [227, 210, 154];
    else if (h < 0.6) col = [134, 186, 104];
    else {
      const k = Math.min(1, h / 48), shade = Math.max(0.55, Math.min(1.35, 1 + ((hillHeight(x - m, y + m) - hillHeight(x + m, y - m)) / (2 * m)) * -6));
      col = [150 + 70 * k, 165 - 10 * k, 95 + 60 * k].map((v) => Math.min(255, v * shade));
    }
    rgb.set(col, (r * W + c) * 3);
  }
  fs.writeFileSync(file, encodePng({ width: W, height: W, rgb }));
}

const lat = Number(arg('lat')), lon = Number(arg('lon')), cell = arg('cell')?.split(',').map(Number), scale = arg('scale') ? Number(arg('scale')) : undefined;
if (!(cell?.length === 2 && cell.every(Number.isInteger)) && (!Number.isFinite(lat) || !Number.isFinite(lon))) {
  console.error('Usage: node --import tsx scripts/gen-terrain.mts (--lat 37.77 --lon -122.42 | --cell row,col) [--scale 1] [--name X] [--out dir] [--cache dir] [--refresh] [--no-preview] [--hills] [--plane] [--ground]');
  process.exit(1);
}
const started = Date.now();
const t = await generateTerrain({ ...(cell ? { row: cell[0], col: cell[1] } : { lat, lon }), scale, name: arg('name'), hills: has('hills'), plane: has('plane'), ground: has('ground') }, {
  cacheDir: arg('cache'), refresh: has('refresh'), log: (s) => console.log(s),
});
const secs = (Date.now() - started) / 1000;
const out = arg('out') ?? 'data/terrain-out', stem = (arg('name') ?? t.map.water.replace(/[^\w.-]+/g, '_')).replace(/\s+/g, '-').toLowerCase();
fs.mkdirSync(out, { recursive: true });
const json = path.join(out, `${stem}.json`), text = JSON.stringify(t);
fs.writeFileSync(json, text);
const verts = (rings: [number, number][][]) => rings.reduce((s, r) => s + r.length, 0);
const requested = cell ? null : { lat, lon }, o = t.map.origin;
console.log(JSON.stringify({
  requested, cellCentre: o, map: t.map.id, offset: requested ? `${(greatCircle(requested, o) / 1000).toFixed(1)} km` : null,
  file: json, kB: Math.round(text.length / 1024), seconds: secs, stamps: t.stamps.length, downtown: t.map.downtown,
  land: `${t.outlines.land.length} rings, ${verts(t.outlines.land)} pts`, water: `${t.outlines.water.length} rings, ${verts(t.outlines.water)} pts`,
  islands: `${t.outlines.islands.length} rings`, channels: `${t.outlines.channels.length} lines, ${t.outlines.channels.reduce((s, c) => s + c.length, 0)} pts`, sea: t.sea, ...t.report,
}, null, 1));
// What outlines.ts will make of this: it cuts every edge into 24 m pieces (of the map's metres), and spreads a whole ring into Math.min.
{
  const length = (r: [number, number][], closed: boolean) => {
    let s = 0;
    const P = r.map(([lon, lat]) => toLocal(t.map.origin, { lat, lon }, t.map.scale));
    for (let i = 0; i + 1 < P.length; i++) s += Math.hypot(P[i + 1].x - P[i].x, P[i + 1].y - P[i].y);
    if (closed && P.length > 1) s += Math.hypot(P[0].x - P[P.length - 1].x, P[0].y - P[P.length - 1].y);
    return s;
  };
  const rings = [...t.outlines.land, ...t.outlines.water, ...t.outlines.islands].map((r) => length(r, true) / 24);
  const a = Date.now(), w = terrainWater(t), built = Date.now() - a, half = t.map.half, n = Math.ceil((half * 2) / 64) + 1;
  const b = Date.now();
  w.grid(-half, -half, 64, n, n);
  console.log(JSON.stringify({
    edgePieces: Math.round(rings.reduce((x, y) => x + y, 0)), biggestRingPieces: Math.round(Math.max(0, ...rings)),
    riverSamples: Math.round(t.outlines.channels.reduce((s, c) => s + length(c.map(([lon, lat]) => [lon, lat] as [number, number]), false) / 6, 0)),
    waterBuildMs: built, coarseGridMs: Date.now() - b,
  }));
}
if (!has('no-preview')) {
  const png = path.join(out, `${stem}.png`);
  preview(t, png);
  console.log(`preview: ${png}`);
}
// The ground in the palette's colours, as the shader mixes them (without its detail): what the land looks like from far off.
if (t.ground && !has('no-preview')) {
  const g = t.ground, px = await decodeRgbaPng(Buffer.from(g.png, 'base64'), async (z) => new Uint8Array(zlib.inflateSync(z)));
  const rgb = new Uint8Array(g.size * g.size * 3), n = g.climate.n;
  for (let r = 0; r < g.size; r++) for (let c = 0; c < g.size; c++) {
    const u = Math.max(0, Math.min(n - 1, Math.floor(((c - g.apron) / (g.size - 2 * g.apron)) * n))), v = Math.max(0, Math.min(n - 1, Math.floor(((g.size - 1 - r - g.apron) / (g.size - 2 * g.apron)) * n))), k = v * n + u;
    const cl = { dryness: g.climate.dryness[k], warmth: g.climate.warmth[k] }, o = (r * g.size + c) * 4;
    const s = [0, 1, 2, 3].map((q) => px.rgba[o + q] / 255), sum = s.reduce((a, b) => a + b, 0) || 1;
    const parts = [bareColour(cl, g.climate.flavour[k]), grassColour(cl), treeColour(cl, 0), PALETTE.snow];
    for (let ch = 0; ch < 3; ch++) rgb[(r * g.size + c) * 3 + ch] = Math.round((parts.reduce((a, p, q) => a + p[ch] * s[q], 0) / sum) * 255);
  }
  const file = path.join(out, `${stem}-ground.png`);
  fs.writeFileSync(file, encodePng({ width: g.size, height: g.size, rgb }));
  console.log(`ground: ${file}, Köppen ${KOPPEN[g.koppen]}, ${Math.round(g.png.length * 0.75 / 1024)} kB, made in ${g.report.ms} ms`);
}
