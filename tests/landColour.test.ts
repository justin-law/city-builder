import { describe, expect, it } from 'vitest';
import zlib from 'node:zlib';
import { APRON, climateShares, CLIMATE_N, FILL, GROUND_PX, groundClimate, groundFrom, groundShares, sharesOf, worldCoverFile, worldCoverRegion } from '../server/terrain/cover';
import { TerrainCache } from '../server/terrain/cache';
import { Koppen, zipEntry } from '../server/terrain/koppen';
import { bytesSource, lzwDecode, openTiff, TileReader } from '../server/terrain/tiff';
import { bareColour, climateOf, flavourAt, GROUND_PALETTE_GLSL, grassColour, KOPPEN, treeColour } from '../src/world/climate';
import { composeClimate, composeShares, decodeRgbaPng, type CellGround } from '../src/world/groundMap';
import { cell, cellOf, merc, PLANE, unmerc, windowAt, type PlaneCell } from '../src/world/plane';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lzwEncode, makeTiff, makeZip } from './tiffFixture';

const near = (a: number[], b: number[]) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));
const TODAY = [0.47, 0.67, 0.34];

describe('climate palette', () => {
  it('has every class', () => {
    expect(KOPPEN.length).toBe(31);
    for (let k = 1; k <= 30; k++) { const c = climateOf(k); expect(c.dryness).toBeGreaterThanOrEqual(0); expect(c.warmth).toBeLessThanOrEqual(1); }
  });
  it('keeps New York (Cfa) and temperate wet places close to today\'s green', () => {
    expect(near(grassColour(climateOf(14)), TODAY)).toBeLessThan(0.03);
    expect(near(grassColour(climateOf(15)), TODAY)).toBeLessThan(0.03);
  });
  it('makes deserts, savannas, tundra and rainforest their own colours', () => {
    const steppe = grassColour(climateOf(7)), savanna = grassColour(climateOf(3)), tundra = grassColour(climateOf(29)), af = grassColour(climateOf(1));
    expect(steppe[0]).toBeGreaterThan(TODAY[0] + 0.15); // (yellower: more red)
    expect(savanna[0]).toBeGreaterThan(TODAY[0] + 0.02); // (a savanna between green and straw: green in its wet season)
    expect(savanna[0]).toBeLessThan(steppe[0]);
    expect(grassColour(climateOf(8))[1]).toBeGreaterThan(0.6); // (Mediterranean grass stays green)
    expect(near(tundra, [0x8e / 255, 0x94 / 255, 0x71 / 255])).toBeLessThan(0.02);
    expect(near(af, [0x5e / 255, 0x9e / 255, 0x45 / 255])).toBeLessThan(0.02);
    expect(near(bareColour(climateOf(4), 0), [0xe0 / 255, 0xc4 / 255, 0x8e / 255])).toBeLessThan(0.02);
    expect(near(bareColour(climateOf(4), 0.5), [0xc8 / 255, 0x8a / 255, 0x55 / 255])).toBeLessThan(0.01);
    expect(near(treeColour(climateOf(27), 0), [0x3e / 255, 0x64 / 255, 0x40 / 255])).toBeLessThan(0.03);
  });
  it('picks the bare ground\'s flavour by region', () => {
    expect(flavourAt({ lat: -25, lon: 134 })).toBe(0.5); // Alice Springs
    expect(flavourAt({ lat: -15.8, lon: -47.9 })).toBe(1); // Brasília
    expect(flavourAt({ lat: 24.7, lon: 46.7 })).toBe(0); // Riyadh
    expect(flavourAt({ lat: 33.45, lon: -112.07 })).toBe(0); // Phoenix
  });
  it('has GLSL for the same sums', () => {
    for (const f of ['groundGrass', 'groundBare', 'groundTrees', 'GROUND_SNOW']) expect(GROUND_PALETTE_GLSL).toContain(f);
  });
});

