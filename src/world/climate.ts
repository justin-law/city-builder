import type { LatLon } from './geo';

/**
 * The colour of the ground, from the climate and what grows there (docs/LAND_COLOUR.md). Plain numbers, shared by the server (which works out
 * a place's climate), the browser (which colours the ground with it) and the tests.
 *
 * A climate is two numbers, each 0 to 1: how dry (0 rainforest, 1 desert) and how warm (0 ice cap, 1 the tropics). Every Köppen-Geiger class is
 * a point in that square, and the colours are mixed from a few anchors across it, so neighbouring classes blend instead of stepping.
 */

/** Köppen-Geiger classes by their number in Beck et al. (2023): 1 Af to 30 EF. 0 is the sea or no data. */
export const KOPPEN = ['', 'Af', 'Am', 'Aw', 'BWh', 'BWk', 'BSh', 'BSk', 'Csa', 'Csb', 'Csc', 'Cwa', 'Cwb', 'Cwc', 'Cfa', 'Cfb', 'Cfc',
  'Dsa', 'Dsb', 'Dsc', 'Dsd', 'Dwa', 'Dwb', 'Dwc', 'Dwd', 'Dfa', 'Dfb', 'Dfc', 'Dfd', 'ET', 'EF'] as const;

export interface Climate { dryness: number; warmth: number }

/** [dryness, warmth] of each class, by its number. */
const POINTS: [number, number][] = [
  [0.1, 0.55], // (no data: a temperate place, today's green)
  [0, 1], [0.1, 1], [0.55, 1], // Af Am Aw
  [1, 0.9], [1, 0.45], [0.78, 0.85], [0.72, 0.45], // BWh BWk BSh BSk
  [0.5, 0.72], [0.42, 0.6], [0.35, 0.45], // Csa Csb Csc
  [0.25, 0.75], [0.25, 0.6], [0.25, 0.45], // Cwa Cwb Cwc
  [0.05, 0.68], [0.1, 0.55], [0.1, 0.4], // Cfa Cfb Cfc
  [0.45, 0.55], [0.4, 0.45], [0.35, 0.3], [0.35, 0.15], // Dsa Dsb Dsc Dsd
  [0.25, 0.55], [0.25, 0.45], [0.2, 0.3], [0.2, 0.15], // Dwa Dwb Dwc Dwd
  [0.1, 0.55], [0.1, 0.45], [0.1, 0.3], [0.1, 0.15], // Dfa Dfb Dfc Dfd
  [0.2, 0.08], [0.2, 0], // ET EF
];

/** A class's place in the square (anything unknown is a temperate place). */
export const climateOf = (k: number): Climate => { const p = POINTS[k] ?? POINTS[0]; return { dryness: p[0], warmth: p[1] }; };

/**
 * Which bare ground a place has, as a number the shader mixes by: 0 pale sand, 0.5 red iron-rich (Australia, the Namib), 1 dark red laterite
 * (Brazil, West Africa). Boxes of latitude and longitude for now.
 * With a country (world/regions.ts RegionInfo.country) where one paints the whole of it; otherwise the boxes.
 */
const FLAVOURS: { lat: [number, number]; lon: [number, number]; flavour: number }[] = [
  { lat: [-39, -11], lon: [113, 154], flavour: 0.5 }, // Australia
  { lat: [-29, -17], lon: [12, 21], flavour: 0.5 }, // the Namib and Kalahari
  { lat: [34.6, 38.5], lon: [-112.5, -107.5], flavour: 0.5 }, // the Colorado Plateau (not Phoenix: its desert is pale)
  { lat: [-25, 3], lon: [-60, -35], flavour: 1 }, // Brazil's plateau
  { lat: [4, 14], lon: [-17, 9], flavour: 1 }, // West Africa
];
export function flavourAt(p: LatLon, country?: string): number {
  // (a country whose bare ground is one flavour all over, where its id is known: see world/regions.ts. Boxes for the rest, which fade in
  // over their edges, where a country's own would show its border in the ground: the Earth's ground, drawn whole, keeps to them)
  const known = country !== undefined ? COUNTRY_FLAVOUR[country] : undefined;
  if (known !== undefined) return known;
  let out = 0;
  for (const f of FLAVOURS) {
    // (fading in over FLAVOUR_EDGE degrees inside each box, so no box has an edge you can see)
    const inside = Math.min(p.lat - f.lat[0], f.lat[1] - p.lat, p.lon - f.lon[0], f.lon[1] - p.lon);
    if (inside > 0) out = Math.max(out, f.flavour * Math.min(1, inside / FLAVOUR_EDGE));
  }
  return out;
}
const FLAVOUR_EDGE = 3;
/** Countries whose bare ground is one flavour from coast to coast (an island continent, a desert state): Australia's red, New Zealand's not. */
const COUNTRY_FLAVOUR: Record<string, number> = { AU: 0.5, NZ: 0 };

/**
 * How much drier the grass looks in its brownest month (a dry season, a winter), as a share of the way from its climate to a desert: a gentle
 * shift, so no season turns whole continents brown.
 */
export const SEASON_DRY = 0.3;
/**
 * Where grass turns from green to straw, by dryness: it stays green through Mediterranean and monsoon climates (Csa 0.5 is a quarter of the way)
 * and is straw only in steppe, dry savanna and desert.
 */
const DRY_FROM = 0.3, DRY_TO = 0.95;

