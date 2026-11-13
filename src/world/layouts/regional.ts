import type { Block, Building } from '../buildings';
import { FENCE, localSpace, underground } from '../layoutParts';

// ---- the pilot regions' buildings (world/regions.ts STYLES): Nordic and the Mediterranean

/** Painted timber and rendered walls: Falu red, ochre yellow, white, a dark green, cream; dark roofs of slate, tin or tarred board. */
export const NORDIC_WALLS = ['#a8352c', '#c98b2e', '#e9e2d0', '#3e5d47', '#d8c9a3', '#8c2f2a'];
export const NORDIC_ROOFS = ['#2f3238', '#3d3a36', '#4a4f55', '#5b3a2e'];
/** Rendered city walls in Stockholm's and Helsinki's colours. */
export const NORDIC_RENDER = ['#e3c88f', '#d9a86c', '#e8dcc4', '#c9a27e', '#b9c4b0', '#e6b9a0'];
/** Stucco and limewash; terracotta tiles; shutters in green, blue, brown and grey. */
export const MED_WALLS = ['#f3eee2', '#efe3c8', '#e8cfa4', '#f2e6d0', '#e4c18e', '#d9a86c', '#f0d6b0'];
export const MED_ROOFS = ['#b8553a', '#c4643f', '#a94a33', '#cf7a4f'];
export const MED_SHUTTERS = ['#3f6b4a', '#2f5d7c', '#6b4a32', '#7d8a8f', '#4f7a6a'];
const WHITEWASH = '#f6f4ee', AEGEAN = '#2a6db5';

const pick = <T,>(rnd: () => number, a: readonly T[]) => a[(rnd() * a.length) | 0];

/** A fenced back garden, as the suburban house has (a wood fence round three sides, behind the house). */
function backGarden(b: Building, back: number, color = FENCE): void {
  const yard = b.d - back - 0.3;
  if (yard < 4) return;
  const fv = back + yard / 2;
  for (const su of [-1, 1]) b.blocks.push({ u: su * (b.w / 2 - 0.15), v: fv, w: 0.15, d: yard, h: 1.4, color, plain: true });
  b.blocks.push({ u: 0, v: b.d - 0.3, w: b.w - 0.3, d: 0.15, h: 1.4, color, plain: true });
}

/**
 * A Nordic house: a storey and a half of painted timber under a steep dark gable, a little porch at the door, a shed in the garden,
 * a gravel drive and no garage. Birches and a pine round it.
 */
export function nordicHouse(b: Building, rnd: () => number): void {
  const wall = pick(rnd, NORDIC_WALLS), roof = pick(rnd, NORDIC_ROOFS), side = rnd() < 0.5 ? -1 : 1;
  const w = Math.min(10.5, b.w - 5), d = 8 + rnd() * 1.5, setback = 5 + rnd() * 2, h = rnd() < 0.6 ? 4.6 : 6;
  b.blocks.push({ u: 0, v: 0, w: 0, d: 0, h: 0.01, color: roof }); // roof colour marker
  b.blocks.push({ u: -side * 1, v: setback + d / 2, w, d, h, color: wall, roof: 'gable', rise: 3.6, roofColor: roof });
  b.blocks.push({ u: side * (w / 2 - 2.2), v: setback - 0.9, w: 2.6, d: 1.8, h: 2.5, color: '#efe9dc', roof: 'gable', rise: 1, roofColor: roof, plain: true }); // the porch
  const du = side * (b.w / 2 - 1.8);
  b.paved.push({ u: du, v: (setback + 6) / 2, w: 3, d: setback + 6, color: '#b9b2a2' });
  b.spaces.push(localSpace(b, du, setback + 2, 1));
  b.blocks.push({ u: du, v: setback + d + 3.5, w: 3, d: 4, h: 2.4, color: pick(rnd, NORDIC_WALLS), roof: 'gable', rise: 1.2, roofColor: roof, plain: true }); // the shed
  backGarden(b, setback + d, '#d9d2c4');
  b.trees = [{ u: -side * (b.w / 2 - 2.5), v: setback + d + 4 + rnd() * 4, s: 0.9 + rnd() * 0.3 }];
  if (rnd() < 0.6) b.trees.push({ u: side * (b.w / 2 - 3), v: 1.3, s: 0.75 });
}