describe('TIFF', () => {
  const px = Uint8Array.from({ length: 40 * 30 }, (_, i) => (i * 7 + Math.floor(i / 40)) % 31);
  it('decodes LZW', () => {
    const data = Uint8Array.from({ length: 20000 }, (_, i) => (i % 97 < 50 ? 3 : (i * 13) % 251));
    expect(lzwDecode(lzwEncode(data), data.length)).toEqual(data);
  });
  for (const compression of [1, 5, 8] as const) it(`reads tiles, compression ${compression}`, async () => {
    const src = bytesSource(makeTiff(40, 30, px, { compression, tile: 16 }));
    const t = await openTiff(src);
    expect(t.images[0]).toMatchObject({ width: 40, height: 30, tileWidth: 16, compression });
    expect(t.geo).toEqual({ scaleX: 1, scaleY: 1, left: -180, top: 90 });
    const r = new TileReader(src, t.images[0]);
    expect(await r.pixel(17, 21)).toBe(px[21 * 40 + 17]);
    const box = await r.box(10, 5, 25, 20);
    for (let y = 0; y < 20; y++) for (let x = 0; x < 25; x++) expect(box[y * 25 + x]).toBe(px[(y + 5) * 40 + x + 10]);
    expect(await r.pixel(-1, 0, 99)).toBe(99);
  });
});

describe('Köppen', () => {
  it('reads one entry out of a zip by ranges', async () => {
    const a = Uint8Array.from({ length: 3000 }, (_, i) => i & 255), b = new TextEncoder().encode('hello hello hello');
    const zip = makeZip([{ name: 'x/a.bin', data: a, deflate: true }, { name: 'b.txt', data: b }]);
    expect(await zipEntry(bytesSource(zip), zip.length, 'x/a.bin')).toEqual(a);
    expect(await zipEntry(bytesSource(zip), zip.length, 'b.txt')).toEqual(b);
    await expect(zipEntry(bytesSource(zip), zip.length, 'c')).rejects.toThrow();
  });
  // A whole-Earth map at 10 degrees a pixel: Cfa (14) north of the equator, BWh (4) south of it, sea along the date line.
  const world = Uint8Array.from({ length: 36 * 18 }, (_, i) => (i % 36 === 0 ? 0 : Math.floor(i / 36) < 9 ? 14 : 4));
  it('gives the class at a place and a square\'s climate', async () => {
    const k = await Koppen.open(bytesSource(makeTiff(36, 18, world, { compression: 5, tile: 16, deg: 10 })));
    expect(await k.classAt({ lat: 40.7, lon: -73.97 })).toBe(14);
    expect(await k.classAt({ lat: -30, lon: 20 })).toBe(4);
    expect(await k.classAt({ lat: 10, lon: -175 })).toBe(0);
    expect(await k.classAt({ lat: 10, lon: 185 })).toBe(0); // (round the Earth)
    const g = await k.square([{ lat: 40, lon: -74 }, { lat: 41, lon: -73 }, { lat: 10, lon: -179 }]);
    expect(g).toMatchObject({ koppen: 14, flavour: 0 });
    expect(g!.dryness).toBeCloseTo(climateOf(14).dryness, 9);
    expect(g!.warmth).toBeCloseTo(climateOf(14).warmth, 9);
    expect(await k.square([{ lat: 10, lon: -178 }])).toBeNull();
    const at = await k.region({ south: 30, north: 50, west: -80, east: -60 });
    expect(at({ lat: 40.7, lon: -73.97 })).toBe(14);
    expect(at({ lat: -30, lon: 20 })).toBe(0); // (outside the box read in)
  });
});

/** Made-up land as a function of the place alone: woods in bands, bare ground in a patch, a town, and sea to the south-east. */
const madeUp = (p: { lat: number; lon: number }): number => {
  if (p.lat < 40.5 && p.lon > -73.9) return 80;
  if (Math.abs(p.lat - 40.9) < 0.05 && Math.abs(p.lon + 74.1) < 0.07) return 50;
  if (Math.abs(p.lat - 40.6) < 0.03 && Math.abs(p.lon + 74.15) < 0.03) return 60;
  if (Math.abs(p.lat - 41) < 0.02 && Math.abs(p.lon + 73.6) < 0.02) return 70;
  return Math.floor((p.lon * 37 + p.lat * 11) * 10) % 3 === 0 ? 10 : 30;
};
const cfa = () => 14;
const square = (rgba: Uint8Array, size: number, x: number, row: number) => Array.from(rgba.subarray((row * size + x) * 4, (row * size + x) * 4 + 4));

