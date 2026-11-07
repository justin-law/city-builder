import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { Energy } from '../server/energy';
import { startFront, type Front } from '../server/front';
import { overviewIndex } from '../server/overview';
import { encodePng } from '../server/paintCell';
import { paintPictures } from '../server/paintJob';
import { coarseTerrain, generateTerrain } from '../server/terrain/generate';
import { fileFellBack, SEA_CHECK, surveyFellBack, terrainWater } from '../src/world/terrainMap';
import { cellId, cellOf, fromCell, type PlaneCell } from '../src/world/plane';

// Santarém, up the Amazon: never built on, but surveyed while Overpass was busy. The survey fell back on Natural Earth, which has no rivers, and
// was kept for good; its picture was land, and the tiles left their river out under it. Manaus's cell was the same.
const santarem = cellOf({ lat: -2.24527, lon: -55.33 }), id = cellId(santarem);
const dirs: string[] = [], fronts: Front[] = [];
afterAll(async () => {
  for (const f of fronts) await f.shutdown();
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
}, 30000);
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'heal-')); dirs.push(d); return d; };

/** The river through the middle of a cell, east to west, as Overpass sends it. */
function river(c: PlaneCell) {
  const r = c.half + 2000, g = [[-r, -3000], [r, -3000], [r, 3000], [-r, 3000], [-r, -3000]].map(([x, y]) => fromCell(c, { x, y }));
  return { type: 'relation', id: 1, tags: { natural: 'water', water: 'river', type: 'multipolygon' }, members: [{ type: 'way', role: 'outer', geometry: g }] };
}
/** A hotel by the Rio Negro, as OpenStreetMap had it: a little closed way tagged as coastline, so all round it was the sea. */
function hotel(c: PlaneCell) {
  const g = [[8000, 8000], [8300, 8000], [8300, 8300], [8000, 8300], [8000, 8000]].map(([x, y]) => fromCell(c, { x, y }));
  return { type: 'way', id: 2, tags: { name: 'hotel', natural: 'coastline' }, geometry: g };
}
/** The network: Natural Earth all land, and Overpass either busy or answering with the river (and anything else it is given). */
function net(c: PlaneCell, overpass: boolean, more: unknown[] = []) {
  const f = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (/ne_10m/.test(url)) {
      const ring = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]];
      return new Response(JSON.stringify({ features: /lakes/.test(url) ? [] : [{ geometry: { type: 'Polygon', coordinates: [ring] } }] }));
    }
    return overpass ? new Response(JSON.stringify({ elements: [river(c), ...more] })) : new Response('busy', { status: 504 });
  }) as typeof fetch;
  return { fetch: f, sleep: async () => {} };
}
const until = async (ok: () => boolean | Promise<boolean>, ms: number) => { const t = Date.now(); while (!(await ok()) && Date.now() - t < ms) await new Promise((r) => setTimeout(r, 100)); };

/** A picture's red (water) at the middle of the cell, from its smallest size. */
function waterInMiddle(dir: string): number {
  const png = fs.readFileSync(path.join(dir, 'real-2.png')), size = png.readUInt32BE(16), stride = size * 3;
  const at0 = png.indexOf('IDAT') + 4, len = png.readUInt32BE(at0 - 8), raw = zlib.inflateSync(png.subarray(at0, at0 + len)), row = new Uint8Array(stride);
  for (let j = 0; j <= size / 2; j++) for (let i = 0; i < stride; i++) row[i] = raw[j * (stride + 1) + 1 + i] + (raw[j * (stride + 1)] === 2 ? row[i] : 0);
  return row[Math.floor(size / 2) * 3];
}
/** A survey as the live server kept one, from before the report said Overpass had failed: its warning says so. */
const oldFallBack = (c: PlaneCell, dir: string) => {
  const g = coarseTerrain(c, path.join(dir, 'no-cache'));
  return JSON.stringify({ map: g.map, outlines: g.outlines, sea: g.sea, report: { source: { water: 'natural-earth' }, warnings: ['Overpass failed (Gateway Timeout): using Natural Earth.'] } });
};