/**
 * A Mediterranean house: two storeys of stucco under a low hipped roof of clay tiles, shutters at every window, a garden walled in
 * stucco to the street, a car port of the house's colour, and an olive or two.
 */
export function medHouse(b: Building, rnd: () => number): void {
  const wall = pick(rnd, MED_WALLS), roof = pick(rnd, MED_ROOFS), shutters = pick(rnd, MED_SHUTTERS), side = rnd() < 0.5 ? -1 : 1;
  const w = Math.min(11, b.w - 5), d = 9 + rnd() * 2, setback = 4 + rnd() * 2, h = rnd() < 0.65 ? 6.2 : 3.6;
  b.blocks.push({ u: 0, v: 0, w: 0, d: 0, h: 0.01, color: roof });
  b.blocks.push({ u: -side * 1.2, v: setback + d / 2, w, d, h, color: wall, roof: 'hip', rise: 1.6, roofColor: roof, tiles: true, shutters });
  // The garden wall along the street and down the sides as far as the house, with a gate for the car.
  const du = side * (b.w / 2 - 1.8);
  for (const s of [-1, 1]) {
    const a = s < 0 ? -b.w / 2 + 0.2 : du + 1.7, c = s < 0 ? du - 1.7 : b.w / 2 - 0.2;
    if (c - a > 0.5) b.blocks.push({ u: (a + c) / 2, v: 0.25, w: c - a, d: 0.3, h: 1.5, color: wall, plain: true });
    b.blocks.push({ u: s * (b.w / 2 - 0.2), v: setback / 2 + 0.4, w: 0.3, d: setback - 0.3, h: 1.5, color: wall, plain: true });
  }
  b.paved.push({ u: du, v: (setback + d) / 2, w: 3, d: setback + d, color: '#c9b49a' });
  b.spaces.push(localSpace(b, du, setback + 2, 1));
  b.blocks.push({ u: du, v: setback + d - 2.6, w: 3.2, d: 5, h: 0.2, y0: 2.4, color: roof, plain: true }); // the car port's roof
  backGarden(b, setback + d, wall);
  b.trees = [{ u: -side * (b.w / 2 - 3), v: Math.min(b.d - 3, setback + d + 5), s: 0.8 }, { u: -side * 1.2, v: 1.6, s: 0.65 }];
}

/**
 * Whitewashed cubes, as in the Greek islands: a flat-roofed white house of one storey and a smaller one on top, blue doors and
 * shutters, a roof terrace, a white wall to the lane.
 */
export function whiteCube(b: Building, rnd: () => number): void {
  const side = rnd() < 0.5 ? -1 : 1, w = Math.min(10, b.w - 4), d = 9, front = 3 + rnd() * 2;
  b.blocks.push({ u: 0, v: front + d / 2, w, d, h: 3.4, color: WHITEWASH, shutters: AEGEAN });
  b.blocks.push({ u: side * w * 0.2, v: front + d * 0.6, w: w * 0.55, d: d * 0.6, h: 3, y0: 3.4, color: WHITEWASH, shutters: AEGEAN });
  b.blocks.push({ u: -side * w * 0.25, v: front - 0.06, w: 1.1, d: 0.12, h: 2.1, color: AEGEAN, plain: true }); // the door
  b.blocks.push({ u: -side * w * 0.25, v: front + d * 0.3, w: w * 0.4, d: 0.12, h: 0.9, y0: 3.4, color: WHITEWASH, plain: true }); // the terrace's wall
  b.blocks.push({ u: 0, v: 0.25, w: b.w - 0.4, d: 0.3, h: 1.2, color: WHITEWASH, plain: true });
  backGarden(b, front + d, WHITEWASH);
  b.trees = [{ u: side * (b.w / 2 - 2.5), v: Math.min(b.d - 3, front + d + 4), s: 0.7 }];
}

