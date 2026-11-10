import { describe, expect, it } from 'vitest';
import { cellClimate } from '../server/ground';
import { Koppen, zipEntry } from '../server/terrain/koppen';
import { bytesSource, lzwDecode, openTiff, TileReader } from '../server/terrain/tiff';
import { bareColour, climateOf, flavourAt, GROUND_PALETTE_GLSL, grassColour, KOPPEN, treeColour } from '../src/world/climate';
import { cellOf } from '../src/world/plane';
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
    expect(savanna[0]).toBeGreaterThan(0.65);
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
    const g = await cellClimate(cellOf({ lat: 40.7, lon: -73.97 }), k);
    expect(g).toMatchObject({ koppen: 14, flavour: 0 });
    expect(g!.dryness).toBeCloseTo(climateOf(14).dryness, 9);
    expect(g!.warmth).toBeCloseTo(climateOf(14).warmth, 9);
    expect(await cellClimate(cellOf({ lat: 10, lon: -178 }), k)).toBeNull();
  });
});
