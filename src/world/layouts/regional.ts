import type { Block, Building } from '../buildings';
import { COPING, FENCE, FRONT_DOORS, GARAGE_DOOR, localSpace, POOL, underground } from '../layoutParts';
import { houseLots, worldRegion } from '../regions';
import { sizeOf } from '../sizes';

// ---- the pilot regions' buildings (world/regions.ts STYLES): Nordic and the Mediterranean

/** A storey of the regions' concrete flats (m). */
const STOREY_H = 3.1;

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

/**
 * Where a sign blade at u on front k (from y0, h tall) stands out from: the front's face, or the face of a bay window, cornice or
 * balcony in front of it there (from the face itself, it would run into them and its face would lie in the plane of theirs).
 */
function bladeFace(b: Building, k: Block, u: number, y0: number, h: number): number {
  const face = k.v - k.d / 2;
  return Math.min(face, ...b.blocks.filter((x) => x !== k && (x.y0 ?? 0) < y0 + h && (x.y0 ?? 0) + x.h > y0 && Math.abs(x.u - u) < x.w / 2 + 0.2
    && x.v - x.d / 2 < face && x.v + x.d / 2 > face - 2).map((x) => x.v - x.d / 2));
}

/**
 * A carport's or a ramada's roof, and what it stands on (without it, it hangs in the air): a wall down its side on the lot line (in the house's own colour), the
 * roof out over the drive from it, its top inside the roof (level with its underside, the two would fight). (Posts at its four corners would cost a house a tenth more triangles.)
 */
function onPosts(b: Building, k: Block, wall: string): void {
  b.blocks.push(k);
  const su = Math.sign(k.u) || 1;
  b.blocks.push({ u: k.u + su * (k.w / 2 - 0.12), v: k.v, w: 0.2, d: k.d - 0.3, h: (k.y0 ?? 0) + k.h / 2, color: wall, plain: true });
}

/**
 * Is this house on an attached-housing lot (regions.ts HOUSE_LOTS): one packed wall to wall with its neighbours, so it fills its width
 * and its yard is paved or bare, not lawn.
 */
const attached = (b: Building): boolean => { const lots = houseLots(); return !!lots && b.w <= lots.maxW + 0.5; };
/** Paving behind a house from `back` to the lot's back, in `color` (concrete, gravel, or the earth): no lawn. */
function yardPaved(b: Building, back: number, color: string): void {
  if (b.d - back > 0.6) b.paved.push({ u: 0, v: (back + b.d) / 2, w: b.w - 0.2, d: b.d - back - 0.1, color, noApron: true });
}
/** The ground of a yard where houses fill their plots: concrete, or gravel. */
const YARD_CONCRETE = '#b9b5ac', YARD_GRAVEL = '#a8a49b';
/** Bare earth: red laterite in most of Sub-Saharan Africa, sand and dust in the Middle East (the real-places check: no lawns there). */
export const RED_EARTH = '#a8653f', SAND_EARTH = '#cdb48a', DUST_EARTH = '#b49d7e';

/** Bare earth inside a fenced back garden (backGarden) from `back`: just what the fence holds, no further (render/lotGround.ts yardEarth). */
function fencedEarth(b: Building, back: number): void {
  if (b.d - 0.3 - back >= 4) b.paved.push({ u: 0, v: (back + b.d - 0.3) / 2, w: b.w - 0.3, d: b.d - 0.3 - back, color: RED_EARTH, noApron: true });
}

/** A fenced back garden, as the suburban house has (a wood fence round three sides, behind the house). */
function backGarden(b: Building, back: number, color = FENCE): void {
  const yard = b.d - back - 0.3;
  if (yard < 4) return;
  const fv = back + yard / 2;
  for (const su of [-1, 1]) b.blocks.push({ u: su * (b.w / 2 - 0.15), v: fv, w: 0.15, d: yard, h: 1.4, color, plain: true });
  b.blocks.push({ u: 0, v: b.d - 0.3, w: b.w - 0.3, d: 0.15, h: 1.4, color, plain: true });
}

/** A fence or wall along the street front, `h` high and `d` thick, with a gap `gap` wide for the drive at `gu` (none: no gap). */
function streetFence(b: Building, color: string, h: number, d: number, gu?: number, gap = 3.4, v = 0.3): void {
  if (gu === undefined) { b.blocks.push({ u: 0, v, w: b.w - 0.6, d, h, color, plain: true }); return; }
  for (const s of [-1, 1]) {
    const a = s < 0 ? -b.w / 2 + 0.3 : gu + gap / 2, c = s < 0 ? gu - gap / 2 : b.w / 2 - 0.3;
    if (c - a > 0.5) b.blocks.push({ u: (a + c) / 2, v, w: c - a, d, h, color, plain: true });
  }
}

/** A white flagpole in the garden with the country's pennant at the top, as in a Nordic garden (up close only). */
function flagpole(b: Building, u: number, v: number): void {
  const c = worldRegion().country, pennant = c === 'SE' || c === 'FI' || c === 'AX' ? '#2a6db5' : '#c8102e';
  b.blocks.push({ u, v, w: 0.14, d: 0.14, h: 8, color: '#f2efe8', plain: true, detail: true });
  b.blocks.push({ u: u + 1.3, v, w: 2.4, d: 0.05, h: 0.3, y0: 7.4, color: pennant, plain: true, detail: true });
}

/**
 * A Nordic house, in one of three forms. A storey and a half of painted timber under a steep dark gable, a little porch at the door, a
 * shed in the garden, a gravel drive and no garage. Or two full storeys of boards (a Norwegian or Finnish villa) with a glazed veranda
 * to one side. Or a Danish bungalow of yellow brick under a steep roof of black glazed tiles, a carport and a beech hedge. A white
 * picket fence to the street, a flagpole in the garden now and then; birches and a spruce round it.
 */
export function nordicHouse(b: Building, rnd: () => number): void {
  if (rnd() < 0.2) { funkis(b, rnd); return; }
  const form = rnd() < 0.5 ? 0 : rnd() < 0.55 ? 1 : 2, danish = form === 2;
  const wall = danish ? pick(rnd, ['#d9b46a', '#e0c07a', '#c9a35e', '#b9785a']) : pick(rnd, NORDIC_WALLS), roof = danish ? pick(rnd, ['#26282c', '#3a3d42', '#a8442f']) : pick(rnd, NORDIC_ROOFS);
  const side = rnd() < 0.5 ? -1 : 1, w = Math.min(form === 2 ? 12 : 10.5, b.w - 5), d = 8 + rnd() * 1.5, setback = 5 + rnd() * 2;
  const h = form === 1 ? 6 : form === 2 ? 3.2 : rnd() < 0.6 ? 4.6 : 6, hu = -side * 1;
  b.blocks.push({ u: 0, v: 0, w: 0, d: 0, h: 0.01, color: roof }); // roof colour marker
  b.blocks.push({ u: hu, v: setback + d / 2, w, d, h, color: wall, roof: 'gable', rise: danish ? 3.2 : 3.6, roofColor: roof });
  const du = side * (b.w / 2 - 1.8);
  if (form === 0) b.blocks.push({ u: side * (w / 2 - 2.2), v: setback - 0.9, w: 2.6, d: 1.8, h: 2.5, color: '#efe9dc', roof: 'gable', rise: 1, roofColor: roof, plain: true }); // the porch
  if (form === 1) b.blocks.push({ u: hu - side * (w / 2 + 1.4), v: setback + 2.2, w: 2.8, d: 4, h: 2.8, color: '#f2efe8', roof: 'flat', glass: '#9fc3d6', windows: 'bands' }); // the glazed veranda
  if (danish) {
    onPosts(b, { u: du, v: setback + 2.5, w: 3.2, d: 5.5, h: 0.15, y0: 2.4, color: roof, plain: true }, wall); // the carport
    b.blocks.push({ u: -side * 1.8, v: 0.6, w: b.w - 4.4, d: 0.8, h: 1.5, color: '#3f6f2f', plain: true }); // the beech hedge
  } else {
    b.blocks.push({ u: du, v: setback + d + 3.5, w: 3, d: 4, h: 2.4, color: pick(rnd, NORDIC_WALLS), roof: 'gable', rise: 1.2, roofColor: roof, plain: true }); // the shed
    streetFence(b, '#f2efe8', 1, 0.08, du, 3.2);
  }
  b.paved.push({ u: du, v: (setback + 6) / 2, w: 3, d: setback + 6, color: '#b9b2a2' });
  b.spaces.push(localSpace(b, du, setback + 2, 1));
  backGarden(b, setback + d, '#d9d2c4');
  if (!danish && rnd() < 0.4) flagpole(b, -side * (b.w / 2 - 2), setback + d + 2.5);
  b.trees = [{ u: -side * (b.w / 2 - 2.5), v: setback + d + 4 + rnd() * 4, s: 0.9 + rnd() * 0.3, sp: rnd() < 0.5 ? 'birch' : 'conifer' }];
  if (rnd() < 0.6) b.trees.push({ u: side * (b.w / 2 - 3), v: 1.3, s: 0.75, ...(danish ? {} : { sp: 'birch' as const }) });
}

/**
 * A Mediterranean house: two storeys of stucco under a low hipped roof of clay tiles, shutters at every window, a garden walled in
 * stucco to the street, a car port of the house's colour, and an olive or two; a third of them a stone farmhouse under a long low
 * gable, a pergola behind and a dry-stone wall to the street. Cypresses either side of the gate on half.
 */