/** Western Europe's dressed stone and render, slate and zinc; the Low countries' and Germany's brick, render and red tiles. */
export const WESTERN_WALLS = ['#e8dcc4', '#e3d6bd', '#ddd2bf', '#ece4d2', '#d6cab2'];
export const SLATE = ['#5a6068', '#4f555d', '#646a72'];
export const WESTERN_SHUTTERS = ['#8fa3b0', '#e9e6de', '#6f8c7a', '#7d8a8f'];
export const DUTCH_BRICK = ['#8e4a3a', '#7a3f33', '#a0573f', '#6b3a30', '#9a5a44'];
export const GERMAN_RENDER = ['#f1ece0', '#e9dcc0', '#e5d1b5', '#d9e0d0', '#f0e3c8', '#e2c9b0'];
export const RED_TILES = ['#a8442f', '#b5513a', '#94402f', '#7d3a2e'];
const TIMBER = '#4a3326';

/** How each flavour of city block is built: its walls, base, roof, shutters, and how many floors. */
type Flavour = 'nordic' | 'med' | 'haussmann' | 'german';
const BLOCKS: Record<Flavour, { walls: readonly string[]; roofs: readonly string[]; base: string; roof: 'mansard' | 'hip'; rise: number; tiles?: boolean; shutters?: readonly string[]; floors: [number, number] }> = {
  nordic: { walls: NORDIC_RENDER, roofs: NORDIC_ROOFS, base: '#8d8a84', roof: 'mansard', rise: 3, floors: [5, 2] },
  med: { walls: MED_WALLS, roofs: MED_ROOFS, base: '#d9cdb5', roof: 'hip', rise: 1.6, tiles: true, shutters: MED_SHUTTERS, floors: [5, 2] },
  haussmann: { walls: WESTERN_WALLS, roofs: SLATE, base: '#d4c8b0', roof: 'mansard', rise: 3.2, shutters: WESTERN_SHUTTERS, floors: [5, 2] },
  german: { walls: GERMAN_RENDER, roofs: RED_TILES, base: '#b9b2a4', roof: 'hip', rise: 3.2, tiles: true, floors: [4, 2] },
};

/**
 * A city block of flats in Europe for an apartment lot: built to the street and the lot's sides round a court. Nordic: rendered walls
 * over a granite base, a mansard of dark tin or green copper, a corner tower now and then. Mediterranean: stucco in warm colours,
 * shutters, a balcony at each floor, a low hipped roof of tiles. Haussmann (Western Europe): cream stone, a slate mansard, shutters, the
 * long iron balconies of the second floor and the top. German: render in pale colours under a steep hip of red tiles.
 */
export function europeanBlock(b: Building, rnd: () => number, flavour: Flavour): void {
  const f = BLOCKS[flavour], floors = f.floors[0] + ((rnd() * f.floors[1]) | 0), h = floors * 3.2, front = 0.4, depth = 13;
  const wall = pick(rnd, f.walls), roof = flavour === 'nordic' && rnd() < 0.3 ? '#5f8f7a' : pick(rnd, f.roofs);
  const shutters = f.shutters ? pick(rnd, f.shutters) : undefined;
  const roofOf = (k: Block): Block => ({ ...k, roof: f.roof, rise: f.rise, roofColor: roof, ...(f.tiles ? { tiles: true as const } : {}) });
  const add = (k: Block) => b.blocks.push(k);
  // Along the street, the lot's width; wings back down both sides where the lot is deep enough, round a court.
  const W = b.w - 0.4;
  add({ u: 0, v: front + 2.2, w: W + 0.2, d: 4.6, h: 4, color: f.base, roof: 'flat', plain: true });
  add(roofOf({ u: 0, v: front + depth / 2, w: W, d: depth, h, color: wall, shutters }));
  const wingD = Math.min(b.d - front - depth - 4, 22);
  if (wingD > 8) for (const s of [-1, 1]) add(roofOf({ u: s * (W / 2 - 5.5), v: front + depth + wingD / 2, w: 11, d: wingD, h: h - 3.2, color: wall, shutters }));
  // Balconies (decks: their tops alone): down the Mediterranean front, one at each floor every other bay; the length of a Haussmann
  // front on the second floor and the top. A Nordic corner tower now and then.
  if (flavour === 'med') for (let fl = 1; fl < floors; fl++) for (let u = -W / 2 + 4; u < W / 2 - 3; u += 7) add({ u, v: front - 0.5, w: 2.6, d: 1.1, h: 0.09, y0: fl * 3.2, color: f.base, plain: true, detail: true });
  if (flavour === 'haussmann') for (const fl of [2, floors - 1]) add({ u: 0, v: front - 0.45, w: W - 1, d: 0.9, h: 0.09, y0: fl * 3.2, color: '#2f3236', plain: true, detail: true });
  if (flavour === 'nordic' && rnd() < 0.4) add({ u: (rnd() < 0.5 ? -1 : 1) * (W / 2 - 3), v: front + 3.5, w: 6, d: 6, h: h + 3, color: wall, roof: 'hip', rise: 4.5, roofColor: roof });
  add({ u: 0, v: front + depth + 0.3, w: 3.4, d: 0.6, h: 3, color: '#3d4a52', plain: true }); // the way through to the court
  underground(b, Math.round(b.households * 0.3), 0, b.d - 2);
}