describe('ground: what it is made of', () => {
  it('folds WorldCover\'s classes into four shares', () => {
    expect([10, 20, 95].map(sharesOf)).toEqual([2, 2, 2]);
    expect([30, 40, 90, 100].map(sharesOf)).toEqual([1, 1, 1, 1]);
    expect(sharesOf(60)).toBe(0);
    expect(sharesOf(70)).toBe(3);
    expect([50, 80, 0].map(sharesOf)).toEqual([-1, -1, -1]);
    expect(climateShares(4)[0]).toBeGreaterThan(0.8); // (a hot desert: bare)
    expect(climateShares(30)).toEqual([0, 0, 0, 1]);
    expect(climateShares(14)).toEqual([0, 1, 0, 0]);
  });
  it('names WorldCover\'s files by their south-west corner', () => {
    expect(worldCoverFile(37.77, -122.42)).toBe('ESA_WorldCover_10m_2021_v200_N36W123_Map.tif');
    expect(worldCoverFile(-33.9, 18.4)).toBe('ESA_WorldCover_10m_2021_v200_S36E018_Map.tif');
    expect(worldCoverFile(1.35, 103.8)).toBe('ESA_WorldCover_10m_2021_v200_N00E102_Map.tif');
  });
  it('counts a WorldCover file that isn\'t there as the sea, and remembers it', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cover-')), cache = new TerrainCache(dir);
    let asked = 0;
    const fake = (async () => { asked++; return new Response('', { status: 404 }); }) as unknown as typeof fetch;
    const r = await worldCoverRegion({ south: 30.2, north: 30.4, west: -40.4, east: -40.2 }, cache, fake);
    expect(r.classAt({ lat: 30.3, lon: -40.3 })).toBe(80);
    expect(r.missing).toBe(1);
    await worldCoverRegion({ south: 30.2, north: 30.4, west: -40.4, east: -40.2 }, cache, fake);
    expect(asked).toBe(1);
  });

  const nyc = cellOf({ lat: 40.7, lon: -73.97 });
  const a = groundShares(nyc, madeUp, cfa);
  it('makes a picture of the cell and its apron, the shares adding up', () => {
    expect(a.size).toBe(GROUND_PX + 2 * APRON);
    let off = 0;
    for (let i = 0; i < a.size * a.size; i++) { const s = a.rgba[i * 4] + a.rgba[i * 4 + 1] + a.rgba[i * 4 + 2] + a.rgba[i * 4 + 3]; if (Math.abs(s - 255) > 2) off++; }
    expect(off).toBe(0);
    expect(a.filled).toBeGreaterThan(0); // (the town and the sea's edge)
  });
  it('gives built-up land and water the shares of the land round them', () => {
    // The town's middle: woods and grass round it, so no bare ground and no ice.
    const s = PLANE / GROUND_PX, q = merc({ lat: 40.9, lon: -74.1 });
    const x = Math.floor((q.x - (nyc.x - PLANE / 2)) / s) + APRON, row = a.size - 1 - (Math.floor((q.y - (nyc.y - PLANE / 2)) / s) + APRON);
    const v = square(a.rgba, a.size, x, row);
    expect(v[0]).toBe(0);
    expect(v[1] + v[2]).toBeGreaterThan(250);
  });
  for (const [name, next, side] of [['east', cell(nyc.row, nyc.col + 1), 'x'], ['north', cell(nyc.row + 1, nyc.col), 'y']] as [string, PlaneCell, 'x' | 'y'][]) {
    it(`agrees with its ${name} neighbour on the squares they share (seam)`, () => {
      const b = groundShares(next, madeUp, cfa), n = a.size;
      // A's last 2 APRON squares are B's first interior ones, and B's apron is A's last interior squares.
      let same = 0, all = 0;
      for (let k = 0; k < n; k++) for (let d = 0; d < 2 * APRON; d++) {
        const ax = side === 'x' ? n - 2 * APRON + d : k, arow = side === 'x' ? k : 2 * APRON - 1 - d;
        const bx = side === 'x' ? d : k, brow = side === 'x' ? k : n - 1 - d;
        if (side === 'x' ? false : k >= n) continue;
        all++;
        if (square(a.rgba, n, ax, arow).join() === square(b.rgba, n, bx, brow).join()) same++;
      }
      expect(same).toBe(all);
    });
  }
  it('makes the climate grid of the cell, and the whole thing as sent', () => {
    const c = groundClimate(nyc, cfa);
    expect(c.n).toBe(CLIMATE_N);
    expect(c.koppen.every((k) => k === 14)).toBe(true);
    expect(c.common).toBe(14);
    const g = groundFrom(nyc, madeUp, cfa, Date.now());
    expect(g).toMatchObject({ cell: 'r0_c0', size: GROUND_PX + 2 * APRON, apron: APRON, koppen: 14 });
    expect(g.png.length).toBeGreaterThan(1000);
  });
  it('reads the picture back in the browser\'s decoder, and puts the window together from it', async () => {
    const g = groundFrom(nyc, madeUp, cfa, Date.now());
    const px = await decodeRgbaPng(Buffer.from(g.png, 'base64'), async (z) => new Uint8Array(zlib.inflateSync(z)));
    expect(px.width).toBe(g.size);
    expect(Buffer.from(px.rgba).equals(Buffer.from(a.rgba))).toBe(true);
    const held: CellGround = { size: g.size, apron: g.apron, rgba: px.rgba, climate: g.climate };
    const w = windowAt({ x: nyc.x, y: nyc.y });
    const out = composeShares(w, (id) => (id === 'r0_c0' ? held : undefined), 128);
    // Texels over the cell have shares; texels past it (none here) are 0.
    const mid = (64 * 128 + 64) * 4;
    expect(out[mid] + out[mid + 1] + out[mid + 2] + out[mid + 3]).toBeGreaterThan(250);
    // The texel over the bare patch is bare.
    const q = merc({ lat: 40.6, lon: -74.15 }), span = (2 * w.half) / w.k;
    const i = Math.floor(((q.x - w.x) / span + 0.5) * 128), j = Math.floor(((q.y - w.y) / span + 0.5) * 128);
    expect(out[(j * 128 + i) * 4]).toBeGreaterThan(200);
    const cl = composeClimate(w, (id) => (id === 'r0_c0' ? held : undefined), 16);
    expect(cl[(8 * 16 + 8) * 4 + 1]).toBe(Math.round(climateOf(14).warmth * 255));
    void unmerc; void FILL;
  });
});