export function medHouse(b: Building, rnd: () => number): void {
  // (a third of them a farmhouse of rough stone, the Provençal mas or the Tuscan casa colonica: a long low gable, a pergola on the terrace)
  const stone = rnd() < 0.33, wall = stone ? pick(rnd, ['#cdbb98', '#c4ad86', '#d8c7a5', '#bfa98a']) : pick(rnd, MED_WALLS), roof = pick(rnd, MED_ROOFS), shutters = pick(rnd, MED_SHUTTERS), side = rnd() < 0.5 ? -1 : 1;
  const w = Math.min(stone ? 12 : 11, b.w - 5), d = 9 + rnd() * 2, setback = 4 + rnd() * 2, h = rnd() < 0.65 ? 6.2 : 3.6;
  b.blocks.push({ u: 0, v: 0, w: 0, d: 0, h: 0.01, color: roof });
  b.blocks.push({ u: -side * 1.2, v: setback + d / 2, w, d, h, color: wall, roof: stone ? 'gable' : 'hip', rise: stone ? 1.4 : 1.6, roofColor: roof, tiles: true, shutters });
  if (stone) b.blocks.push({ u: -side * 1.2, v: setback + d + 1.6, w: w * 0.6, d: 3, h: 0.14, y0: 2.6, color: '#7a5a3a', plain: true }); // the pergola, vines over it
  // A pair of cypresses either side of the gate (or of the house's front, without one).
  const cu = side * (b.w / 2 - 1.8);
  const cypresses = rnd() < 0.5;
  if (cypresses) for (const s of [-1, 1]) (b.trees ??= []).push({ u: cu + s * 2.4, v: 1.2, s: 0.9, sp: 'cypress' });
  // The garden wall along the street and down the sides as far as the house, with a gate for the car (a farmhouse: a low dry-stone
  // wall along the street alone).
  const du = side * (b.w / 2 - 1.8);
  for (const s of [-1, 1]) {
    const a = s < 0 ? -b.w / 2 + 0.2 : du + 1.7, c = s < 0 ? du - 1.7 : b.w / 2 - 0.2;
    if (c - a > 0.5) b.blocks.push({ u: (a + c) / 2, v: 0.25, w: c - a, d: stone ? 0.5 : 0.3, h: stone ? 0.9 : 1.5, color: wall, plain: true });
    if (!stone) b.blocks.push({ u: s * (b.w / 2 - 0.2), v: setback / 2 + 0.4, w: 0.3, d: setback - 0.3, h: 1.5, color: wall, plain: true });
  }
  b.paved.push({ u: du, v: (setback + d) / 2, w: 3, d: setback + d, color: '#c9b49a' });
  b.spaces.push(localSpace(b, du, setback + 2, 1));
  onPosts(b, { u: du, v: setback + d - 2.6, w: 3.2, d: 5, h: 0.2, y0: 2.4, color: roof, plain: true }, wall); // the car port's roof
  backGarden(b, setback + d, wall);
  (b.trees ??= []).push({ u: -side * (b.w / 2 - 3), v: Math.min(b.d - 3, setback + d + 5), s: 0.8 });
  if (!cypresses) b.trees.push({ u: -side * 1.2, v: 1.6, s: 0.65 });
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
/** London stock and red brick, slate and red clay tiles; Japan's sidings, tile claddings and grey-blue roof tiles. */
export const BRITISH_BRICK = ['#9a4a35', '#a85a40', '#c9a77c', '#8e4a3a', '#b8805a'];
export const BRITISH_ROOFS = ['#4f555d', '#5a6068', '#8a4a3a'];
export const JAPAN_WALLS = ['#eeeae2', '#e3ddd0', '#d9d6cf', '#cfc6b6', '#e9e2d3', '#c8c2b8'];
export const JAPAN_ROOFS = ['#4a5361', '#3f4752', '#56606e', '#3a3f45'];
const TIMBER = '#4a3326';
/** The Sun Belt's stucco (sand, cream, adobe pink, a Florida pastel or two), its clay tiles, Pueblo revival's earth colours, a block wall's tan. */
export const SUN_STUCCO = ['#efe3c8', '#e8d2ae', '#f2e8d5', '#e3c79f', '#d9b48a', '#ece0cf', '#e9d3c8', '#dfe6da'];
export const SUN_TILES = ['#b5553c', '#a6492f', '#c06a45', '#8f5a3e', '#9a6a4e'];
export const ADOBE = ['#c98e62', '#b97a52', '#d2a07a', '#a86d4a', '#c4875c'];
const BLOCK_WALL = '#c9bca6';
/** Latin America's painted block in bright colours, its bare block and hollow brick; the Middle East's sand, cream and white render, its doors. */
export const LATAM_PAINT = ['#e8a33d', '#3fa7a0', '#d9534f', '#f2d16b', '#6fbf73', '#4f86c6', '#e86f9a', '#f4efe6', '#c9a0dc', '#f08a4b'];
const BARE_BLOCK = '#9c9a94', HOLLOW_BRICK = '#b0603f';
export const MENA_WALLS = ['#e6d3b0', '#dcc49a', '#efe4cc', '#d8c3a0', '#f2ece0', '#cdb48a'];
const MENA_DOORS = ['#2f6f8a', '#6b4a32', '#3f6b4a', '#2a4d7a'];
export const LATAM_FLATS = ['#f2efe8', '#e9e1cf', '#dfe6e6', '#f0d9b5', '#e6c9a8'];
/** South Asia's paint (pinks, yellows, turquoise, cream); China's white and pale tile, its blue glass, grey brick and grey tiles, its red signs. */
export const SOUTH_ASIA_PAINT = ['#f2c6c2', '#f4d58d', '#8fd0c8', '#f1e6cf', '#e9a86b', '#c9d98f', '#d9b8e0', '#f6efe2'];
export const CHINA_TILE = ['#eceae4', '#e4e1d8', '#f2efe8', '#dcdfe0'];
const CHINA_GLASS = '#4f86c6';
const CHINA_BRICK = ['#8f8f8c', '#9a9690', '#85827c'], CHINA_ROOFS = ['#4f5258', '#5a5d63'];
const SIGNS = ['#c0392b', '#d4302a', '#f2b134', '#1f6fb2', '#2e8b57'];
/** Southeast Asia's boards and pastel paint, clay tiles and painted metal roofs; Oceania's weatherboards, corrugated iron and red brick. */
export const SEA_WALLS = ['#7a5236', '#8c6040', '#efe3c8', '#e8d8a8', '#cfe0d0', '#f2d0c0'];
const SEA_ROOFS = ['#a8442f', '#b5513a', '#2f5d7c', '#3f6b4a', '#8a9097'];
export const SEA_PAINT = ['#f2d0c0', '#cfe0d0', '#f4e3a8', '#d8e4ef', '#f6efe2', '#e9b8a8', '#bfe0d8'];
export const OZ_WEATHERBOARD = ['#f4f1ea', '#e9eef0', '#efe6cf', '#dfe8dc', '#e8dcc8'];
const OZ_IRON = ['#8a9097', '#9aa0a6', '#a8442f', '#3f6b4a', '#4f6f8a'];
const OZ_BRICK = ['#a8553f', '#9a4a35', '#b8664a', '#c08a5a'];
/** Sub-Saharan Africa's render and paint, its corrugated iron (bare, rusted, painted), its gates; the East's render, baroque colours, panels. */
export const AFRICA_WALLS = ['#d9b07a', '#e6cfa0', '#efe4cc', '#c98e62', '#8fbfd0', '#e8a33d', '#a8c98a', '#f2d16b'];
const AFRICA_IRON = ['#8a9097', '#9a6a4e', '#7a4a3a', '#2f5d7c', '#a8442f', '#3f6b4a'];
const GATES = ['#2f5d7c', '#3f6b4a', '#8c2f2a', '#3d4148', '#c9a03a'];
const EASTERN_RENDER = ['#e9e2d0', '#e3d6bd', '#d9d6cf', '#efe6cf', '#d8c9a3', '#c9cfc0'];
const EASTERN_ROOFS = ['#a8442f', '#94402f', '#5a6068', '#6f7a72', '#7a4a3a'];
const BAROQUE = ['#e3c88f', '#e9b8a0', '#cfe0c8', '#f0e3c0', '#d9a86c', '#e6c9d6', '#c9d9e6', '#f2ece0'];
export const PANELS = ['#c9c6bd', '#bdbab2', '#d2ccbd', '#c6c9c6', '#d9cdb5'];

/** How each flavour of city block is built: its walls, base, roof, shutters, and how many floors. */
type Flavour = 'nordic' | 'med' | 'haussmann' | 'german' | 'british';
const BLOCKS: Record<Flavour, { walls: readonly string[]; roofs: readonly string[]; base: string; roof: 'mansard' | 'hip'; rise: number; tiles?: boolean; shutters?: readonly string[]; floors: [number, number] }> = {
  nordic: { walls: NORDIC_RENDER, roofs: NORDIC_ROOFS, base: '#8d8a84', roof: 'mansard', rise: 3, floors: [5, 2] },
  med: { walls: MED_WALLS, roofs: MED_ROOFS, base: '#d9cdb5', roof: 'hip', rise: 1.6, tiles: true, shutters: MED_SHUTTERS, floors: [5, 2] },
  haussmann: { walls: WESTERN_WALLS, roofs: SLATE, base: '#d4c8b0', roof: 'mansard', rise: 3.2, shutters: WESTERN_SHUTTERS, floors: [5, 2] },
  german: { walls: GERMAN_RENDER, roofs: RED_TILES, base: '#b9b2a4', roof: 'hip', rise: 3.2, tiles: true, floors: [4, 2] },
  british: { walls: ['#9a4a35', '#a85a40', '#8e4a3a'], roofs: ['#4f555d', '#5a6068'], base: '#d8cfc0', roof: 'hip', rise: 2.4, floors: [5, 2] },
};

/**
 * A city block of flats in Europe for an apartment lot: built to the street and the lot's sides round a court. Nordic: rendered walls
 * over a granite base, a mansard of dark tin or green copper, a corner tower now and then. Mediterranean: stucco in warm colours,
 * shutters, a balcony at each floor, a low hipped roof of tiles. Haussmann (Western Europe): cream stone, a slate mansard, shutters, the
 * long iron balconies of the second floor and the top. German: render in pale colours under a steep hip of red tiles. British: a red-brick
 * mansion block on a stone base under a slate hip.
 */
export function europeanBlock(b: Building, rnd: () => number, flavour: Flavour): void {
  // (the Mediterranean's other block: Athens' and Naples' concrete flats, a balcony along every floor: the variety check, 22 November)
  if (flavour === 'med' && rnd() < 0.35) { concreteBlock(b, rnd, MED_WALLS, [5, 3], null); return; }
  const f = BLOCKS[flavour], drawn = f.floors[0] + ((rnd() * f.floors[1]) | 0), size = sizeOf(b);
  const floors = size === 'small' ? Math.min(drawn, 4) : size === 'large' ? drawn + 1 : drawn, h = floors * 3.2, front = 0.4, depth = 13; // (small: a walk-up block; large: a floor more)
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
  // In one of three forms (the variety check, 20 November: one shape in every city of Europe): the plain front; bay windows (oriels) up
  // it, or in the Mediterranean and Paris, a pavilion a floor higher at each end; a corner tower under its own steep roof (Nordic's most often).
  const form = flavour === 'nordic' ? (rnd() < 0.4 ? 2 : (rnd() * 2) | 0) : (rnd() * 3) | 0;
  if (form === 1 && flavour !== 'med' && flavour !== 'haussmann') { // (oriels: not where balconies run the front's length)
    const bays = W > 30 ? 3 : 2;
    for (let k = 0; k < bays; k++) add({ u: -W / 2 + (W * (k + 0.5)) / bays, v: front - 0.5, w: 3.2, d: 1.3, h: h - 4 - 1.6, y0: 4, color: wall, roof: 'flat' });
  } else if (form === 1) for (const s of [-1, 1]) add(roofOf({ u: s * (W / 2 - 3.9), v: front + depth / 2, w: 7.2, d: depth + 0.3, h: h + f.rise + 0.9, color: wall })); // (clear of the main roof's top, and inside its ends: level or flush, they fought) // (no shutters: within the block's triangles)
  else if (form === 2) add({ u: (rnd() < 0.5 ? -1 : 1) * (W / 2 - 3.3), v: front + 3.5, w: 6, d: 6, h: h + f.rise + 0.9, color: wall, roof: 'hip', rise: 4.5, roofColor: roof, ...(f.tiles ? { tiles: true as const } : {}) });
  add({ u: 0, v: front + depth + 0.3, w: 3.4, d: 0.6, h: 3, color: '#3d4a52', plain: true }); // the way through to the court
  underground(b, Math.round(b.households * 0.3), 0, b.d - 2);
}

/**
 * How a terrace, walk-up or row of shopfronts laid out as anywhere is made over in a region (regionalize): its walls' palette, its roof
 * (a mansard; a gable along the street, or to the street and stepped; a hip), clay tiles, shutters, half-timbering now and then.
 * `onlyTall`: only blocks of two storeys or more with flat roofs are re-roofed (a one-storey shop keeps its flat roof).
 */
interface Makeover {
  walls: readonly string[]; roofs: readonly string[]; roof?: 'mansard' | 'gable' | 'hip'; rise?: number; tiles?: boolean; toStreet?: boolean; stepped?: boolean;
  shutters?: readonly string[]; timber?: number; onlyTall?: boolean;
  /** Every roof flat; water tanks on this share of them (black, or tankColor); rebar of a storey to come on this share. */
  flat?: true; tanks?: number; tankColor?: string; rebar?: number;
  /** The windows' glass; sign blades down the front of this share of the shops. */
  glass?: string; signs?: number;
  /** Shops: a canvas awning over each shopfront in one of these colours; a painted fascia board for the shop's name over each. */
  awnings?: readonly string[]; fascia?: readonly string[];
  /** Balconies with solid fronts on the street face (up close): on this share of the buildings, at the first floor only or every floor. */
  balconies?: { share: number; every?: true; color?: string };
  /** On this share: a low gable over a flat roof or a mansard, and a stack of balconies down each front (a Nordic lamellhus). */
  lamell?: number;
  /** Solar water heaters (a panel and its tank) on this share of the flat roofs, as on Greek and Cypriot roofs (up close). */
  solar?: number;
  /** A little canopy over each house's door, of this colour; a fence or low wall along the front, [colour, height]. */
  entries?: string; frontFence?: [string, number];
  /**
   * How many storeys its main blocks stand, [fewest, most], where the region's ordinary housing is taller than the walk-up's three or
   * four (the real-places check: five to ten floors in Cairo, the Levant and Dhaka; China's six-storey walk-ups).
   */
  storeys?: [number, number];
  /**
   * The variety check, 20 November (terraces and walk-ups were one shape in every region, the global layout repainted): on this share of
   * the buildings, dormers in a roof pitched along the street; a bay window up the front of each house; a roof room on a flat roof.
   */
  dormers?: number; bays?: number; penthouse?: number;
}
const MAKEOVERS: Record<string, Makeover> = {
  nordicRow: { walls: NORDIC_WALLS, roofs: NORDIC_ROOFS, roof: 'gable', rise: 3.4, entries: '#f2efe8', frontFence: ['#f2efe8', 1], dormers: 0.4 },
  nordicWalkup: { walls: NORDIC_RENDER, roofs: NORDIC_ROOFS, roof: 'mansard', rise: 2.8, onlyTall: true, lamell: 0.5 },
  nordicFront: { walls: NORDIC_RENDER, roofs: NORDIC_ROOFS, roof: 'mansard', rise: 2.8, onlyTall: true, fascia: ['#2f3238', '#3e5d47', '#8c2f2a', '#f2efe8', '#2a4d7a'] },
  medRow: { walls: MED_WALLS, roofs: MED_ROOFS, roof: 'gable', rise: 1.4, tiles: true, shutters: MED_SHUTTERS, balconies: { share: 1, color: '#3a3d42' } },
  medWalkup: { walls: MED_WALLS, roofs: MED_ROOFS, shutters: MED_SHUTTERS, balconies: { share: 0.55, every: true }, solar: 0.3, bays: 0.2 },
  medFront: { walls: MED_WALLS, roofs: MED_ROOFS, roof: 'hip', rise: 1.3, tiles: true, shutters: MED_SHUTTERS, onlyTall: true, awnings: ['#b8553a', '#2f5d7c', '#3f6b4a', '#e9e2d0', '#c98b2e'] },
  westernRow: { walls: WESTERN_WALLS, roofs: SLATE, roof: 'gable', rise: 3, shutters: WESTERN_SHUTTERS, frontFence: ['#2f3236', 1], dormers: 0.5 },
  westernWalkup: { walls: WESTERN_WALLS, roofs: SLATE, roof: 'mansard', rise: 3, shutters: WESTERN_SHUTTERS, onlyTall: true, balconies: { share: 0.6, every: true, color: '#2f3236' }, bays: 0.25 },
  westernFront: { walls: WESTERN_WALLS, roofs: SLATE, roof: 'mansard', rise: 2.8, onlyTall: true, awnings: ['#8c2f2a', '#2f5d3a', '#2a3a5c', '#c9b48a', '#a8442f'], fascia: ['#2f3236', '#3e5d47', '#7a2a2a', '#2a3a5c'] },
  dutchRow: { walls: DUTCH_BRICK, roofs: RED_TILES, roof: 'gable', rise: 4.6, toStreet: true, stepped: true, frontFence: ['#3f6f2f', 0.9], bays: 0.35 },
  germanWalkup: { walls: GERMAN_RENDER, roofs: RED_TILES, roof: 'hip', rise: 3.4, tiles: true, timber: 0.3, balconies: { share: 0.45, every: true }, dormers: 0.3 },
  dutchFront: { walls: DUTCH_BRICK, roofs: RED_TILES, roof: 'gable', rise: 4.2, toStreet: true, stepped: true, onlyTall: true, fascia: ['#2f3236', '#1f4f7a', '#7a2a2a', '#f2efe8', '#3e5d47'] },
  britishRow: { walls: BRITISH_BRICK, roofs: BRITISH_ROOFS, roof: 'gable', rise: 2.6 },
  britishWalkup: { walls: BRITISH_BRICK, roofs: BRITISH_ROOFS, roof: 'hip', rise: 2.6, onlyTall: true, balconies: { share: 0.35, every: true }, bays: 0.5 },
  britishFront: { walls: BRITISH_BRICK, roofs: BRITISH_ROOFS, roof: 'gable', rise: 2.6, onlyTall: true, fascia: ['#1f2f4f', '#2f4f3a', '#8c2f2a', '#1f2226', '#5a3a6a', '#efe9dc'] },
  japanRow: { walls: JAPAN_WALLS, roofs: JAPAN_ROOFS, roof: 'gable', rise: 1.6, tiles: true, entries: '#8a9097', frontFence: ['#a9a7a2', 1.2], dormers: 0.3 },
  japanWalkup: { walls: JAPAN_WALLS, roofs: JAPAN_ROOFS, penthouse: 0.35 },
  japanFront: { walls: JAPAN_WALLS, roofs: JAPAN_ROOFS },
  sunRow: { walls: SUN_STUCCO, roofs: SUN_TILES, roof: 'hip', rise: 1.5, tiles: true },
  sunWalkup: { walls: SUN_STUCCO, roofs: SUN_TILES, roof: 'hip', rise: 1.6, tiles: true, onlyTall: true },
  sunFront: { walls: SUN_STUCCO, roofs: SUN_TILES, roof: 'hip', rise: 1.2, tiles: true, onlyTall: true },
  latinRow: { walls: LATAM_PAINT, roofs: [], flat: true, tanks: 0.25, penthouse: 0.35 },
  latinWalkup: { walls: LATAM_PAINT, roofs: [], flat: true, tanks: 0.7, rebar: 0.15, penthouse: 0.3 },
  latinFront: { walls: LATAM_PAINT, roofs: [], flat: true, tanks: 0.5, rebar: 0.2 },
  menaRow: { walls: MENA_WALLS, roofs: [], flat: true, tanks: 0.25, tankColor: '#f2f0ea', penthouse: 0.4 },
  menaWalkup: { walls: MENA_WALLS, roofs: [], flat: true, tanks: 0.7, tankColor: '#f2f0ea', storeys: [5, 8], penthouse: 0.3 },
  menaFront: { walls: MENA_WALLS, roofs: [], flat: true, tanks: 0.4, tankColor: '#f2f0ea' },
  southAsiaRow: { walls: SOUTH_ASIA_PAINT, roofs: [], flat: true, tanks: 0.2, penthouse: 0.4 },
  southAsiaWalkup: { walls: SOUTH_ASIA_PAINT, roofs: [], flat: true, tanks: 0.6, rebar: 0.15, storeys: [4, 7], penthouse: 0.3 },
  southAsiaFront: { walls: SOUTH_ASIA_PAINT, roofs: [], flat: true, tanks: 0.4, signs: 0.4 },
  chinaRow: { walls: CHINA_BRICK, roofs: CHINA_ROOFS, roof: 'gable', rise: 1.5, tiles: true, penthouse: 0.3 },
  chinaTileRow: { walls: CHINA_TILE, roofs: [], flat: true, glass: CHINA_GLASS, tanks: 0.3, tankColor: '#c9ccd1', storeys: [3, 4], signs: 0.3, penthouse: 0.3 },
  chinaWalkup: { walls: CHINA_TILE, roofs: [], flat: true, glass: CHINA_GLASS, tanks: 0.3, tankColor: '#c9ccd1', storeys: [5, 7], penthouse: 0.3 },
  chinaFront: { walls: CHINA_TILE, roofs: [], flat: true, glass: CHINA_GLASS, signs: 0.7 },
  shophouse: { walls: SEA_PAINT, roofs: ['#a8442f', '#b5513a'], roof: 'gable', rise: 1.6, tiles: true, shutters: ['#3f6b4a', '#2f5d7c', '#6b4a32'] },
  tubeHouse: { walls: SEA_PAINT, roofs: [], flat: true, tanks: 0.4, tankColor: '#c9ccd1', signs: 0.3, penthouse: 0.4 },
  seaFront: { walls: SEA_PAINT, roofs: ['#a8442f', '#b5513a'], roof: 'gable', rise: 1.6, tiles: true, onlyTall: true, signs: 0.5 },
  ozRow: { walls: [...OZ_BRICK, ...OZ_WEATHERBOARD], roofs: OZ_IRON, roof: 'hip', rise: 2, bays: 0.3 },
  ozWalkup: { walls: OZ_BRICK, roofs: RED_TILES, roof: 'hip', rise: 1.8, tiles: true, onlyTall: true, bays: 0.3 },
  ozFront: { walls: [...OZ_WEATHERBOARD, '#e3c88f', '#c9d98f'], roofs: OZ_IRON },
  africaRow: { walls: AFRICA_WALLS, roofs: AFRICA_IRON, roof: 'gable', rise: 1.2, bays: 0.25 },
  africaWalkup: { walls: AFRICA_WALLS, roofs: [], flat: true, tanks: 0.35, tankColor: '#2b2d30', penthouse: 0.3 },
  africaFront: { walls: AFRICA_WALLS, roofs: [], flat: true, signs: 0.5 },
  easternRow: { walls: BAROQUE, roofs: RED_TILES, roof: 'gable', rise: 4, tiles: true, dormers: 0.45 },
  easternWalkup: { walls: BAROQUE, roofs: RED_TILES, roof: 'hip', rise: 3.6, tiles: true, onlyTall: true, bays: 0.3 },
  easternFront: { walls: BAROQUE, roofs: RED_TILES, roof: 'gable', rise: 3.4, tiles: true, onlyTall: true },
  neRow: { walls: ['#9a4a35', '#8e4a3a', '#a85a40', '#7a3f33', '#b8805a'], roofs: [], entries: '#2f5d3a' },
  neFront: { walls: ['#9a4a35', '#8e4a3a', '#a85a40', '#c9a77c', '#efe9dc', '#5a6068'], roofs: [], awnings: ['#2f5d3a', '#8c2f2a', '#1f2f4f', '#c9b48a', '#3a3d42'], fascia: ['#1f2226', '#2f4f3a', '#8c2f2a', '#efe9dc', '#1f2f4f'] },
};

// A region's shop rows (layouts/regionalWork.ts): its shopfronts' makeover, under the key `${front}:shops`; in Europe a row of shops is
// the ground floor of an old block of three or four storeys (the variety check, 22 November).
const OLD_BLOCKS = new Set(['nordicFront', 'medFront', 'westernFront', 'dutchFront', 'britishFront', 'easternFront']);
for (const front of ['latinFront', 'medFront', 'westernFront', 'dutchFront', 'nordicFront', 'britishFront', 'easternFront', 'menaFront', 'southAsiaFront', 'chinaFront', 'japanFront', 'seaFront', 'africaFront', 'ozFront']) {
  MAKEOVERS[`${front}:shops`] = { ...MAKEOVERS[front], ...(OLD_BLOCKS.has(front) ? { storeys: [3, 4] as [number, number] } : {}) };
}

/**
 * A terrace, walk-up or row of shopfronts laid out as anywhere, made over for a region (world/regions.ts; MAKEOVERS above): its walls
 * repainted from the region's palette and roofed as there.
 */
export function regionalize(b: Building, rnd: () => number, style: string): void {
  const o = MAKEOVERS[style];
  if (!o) return;
  const roof = o.roofs.length ? pick(rnd, o.roofs) : '', shutters = o.shutters ? pick(rnd, o.shutters) : undefined, timber = o.timber !== undefined && rnd() < o.timber;
  // (taller where the ordinary housing is: Dhaka's two storeys more than the rest of South Asia's)
  const more = style === 'southAsiaWalkup' && worldRegion().country === 'BD' ? 2 : 0;
  const floors = o.storeys ? o.storeys[0] + more + ((rnd() * (o.storeys[1] - o.storeys[0] + 1)) | 0) : 0;
  for (const k of b.blocks) {
    if (k.plain || (k.y0 ?? 0) > 0 || k.h < 2.5) continue;
    if (floors && k.h >= 5.5) { // (a band of windows a floor: as many triangles at eight floors as at four)
      const was = k.h;
      k.h = floors * STOREY_H; k.windows = 'bands';
      // (what was built to the old height goes with it: a cornice left in the air, bay windows standing up past the roof)
      for (const x of b.blocks) {
        if (x === k || Math.abs(x.u - k.u) >= (x.w + k.w) / 2 - 0.5 || Math.abs(x.v - k.v) >= (x.d + k.d) / 2 + 1) continue;
        const y0 = x.y0 ?? 0;
        if (y0 >= was - 1.5) x.y0 = y0 + k.h - was;
        else if (y0 > 0 && y0 + x.h > was - 1) x.h = Math.max(1, x.h + k.h - was);
      }
    }
    k.color = timber ? '#f1ece0' : pick(rnd, o.walls);
    if (shutters) k.shutters = shutters;
    if (timber) k.timber = TIMBER;
    if (o.flat) { k.roof = 'flat'; delete k.rise; delete k.tiles; delete k.ridge; delete k.stepped; }
    if (o.glass) k.glass = o.glass;
    if (o.signs && rnd() < o.signs) { const su = k.u + k.w / 2 - 0.6, h = Math.min(5, Math.max(1.5, k.h - 3.6)); b.blocks.push({ u: su, v: bladeFace(b, k, su, 3.4, h) - 0.35, w: 0.25, d: 0.7, h, y0: 3.4, color: pick(rnd, SIGNS), plain: true }); }
    if (!o.roof || (o.onlyTall && !(k.roof === 'flat' && k.h >= 6))) continue;
    Object.assign(k, { roof: o.roof, rise: o.rise, roofColor: roof }, o.tiles ? { tiles: true } : {}, o.toStreet ? { ridge: 'v' } : {}, o.stepped ? { stepped: true } : {});
  }
  if (o.tanks) roofClutter(b, rnd, o.tanks, o.tankColor ?? '#2b2d30', o.rebar ?? 0);
  if (o.penthouse && rnd() < o.penthouse) for (const k of b.blocks.filter((x) => !x.plain && (x.y0 ?? 0) === 0 && x.h >= 5.5 && (x.roof === 'flat' || x.roof === undefined) && !x.taper && x.w >= 4.5 && (!o.storeys || x.h + 2.8 <= o.storeys[1] * STOREY_H + 0.01))) {
    const top = k.h, pw = k.w * 0.6, pd = Math.min(5, k.d * 0.45), pu = k.u - k.w * 0.15, pv = k.v - 0.5;
    if (!b.blocks.some((x) => x !== k && (x.y0 ?? 0) >= top - 0.2 && Math.abs(x.u - pu) < (x.w + pw) / 2 + 0.1 && Math.abs(x.v - pv) < (x.d + pd) / 2 + 0.1)) b.blocks.push({ u: pu, v: pv, w: pw, d: pd, h: 2.8, y0: top, color: k.color, roof: 'flat' });
  }
  dressUp(b, rnd, o);
}

/** The street-front details a makeover adds (Makeover: awnings, fascias, balconies, a lamellhus's gable, solar heaters). */
function dressUp(b: Building, rnd: () => number, o: Makeover): void {
  const fronts = b.blocks.filter((k) => !k.plain && (k.y0 ?? 0) === 0 && k.h >= 2.5);
  const lamell = o.lamell !== undefined && rnd() < o.lamell, lamellRoof = pick(rnd, ['#a8442f', '#2f3238', '#4a4f55', '#94402f']), balconies = !!o.balconies && rnd() < o.balconies.share;
  const front = Math.min(...fronts.map((k) => k.v - k.d / 2)), dormers = o.dormers !== undefined && rnd() < o.dormers, bayWindows = o.bays !== undefined && rnd() < o.bays;
  if (o.frontFence && fronts.length && front > 1.4) streetFence(b, o.frontFence[0], o.frontFence[1], 0.1);
  for (const [i, k] of fronts.entries()) {
    const face = k.v - k.d / 2, top = k.h;
    if (o.entries) b.blocks.push({ u: k.u + (i % 2 ? 1 : -1) * k.w * 0.25, v: face - 0.6, w: 1.8, d: 1.2, h: 0.15, y0: 2.4, color: o.entries, plain: true });
    // (a shopfront has its awning already, from 3 m: that one takes the makeover's colour, and the fascia goes above it; a second awning
    // under it, or a fascia from the same height, would have faces in one plane with it, and they would fight)
    const own = b.blocks.find((x) => x.plain && x.y0 === 3 && x.h === 0.25 && Math.abs(x.u - k.u) < 0.01 && x.v < face);
    if (o.awnings) { if (own) own.color = pick(rnd, o.awnings); else b.blocks.push({ u: k.u, v: face - 0.7, w: Math.min(k.w * 0.8, k.w - 1), d: 1.4, h: 0.3, y0: 2.7, color: pick(rnd, o.awnings), plain: true }); }
    if (o.fascia) b.blocks.push({ u: k.u, v: face - 0.08, w: k.w - 0.8, d: 0.16, h: 0.6, y0: own ? 3.3 : 3, color: pick(rnd, o.fascia), plain: true });
    if (lamell && k.h >= 6.4 && (k.roof === 'flat' || k.roof === 'mansard' || k.roof === undefined)) {
      Object.assign(k, { roof: 'gable', rise: 1.8, roofColor: lamellRoof }, lamellRoof === '#a8442f' || lamellRoof === '#94402f' ? { tiles: true } : {});
      b.blocks.push({ u: k.u + (k.w > 8 ? k.w * 0.2 : 0), v: face - 0.6, w: Math.min(3.2, k.w * 0.4), d: 1.2, h: k.h - 3.4, y0: 3, color: '#e9e6de', plain: true });
    }
    // A bay window up the front, on a side of it with nothing there already: no door, no bay of the house's own, no canopy (from just off
    // the ground: so the balconies below keep clear of it, as of any bay). (The audit of 23 November: one stood over the door.)
    if (bayWindows && k.h >= 5.5 && !k.taper && k.w >= 5) {
      const bw = Math.min(2.4, k.w * 0.36);
      const clear = (u: number) => !b.blocks.some((x) => x !== k && Math.abs(x.u - u) < (x.w + bw) / 2 + 0.15 && x.v - x.d / 2 < face + 0.05 && x.v + x.d / 2 > face - 1.2 && (x.y0 ?? 0) < 5.9);
      const bu = [k.u - (i % 2 ? 1 : -1) * k.w * 0.22, k.u + (i % 2 ? 1 : -1) * k.w * 0.22].find(clear);
      if (bu !== undefined) b.blocks.push({ u: bu, v: face - 0.4, w: bw, d: 0.8, h: Math.min(k.h - 1, 5.9), y0: 0.05, color: k.color, roof: 'flat', windows: 'bands' }); // (bands: a bay is glass all round, and within the house's triangles)
    }
    // A dormer in a roof pitched along the street, one a house (two cost a row a quarter more triangles): set into the slope (its sill a
    // little below the roof there, so it never stands proud of it at the back), a little gable of its own to the street.
    if (dormers && !k.taper && k.roof === 'gable' && !k.ridge && k.w >= 4 && k.d >= 6) {
      const rise = k.rise ?? 2.6, at = 1.4, sill = top + (rise * at) / (k.d / 2) - 0.3;
      b.blocks.push({ u: k.u, v: face + at + 1.4, w: 1.7, d: 2.8, h: 1.3, y0: sill, color: k.color, roof: 'gable', ridge: 'v', rise: 0.6, roofColor: k.roofColor, windows: 'bands' });
    }
    // (no wider than leaves a little wall to the bay windows either side, if there are any: not into them)
    const bays = b.blocks.filter((x) => !x.plain && (x.y0 ?? 0) > 0 && x.v + x.d / 2 <= face + 0.05 && x.v + x.d / 2 > face - 2);
    const bw = bays.reduce((w, x) => (Math.abs(x.u - k.u) < k.w / 2 + x.w / 2 ? Math.min(w, 2 * (Math.abs(x.u - k.u) - x.w / 2 - 0.3)) : w), Math.min(k.w * 0.6, 4.5));
    if (balconies && k.h >= 6.4 && bw >= 2) for (let y = 3.2; y < k.h - 1; y += 3.2) {
      b.blocks.push({ u: k.u, v: face - 0.5, w: bw, d: 1, h: 0.9, y0: y, color: o.balconies!.color ?? k.color, plain: true, detail: true });
      if (!o.balconies!.every) break;
    }
    if (o.solar && (k.roof === 'flat' || k.roof === undefined) && top >= 3 && rnd() < o.solar) {
      const su = k.u + (rnd() < 0.5 ? -1 : 1) * Math.max(0, k.w / 2 - 2);
      // (both on the roof itself: up on legs, as they once floated, they cost the walk-up its share of triangles)
      b.blocks.push({ u: su, v: k.v, w: 1.9, d: 1.3, h: 0.3, y0: top, color: '#2a3a52', plain: true, detail: true }); // the panel,
      b.blocks.push({ u: su, v: k.v + 1.1, w: 1.9, d: 0.6, h: 1.2, y0: top, color: '#e9e6de', plain: true, detail: true }); // and its tank on its stand
    }
  }
}

/**
 * A house in Western Europe (a French pavillon): a storey and a half or two of pale render under a hip of slate or of tiles, shutters,
 * a low wall and a hedge to the street, a garage beside it.
 */
export function westernHouse(b: Building, rnd: () => number): void {
  const c = worldRegion().country, alpine = c === 'CH' || c === 'LI' ? 0.5 : c ? 0.06 : 0.15;
  if (rnd() < alpine) { chalet(b, rnd); return; }
  if (rnd() < 0.3) { longere(b, rnd); return; }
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
  b.blocks.push({ u: gu, v: 0.3, w: 3, d: 0.08, h: 1.4, color: pick(rnd, PORTAILS), plain: true }); // the painted iron gate (portail)
  backGarden(b, setback + d, '#c9bfae');
  b.trees = [{ u: side * (b.w / 2 - 3), v: Math.min(b.d - 3, setback + d + 5), s: 0.9 }];
}

const PORTAILS = ['#2f3236', '#3e5d47', '#e9e6de', '#2a3a5c', '#7d8a8f'];

/**
 * A longère, as in Brittany and Normandy: one long storey and an attic of grey granite or white render under a steep slate gable, a
 * dormer in the roof, white shutters, a low stone wall to the street and an apple tree.
 */
function longere(b: Building, rnd: () => number): void {
  const wall = pick(rnd, ['#a9a49a', '#b9b4a8', '#9c978d', '#eeeae0']), roof = pick(rnd, SLATE), side = rnd() < 0.5 ? -1 : 1;
  const w = Math.min(14, b.w - 4), d = 7.5, setback = 6 + rnd() * 2, hu = -side * 0.8;
  b.blocks.push({ u: 0, v: 0, w: 0, d: 0, h: 0.01, color: roof });
  b.blocks.push({ u: hu, v: setback + d / 2, w, d, h: 3.4, color: wall, roof: 'gable', rise: 4, roofColor: roof, shutters: '#e9e6de' });
  b.blocks.push({ u: hu + side * w * 0.15, v: setback + 1.2, w: 1.8, d: 1.6, h: 1.4, y0: 3.4, color: wall, roof: 'gable', rise: 0.9, roofColor: roof, plain: true }); // the dormer
  const gu = side * (b.w / 2 - 1.8);
  b.paved.push({ u: gu, v: setback / 2 + 1, w: 3, d: setback + 2, color: '#b9b2a2' });
  b.spaces.push(localSpace(b, gu, setback / 2 + 1, 1));
  streetFence(b, '#9c978d', 0.9, 0.5, gu, 3.4);
  backGarden(b, setback + d, '#a89a82');
  b.trees = [{ u: side * (b.w / 2 - 3), v: Math.min(b.d - 3, setback + d + 5), s: 0.8 }, { u: -side * (b.w / 2 - 3), v: Math.min(b.d - 3, setback + d + 8), s: 0.7 }];
}

/**
 * An Alpine chalet (Switzerland, Austria, Bavaria): a storey of white render and one of dark timber above it under a low, wide gable
 * running back from the street, a wooden balcony across the front with red flowers along it, a woodpile under the eaves, spruces.
 */
function chalet(b: Building, rnd: () => number): void {
  const wood = pick(rnd, ['#7a4f30', '#8a5a3a', '#6b4429', '#94603c']), roof = pick(rnd, ['#4a3a30', '#5a6068', '#6b4a3a', '#94402f']), side = rnd() < 0.5 ? -1 : 1;
  const w = Math.min(10.5, b.w - 6), d = 10, setback = 6 + rnd() * 2, hu = -side * 1.4;
  b.blocks.push({ u: 0, v: 0, w: 0, d: 0, h: 0.01, color: roof });
  b.blocks.push({ u: hu, v: setback + d / 2, w, d, h: 5.8, color: wood, roof: 'gable', ridge: 'v', rise: 2.4, roofColor: roof, tiles: true, shutters: '#3e5d47' });
  b.blocks.push({ u: hu, v: setback + d / 2, w: w + 0.12, d: d + 0.12, h: 2.9, color: '#efe9dc' }); // the rendered ground floor
  b.blocks.push({ u: hu, v: setback - 0.6, w: w - 0.4, d: 1.2, h: 1, y0: 3, color: wood, plain: true, detail: true }); // the balcony,
  b.blocks.push({ u: hu, v: setback - 1.25, w: w - 0.8, d: 0.3, h: 0.3, y0: 3.9, color: '#c8333a', plain: true, detail: true }); // its geraniums
  const gu = side * (b.w / 2 - 2.1);
  b.blocks.push({ u: gu, v: setback + 3.2, w: 3.4, d: 6.4, h: 2.7, color: wood, roof: 'gable', rise: 1, roofColor: roof, plain: true }); // the garage
  b.paved.push({ u: gu, v: setback / 2, w: 3, d: setback, color: '#a8a49b' });
  b.spaces.push(localSpace(b, gu, setback / 2, 1));
  streetFence(b, wood, 1, 0.1, gu, 3.4);
  backGarden(b, setback + d, wood);
  b.trees = [{ u: side * (b.w / 2 - 3), v: Math.min(b.d - 3, setback + d + 5), s: 1, sp: 'conifer' }];
}

/**
 * A house in Germany or Austria: white render under a steep gable of red tiles, half-timbered now and then, a garage of its own with a
 * flat roof, a hedge to the street.
 */
export function germanHouse(b: Building, rnd: () => number): void {
  const c = worldRegion().country, alpine = c === 'AT' ? 0.5 : c === 'DE' ? 0.1 : c ? 0 : 0.12, dutch = c === 'NL' || c === 'DK' ? 0.6 : c ? 0 : 0.3;
  if (rnd() < alpine) { chalet(b, rnd); return; }
  if (rnd() < dutch) { dutchHouse(b, rnd); return; }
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

/**
 * A Dutch house (a twee-onder-een-kap): two storeys of dark brick under a steep gable of black glazed or orange tiles, its end to the
 * street, a white door canopy, a clipped hedge and a brick path, a birch in the garden.
 */
function dutchHouse(b: Building, rnd: () => number): void {
  const brick = pick(rnd, DUTCH_BRICK), roof = pick(rnd, ['#2b2d30', '#3a3d42', '#b5513a', '#a8442f']), side = rnd() < 0.5 ? -1 : 1;
  const w = Math.min(8.5, b.w - 6), d = 10, setback = 4.5 + rnd() * 1.5, hu = -side * 1.5;
  b.blocks.push({ u: 0, v: 0, w: 0, d: 0, h: 0.01, color: roof });
  b.blocks.push({ u: hu, v: setback + d / 2, w, d, h: 5.6, color: brick, roof: 'gable', ridge: 'v', rise: 4.6, roofColor: roof, tiles: true });
  b.blocks.push({ u: hu + side * w * 0.25, v: setback - 0.6, w: 1.8, d: 1.2, h: 0.15, y0: 2.4, color: '#f2efe8', plain: true }); // the door canopy
  const gu = side * (b.w / 2 - 1.9);
  b.paved.push({ u: gu, v: (setback + 5) / 2, w: 3, d: setback + 5, color: '#9a5a44' }); // (a drive of brick pavers)
  b.spaces.push(localSpace(b, gu, setback / 2 + 1, 1));
  b.blocks.push({ u: -side * 2, v: 0.6, w: b.w - 5, d: 0.8, h: 1, color: '#3f6f2f', plain: true }); // the clipped hedge
  backGarden(b, setback + d, '#6b5a48');
  b.trees = [{ u: side * (b.w / 2 - 3), v: Math.min(b.d - 3, setback + d + 5), s: 0.9, sp: 'birch' }];
}

// ---- the British Isles, and Japan and Korea

const JAPAN_SIGNS = ['#c0392b', '#1f6fb2', '#f2b134', '#2e8b57', '#e85d75'];

/** A chimney stack with pots on it, astride the ridge of a roof `y` high (the pots only up close). */
function chimney(b: Building, u: number, v: number, y: number): void {
  b.blocks.push({ u, v, w: 0.9, d: 1.8, h: 1.5, y0: y - 0.6, color: '#8e4a3a', plain: true });
  b.blocks.push({ u, v, w: 0.3, d: 1.2, h: 0.55, y0: y + 0.9, color: '#b5674a', plain: true, detail: true }); // (its pots, as one row)
}

/**
 * A British semi: two storeys of brick under a hipped roof of slate or tiles, a bay window to the front up both floors, a chimney stack,
 * a low brick wall and a hedge to the street, a drive down the side.
 */
export function britishSemi(b: Building, rnd: () => number): void {
  const c = worldRegion(), celtic = c.country === 'IE' || c.division === 'GB-SCT' || c.division === 'GB-WLS' ? 0.45 : 0.15;
  if (rnd() < celtic) { cottage(b, rnd); return; }
  const bungalow = rnd() < 0.3, dash = rnd() < 0.25; // (a bungalow of one storey; pebbledash, not brick)
  const brick = dash ? pick(rnd, ['#d9d4c8', '#cfc9bb', '#e3dccb']) : pick(rnd, BRITISH_BRICK), roof = pick(rnd, BRITISH_ROOFS), side = rnd() < 0.5 ? -1 : 1;
  const w = Math.min(bungalow ? 11 : 9.5, b.w - 6), d = 9, setback = 6 + rnd() * 1.5, h = bungalow ? 3 : 5.6, hu = -side * 1.3;
  b.blocks.push({ u: 0, v: 0, w: 0, d: 0, h: 0.01, color: roof });
  b.blocks.push({ u: hu, v: setback + d / 2, w, d, h, color: brick, roof: 'hip', rise: bungalow ? 2.6 : 3, roofColor: roof });
  b.blocks.push({ u: hu - side * w * 0.22, v: setback - 0.45, w: 2.8, d: 0.9, h: h - 0.4, color: '#efe9dc' }); // the bay
  // (a third of the two-storey ones put a gable to the street over the bay, half-timbered: the 1930s semi; the variety check, 22 November)
  if (!bungalow && rnd() < 0.35) b.blocks.push({ u: hu - side * w * 0.22, v: setback + 1.2, w: 3.6, d: 2.6, h: h - 0.2, color: brick, roof: 'gable', ridge: 'v', rise: 2.4, roofColor: roof, timber: '#3a2a20', windows: 'bands' });
  b.blocks.push({ u: hu + side * w * 0.2, v: setback - 0.05, w: 1, d: 0.1, h: 2.1, color: pick(rnd, BRITISH_DOORS), plain: true }); // the front door
  chimney(b, hu + side * (w / 2 - 0.6), setback + d / 2, h + (bungalow ? 1.8 : 2.2));
  const du = side * (b.w / 2 - 1.8);
  b.paved.push({ u: du, v: (setback + d) / 2, w: 2.8, d: setback + d, color: '#9e9a92' });
  b.spaces.push(localSpace(b, du, setback - 1.5, 1));
  b.blocks.push({ u: -side * 1.8, v: 0.3, w: b.w - 4.4, d: 0.35, h: 0.8, color: brick, plain: true }); // the front wall,
  b.blocks.push({ u: -side * 1.8, v: 0.9, w: b.w - 4.4, d: 0.7, h: 1.2, color: '#3f6f2f', plain: true }); // and the privet behind it
  backGarden(b, setback + d);
  b.trees = [{ u: side * (b.w / 2 - 3), v: Math.min(b.d - 3, setback + d + 6), s: 1 }];
}

/** Front doors in Britain and Ireland: black, red, navy, green, yellow, white. */
const BRITISH_DOORS = ['#1f2226', '#8c2f2a', '#1f2f4f', '#2f4f3a', '#d9b23a', '#efe9dc', '#5a3a6a'];

/**
 * A cottage, as in Ireland and Scotland: one storey and an attic of whitewashed or grey-harled render under a slate gable, a chimney
 * stack on each gable end, a coloured door, a low wall of stone to the street.
 */
function cottage(b: Building, rnd: () => number): void {
  const wall = pick(rnd, ['#f2efe8', '#eeeae0', '#cfccc4', '#e9e2c9']), roof = pick(rnd, BRITISH_ROOFS.slice(0, 2)), side = rnd() < 0.5 ? -1 : 1;
  const w = Math.min(12, b.w - 5), d = 7, setback = 5 + rnd() * 2, h = 3.6, hu = -side * 1;
  b.blocks.push({ u: 0, v: 0, w: 0, d: 0, h: 0.01, color: roof });
  b.blocks.push({ u: hu, v: setback + d / 2, w, d, h, color: wall, roof: 'gable', rise: 3, roofColor: roof });
  b.blocks.push({ u: hu, v: setback - 0.05, w: 1, d: 0.1, h: 2.1, color: pick(rnd, BRITISH_DOORS), plain: true }); // the door
  for (const e of [-1, 1]) chimney(b, hu + e * (w / 2 - 0.5), setback + d / 2, h + 3);
  const du = side * (b.w / 2 - 1.8);
  b.paved.push({ u: du, v: (setback + d) / 2, w: 2.8, d: setback + d, color: '#9e9a92' });
  b.spaces.push(localSpace(b, du, setback - 1.5, 1));
  streetFence(b, '#8f8a80', 1, 0.5, du, 3.2); // (dry stone)
  backGarden(b, setback + d, '#8f8a80');
  b.trees = [{ u: side * (b.w / 2 - 3), v: Math.min(b.d - 3, setback + d + 6), s: 0.9 }];
}

/** A British terrace (after regionalize): a painted bay and a coloured front door to each house, a chimney stack on each party wall, a low brick wall along the front. */
export function britishTerrace(b: Building, rnd: () => number): void {
  const houses = b.blocks.filter((k) => !k.plain && (k.y0 ?? 0) === 0 && k.h >= 2.5);
  for (const [i, k] of houses.entries()) {
    b.blocks.push({ u: k.u + (i % 2 ? 1 : -1) * k.w * 0.2, v: k.v - k.d / 2 - 0.45, w: 2.6, d: 0.9, h: 3, color: '#efe9dc', plain: true }); // the bay
    b.blocks.push({ u: k.u - (i % 2 ? 1 : -1) * k.w * 0.22, v: k.v - k.d / 2 - 0.05, w: 1, d: 0.1, h: 2.1, color: pick(rnd, BRITISH_DOORS), plain: true }); // the door
    if (k.roof === 'gable') chimney(b, k.u - k.w / 2, k.v, k.h + (k.rise ?? 2.6));
  }
  const front = Math.min(...houses.map((k) => k.v - k.d / 2));
  if (houses.length && front > 1.4) b.blocks.push({ u: 0, v: 0.3, w: b.w - 0.4, d: 0.3, h: 0.8, color: houses[0].color, plain: true });
}

/**
 * A Japanese house on a tight lot: two storeys of pale siding close to the street under a low hip of grey-blue tiles, a parking space
 * at the front, a block wall down the sides, a pine or a cherry in a scrap of garden.
 */
export function japanHouse(b: Building, rnd: () => number): void {
  const form = rnd() < 0.55 ? 0 : rnd() < 0.5 ? 1 : 2; // (siding under tiles; a modern box; an old house of dark boards)
  if (form === 1) { boxHouse(b, rnd); return; }
  const old = form === 2, wall = old ? pick(rnd, ['#4a3a30', '#5a4636', '#3f342c']) : pick(rnd, JAPAN_WALLS), roof = old ? pick(rnd, ['#3a3f45', '#4a5361']) : pick(rnd, JAPAN_ROOFS), side = rnd() < 0.5 ? -1 : 1;
  const tight = attached(b), setback = tight ? 5.6 : 2.5, w = tight ? b.w - 1 : Math.min(old ? 9.5 : 8.5, b.w - 4.5), d = tight ? Math.min(10, b.d - setback - 2) : 9 + rnd(), hu = tight ? 0 : -side * 1.2;
  b.blocks.push({ u: 0, v: 0, w: 0, d: 0, h: 0.01, color: roof });
  b.blocks.push({ u: hu, v: setback + d / 2, w, d, h: old ? 5.4 : 5.8, color: wall, roof: 'hip', rise: old ? 2.6 : 1.7, roofColor: roof, tiles: true });
  if (old) { // (a clipped hedge to the street in place of the block wall's front, a garden pine)
    b.blocks.push({ u: -side * 1.6, v: 0.5, w: b.w - 4.6, d: 0.8, h: 1.6, color: '#2f5a35', plain: true });
    b.trees = [{ u: side * (b.w / 2 - 2), v: Math.min(b.d - 2.5, setback + d + 2.5), s: 0.75, sp: 'conifer' }];
  }
  const du = side * (b.w / 2 - 1.6);
  b.paved.push({ u: du, v: 3, w: 2.8, d: 6, color: '#a8a49b' });
  b.spaces.push(localSpace(b, du, 3, 1));
  for (const s of [-1, 1]) b.blocks.push({ u: s * (b.w / 2 - 0.12), v: (setback + b.d) / 2, w: 0.15, d: b.d - setback - 0.5, h: 1.2, color: '#a9a7a2', plain: true }); // block walls
  if (tight) { b.paved.push({ u: 0, v: setback / 2, w: b.w - 0.4, d: setback, color: YARD_GRAVEL }); yardPaved(b, setback + d, YARD_GRAVEL); b.trees ??= []; return; }
  b.trees ??= [{ u: side * (b.w / 2 - 2), v: Math.min(b.d - 2.5, setback + d + 2.5), s: 0.7 }];
}

/**
 * A modern Japanese house: a flat-roofed box of two storeys in white, grey or black panels with few windows, a car port of steel and a
 * slim canopy over the door, block walls down the sides, a bicycle space.
 */
function boxHouse(b: Building, rnd: () => number): void {
  const wall = pick(rnd, ['#f2f1ee', '#d9d9d6', '#3a3c40', '#c9c4ba', '#e6e1d6']), side = rnd() < 0.5 ? -1 : 1;
  const tight = attached(b), setback = tight ? 5.6 : 2.5, w = tight ? b.w - 1 : Math.min(8, b.w - 4.5), d = tight ? Math.min(9.5, b.d - setback - 2) : 9.5, hu = tight ? 0 : -side * 1.2;
  b.blocks.push({ u: hu, v: setback + d / 2, w, d, h: 6.2, color: wall, roof: 'flat', glass: '#3f4a55' });
  b.blocks.push({ u: hu + side * w * 0.25, v: setback - 0.5, w: 1.6, d: 1, h: 0.12, y0: 2.4, color: '#2b2d30', plain: true }); // the door's canopy
  const du = side * (b.w / 2 - 1.6);
  b.blocks.push({ u: du, v: 3, w: 3, d: 5.5, h: 0.12, y0: 2.3, color: '#8a9097', plain: true }); // the car port
  b.paved.push({ u: du, v: 3, w: 2.8, d: 6, color: '#a8a49b' });
  b.spaces.push(localSpace(b, du, 3, 1));
  for (const s of [-1, 1]) b.blocks.push({ u: s * (b.w / 2 - 0.12), v: (setback + b.d) / 2, w: 0.15, d: b.d - setback - 0.5, h: 1.2, color: '#a9a7a2', plain: true }); // block walls
  if (tight) { b.paved.push({ u: 0, v: setback / 2, w: b.w - 0.4, d: setback, color: YARD_GRAVEL }); yardPaved(b, setback + d, YARD_GRAVEL); return; }
  b.trees = [{ u: side * (b.w / 2 - 2), v: Math.min(b.d - 2.5, setback + d + 2.5), s: 0.6 }];
}

/** Japan's vending machines: one by the door of most shops, red, white, blue (up close). */
export function vendingMachines(b: Building, rnd: () => number): void {
  for (const k of b.blocks.filter((x) => !x.plain && (x.y0 ?? 0) === 0 && x.h >= 2.5)) {
    if (rnd() < 0.6) b.blocks.push({ u: k.u - k.w / 2 + 0.7, v: k.v - k.d / 2 - 0.4, w: 1, d: 0.7, h: 1.8, color: pick(rnd, ['#c0392b', '#efeeea', '#1f6fb2']), plain: true, detail: true });
  }
}

/** Japan's small flats (after regionalize): a balcony and its rail the length of every upper floor, to the street. */
export function corridorBalconies(b: Building): void {
  for (const k of b.blocks.filter((x) => !x.plain && (x.y0 ?? 0) === 0 && x.h >= 6.4)) {
    // (the balconies take the place of any bay windows on that front: the slabs and rails would run through them)
    const front = k.v - k.d / 2;
    b.blocks = b.blocks.filter((x) => x === k || x.plain || (x.y0 ?? 0) <= 0 || x.v + x.d / 2 > front + 0.05 || Math.abs(x.u - k.u) >= k.w / 2);
    for (let y = 3.2; y < k.h - 1; y += 3.2) {
      b.blocks.push({ u: k.u, v: front - 0.55, w: k.w - 0.4, d: 1.1, h: 0.09, y0: y, color: '#d9d6cf', plain: true, detail: true });
      b.blocks.push({ u: k.u, v: front - 1.05, w: k.w - 0.4, d: 0.08, h: 0.91, y0: y + 0.09, color: '#c9c6bf', plain: true, detail: true }); // (on the slab: from its underside, the two faces in one plane would fight)
    }
  }
}

/** Japan's narrow shop buildings (after regionalize): pencil-thin, each its own height, a sign blade down the front of most. */
export function pencilShops(b: Building, rnd: () => number): void {
  for (const k of b.blocks.filter((x) => !x.plain && (x.y0 ?? 0) === 0 && x.h >= 2.5)) {
    k.h = Math.max(k.h, (2 + ((rnd() * 4) | 0)) * 3.2);
    k.roof = 'flat';
    if (rnd() < 0.7) { const su = k.u + k.w / 2 - 0.6, h = Math.min(6, k.h - 3.5); b.blocks.push({ u: su, v: bladeFace(b, k, su, 3.4, h) - 0.35, w: 0.25, d: 0.7, h, y0: 3.4, color: pick(rnd, JAPAN_SIGNS), plain: true }); }
  }
}

/**
 * Apartment towers in Japan and Korea: a slab of ten to fifteen floors along the lot, white or cream, a balcony the length of every
 * floor to the street, a lift tower on the roof; a lawn and parking round it.
 */
export function apartmentSlab(b: Building, rnd: () => number): void {
  // (in one of three forms, the variety check, 20 November: the slab; the slab with a wing back down one side; a lower 'mansion' whose top
  // floors step back, as Japan's sunlight rules have them do)
  const form = (rnd() * 3) | 0, mansion = form === 2;
  const floors = mansion ? 6 + ((rnd() * 4) | 0) : 10 + ((rnd() * 6) | 0), h = floors * 3, wall = pick(rnd, ['#f2efe8', '#ebe5d6', '#e6e8e6', '#efe6d8', '#d9cfc0', '#c9b8a6']), w = b.w - 6, d = 12, front = 6;
  const steps = mansion ? 2 + ((rnd() * 2) | 0) : 0, base = h - steps * 3;
  b.blocks.push({ u: 0, v: front + d / 2, w, d, h: base, color: wall, roof: 'flat' });
  for (let k = 0; k < steps; k++) b.blocks.push({ u: 0, v: front + d / 2 + (k + 1) * 1.2, w: w - 2 * (k + 1), d: d - (k + 1) * 2.4, h: 3, y0: base + k * 3, color: wall, roof: 'flat' });
  if (form === 1) { const s = rnd() < 0.5 ? -1 : 1, wd = Math.min(b.d - front - d - 9, 16); if (wd > 5) b.blocks.push({ u: s * (w / 2 - 5), v: front + d + wd / 2 - 0.3, w: 10, d: wd + 0.6, h: h - 6, color: wall, roof: 'flat' }); }
  if (!mansion) b.blocks.push({ u: w / 2 - 4, v: front + d / 2, w: 5, d: 6, h: 3, y0: h, color: wall, plain: true }); // the lift's tower
  for (let y = 3; y < base - 1; y += 3) b.blocks.push({ u: 0, v: front - 0.6, w: w - 0.6, d: 1.2, h: 0.09, y0: y, color: '#d9d6cf', plain: true, detail: true });
  for (let u = -b.w / 2 + 4; u < b.w / 2 - 3; u += 3.2) b.spaces.push(localSpace(b, u, b.d - 4, 1));
  b.paved.push({ u: 0, v: b.d - 4, w: b.w - 4, d: 7, noApron: true });
  underground(b, Math.round(b.households * 0.3), 0, b.d - 2);
}

// ---- the US Sun Belt

/** Is a Sun Belt map in the desert Southwest (its yards gravel more often than lawn)? Any whose state isn't known: a forced region. */
const DESERT = new Set(['US-AZ', 'US-NM', 'US-NV']);
const desert = (): boolean => { const d = worldRegion().division; return !d || DESERT.has(d); };
const GRAVEL = '#c9ae86', CONCRETE = '#d3ccbd';

/** A pool in a back yard or a court, its coping round it, w x d at (u, v). */
function pool(b: Building, u: number, v: number, w: number, d: number): void {
  b.blocks.push({ u, v, w: w + 1.2, d: d + 1.2, h: 0.06, color: COPING, plain: true });
  b.blocks.push({ u, v, w, d, h: 0.08, color: POOL, plain: true });
}

/**
 * A Sun Belt ranch house: one long storey of stucco under a low hip of clay tiles, a garage wing forward of it, a concrete drive; in
 * the desert a front yard of gravel, else lawn. The back yard walled in block, a pool more often than not; palms.
 */
export function ranchHouse(b: Building, rnd: () => number): void {
  const wall = pick(rnd, SUN_STUCCO), roof = pick(rnd, SUN_TILES), gs = rnd() < 0.5 ? -1 : 1, gravel = rnd() < (desert() ? 0.75 : 0.15);
  const W = b.w - 3.5, narrow = b.w < 15, gw = narrow ? 3.6 : 6.4, gd = 7, setback = 6 + rnd() * 2, md = 11 + rnd() * 2;
  const mw = W - gw + 1.2, hu = -gs * (W / 2 - mw / 2), gu = gs * (W / 2 - gw / 2);
  b.blocks.push({ u: 0, v: 0, w: 0, d: 0, h: 0.01, color: roof });
  b.blocks.push({ u: hu, v: setback + 2 + md / 2, w: mw, d: md, h: 3.4, color: wall, roof: 'hip', rise: 1.5, roofColor: roof, tiles: true });
  b.blocks.push({ u: gu, v: setback + gd / 2, w: gw, d: gd, h: 3, color: wall, roof: 'hip', rise: 1.1, roofColor: roof, plain: true });
  b.blocks.push({ u: gu, v: setback - 0.06, w: gw - 1.2, d: 0.12, h: 2.2, color: GARAGE_DOOR, plain: true });
  b.blocks.push({ u: hu + gs * mw * 0.15, v: setback + 2 - 0.06, w: 1.1, d: 0.12, h: 2.1, color: pick(rnd, FRONT_DOORS), plain: true });
  b.paved.push({ u: gu, v: setback / 2, w: gw - 0.8, d: setback, color: CONCRETE });
  b.spaces.push(localSpace(b, gu - (narrow ? 0 : 1.3), setback / 2, 1));
  if (!narrow) b.spaces.push(localSpace(b, gu + 1.3, setback / 2, 1));
  if (gravel) b.paved.push({ u: hu - gs * 0.6, v: (setback + 2) / 2, w: mw - 1.2, d: setback + 1.6, color: GRAVEL, noApron: true });
  const back = setback + 2 + md, yard = b.d - back - 0.3;
  backGarden(b, back, BLOCK_WALL);
  if (yard > 9 && rnd() < 0.55) pool(b, (rnd() - 0.5) * (b.w - 12), back + yard * 0.5, 4.2, 7.6);
  b.trees = [{ u: -gs * (b.w / 2 - 2.4), v: 2, s: 0.9 + rnd() * 0.3, palm: true }];
  if (yard > 6) b.trees.push(rnd() < 0.5 ? { u: gs * (b.w / 2 - 2.5), v: b.d - 3, s: 1, palm: true } : { u: gs * (b.w / 2 - 3), v: b.d - 3.5, s: 0.85 });
}

/**
 * A Pueblo-revival house, as in Arizona and New Mexico: flat-roofed adobe in earth colours, a smaller storey stepped up on it now and
 * then, the ends of its roof beams (vigas) out through the front wall, a walled court to the street, a ramada for the car, gravel.
 */
export function puebloHouse(b: Building, rnd: () => number): void {
  const wall = pick(rnd, ADOBE), side = rnd() < 0.5 ? -1 : 1, w = Math.min(10.5, b.w - 5.5), d = 10 + rnd() * 2, setback = 5 + rnd() * 2, hu = -side * 1.3;
  b.blocks.push({ u: hu, v: setback + d / 2, w, d, h: 3.4, color: wall, roof: 'flat' });
  if (rnd() < 0.55) b.blocks.push({ u: hu - side * w * 0.2, v: setback + d * 0.6, w: w * 0.5, d: d * 0.6, h: 2.8, y0: 3.4, color: wall, roof: 'flat' });
  for (let u = hu - w / 2 + 1.2; u < hu + w / 2 - 0.8; u += (w - 2) / 2.6) b.blocks.push({ u, v: setback - 0.3, w: 0.24, d: 0.6, h: 0.24, y0: 2.7, color: '#5a3d28', plain: true, detail: true }); // the vigas
  const du = side * (b.w / 2 - 1.8);
  for (const s of [-1, 1]) {
    const a = s < 0 ? -b.w / 2 + 0.2 : du + 1.7, c = s < 0 ? du - 1.7 : b.w / 2 - 0.2;
    if (c - a > 0.5) b.blocks.push({ u: (a + c) / 2, v: 0.25, w: c - a, d: 0.35, h: 1.3, color: wall, plain: true });
  }
  b.paved.push({ u: -side * 1, v: setback / 2 + 0.3, w: b.w - 5, d: setback - 0.6, color: GRAVEL, noApron: true });
  b.paved.push({ u: du, v: (setback + d) / 2, w: 3, d: setback + d, color: GRAVEL });
  b.spaces.push(localSpace(b, du, setback + 2, 1));
  onPosts(b, { u: du, v: setback + d - 3, w: 3.4, d: 5, h: 0.22, y0: 2.5, color: '#6b4a32', plain: true }, wall); // the ramada's roof
  backGarden(b, setback + d, wall);
  b.trees = [{ u: side * (b.w / 2 - 3), v: Math.min(b.d - 3, setback + d + 5), s: 0.6 }];
}

/** Garden apartments in the Sun Belt (after apartmentLayout's): stucco and tiles, a pool in the court and palms round it. */
export function gardenCourt(b: Building, rnd: () => number, form: number): void {
  const wall = pick(rnd, SUN_STUCCO), roof = pick(rnd, SUN_TILES);
  for (const k of b.blocks) if (!k.plain && (k.roof === 'hip' || k.roof === 'gable')) Object.assign(k, { color: wall, roofColor: roof, tiles: true, rise: 1.6 });
  const [u, v, w, d] = form === 1 ? [0, 12, 4.4, 8] : form === 2 ? [-7, 7.5, 8, 4.4] : [0, 8.5, 8, 4.4];
  pool(b, u, v, w, d);
  b.trees = form === 1 ? [{ u: 0, v: 5, s: 1, palm: true }, { u: 0, v: 18.5, s: 0.9, palm: true }]
    : [{ u: u - w / 2 - 2.5, v, s: 1, palm: true }, { u: u + w / 2 + 2.5, v: v + 1, s: 0.9, palm: true }];
}

/** A strip mall in the Sun Belt (after stripLayout): its shops' walls stucco, a tiled pent roof along the front of each, palms down the lot's sides. */
export function sunStrip(b: Building, rnd: () => number): void {
  const roof = pick(rnd, SUN_TILES), wall = pick(rnd, SUN_STUCCO);
  for (const k of b.blocks.filter((x) => !x.plain && (x.y0 ?? 0) === 0 && x.h >= 3 && x.roof === 'flat')) {
    k.color = rnd() < 0.7 ? wall : pick(rnd, SUN_STUCCO);
    b.blocks.push({ u: k.u, v: k.v - k.d / 2 + 0.9, w: k.w + 0.2, d: 2, h: 1, y0: k.h - 1.6, color: k.color, roof: 'hip', rise: 0.8, roofColor: roof, plain: true });
  }
  const hw = b.w / 2;
  b.trees = [];
  for (const s of [-1, 1]) for (let v = 6; v < b.d - 4; v += 16) b.trees.push({ u: s * (hw - 1.4), v, s: 1.1, palm: true });
}

// ---- Latin America, and the Middle East and North Africa

/** Water tanks and rebar on flat roofs (the parts the two regions share): a tank on most, the bars of a storey still to come on some. */
function roofClutter(b: Building, rnd: () => number, tanks: number, tankColor: string, rebar: number, most = 99): void {
  let n = 0;
  for (const k of b.blocks.filter((x) => !x.plain && x.roof !== 'gable' && x.roof !== 'hip' && x.roof !== 'mansard' && x.h >= 2.5 && !x.tank)) {
    const top = (k.y0 ?? 0) + k.h;
    if (rnd() < tanks && n++ < most) b.blocks.push({ u: k.u + (k.w / 2 - 1.3) * (rnd() < 0.5 ? -1 : 1), v: k.v + k.d / 2 - 1.4, w: 1.5, d: 1.5, h: 1.5, y0: top + 0.5, color: tankColor, plain: true, tank: 0.5 });
    if (rnd() < rebar) for (const [su, sv] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b.blocks.push({ u: k.u + su * (k.w / 2 - 0.2), v: k.v + sv * (k.d / 2 - 0.2), w: 0.1, d: 0.1, h: 1.1, y0: top, color: '#5a4a3e', plain: true, detail: true });
  }
}

/**
 * A house in Latin America: painted block in a bright colour, built to the street and the lot's sides, one storey or two; a gate for the
 * car beside it under the same flat roof; a water tank on the roof, and often a storey still going up in bare block with its rebar out.
 */
export function latinHouse(b: Building, rnd: () => number): void {
  const wall = pick(rnd, LATAM_PAINT), side = rnd() < 0.5 ? -1 : 1, two = rnd() < 0.25, h = two ? 6.2 : 3.2, d = attached(b) ? Math.max(11, b.d - 4 - rnd() * 3) : 11 + rnd() * 3, gw = 3.2;
  const w = b.w - gw - 0.4, hu = -side * (gw / 2), gu = side * (b.w / 2 - gw / 2 - 0.2);
  b.blocks.push({ u: hu, v: d / 2 + 0.3, w, d, h, color: wall, roof: 'flat' });
  b.blocks.push({ u: gu, v: 0.4, w: gw - 0.2, d: 0.12, h: 2.2, color: '#3d4148', plain: true }); // the car's gate
  b.paved.push({ u: gu, v: 3.3, w: gw - 0.2, d: 6, color: '#a8a49b' });
  b.spaces.push(localSpace(b, gu, 3.3, 1));
  if (rnd() < 0.45) b.blocks.push({ u: hu - side * w * 0.15, v: d * 0.55, w: w * 0.6, d: d * 0.6, h: 2.8, y0: h, color: rnd() < 0.5 ? BARE_BLOCK : HOLLOW_BRICK, roof: 'flat' }); // the storey going up
  roofClutter(b, rnd, 0.85, '#2b2d30', 0.25, 1);
  // (packed wall to wall, a paved patio behind: one wall across its back, the neighbours' houses down its sides)
  if (attached(b)) { if (b.d - d > 3) b.blocks.push({ u: 0, v: b.d - 0.3, w: b.w - 0.3, d: 0.15, h: 2, color: wall, plain: true }); yardPaved(b, d + 0.3, YARD_CONCRETE); return; }
  backGarden(b, d + 0.3, wall);
  if (b.d - d > 8 && rnd() < 0.3) b.trees = [{ u: side * (b.w / 2 - 3), v: b.d - 3.5, s: 0.9, palm: true }];
}

/**
 * A courtyard house in the Middle East and North Africa: a high wall to the street and down the sides, a door in it, rooms round a
 * paved court on two sides, flat roofs with a parapet and a water tank, a palm in the court.
 */
export function courtyardHouse(b: Building, rnd: () => number): void {
  if (rnd() < 0.45) { menaVilla(b, rnd); return; }
  const wall = pick(rnd, MENA_WALLS), side = rnd() < 0.5 ? -1 : 1, D = Math.min(b.d - 6, 20 + rnd() * 3), h = rnd() < 0.3 ? 6.4 : 3.4;
  b.blocks.push({ u: 0, v: 0.3, w: b.w - 0.4, d: 0.4, h: 2.8, color: wall, plain: true }); // the wall to the street, down the sides and across the back
  for (const s of [-1, 1]) b.blocks.push({ u: s * (b.w / 2 - 0.2), v: b.d / 2, w: 0.4, d: b.d - 0.6, h: s === side ? 2.8 : 2, color: wall, plain: true });
  b.blocks.push({ u: 0, v: b.d - 0.3, w: b.w - 0.8, d: 0.3, h: 2, color: wall, plain: true });
  b.blocks.push({ u: side * (b.w / 2 - 2.6), v: 0.06, w: 1.3, d: 0.12, h: 2.3, color: pick(rnd, MENA_DOORS), plain: true }); // the door
  b.blocks.push({ u: 0, v: D - 4.5, w: b.w - 0.8, d: 9, h, color: wall, roof: 'flat' }); // the rooms across the back of the court,
  b.blocks.push({ u: -side * (b.w / 2 - 3), v: (D - 9) / 2 + 0.6, w: 5.2, d: D - 10, h: 3.4, color: wall, roof: 'flat', plain: true }); // and down one side (its windows to the court)
  b.paved.push({ u: side * 2.2, v: (D - 9) / 2 + 0.6, w: b.w - 6.4, d: D - 10.4, color: '#d9c9a8', noApron: true });
  roofClutter(b, rnd, 0.7, rnd() < 0.5 ? '#f2f0ea' : '#2b2d30', 0.15, 1);
  if (attached(b)) yardPaved(b, D + 0.2, SAND_EARTH);
  if (rnd() < 0.6) b.trees = [{ u: side * 2.4, v: (D - 9) / 2 + 0.6, s: 0.85, palm: true }];
}

/**
 * A villa of the Gulf, the Levant and the Maghreb's newer suburbs (the variety check, 20 November: the courtyard house was the only one):
 * a cube of render behind a high wall and a gate, its upper floor set back over a roof terrace with a parapet, a stair's cabin on the
 * roof, white tanks, a palm in the forecourt.
 */
function menaVilla(b: Building, rnd: () => number): void {
  const wall = pick(rnd, MENA_WALLS), tight = attached(b), side = rnd() < 0.5 ? -1 : 1, setback = tight ? 3.5 : 5, w = tight ? b.w - 0.4 : Math.min(b.w - 4, 14);
  const d = Math.min(b.d - setback - 4, 11 + rnd() * 3), two = rnd() < 0.75, top = two ? 7 : 3.6, uw = w - 3 - rnd() * 2;
  b.blocks.push({ u: 0, v: setback + d / 2, w, d, h: 3.6, color: wall, roof: 'flat', windows: 'bands' });
  if (two) b.blocks.push({ u: side * (w - uw) / 2, v: setback + d / 2 + 1.2, w: uw, d: d - 2.4, h: 3.4, y0: 3.6, color: wall, roof: 'flat', windows: 'bands' });
  b.blocks.push({ u: 0, v: setback + 0.2, w: w - 0.2, d: 0.3, h: 0.9, y0: 3.6, color: wall, plain: true }); // the terrace's parapet
  b.blocks.push({ u: side * (w / 2 - 2.2), v: setback + d - 2.4, w: 2.8, d: 3.2, h: 2.4, y0: top, color: wall, plain: true }); // the stair's cabin
  roofClutter(b, rnd, 0.8, '#f2f0ea', 0, 1);
  b.blocks.push({ u: -side * 1.8, v: 0.3, w: b.w - 4.2, d: 0.4, h: 2.6, color: wall, plain: true }); // the wall to the street,
  b.blocks.push({ u: side * (b.w / 2 - 1.9), v: 0.2, w: 3.2, d: 0.12, h: 2.4, color: pick(rnd, MENA_DOORS), plain: true }); // and its gate
  b.paved.push({ u: 0, v: setback / 2 + 0.3, w: b.w - 1, d: setback - 0.4, color: '#d9c9a8', noApron: true });
  b.spaces.push(localSpace(b, side * (b.w / 2 - 1.9), setback / 2 + 0.3, 1));
  if (tight) yardPaved(b, setback + d, SAND_EARTH); else backGarden(b, setback + d, wall);
  if (rnd() < 0.6) b.trees = [{ u: -side * (w / 2 - 1.5), v: setback / 2, s: 0.8, palm: true }];
}

/**
 * Flats in a city of Latin America, the Middle East, South Asia, Southeast Asia, Africa or Oceania: concrete along the lot, painted or plain,
 * a balcony at every floor to the street, water tanks on the roof. In one of four forms (the variety check, 20 November: it was only ever
 * the one slab): the slab; two blocks with a gap between, one of them lower; an L, a wing back down one side; the slab with its top floors
 * stepped back to a roof terrace.
 */
export function concreteBlock(b: Building, rnd: () => number, walls: readonly string[], floors: [number, number], tankColor: string | null): void {
  const drawn = floors[0] + ((rnd() * floors[1]) | 0), size = sizeOf(b), wall = pick(rnd, walls), w = b.w - 6, d = 13, front = 5;
  // (small: a walk-up block of three to five floors; large: three floors more)
  const n = size === 'small' ? Math.min(drawn, 3 + (drawn % 3)) : size === 'large' ? drawn + 3 : drawn, h = n * 3;
  const form = n >= 5 ? (rnd() * 4) | 0 : (rnd() * 3) | 0;
  // The masses, [u, v, w, d, h, y0], each with its balconies to the street and its tanks.
  const masses: [number, number, number, number, number, number][] = [];
  if (form === 1) {
    const bw = (w - 4) / 2, low = Math.max(3, n - 1 - ((rnd() * 3) | 0)) * 3, lowSide = rnd() < 0.5 ? -1 : 1;
    for (const s of [-1, 1]) masses.push([s * (bw / 2 + 2), front + d / 2, bw, d, s === lowSide ? low : h, 0]);
  } else if (form === 2) {
    const wingD = Math.min(b.d - front - d - 9, 14), s = rnd() < 0.5 ? -1 : 1;
    masses.push([0, front + d / 2, w, d, h, 0]);
    if (wingD > 5) masses.push([s * (w / 2 - 5), front + d + wingD / 2 - 0.3, 10, wingD + 0.6, h - 3, 0]); // (into the slab a little: their faces in one plane would fight)
  } else if (form === 3) {
    masses.push([0, front + d / 2, w, d, h - 6, 0], [0, front + d / 2 + 1.5, w - 8, d - 3, 6, h - 6]);
  } else masses.push([0, front + d / 2, w, d, h, 0]);
  for (const [u, v, mw, md, mh, y0] of masses) {
    b.blocks.push({ u, v, w: mw, d: md, h: mh, ...(y0 ? { y0 } : {}), color: wall, roof: 'flat' });
    const face = v - md / 2, top = y0 + mh;
    if (face < front + 1) for (let y = y0 + 3; y < top - 1; y += 3) b.blocks.push({ u, v: face - 0.5, w: mw - 0.8, d: 1, h: 0.1, y0: y, color: '#d9d4c8', plain: true, detail: true });
    if (tankColor && !(form === 3 && !y0)) for (let k = 0; k < (mw > 20 ? 3 : 2); k++) b.blocks.push({ u: u - mw / 2 + 2.5 + k * (mw - 5) / (mw > 20 ? 2 : 1), v: v + md / 2 - 2, w: 1.6, d: 1.6, h: 1.6, y0: top + 0.5, color: tankColor, plain: true, tank: 0.5 });
  }
  if (form === 3) b.blocks.push({ u: 0, v: front + 0.4, w: w - 0.4, d: 0.3, h: 1, y0: h - 6, color: wall, plain: true }); // the roof terrace's parapet
  for (let u = -b.w / 2 + 4; u < b.w / 2 - 3; u += 3.2) b.spaces.push(localSpace(b, u, b.d - 4, 1));
  b.paved.push({ u: 0, v: b.d - 4, w: b.w - 4, d: 7, noApron: true });
  underground(b, Math.round(b.households * 0.3), 0, b.d - 2);
}

// ---- South Asia, and China

/** A balcony with a solid parapet, the length `w` at (u, v) on the street face, at height y (up close only). */
function balcony(b: Building, u: number, v: number, w: number, y: number, color: string): void {
  b.blocks.push({ u, v: v - 0.5, w, d: 1, h: 0.9, y0: y, color, plain: true, detail: true }); // (its parapet and slab as one)
}

/**
 * A house in South Asia: two or three storeys of painted concrete just back from the street behind a low wall and a gate, a balcony at
 * each upper floor, a flat roof with its stair's little cabin, a black water tank, and often the rebar of the next storey.
 */
export function southAsiaHouse(b: Building, rnd: () => number): void {
  const tight = attached(b), wall = pick(rnd, SOUTH_ASIA_PAINT), floors = rnd() < 0.75 ? 2 : 3, h = floors * 3.1, setback = tight ? 3 : 2.5, d = Math.min(10 + rnd() * 3, b.d - setback - 1), w = tight ? b.w - 0.1 : Math.min(10.5, b.w - 3);
  // (as often as not the upper floors reach out over the front, a metre or so: the variety check, 20 November)
  const out = floors > 1 && setback > 2 && rnd() < 0.45 ? 1.2 : 0;
  if (out) {
    b.blocks.push({ u: 0, v: setback + d / 2, w, d, h: 3.1, color: wall, roof: 'flat', windows: 'bands' }); // (the ground floor: its shutters and its door in a band)
    b.blocks.push({ u: 0, v: setback + d / 2 - out / 2, w, d: d + out, h: h - 3.1, y0: 3.1, color: wall, roof: 'flat' });
  } else {
    b.blocks.push({ u: 0, v: setback + d / 2, w, d, h, color: wall, roof: 'flat' });
    for (let f = 1; f < floors; f++) balcony(b, -w * 0.15, setback, w * 0.5, f * 3.1, wall);
  }
  b.blocks.push({ u: w / 2 - 2, v: setback + d - 2.2, w: 3, d: 3.6, h: 2.4, y0: h, color: wall, plain: true }); // the stair's cabin
  roofClutter(b, rnd, 0.9, '#2b2d30', 0.3, 1);
  const gate = rnd() < 0.5 ? -1 : 1;
  b.blocks.push({ u: -gate * 1.8, v: 0.25, w: b.w - 4, d: 0.25, h: 1.2, color: wall, plain: true }); // the front wall, a gate beside it
  if (!tight) b.paved.push({ u: gate * (b.w / 2 - 1.8), v: setback / 2, w: 3, d: setback, color: '#a8a49b' }); // (where houses fill their plots, the front is all paved: yardPaved)
  b.spaces.push(localSpace(b, gate * (b.w / 2 - 1.8), setback / 2 + 0.3, 1));
  if (tight) yardPaved(b, 0.3, YARD_CONCRETE);
}

/**
 * A house in China: three storeys faced in white tile with blue glass, a balcony at each upper floor, a flat roof with a little hipped
 * pavilion of red or grey tiles now and then, a walled yard to the street.
 */
export function chinaHouse(b: Building, rnd: () => number): void {
  const tight = attached(b), wall = pick(rnd, CHINA_TILE), floors = rnd() < 0.45 ? 3 : 2, h = floors * 3.2, setback = tight ? 3.5 : 4, d = Math.min(10 + rnd() * 2, b.d - setback - 1), w = tight ? b.w - 0.1 : Math.min(10.5, b.w - 3);
  // (a third under a hip of glazed tiles, as the newer village houses are: the variety check, 20 November)
  const hipped = rnd() < 0.35;
  b.blocks.push({ u: 0, v: setback + d / 2, w, d, h, color: wall, roof: hipped ? 'hip' : 'flat', ...(hipped ? { rise: 2.2, roofColor: rnd() < 0.5 ? '#a8442f' : '#4f5258', tiles: true as const } : {}), glass: CHINA_GLASS });
  for (let f = 1; f < floors; f++) balcony(b, 0, setback, w * 0.6, f * 3.2, '#e9e6de');
  if (hipped) { /* (no pavilion or tanks on a pitched roof) */ } else if (rnd() < 0.4) b.blocks.push({ u: 0, v: setback + d / 2, w: w * 0.5, d: d * 0.5, h: 0.4, y0: h, color: wall, roof: 'hip', rise: 1.6, roofColor: rnd() < 0.5 ? '#a8442f' : '#4f5258', tiles: true, plain: true });
  else roofClutter(b, rnd, 0.6, '#c9ccd1', 0, 1);
  b.blocks.push({ u: 0, v: 0.25, w: b.w - 0.4, d: 0.3, h: 1.8, color: '#d9d6cf', plain: true }); // the wall to the street
  b.blocks.push({ u: b.w / 4, v: 0.1, w: 2.4, d: 0.12, h: 2.2, color: '#8c2f2a', plain: true }); // its red gate
  b.paved.push({ u: 0, v: setback / 2 + 0.3, w: b.w - 1, d: setback - 0.4, color: '#b9b5ac', noApron: true });
  if (tight) yardPaved(b, setback + d, YARD_CONCRETE);
}

/**
 * A point tower of flats in a Chinese city, as its tower estates are built: twenty to thirty floors, white or grey, blue glass, a balcony to the street at every other
 * floor, a lift tower on top; a podium of shops along the street.
 */
export function chinaTowers(b: Building, rnd: () => number): void {
  const n = 20 + ((rnd() * 11) | 0), h = n * 3, wall = pick(rnd, ['#eceae4', '#e2e0da', '#d9dde0', '#e9e1d2']), s = Math.min(17, b.w - 12), u = (rnd() < 0.5 ? -1 : 1) * 3, v = 10 + s / 2;
  // (in one of three forms, the variety check, 20 November: the point tower; two slimmer ones side by side, one lower; a slab, the 'board
  // building' of the estates of the 1990s and 2000s, lower and along the street, its top floor stepped in)
  const form = (rnd() * 3) | 0;
  const towers: [number, number, number, number, number][] = form === 1
    ? [[-(b.w / 4 - 0.5), 10 + 6.5, Math.min(13, b.w / 2 - 5), 13, h], [b.w / 4 - 0.5, 10 + 6.5, Math.min(13, b.w / 2 - 5), 13, h - 3 * (2 + ((rnd() * 5) | 0))]]
    : form === 2 ? [[0, 10 + 7, b.w - 8, 14, Math.max(60, h - 12)]] : [[u, v, s, s, h]];
  for (const [tu, tv, tw, td, th] of towers) {
    b.blocks.push({ u: tu, v: tv, w: tw, d: td, h: th, color: wall, roof: 'flat', glass: CHINA_GLASS, windows: 'bands' }); // (bands: thirty floors for the triangles of fifteen)
    if (form === 2) b.blocks.push({ u: tu, v: tv + 1.5, w: tw - 6, d: td - 3, h: 3, y0: th, color: wall, roof: 'flat', glass: CHINA_GLASS, windows: 'bands' });
    else b.blocks.push({ u: tu, v: tv, w: 4, d: 4, h: 3, y0: th, color: wall, plain: true }); // the lift's tower
    for (let y = 6; y < th - 1; y += 6) b.blocks.push({ u: tu, v: tv - td / 2 - 0.5, w: tw - 1, d: 1, h: 0.1, y0: y, color: '#d9d6cf', plain: true, detail: true });
  }
  b.blocks.push({ u: 0, v: 4.5, w: b.w - 4, d: 8, h: 4.2, color: '#c9ccd1', roof: 'flat', windows: 'bands', glass: CHINA_GLASS }); // the shops along the street
  b.blocks.push({ u: 0, v: 0.4, w: b.w - 5, d: 0.2, h: 0.9, y0: 3.2, color: pick(rnd, SIGNS), plain: true }); // their sign band
  for (let u = -b.w / 2 + 4; u < b.w / 2 - 3; u += 3.2) b.spaces.push(localSpace(b, u, b.d - 4, 1));
  b.paved.push({ u: 0, v: b.d - 4, w: b.w - 4, d: 7, noApron: true });
  underground(b, Math.round(b.households * 0.3), 0, b.d - 2);
}

// ---- Southeast Asia, and Oceania

/** Posts under a raised house's four corners, from the ground to y. */
function stilts(b: Building, u: number, v: number, w: number, d: number, y: number, color: string): void {
  for (const [su, sv] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b.blocks.push({ u: u + su * (w / 2 - 0.3), v: v + sv * (d / 2 - 0.3), w: 0.35, d: 0.35, h: y, color, plain: true });
}

/**
 * A house in Southeast Asia: a storey of teak-brown boards or pale paint raised on posts, the shade and the car under it, a steep gable
 * of clay tiles or painted metal, a palm or two and a fence of the same boards.
 */
export function stiltHouse(b: Building, rnd: () => number): void {
  const wall = pick(rnd, SEA_WALLS), roof = pick(rnd, SEA_ROOFS), raise = 2.4, w = Math.min(10, b.w - 4), d = 9 + rnd() * 2, setback = 5 + rnd() * 2, u = (rnd() < 0.5 ? -1 : 1) * 1.2;
  b.blocks.push({ u: 0, v: 0, w: 0, d: 0, h: 0.01, color: roof });
  b.blocks.push({ u, v: setback + d / 2, w, d, h: 3, y0: raise, color: wall, roof: 'gable', rise: 3.4, roofColor: roof });
  stilts(b, u, setback + d / 2, w, d, raise, '#6b4a32');
  b.paved.push({ u, v: setback + d / 2, w: w - 1, d: d - 1, color: '#b9b2a2', noApron: true });
  b.spaces.push(localSpace(b, u, setback + d / 2, 1));
  b.paved.push({ u, v: setback / 2, w: 3, d: setback, color: '#b9b2a2' });
  backGarden(b, setback + d, '#8a6a4a');
  b.trees = [{ u: -u * 3, v: 2.5, s: 1, palm: true }];
}

/** Link houses' render and their roofs: clay tiles in red-brown, and grey and blue-grey concrete tiles. */
const LINK_WALLS = ['#f2ece0', '#efe3c8', '#e9e6de', '#f2d9c0', '#e4e8e0', '#f4e9b8'];
const LINK_ROOFS = ['#a8442f', '#8c3a2a', '#b5513a', '#5d6168', '#4a5a6e', '#6b4a3e'];

/** One draw, 0 to 1, for a whole row of houses: the street side they front (one developer's row is built to one design). */
const rowDraw = (b: Building, rnd: () => number): number => {
  if (!b.access) return rnd();
  let h = Math.imul((b.access.seg * 2 + (b.access.side === 1 ? 1 : 0)) >>> 0, 2654435761); h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
};

/**
 * A link house, the suburb of Malaysia, Thailand and Indonesia: a house the lot's full width, in a row with its neighbours, a car porch in
 * front, a grille fence and gate to the street, a paved yard at the back. A row is built to one of three designs (rowDraw):
 *  - the classic of the 1980s and 90s: two storeys of pale render under a long roof of tiles along the street, broken at every house by
 *    its party wall standing up through the roof and by a bay over the porch with a gable of its own to the street (without them, the
 *    variety check found, a row read as one long warehouse);
 *  - the newer box: two storeys under a flat roof behind a parapet, a coloured fin up one side of its front, a tank on the roof;
 *  - the Thai shop-less townhouse: three storeys, flat-roofed, a balcony on each upper floor behind a rail.
 */
export function linkHouse(b: Building, rnd: () => number): void {
  const wall = pick(rnd, LINK_WALLS), roof = pick(rnd, LINK_ROOFS), setback = 5.5, w = b.w - 0.1, d = Math.max(8, Math.min(12 + rnd() * 2, b.d - setback - 2));
  const row = rowDraw(b, rnd), design = row < 0.5 ? 0 : row < 0.78 ? 1 : 2, side = row * 7 % 1 < 0.5 ? -1 : 1;
  b.blocks.push({ u: 0, v: 0, w: 0, d: 0, h: 0.01, color: roof });
  if (design === 0) {
    b.blocks.push({ u: 0, v: setback + d / 2, w, d, h: 6.4, color: wall, roof: 'gable', rise: 2.2, roofColor: roof, tiles: true });
    // (the party wall: its face just inside the house's own side, where in one plane with it the two would fight; it stands a little proud of the roof, its slope the roof's)
    b.blocks.push({ u: w / 2 - 0.2, v: setback + d / 2, w: 0.3, d: d + 0.4, h: 6.55, color: '#e9e6de', roof: 'gable', rise: 2.4, roofColor: '#d9d6cf', plain: true }); // (its eaves a little over the house's: level, the two fought)
    if (w >= 6) b.blocks.push({ u: side * (w / 2 - 2.1), v: setback - 0.9, w: 3.4, d: 2.4, h: 3.38, y0: 3.02, color: wall, roof: 'gable', ridge: 'v', rise: 1.5, roofColor: roof, tiles: true }); // the bay over the porch
  } else if (design === 1) {
    b.blocks.push({ u: 0, v: setback + d / 2, w, d, h: 7, color: wall, roof: 'flat' });
    b.blocks.push({ u: side * (w / 2 - 0.5), v: setback - 0.3, w: 0.6, d: 0.7, h: 7.4, color: pick(rnd, ['#5d6168', '#8a9097', '#6b4a3e', '#c9643f', '#2f5d7c']), plain: true }); // the fin
    b.blocks.push({ u: -side * (w / 2 - 1.6), v: setback + d - 1.6, w: 1.4, d: 1.4, h: 1.4, y0: 7.5, color: '#c9ccd1', plain: true, tank: 0.5 });
  } else {
    b.blocks.push({ u: 0, v: setback + d / 2, w, d, h: 9.3, color: wall, roof: 'flat' });
    for (const y of [3.1, 6.2]) {
      b.blocks.push({ u: 0, v: setback - 0.6, w: w - 0.6, d: 1.2, h: 0.18, y0: y, color: '#e2ded5', plain: true }); // the balcony,
      b.blocks.push({ u: 0, v: setback - 1.15, w: w - 0.6, d: 0.08, h: 0.95, y0: y + 0.18, color: '#4a4d52', plain: true, detail: true }); // its rail
    }
  }
  b.blocks.push({ u: 0, v: setback / 2 + 0.2, w: w - 0.2, d: setback - 0.6, h: 0.22, y0: 2.8, color: '#e2ded5', plain: true }); // the car porch's slab,
  for (const s of [-1, 1]) b.blocks.push({ u: s * (w / 2 - 0.35), v: 0.75, w: 0.3, d: 0.3, h: 2.8, color: '#e2ded5', plain: true }); // and its posts
  b.blocks.push({ u: 0, v: 0.25, w: b.w - 0.3, d: 0.15, h: 1.5, color: '#4a4d52', plain: true, detail: true }); // the grille fence and gate
  b.paved.push({ u: 0, v: setback / 2, w: b.w - 0.4, d: setback, color: YARD_CONCRETE });
  b.spaces.push(localSpace(b, 0, setback / 2, 1));
  yardPaved(b, setback + d, YARD_CONCRETE);
}

/**
 * A Queenslander: a weatherboard house in white or a pale colour raised on stumps under a hip of corrugated iron, a verandah along
 * the front with its stairs down to the garden, a carport beside it.
 */
export function queenslander(b: Building, rnd: () => number): void {
  const wall = pick(rnd, OZ_WEATHERBOARD), roof = pick(rnd, OZ_IRON), raise = 1.8, w = Math.min(11, b.w - 5), d = 10 + rnd() * 2, setback = 6 + rnd() * 2, side = rnd() < 0.5 ? -1 : 1, u = -side * 1.4;
  b.blocks.push({ u: 0, v: 0, w: 0, d: 0, h: 0.01, color: roof });
  b.blocks.push({ u, v: setback + d / 2, w, d, h: 3.2, y0: raise, color: wall, roof: 'hip', rise: 2.6, roofColor: roof });
  stilts(b, u, setback + d / 2, w, d, raise, '#7a6a55');
  b.blocks.push({ u, v: setback - 1.1, w: w + 0.4, d: 2.4, h: 0.2, y0: raise + 2.9, color: roof, plain: true }); // the verandah's roof,
  b.blocks.push({ u, v: setback - 2.2, w: w + 0.2, d: 0.1, h: 1, y0: raise, color: '#f2efe8', plain: true, detail: true }); // its rail,
  b.blocks.push({ u: u + side * (w / 2 - 1.2), v: setback - 3.2, w: 1.2, d: 2, h: raise, color: '#cfc8b8', plain: true }); // and the stairs
  const cu = side * (b.w / 2 - 1.8);
  onPosts(b, { u: cu, v: setback + 2, w: 3.2, d: 5.5, h: 0.15, y0: 2.4, color: roof, plain: true }, wall); // the carport
  b.paved.push({ u: cu, v: (setback + 4.5) / 2, w: 3, d: setback + 4.5, color: '#c9c3b6' });
  b.spaces.push(localSpace(b, cu, setback + 2, 1));
  backGarden(b, setback + d, FENCE);
  b.trees = [{ u: side * (b.w / 2 - 3), v: Math.min(b.d - 3, setback + d + 5), s: 1.1 }];
}

/** An Australian bungalow of red brick under a hip of terracotta tiles, a low brick fence, a carport, a gum in the back. */
export function redBungalow(b: Building, rnd: () => number): void {
  const brick = pick(rnd, OZ_BRICK), roof = pick(rnd, RED_TILES), side = rnd() < 0.5 ? -1 : 1, w = Math.min(12.5, b.w - 5), d = 11 + rnd() * 2, setback = 7 + rnd() * 2, u = -side * 1.6;
  b.blocks.push({ u: 0, v: 0, w: 0, d: 0, h: 0.01, color: roof });
  b.blocks.push({ u, v: setback + d / 2, w, d, h: 3.2, color: brick, roof: 'hip', rise: 2, roofColor: roof, tiles: true });
  const cu = side * (b.w / 2 - 1.8);
  onPosts(b, { u: cu, v: setback + 2.5, w: 3.2, d: 5.5, h: 0.15, y0: 2.4, color: '#8a9097', plain: true }, brick); // the carport
  b.paved.push({ u: cu, v: (setback + 5) / 2, w: 3, d: setback + 5, color: '#c9c3b6' });
  b.spaces.push(localSpace(b, cu, setback + 2.5, 1));
  b.blocks.push({ u: -side * 1.8, v: 0.3, w: b.w - 4.4, d: 0.3, h: 0.7, color: brick, plain: true }); // the low fence
  backGarden(b, setback + d, '#8a9097');
  b.trees = [{ u: side * (b.w / 2 - 3), v: Math.min(b.d - 3, setback + d + 6), s: 1.2 }];
}

// ---- Sub-Saharan Africa, and Central and Eastern Europe

/**
 * A house in Sub-Saharan Africa: a storey of rendered block in ochre, cream or a bright colour under a low roof of corrugated iron, a
 * compound wall to the street with a painted steel gate; now and then a colonial bungalow, white, its iron hip carried out over a
 * verandah all along the front.
 */
export function africaHouse(b: Building, rnd: () => number): void {
  if (rnd() < 0.25) { africaDuplex(b, rnd); return; }
  const colonial = rnd() < 0.3, wall = colonial ? '#f2efe8' : pick(rnd, AFRICA_WALLS), roof = pick(rnd, colonial ? ['#a8442f', '#3f6b4a'] : AFRICA_IRON);
  const tight = attached(b), w = tight ? b.w - 2.6 : Math.min(11, b.w - 4), d = 9 + rnd() * 2, setback = tight ? 4 : colonial ? 7 : 5, u = tight ? 0 : (rnd() < 0.5 ? -1 : 1) * 1.2;
  b.blocks.push({ u: 0, v: 0, w: 0, d: 0, h: 0.01, color: roof });
  b.blocks.push({ u, v: setback + d / 2, w, d, h: 3.2, color: wall, roof: colonial ? 'hip' : rnd() < 0.5 ? 'hip' : 'gable', rise: colonial ? 2.2 : 1.3, roofColor: roof });
  if (colonial) b.blocks.push({ u, v: setback - 1.3, w: w + 0.6, d: 2.6, h: 0.15, y0: 2.8, color: roof, plain: true }); // the verandah's roof
  const gate = rnd() < 0.5 ? -1 : 1;
  b.blocks.push({ u: -gate * 1.9, v: 0.25, w: b.w - 4.2, d: 0.3, h: 2.2, color: colonial ? '#e9e4d8' : pick(rnd, AFRICA_WALLS), plain: true }); // the compound wall,
  b.blocks.push({ u: gate * (b.w / 2 - 1.9), v: 0.25, w: 3.4, d: 0.12, h: 2, color: pick(rnd, GATES), plain: true }); // and its gate
  b.paved.push({ u: gate * (b.w / 2 - 1.9), v: setback / 2, w: 3, d: setback, color: '#b9a88a' });
  b.spaces.push(localSpace(b, gate * (b.w / 2 - 1.9), setback / 2 + 0.3, 1));
  backGarden(b, setback + d, '#b9ab94');
  if (tight) { b.paved.push({ u: -gate * 1.9, v: setback / 2, w: b.w - 4.2, d: setback, color: RED_EARTH, noApron: true }); yardPaved(b, setback + d, RED_EARTH); if (rnd() < 0.3) b.trees = [{ u: 0, v: Math.min(b.d - 2, setback + d + 2.5), s: 0.9 }]; return; }
  fencedEarth(b, setback + d);
  b.trees = [{ u: -u * 3, v: Math.min(b.d - 3, setback + d + 5), s: 1, ...(rnd() < 0.3 ? { palm: true as const } : {}) }];
}

/**
 * A house in Central and Eastern Europe: as often as not a square cube house under a pyramid of tin or tiles (the kocka), else a storey
 * and a half under a steep gable; pale render, a picket fence to the street, a vegetable garden behind.
 */
export function easternHouse(b: Building, rnd: () => number): void {
  const cube = rnd() < 0.5, wall = pick(rnd, EASTERN_RENDER), roof = pick(rnd, EASTERN_ROOFS), setback = 5 + rnd() * 2, u = (rnd() < 0.5 ? -1 : 1) * 1.4;
  const w = cube ? Math.min(9.5, b.w - 5) : Math.min(10, b.w - 5), d = cube ? w : 9 + rnd() * 1.5;
  b.blocks.push({ u: 0, v: 0, w: 0, d: 0, h: 0.01, color: roof });
  b.blocks.push({ u, v: setback + d / 2, w, d, h: cube ? 3.4 : 4.4, color: wall, roof: cube ? 'hip' : 'gable', rise: cube ? 3.4 : 4.2, roofColor: roof, ...(roof === '#a8442f' || roof === '#94402f' ? { tiles: true as const } : {}) });
  b.blocks.push({ u: 0, v: 0.3, w: b.w - 0.6, d: 0.1, h: 1.1, color: '#8a6a4a', plain: true }); // the picket fence
  b.paved.push({ u: -u * 2.2, v: setback / 2, w: 2.8, d: setback, color: '#a8a49b' });
  b.spaces.push(localSpace(b, -u * 2.2, setback / 2, 1));
  backGarden(b, setback + d, '#8a6a4a');
  b.trees = [{ u: -u * 2.4, v: Math.min(b.d - 3, setback + d + 5), s: 0.9 }];
}

/**
 * A Nordic funkis house (the variety check, 22 November): the functionalist box of the 1930s and the new suburbs, white or pale render
 * under a flat roof, a corner window, its garage under the same roof line.
 */
function funkis(b: Building, rnd: () => number): void {
  const wall = pick(rnd, ['#f2efe8', '#e9e6de', '#e3e6e3', '#d9d4c8', '#2f3238']), side = rnd() < 0.5 ? -1 : 1, w = Math.min(10, b.w - 6), d = 9 + rnd() * 1.5, setback = 5 + rnd() * 2, two = rnd() < 0.6;
  b.blocks.push({ u: -side * 1, v: setback + d / 2, w, d, h: two ? 6 : 3.4, color: wall, roof: 'flat', windows: 'bands' });
  if (two) b.blocks.push({ u: -side * 1 + side * (w / 2 - 1.6), v: setback + 1.4, w: 3.2, d: 2.8, h: 0.25, y0: 3, color: wall, plain: true }); // the balcony slab over the door
  const du = side * (b.w / 2 - 1.8);
  b.blocks.push({ u: du, v: setback + 3, w: 3.2, d: 5.5, h: 2.8, color: wall, roof: 'flat', plain: true }); // the garage
  b.paved.push({ u: du, v: setback / 2, w: 3, d: setback, color: '#b9b2a2' });
  b.spaces.push(localSpace(b, du, setback / 2, 1));
  streetFence(b, '#3f6f2f', 1.1, 0.5, du, 3.2);
  backGarden(b, setback + d, '#d9d2c4');
  b.trees = [{ u: -side * (b.w / 2 - 2.5), v: Math.min(b.d - 3, setback + d + 5), s: 1, sp: rnd() < 0.5 ? 'birch' : 'conifer' }];
}

/**
 * A duplex in Lagos', Accra's or Nairobi's newer estates (the variety check, 22 November): two storeys of render under a flat roof behind a
 * parapet, a balcony over the door, a black tank on the roof, the compound wall and its gate to the street.
 */
function africaDuplex(b: Building, rnd: () => number): void {
  const wall = pick(rnd, AFRICA_WALLS), tight = attached(b), w = tight ? b.w - 2.6 : Math.min(11, b.w - 4), d = 9 + rnd() * 2, setback = tight ? 4 : 5, gate = rnd() < 0.5 ? -1 : 1;
  b.blocks.push({ u: 0, v: setback + d / 2, w, d, h: 6.4, color: wall, roof: 'flat', windows: 'bands' });
  b.blocks.push({ u: 0, v: setback + 0.15, w: w - 0.2, d: 0.3, h: 0.8, y0: 6.4, color: wall, plain: true }); // the parapet
  balcony(b, -gate * w * 0.15, setback, w * 0.45, 3.2, wall);
  roofClutter(b, rnd, 0.9, '#2b2d30', 0, 1);
  b.blocks.push({ u: -gate * 1.9, v: 0.25, w: b.w - 4.2, d: 0.3, h: 2.2, color: pick(rnd, AFRICA_WALLS), plain: true }); // the compound wall,
  b.blocks.push({ u: gate * (b.w / 2 - 1.9), v: 0.25, w: 3.4, d: 0.12, h: 2, color: pick(rnd, GATES), plain: true }); // and its gate
  b.paved.push({ u: gate * (b.w / 2 - 1.9), v: setback / 2, w: 3, d: setback, color: '#b9a88a' });
  b.spaces.push(localSpace(b, gate * (b.w / 2 - 1.9), setback / 2 + 0.3, 1));
  if (tight) { b.paved.push({ u: -gate * 1.9, v: setback / 2, w: b.w - 4.2, d: setback, color: RED_EARTH, noApron: true }); yardPaved(b, setback + d, RED_EARTH); return; }
  backGarden(b, setback + d, '#b9ab94');
  fencedEarth(b, setback + d);
}

/**
 * A panel block, as built across the Soviet Union and its neighbours: five or nine storeys of grey or beige concrete panels in a long
 * slab, the joints between them, a row of glazed balconies now and then, a lawn and parking round it.
 */
export function panelBlock(b: Building, rnd: () => number): void {
  const size = sizeOf(b), n = size === 'small' || rnd() < 0.45 ? 5 : 9, h = n * 2.8, wall = pick(rnd, PANELS), w = b.w - 4, d = 12, front = 6;
  // (beside the slab, the variety check, 20 November: a point tower of sixteen storeys, the 'tochka'; an L of two slabs round a corner)
  const form = size === 'small' ? (rnd() * 3) | 0 : (rnd() * 4) | 0; // (no tochka on a small lot)
  if (form === 3) { // the tochka
    const th = (12 + ((rnd() * 5) | 0)) * 2.8, s = 18;
    b.blocks.push({ u: 0, v: front + s / 2, w: s, d: s, h: th, color: wall, roof: 'flat', glass: '#5a6a78', windows: 'bands' });
    b.blocks.push({ u: 0, v: front + s / 2, w: 5, d: 5, h: 2.8, y0: th, color: wall, plain: true }); // the lift's room
    for (const su of [-1, 1]) b.blocks.push({ u: su * 4.5, v: front - 0.6, w: 3, d: 1.2, h: th - 3, y0: 2.8, color: '#d9d6cf', plain: true }); // stacks of glazed balconies
    for (let u = -b.w / 2 + 4; u < b.w / 2 - 3; u += 3.2) b.spaces.push(localSpace(b, u, b.d - 4, 1));
    b.paved.push({ u: 0, v: b.d - 4, w: b.w - 4, d: 7, noApron: true });
    underground(b, Math.round(b.households * 0.3), 0, b.d - 2);
    return;
  }
  b.blocks.push({ u: 0, v: front + d / 2, w, d, h, color: wall, roof: 'flat', glass: '#5a6a78' });
  if (form === 2) { const s = rnd() < 0.5 ? -1 : 1, wd = Math.min(b.d - front - d - 9, 16); if (wd > 5) b.blocks.push({ u: s * (w / 2 - 6), v: front + d + wd / 2 - 0.3, w: 12, d: wd + 0.6, h, color: wall, roof: 'flat', glass: '#5a6a78' }); }
  for (let k = 1; k < 4; k++) b.blocks.push({ u: -w / 2 + (k * w) / 4, v: front - 0.05, w: 0.2, d: 0.12, h, color: '#9a9a96', plain: true, detail: true }); // (the joints between sections)
  if (rnd() < 0.5) b.blocks.push({ u: -w / 4, v: front - 0.6, w: 3, d: 1.2, h: h - 3, y0: 2.8, color: '#d9d6cf', plain: true }); // a stack of glazed balconies
  for (let u = -b.w / 2 + 4; u < b.w / 2 - 3; u += 3.2) b.spaces.push(localSpace(b, u, b.d - 4, 1));
  b.paved.push({ u: 0, v: b.d - 4, w: b.w - 4, d: 7, noApron: true });
  underground(b, Math.round(b.households * 0.3), 0, b.d - 2);
}