/**
 * How a terrace, walk-up or row of shopfronts laid out as anywhere is made over in a region (regionalize): its walls' palette, its roof
 * (a mansard; a gable along the street, or to the street and stepped; a hip), clay tiles, shutters, half-timbering now and then.
 * `onlyTall`: only blocks of two storeys or more with flat roofs are re-roofed (a one-storey shop keeps its flat roof).
 */
interface Makeover { walls: readonly string[]; roofs: readonly string[]; roof?: 'mansard' | 'gable' | 'hip'; rise?: number; tiles?: boolean; toStreet?: boolean; stepped?: boolean; shutters?: readonly string[]; timber?: number; onlyTall?: boolean }
const MAKEOVERS: Record<string, Makeover> = {
  nordicRow: { walls: NORDIC_WALLS, roofs: NORDIC_ROOFS, roof: 'gable', rise: 3.4 },
  nordicWalkup: { walls: NORDIC_RENDER, roofs: NORDIC_ROOFS, roof: 'mansard', rise: 2.8, onlyTall: true },
  nordicFront: { walls: NORDIC_RENDER, roofs: NORDIC_ROOFS, roof: 'mansard', rise: 2.8, onlyTall: true },
  medRow: { walls: MED_WALLS, roofs: MED_ROOFS, roof: 'gable', rise: 1.4, tiles: true, shutters: MED_SHUTTERS },
  medWalkup: { walls: MED_WALLS, roofs: MED_ROOFS, shutters: MED_SHUTTERS },
  medFront: { walls: MED_WALLS, roofs: MED_ROOFS, roof: 'hip', rise: 1.3, tiles: true, shutters: MED_SHUTTERS, onlyTall: true },
  westernRow: { walls: WESTERN_WALLS, roofs: SLATE, roof: 'gable', rise: 3, shutters: WESTERN_SHUTTERS },
  westernWalkup: { walls: WESTERN_WALLS, roofs: SLATE, roof: 'mansard', rise: 3, shutters: WESTERN_SHUTTERS, onlyTall: true },
  westernFront: { walls: WESTERN_WALLS, roofs: SLATE, roof: 'mansard', rise: 2.8, onlyTall: true },
  dutchRow: { walls: DUTCH_BRICK, roofs: RED_TILES, roof: 'gable', rise: 4.6, toStreet: true, stepped: true },
  germanWalkup: { walls: GERMAN_RENDER, roofs: RED_TILES, roof: 'hip', rise: 3.4, tiles: true, timber: 0.3 },
  dutchFront: { walls: DUTCH_BRICK, roofs: RED_TILES, roof: 'gable', rise: 4.2, toStreet: true, stepped: true, onlyTall: true },
};

/**
 * A terrace, walk-up or row of shopfronts laid out as anywhere, made over for a region (world/regions.ts; MAKEOVERS above): its walls
 * repainted from the region's palette and roofed as there.
 */
export function regionalize(b: Building, rnd: () => number, style: string): void {
  const o = MAKEOVERS[style];
  if (!o) return;
  const roof = pick(rnd, o.roofs), shutters = o.shutters ? pick(rnd, o.shutters) : undefined, timber = o.timber !== undefined && rnd() < o.timber;
  for (const k of b.blocks) {
    if (k.plain || (k.y0 ?? 0) > 0 || k.h < 2.5) continue;
    k.color = timber ? '#f1ece0' : pick(rnd, o.walls);
    if (shutters) k.shutters = shutters;
    if (timber) k.timber = TIMBER;
    if (!o.roof || (o.onlyTall && !(k.roof === 'flat' && k.h >= 6))) continue;
    Object.assign(k, { roof: o.roof, rise: o.rise, roofColor: roof }, o.tiles ? { tiles: true } : {}, o.toStreet ? { ridge: 'v' } : {}, o.stepped ? { stepped: true } : {});
  }
}