describe('ground: the whole Earth', () => {
  it('folds MODIS land cover the same way, the sea as nothing and coasts in between', async () => {
    const { igbpShares, foldIgbp, climateGrid } = await import('../server/terrain/groundGlobe');
    expect(igbpShares(1)).toEqual([0, 0, 1, 0]);
    expect(igbpShares(16)).toEqual([1, 0, 0, 0]);
    expect(igbpShares(15)).toEqual([0, 0, 0, 1]);
    expect(igbpShares(13)).toBeNull();
    // 8 x 4 of the Earth: west half grassland, east half water; the east-most column of the west half barren.
    const values = Float32Array.from({ length: 32 }, (_, i) => (i % 8 < 3 ? 10 : i % 8 === 3 ? 16 : 17));
    const out = foldIgbp({ width: 8, height: 4, values }, 8, 4, 2);
    const at = (i: number, j: number) => Array.from(out.subarray((j * 8 + i) * 4, (j * 8 + i) * 4 + 4));
    expect(at(6, 1)).toEqual([0, 0, 0, 0]);
    expect(at(0, 1)[1]).toBeGreaterThan(200);
    expect(at(3, 1)[0]).toBeGreaterThan(80); // (barren, softened by its neighbours)
    const cl = climateGrid((lat) => (lat > 0 ? 4 : 0), 8, 4, 2, 2);
    expect(cl[(0 * 8 + 0) * 4]).toBe(255); // (a hot desert: dry)
    expect(cl[(3 * 8 + 0) * 4]).toBeGreaterThan(200); // (the sea takes the land's climate nearby)
  });
  it('reads GIBS colour maps back as values', async () => {
    const { parseColormap } = await import('../server/terrain/gibs');
    const m = parseColormap('<ColorMap><ColorMapEntry rgb="0,0,0" transparent="true" value="[-1]"/><ColorMapEntry rgb="1,2,3" transparent="false" value="[0.5,0.7)" label="x"/><ColorMapEntry rgb="9,9,9" transparent="false" label="Barren" /></ColorMap>');
    expect(m.get(0)).toBeUndefined();
    expect(m.get((1 << 16) | (2 << 8) | 3)).toBeCloseTo(0.6);
    expect(m.get((9 << 16) | (9 << 8) | 9)).toBe(3);
  });
});

