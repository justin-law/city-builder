import { describe, expect, it } from 'vitest';
import { furthestFirst, tilesOver, tileSide, worldU, worldV } from '../src/lowres/lowRes';
import { depthOf, maskWater } from '../src/lowres/lowWater';
import { decodeTile } from '../src/lowres/mvt';
import { merc, ROUND } from '../src/world/plane';

/** A tile by hand: the protocol buffers of one layer with one polygon in it. */
const varint = (v: number): number[] => { const o: number[] = []; while (v >= 128) { o.push((v & 127) | 128); v = Math.floor(v / 128); } o.push(v); return o; };
const field = (n: number, body: number[]) => [...varint((n << 3) | 2), ...varint(body.length), ...body];
const num = (n: number, v: number) => [...varint(n << 3), ...varint(v)];
const str = (s: string) => [...new TextEncoder().encode(s)];
const zig = (v: number) => (v << 1) ^ (v >> 31);
function tile(layer: string, cls: string): Uint8Array {
  // A square, (10, 10) to (20, 20): move to, three lines to, close.
  const geom = [(1 << 3) | 1, zig(10), zig(10), (3 << 3) | 2, zig(10), zig(0), zig(0), zig(10), zig(-10), zig(0), (1 << 3) | 7];
  const feature = [...num(3, 3), ...field(2, [...varint(0), ...varint(0)]), ...field(4, geom.flatMap(varint))];
  const body = [...field(1, str(layer)), ...field(2, feature), ...field(3, str('class')), ...field(4, field(1, str(cls))), ...num(5, 4096)];
  return Uint8Array.from(field(3, body));
}

describe('reading a vector tile', () => {
  it('finds a layer\'s polygon and its class', () => {
    const [l] = decodeTile(tile('water', 'ocean'), new Set(['water']));
    expect(l.name).toBe('water');
    expect(l.extent).toBe(4096);
    expect(l.features[0].type).toBe(3);
    expect(l.features[0].class).toBe('ocean');
    expect(l.features[0].parts[0]).toEqual([[10, 10], [20, 10], [20, 20], [10, 20], [10, 10]]);
  });
  it('leaves out layers not asked for', () => {
    expect(decodeTile(tile('building', 'x'), new Set(['water']))).toEqual([]);
  });
});

describe('tiles over the plane', () => {
  it('lines the plane up with the tiles: the same Mercator', () => {
    expect(worldU(0)).toBe(0.5);
    expect(worldV(0)).toBe(0.5);
    expect(tileSide(0)).toBe(ROUND);
    // Miami, by any other reckoning: tile 10/283/436.
    const p = merc({ lat: 25.77, lon: -80.19 });
    expect(Math.floor(worldU(p.x) * 1024)).toBe(283);
    expect(Math.floor(worldV(p.y) * 1024)).toBe(436);
  });
  it('covers a box, and goes round the back of the Earth', () => {
    const n = tilesOver(-1000, -1000, 1000, 1000, 4);
    expect(n.map((t) => [t.x, t.y]).sort()).toEqual([[7, 7], [7, 8], [8, 7], [8, 8]]);
    const round = tilesOver(ROUND / 2 - 100, -10, ROUND / 2 + 100, 10, 1);
    expect(new Set(round.map((t) => t.x))).toEqual(new Set([1, 0]));
  });
});

describe('giving back tile textures', () => {
  const tile = (x: number, used: number, tex: unknown = {}) => ({ z: 4, x, y: 8, used, tex });
  it('gives back the furthest of those not drawn this frame, and no more than it must', () => {
    const list = [tile(8, 5), tile(9, 4), tile(12, 4), tile(10, 4)];
    expect(furthestFirst(list, 5, 2, 8.5 / 16, 8.5 / 16).map((t) => t.x)).toEqual([12, 10]);
    expect(furthestFirst(list, 5, 4, 8.5 / 16, 8.5 / 16)).toEqual([]);
  });
  it('never gives back one being drawn, even over the limit', () => {
    expect(furthestFirst([tile(8, 5), tile(12, 5)], 5, 1, 0.5, 0.5)).toEqual([]);
  });
  it('measures the short way round the Earth', () => {
    expect(furthestFirst([tile(15, 1), tile(4, 1)], 5, 1, 0.5 / 16, 8.5 / 16).map((t) => t.x)).toEqual([4]);
  });
  it('leaves out tiles with no texture yet', () => {
    expect(furthestFirst([tile(12, 1, null), tile(8, 1)], 5, 1, 0.5, 0.5)).toEqual([]);
  });
});

describe('a cell\'s water from a picture of it', () => {
  // Water in the east half of a 16-pixel mask.
  const size = 16, half = 8000, mask = new Uint8Array(size * size);
  for (let j = 0; j < size; j++) for (let i = 8; i < size; i++) mask[j * size + i] = 255;
  const w = maskWater(mask, size, half);
  it('is water where the picture says, and land where it doesn\'t, in the bands a shore has', () => {
    expect(depthOf(255)).toBe(64);
    expect(depthOf(0)).toBe(-60);
    expect(w.grid(4000, 0, 1, 1, 1)[0]).toBe(64);
    expect(w.grid(-4000, 0, 1, 1, 1)[0]).toBe(-60);
    // Half way across a soft edge, the shore.
    expect(Math.abs(w.grid(0, 0, 1, 1, 1)[0])).toBeLessThan(5);
  });
  it('says a patch with nothing in it is all one thing', () => {
    expect(w.patch!(-7000, 0, 8, 8, 8)).toBe(-60);
    expect(w.patch!(5000, 0, 8, 8, 8)).toBe(64);
    expect(typeof w.patch!(-100, 0, 40, 8, 8)).toBe('object');
  });
  it('has north at the top of the picture', () => {
    const top = new Uint8Array(size * size);
    for (let i = 0; i < size * 4; i++) top[i] = 255;
    const s = maskWater(top, size, half);
    expect(s.grid(0, 7000, 1, 1, 1)[0]).toBe(64);
    expect(s.grid(0, -7000, 1, 1, 1)[0]).toBe(-60);
  });
});