describe('a survey made without OpenStreetMap', () => {
  it('says so, is not kept in the cache, and comes out right when asked again', async () => {
    const cacheDir = tmp(), req = { row: santarem.row, col: santarem.col, plane: true, name: id };
    const busy = await generateTerrain(req, { cacheDir, ...net(santarem, false) });
    expect(busy.report.overpassFailed).toBe(true);
    expect(surveyFellBack(busy.report)).toBe(true);
    expect(busy.outlines.water ?? []).toEqual([]);
    const later = await generateTerrain(req, { cacheDir, ...net(santarem, true) });
    expect(surveyFellBack(later.report)).toBe(false);
    expect(later.outlines.water!.length).toBeGreaterThan(0);
  }, 60000);

  it('is known from before the report said so, by its warning', () => {
    expect(surveyFellBack({ warnings: ['Overpass failed (Gateway Timeout): using Natural Earth.'] })).toBe(true);
    expect(surveyFellBack({ warnings: ['2 coastline ends stopped near the map: carried straight to the edge.'] })).toBe(false);
    expect(surveyFellBack(undefined)).toBe(false);
  });

  it('keeps the rivers when a stray way tagged as coastline would have given them up for Natural Earth', async () => {
    const t = await generateTerrain({ row: santarem.row, col: santarem.col, plane: true, name: id }, { cacheDir: tmp(), ...net(santarem, true, [hotel(santarem)]) });
    expect(t.report.source.water).toBe('overpass');
    expect(t.report.warnings.join(' ')).toMatch(/Left out 1 coastline ways/);
    expect(t.sea).toBe(false);
    expect(t.outlines.water!.length).toBeGreaterThan(0);
    expect(surveyFellBack(t.report)).toBe(false);
  }, 60000);

  it('is surveyed again if it gave up OpenStreetMap over the sea before that was looked at', () => {
    const coast = ['The coastline disagrees with Natural Earth about where the sea is: using Natural Earth.'];
    expect(surveyFellBack({ warnings: coast })).toBe(true);
    expect(fileFellBack(JSON.stringify({ report: { warnings: coast } }))).toBe(true);
    // (one made since, that still disagrees, is a real coast: Natural Earth is the best there is)
    expect(surveyFellBack({ warnings: coast, seaCheck: SEA_CHECK })).toBe(false);
    expect(fileFellBack(JSON.stringify({ report: { seaCheck: SEA_CHECK, warnings: coast } }))).toBe(false);
    // (and one from the first check, which had a bay mapped as river water for land)
    expect(fileFellBack(JSON.stringify({ report: { inlandCheck: true, warnings: coast } }))).toBe(true);
  });

  it('is painted with no water in it, so the tiles keep their river', () => {
    const dir = tmp(), terrain = path.join(dir, 'terrain.json');
    fs.writeFileSync(terrain, oldFallBack(santarem, dir));
    paintPictures({ dir, half: santarem.half, terrain, nyc: false });
    expect(overviewIndex([{ id, dir, built: false }])[0].noWater).toBe(true);
  });
});

describe('a server with a square of land on the map already', () => {
  it('paints it again, surveys it again with nobody looking or building, and draws the river once it has it', async () => {
    // (as the live server has it: the survey kept for good, and a picture of land with no mark, painted before pictures said they had no water)
    const d = tmp(), dir = path.join(d, 'cells', id), terrain = path.join(dir, 'terrain.json');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(terrain, oldFallBack(santarem, d));
    fs.writeFileSync(path.join(dir, 'real-2.png'), encodePng(new Uint8Array(4 * 4 * 3), 4));
    const before = overviewIndex([{ id, dir, built: false }])[0];
    expect(before.noWater).toBeUndefined();

    process.env.WORLD_MAP = 'region';
    const f = await startFront({ port: 0, dataDir: d, energy: new Energy(false), shutdownMs: 15000, idleMs: 60_000, terrain: net(santarem, true) });
    delete process.env.WORLD_MAP;
    fronts.push(f);
    const api = `http://127.0.0.1:${f.port}`;
    const entry = async () => ((await (await fetch(`${api}/api/overview`)).json()) as { id: string; real: string; noWater?: boolean }[]).find((e) => e.id === id);

    await until(() => !fs.readFileSync(terrain, 'utf8').includes('Overpass failed'), 30000);
    const now = JSON.parse(fs.readFileSync(terrain, 'utf8')) as { outlines: { water?: unknown[] }; report: { warnings: string[] } };
    expect(surveyFellBack(now.report)).toBe(false);
    expect(now.outlines.water!.length).toBeGreaterThan(0);
    await until(async () => { const e = await entry(); return !!e && e.real !== before.real && !e.noWater && waterInMiddle(dir) > 200; }, 40000);
    const e = (await entry())!;
    expect(e.noWater).toBeUndefined();
    expect(e.real).not.toBe(before.real);
    expect(waterInMiddle(dir)).toBeGreaterThan(200);
  }, 90000);
});