export type Rgb = [number, number, number];
/** A colour from its hex, as 0 to 1 (in the screen's colour, as uBase in render/toon.ts is). */
export const hex = (h: string): Rgb => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];

/** The palette (docs/LAND_COLOUR.md has where each comes from). Starting points, tuned against screenshots. */
export const PALETTE = {
  /** Grass: wet, by warmth: tundra moss, temperate (today's green), the wet tropics. */
  mossTundra: hex('#8e9471'), grassTemperate: hex('#78ab57'), grassTropical: hex('#5e9e45'),
  /** Grass: dry, by warmth: cold steppe, savanna. */
  grassSteppe: hex('#b7ae74'), grassSavanna: hex('#c2ae62'),
  /** Bare ground: cold desert (a muted grey-tan, as the Tibetan plateau and the Gobi look from above), hot desert, iron-rich, laterite. */
  bareCold: hex('#aaa293'), bareHot: hex('#e0c48e'), bareIron: hex('#c88a55'), bareLaterite: hex('#a5573a'),
  /** Bare ground where it rains: earth, not sand (fields between crops, building sites, river banks). */
  bareSoil: hex('#a89a82'),
  /** Trees: boreal, temperate broadleaf, rainforest, and dry shrub; and temperate woods in autumn. */
  treesBoreal: hex('#3e6440'), treesTemperate: hex('#4f8a3c'), treesRainforest: hex('#3c7a34'), shrubDry: hex('#9a9460'), treesAutumn: hex('#b0813a'),
  snow: hex('#f2f5f7'),
};

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/**
 * The palette's sums, here and as GLSL (GROUND_PALETTE_GLSL below): they must agree, and tests/climate.test.ts checks a few.
 * Grass: wet grass by warmth, dry grass by warmth, and dryness between them.
 */
export function grassColour(c: Climate): Rgb {
  const P = PALETTE, t = c.warmth;
  const wet = t < 0.35 ? mix(P.mossTundra, P.grassTemperate, smooth(0.08, 0.35, t)) : mix(P.grassTemperate, P.grassTropical, smooth(0.75, 1, t));
  const dry = mix(P.grassSteppe, P.grassSavanna, smooth(0.45, 1, t));
  return mix(wet, dry, smooth(DRY_FROM, DRY_TO, c.dryness));
}
export function bareColour(c: Climate, flavour: number): Rgb {
  const P = PALETTE, sand = mix(mix(P.bareCold, P.bareHot, smooth(0.4, 0.85, c.warmth)), P.bareSoil, 1 - smooth(0.3, 0.8, c.dryness));
  return mix(mix(sand, P.bareIron, clamp01(flavour * 2)), P.bareLaterite, clamp01(flavour * 2 - 1));
}
export function treeColour(c: Climate, autumn: number): Rgb {
  const P = PALETTE, t = c.warmth;
  const wood = t < 0.55 ? mix(P.treesBoreal, P.treesTemperate, smooth(0.25, 0.5, t)) : mix(P.treesTemperate, P.treesRainforest, smooth(0.7, 1, t));
  return mix(mix(wood, P.shrubDry, smooth(0.45, 0.9, c.dryness)), P.treesAutumn, autumn * 0.35);
}

/** GLSL twins of the three above (`vec3 groundGrass(vec2 dw)` etc., dw = (dryness, warmth)), with the palette inlined. */
const v = (c: Rgb) => `vec3(${c.map((x) => x.toFixed(4)).join(', ')})`;
export const GROUND_PALETTE_GLSL = (() => {
  const P = PALETTE;
  return /* glsl */ `
  vec3 groundGrass(vec2 dw) {
    float t = dw.y;
    vec3 wet = t < 0.35 ? mix(${v(P.mossTundra)}, ${v(P.grassTemperate)}, smoothstep(0.08, 0.35, t)) : mix(${v(P.grassTemperate)}, ${v(P.grassTropical)}, smoothstep(0.75, 1.0, t));
    vec3 dry = mix(${v(P.grassSteppe)}, ${v(P.grassSavanna)}, smoothstep(0.45, 1.0, t));
    return mix(wet, dry, smoothstep(${DRY_FROM.toFixed(2)}, ${DRY_TO.toFixed(2)}, dw.x));
  }
  vec3 groundBare(vec2 dw, float flavour) {
    vec3 sand = mix(mix(${v(P.bareCold)}, ${v(P.bareHot)}, smoothstep(0.4, 0.85, dw.y)), ${v(P.bareSoil)}, 1.0 - smoothstep(0.3, 0.8, dw.x));
    return mix(mix(sand, ${v(P.bareIron)}, clamp(flavour * 2.0, 0.0, 1.0)), ${v(P.bareLaterite)}, clamp(flavour * 2.0 - 1.0, 0.0, 1.0));
  }
  vec3 groundTrees(vec2 dw, float autumn) {
    float t = dw.y;
    vec3 wood = t < 0.55 ? mix(${v(P.treesBoreal)}, ${v(P.treesTemperate)}, smoothstep(0.25, 0.5, t)) : mix(${v(P.treesTemperate)}, ${v(P.treesRainforest)}, smoothstep(0.7, 1.0, t));
    return mix(mix(wood, ${v(P.shrubDry)}, smoothstep(0.45, 0.9, dw.x)), ${v(P.treesAutumn)}, autumn * 0.35);
  }
  const vec3 GROUND_SNOW = ${v(P.snow)};`;
})();