/**
 * A house in Western Europe (a French pavillon): a storey and a half or two of pale render under a hip of slate or of tiles, shutters,
 * a low wall and a hedge to the street, a garage beside it.
 */
export function westernHouse(b: Building, rnd: () => number): void {
  const wall = pick(rnd, WESTERN_WALLS), tiled = rnd() < 0.45, roof = tiled ? pick(rnd, RED_TILES) : pick(rnd, SLATE), shutters = pick(rnd, WESTERN_SHUTTERS);
  const side = rnd() < 0.5 ? -1 : 1, w = Math.min(10.5, b.w - 6), d = 9 + rnd() * 1.5, setback = 5 + rnd() * 1.5, h = rnd() < 0.6 ? 6 : 4.4;
  b.blocks.push({ u: 0, v: 0, w: 0, d: 0, h: 0.01, color: roof });
  b.blocks.push({ u: -side * 1.4, v: setback + d / 2, w, d, h, color: wall, roof: 'hip', rise: 3, roofColor: roof, shutters, ...(tiled ? { tiles: true as const } : {}) });
  const gu = side * (b.w / 2 - 2.2);
  b.blocks.push({ u: gu, v: setback + 3, w: 3.6, d: 6, h: 2.6, color: wall, roof: 'flat', plain: true });
  b.paved.push({ u: gu, v: setback / 2, w: 3, d: setback, color: '#b9b2a2' });
  b.spaces.push(localSpace(b, gu, setback / 2, 1));
  b.blocks.push({ u: -side * 2, v: 0.3, w: b.w - 5, d: 0.35, h: 0.9, color: wall, plain: true }); // the low wall,
  b.blocks.push({ u: -side * 2, v: 0.9, w: b.w - 5, d: 0.8, h: 1.4, color: '#3f6f2f', plain: true }); // and the hedge behind it
  backGarden(b, setback + d, '#c9bfae');
  b.trees = [{ u: side * (b.w / 2 - 3), v: Math.min(b.d - 3, setback + d + 5), s: 0.9 }];
}

/**
 * A house in Germany or Austria: white render under a steep gable of red tiles, half-timbered now and then, a garage of its own with a
 * flat roof, a hedge to the street.
 */
export function germanHouse(b: Building, rnd: () => number): void {
  const timbered = rnd() < 0.3, wall = timbered ? '#f1ece0' : pick(rnd, GERMAN_RENDER), roof = pick(rnd, RED_TILES), side = rnd() < 0.5 ? -1 : 1;
  const w = Math.min(10, b.w - 6), d = 9 + rnd() * 1.5, setback = 5 + rnd() * 2, h = rnd() < 0.5 ? 5.6 : 4.4;
  b.blocks.push({ u: 0, v: 0, w: 0, d: 0, h: 0.01, color: roof });
  b.blocks.push({ u: -side * 1.5, v: setback + d / 2, w, d, h, color: wall, roof: 'gable', rise: 4.4, roofColor: roof, tiles: true, ...(timbered ? { timber: TIMBER } : {}) });
  const gu = side * (b.w / 2 - 2.1);
  b.blocks.push({ u: gu, v: setback + 3.2, w: 3.4, d: 6.4, h: 2.7, color: '#d9d4c8', roof: 'flat', plain: true });
  b.paved.push({ u: gu, v: setback / 2, w: 3, d: setback, color: '#a8a49b' });
  b.spaces.push(localSpace(b, gu, setback / 2, 1));
  b.blocks.push({ u: -side * 2, v: 0.6, w: b.w - 5, d: 0.9, h: 1.3, color: '#3f6f2f', plain: true }); // the hedge
  backGarden(b, setback + d, '#a89a82');
  b.trees = [{ u: side * (b.w / 2 - 3), v: Math.min(b.d - 3, setback + d + 5), s: 1 }];
}