// North of Belém: Marajó Bay is mapped as river water inside the land, not behind a coastline, while Natural Earth has it as sea. The check that
// OpenStreetMap and Natural Earth agree about the sea counted the bay as land, found them half at odds, and gave the cell Natural Earth's coarse shore:
// a squarish sheet of water over what are really islands and points.
describe('a bay mapped as river water, by the sea', () => {
  const belem = cellOf({ lat: -1.04, lon: -48.47 }), h = belem.half, R = h + 1500;
  const ll = (pts: number[][]) => pts.map(([x, y]) => fromCell(belem, { x, y }));
  const lonlat = (pts: number[][]) => ll(pts).map((p) => [p.lon, p.lat]);
  // (the ocean in the north-east corner, behind the coast; the bay over the west half, with an island in it Natural Earth hasn't got)
  const coast = { type: 'way', id: 10, tags: { natural: 'coastline' }, geometry: ll(Array.from({ length: 21 }, (_, k) => [R - (k / 20) * (R - 0.4 * h), 0.4 * h + (k / 20) * (R - 0.4 * h)])) };
  const bayRing = [[-R, -R], [-0.1 * h, -R], [-0.1 * h, 0.3 * h], [-R, 0.3 * h], [-R, -R]], isle = [[-0.6 * h, -0.4 * h], [-0.4 * h, -0.4 * h], [-0.4 * h, -0.2 * h], [-0.6 * h, -0.2 * h], [-0.6 * h, -0.4 * h]];
  const bay = { type: 'relation', id: 11, tags: { natural: 'water', water: 'river', type: 'multipolygon' }, members: [{ type: 'way', role: 'outer', geometry: ll(bayRing) }, { type: 'way', role: 'inner', geometry: ll(isle) }] };
  const fetchIt = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (/ne_10m/.test(url)) {
      const world = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]], ocean = lonlat([[R, R], [0.4 * h, R], [R, 0.4 * h], [R, R]]);
      return new Response(JSON.stringify({ features: /lakes/.test(url) ? [] : [{ geometry: { type: 'Polygon', coordinates: [world, lonlat(bayRing), ocean] } }] }));
    }
    return new Response(JSON.stringify({ elements: [coast, bay] }));
  }) as typeof fetch;

  it('keeps OpenStreetMap\'s shores and islands rather than Natural Earth\'s', async () => {
    const t = await generateTerrain({ row: belem.row, col: belem.col, plane: true, name: cellId(belem) }, { cacheDir: tmp(), fetch: fetchIt, sleep: async () => {} });
    expect(t.report.source.water).toBe('overpass');
    expect(t.report.warnings.join(' ')).not.toMatch(/disagrees/);
    expect(t.report.seaCheck).toBe(SEA_CHECK);
    expect(surveyFellBack(t.report)).toBe(false);
    const w = terrainWater(t), at = (x: number, y: number) => w.grid(x, y, 1, 1, 1)[0];
    expect(at(-0.7 * h, 0)).toBeGreaterThan(0); // (the bay)
    expect(at(-0.5 * h, -0.3 * h)).toBeLessThan(0); // (its island)
    expect(at(0.9 * h, 0.9 * h)).toBeGreaterThan(0); // (the ocean)
    expect(at(0.4 * h, -0.4 * h)).toBeLessThan(0); // (the land)
  }, 60000);
});