describe('ground: seasons', () => {
  it('picks the month a place shows', async () => {
    const { monthFor } = await import('../src/world/groundMap');
    expect(monthFor('auto', 10, 60)).toBe(10);
    expect(monthFor('auto', 10, -30)).toBe(10);
    expect(monthFor('winter', 6, 60)).toBe(0);
    expect(monthFor('winter', 6, -34)).toBe(6); // (winter in the south is July)
    expect(monthFor('summer', 0, 40)).toBe(6);
    expect(monthFor('summer', 0, -34)).toBe(0);
  });
  it('browns the grass, turns temperate woods in October (April in the south), and passes the snow on', async () => {
    const { seasonal } = await import('../src/world/groundMap');
    const cfb = climateOf(15), dfc = climateOf(27), af = climateOf(1);
    expect(seasonal(cfb, 0, 0, 6, 50).dryness).toBeCloseTo(cfb.dryness);
    expect(seasonal(cfb, 1, 0, 0, 50).dryness).toBeCloseTo(cfb.dryness + (1 - cfb.dryness) * 0.3); // (a gentle shift)
    expect(seasonal(cfb, 0, 0, 9, 50).autumn).toBeGreaterThan(0.8);
    expect(seasonal(cfb, 0, 0, 9, -40).autumn).toBe(0);
    expect(seasonal(cfb, 0, 0, 3, -40).autumn).toBeGreaterThan(0.8);
    expect(seasonal(cfb, 0, 0, 6, 50).autumn).toBe(0);
    expect(seasonal(af, 0, 0, 9, 5).autumn).toBe(0); // (the tropics don't turn)
    expect(seasonal(dfc, 0, 0, 9, 62).autumn).toBeLessThan(0.3); // (nor boreal conifers, much)
    expect(seasonal(cfb, 0, 0.7, 0, 50).snow).toBe(0.7);
  });
  it('lays snow over grass and bare ground, less through trees', async () => {
    const { addSnow } = await import('../src/world/groundMap');
    const shares = Uint8Array.from([100, 100, 55, 0, 0, 0, 255, 0]), snow = new Float32Array(4).fill(1);
    addSnow(shares, 2, snow, 2);
    expect(Array.from(shares.subarray(0, 3))).toEqual([0, 0, 16]);
    expect(shares[3]).toBeGreaterThanOrEqual(237);
    expect(shares[6]).toBe(76);
  });
  it('works out a cell\'s months from NASA\'s greenness and snow', async () => {
    const { groundSeasons } = await import('../server/terrain/cover');
    const nyc = cellOf({ lat: 40.7, lon: -73.97 });
    // Green in summer (0.8 in July), half that in January, and snow in January only.
    const ndvi = Array.from({ length: 12 }, (_, m) => () => 0.4 + 0.4 * Math.sin((Math.PI * m) / 12 + 0.1) ** 2);
    const snow = Array.from({ length: 12 }, (_, m) => () => (m === 0 ? 60 : NaN));
    const s = groundSeasons(nyc, ndvi, snow);
    expect(s.brown).toHaveLength(12);
    expect(s.brown[6][0]).toBeLessThan(0.05);
    expect(s.brown[0][0]).toBeGreaterThan(0.4);
    expect(s.snow[0][0]).toBe(0.6);
    expect(s.snow[6][0]).toBe(0);
  });
});

describe('ground: the whole Earth\'s seasons', () => {
  it('makes an atlas of 12 months, browning and snow', async () => {
    const { seasonAtlas, ATLAS_COLS } = await import('../server/terrain/groundGlobe');
    const grid = (f: (m: number) => number, m: number) => ({ width: 2, height: 2, values: Float32Array.from({ length: 4 }, () => f(m)) });
    const ndvi = Array.from({ length: 12 }, (_, m) => grid((k) => (k === 6 ? 0.8 : 0.4), m)), snow = Array.from({ length: 12 }, (_, m) => grid((k) => (k === 0 ? 50 : NaN), m));
    const a = seasonAtlas(ndvi, snow, 2, 2), W = 2 * ATLAS_COLS;
    const at = (m: number) => (((Math.floor(m / 4) * 2) * W) + (m % 4) * 2) * 4;
    expect(a[at(6)]).toBe(0); // (July: its greenest)
    expect(a[at(0)]).toBe(128); // (January: half as green)
    expect(a[at(0) + 1]).toBe(128); // (and half under snow)
    expect(a[at(6) + 1]).toBe(0);
  });
  it('gives autumn its month in each hemisphere', async () => {
    const { autumnTurn } = await import('../src/world/groundMap');
    expect(autumnTurn(9, 50)).toBe(1);
    expect(autumnTurn(10, 50)).toBe(0.5);
    expect(autumnTurn(3, -35)).toBe(1);
    expect(autumnTurn(9, -35)).toBe(0);
  });
});

describe('ground: the wild woods', () => {
  it('says what a point of the plane is made of, for the trees, with the dryness there', async () => {
    const { sharesAtPlane } = await import('../src/world/groundMap');
    const nyc = cellOf({ lat: 40.7, lon: -73.97 }), a = groundShares(nyc, madeUp, cfa), climate = groundClimate(nyc, cfa);
    const held: CellGround = { size: a.size, apron: APRON, rgba: a.rgba, climate };
    const get = (id: string) => (id === 'r0_c0' ? held : undefined);
    const bare = sharesAtPlane(get, merc({ lat: 40.6, lon: -74.15 }).x, merc({ lat: 40.6, lon: -74.15 }).y)!;
    expect(bare[0]).toBeGreaterThan(0.9);
    expect(bare[4]).toBeCloseTo(climateOf(14).dryness, 2);
    expect(sharesAtPlane(get, nyc.x + PLANE * 2, nyc.y)).toBeNull(); // (a cell whose ground hasn't come)
  });
});

describe('ground: one colour at every zoom', () => {
  it('draws the map and the globe with the same colour sum', async () => {
    const { GRASS_GLSL, GROUND_WORLD_GLSL } = await import('../src/render/toon');
    const calls = (s: string, f: string) => s.split(`${f}(`).length - 1;
    // The map's grass: the Earth's ground through groundAtLL, and no other way to a colour (no texture of its own, no palette sums of its own).
    const grass = GRASS_GLSL.slice(GRASS_GLSL.indexOf('vec3 grassAt('));
    expect(calls(grass, 'groundAtLL')).toBe(1);
    for (const other of ['texture2D', 'groundGrass', 'groundTrees', 'groundBare', 'worldShares']) expect(grass).not.toContain(`${other}(`);
    // The globe's: groundFar is groundAtLL, from far off.
    const far = GROUND_WORLD_GLSL.slice(GROUND_WORLD_GLSL.indexOf('vec3 groundFar('));
    expect(far).toContain('groundAtLL(ll, GRASS_FALLBACK, GRASS_MOTTLE_MEAN, 0.0');
    // Close-up mottling is a wobble round the average the globe uses, which is what it comes to from far off.
    expect(grass).toContain('GRASS_MOTTLE_MEAN + (');
  });
  it('keeps the map\'s and the globe\'s tiles from laying their own woods and sand over the Earth\'s ground', () => {
    for (const f of ['src/lowres/baseMap.ts', 'src/globe/globeTiles.ts']) expect(fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).toContain('cover.a * (1.0 - uGroundWorldOn)');
    expect(fs.readFileSync(path.join(__dirname, '..', 'src/globe/globeTiles.ts'), 'utf8')).toContain('groundFar(vEarth');
  });
});
