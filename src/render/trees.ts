import { highwayUturns, uturnCurve } from '../net/uturns';
import * as THREE from 'three';
import { MAP_HALF, onMapResize } from '../config';
import { bez } from '../net/geometry';
import type { RoadNetwork } from '../net/network';
import { lotCorners, type Building, isCityBlock } from '../world/buildings';
import { MeshBuilder } from './meshBuilder';
import { blob, cone, fronds, trunk, type Emit } from './foliage';
import { shadowOf } from './shadows';
import { toonMaterial } from './toon';
import { WATER_TINT } from './water';
import { isUrbanCell } from './urban';
import { isBeach, waterDepth } from '../world/water';
import { FOLIAGE_CELL, foliageStamps, foliageVersion, type FoliageKind, type FoliageStamp } from '../world/foliage';
import { BRUSH_STRENGTHS, strengthOf } from '../world/brush';
import { hillHeight } from '../world/hills';
import { TUNNEL_RAMP } from '../net/bridges';
import { treeColour, type Climate } from '../world/climate';
import { regionById, TYPICAL_CLIMATE, worldRegion, type RegionKey } from '../world/regions';

/**
 * Scenery on land that isn't road or lot. As in real Sun Belt suburbs, the
 * woods survive along meandering creek greenbelts (the land too wet to build
 * on) while the rest is open grass with scattered trees and the odd copse.
 * Positions come from a hashed, jittered grid, so trees stay put when the city
 * changes.
 *
 * The map is far too big to plant in one go, so it is cut into 500 m tiles.
 * A tile's trees and creeks are worked out the first time the camera comes
 * near it (a few a frame), and only tiles on screen are drawn. Each tile has
 * fuller trees for close views and a one-shape version for far ones; from very
 * far away, where a tree is smaller than a pixel, nothing is drawn at all.
 */
let CELL = FOLIAGE_CELL; // metres between tree candidates
/** Where the map's south-west corner is on a lattice that doesn't move, in cells and in metres: on the plane the same place keeps the same trees. */
let originI = 0, originJ = 0, originX = 0, originY = 0;
/** On the plane the trees' grid is one the window moves by whole steps of (world/plane.ts), and it stands on the Earth. */
export function plantOnPlane(cell: number, x: number, y: number): void {
  CELL = cell;
  N = Math.ceil((MAP_HALF * 2) / CELL);
  originX = x; originY = y;
  originI = Math.round(x / cell); originJ = Math.round(y / cell);
}
let N = Math.ceil((MAP_HALF * 2) / CELL);

/**
 * What the ground is made of at a point of the map (render/ground.ts gives it: shares of bare ground, grass, trees and ice), for the wild
 * trees to stand in the real woods; null where it isn't known, and the old creeks and copses stay as they were.
 */
let woodsAt: ((x: number, y: number) => [number, number, number, number, number] | null) | null = null;
export function setWoodsAt(f: typeof woodsAt): void { woodsAt = f; }
/** The climate at a point of the map, where the Earth's is known (render/ground.ts), for the crowns' colour; else the region's typical one. */
let climateAt: ((x: number, y: number) => Climate | null) | null = null;
export function setClimateAt(f: typeof climateAt): void { climateAt = f; }
/**
 * The chance of a tree in a 7 m cell of full woods; and the most trees a 500 m tile holds, so woods never cost more than the busiest tile did
 * before (1,159), and on a phone a good deal less.
 */
const WOODS_MOST = 0.3, TREES_MOST = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 700 : 1200;
/** Keep `most` of a tile's trees, spread evenly through them (they are in rows, so every k-th keeps the woods' shape). */
function thin(most: number, cell: number[], kind: number[], mat: number[], col: number[]): void {
  const n = cell.length, keep = (k: number) => Math.floor((k * n) / most);
  for (let k = 0; k < most; k++) {
    const from = keep(k);
    cell[k] = cell[from]; kind[k] = kind[from];
    for (let e = 0; e < 16; e++) mat[k * 16 + e] = mat[from * 16 + e];
    for (let e = 0; e < 3; e++) col[k * 3 + e] = col[from * 3 + e];
  }
  cell.length = kind.length = most; mat.length = most * 16; col.length = most * 3;
}

const hash = (x0: number, y0: number, k = 0) => {
  const x = x0 + originI, y = y0 + originJ;
  let h = Math.imul(x * 374761393 + y * 668265263 + k * 2246822519, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

function valueNoise(x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const s = (t: number) => t * t * (3 - 2 * t);
  const a = hash(xi - originI, yi - originJ, 9), b = hash(xi + 1 - originI, yi - originJ, 9), c = hash(xi - originI, yi + 1 - originJ, 9), d = hash(xi + 1 - originI, yi + 1 - originJ, 9);
  return a + (b - a) * s(xf) + (c - a) * s(yf) + (a - b - c + d) * s(xf) * s(yf);
}

/** Distance in metres to the nearest creek: contour lines of a smooth noise field, wiggled. */
function creekField(x0: number, y0: number): number {
  const x = x0 + originX, y = y0 + originY;
  const f = (px: number, py: number) => valueNoise(px / 900, py / 900) + 0.1 * valueNoise(px / 140 + 17, py / 140 - 9);
  const v = f(x, y), gx = (f(x + 4, y) - v) / 4, gy = (f(x, y + 4) - v) / 4;
  const g = Math.max(1e-5, Math.hypot(gx, gy));
  return Math.min(Math.abs(v - 0.45), Math.abs(v - 0.62)) / g;
}

const WCELL = 3.5; // creek water grid
let WN = Math.ceil((MAP_HALF * 2) / WCELL);
const WATER = '#3d9fd6';

const TILE = 500; // metres: near-view trees are grouped (and culled) by tile
let TN = Math.ceil((MAP_HALF * 2) / TILE);
onMapResize(() => { N = Math.ceil((MAP_HALF * 2) / CELL); WN = Math.ceil((MAP_HALF * 2) / WCELL); TN = Math.ceil((MAP_HALF * 2) / TILE); });

/**
 * A yes or no for each 7 m cell of the map, kept in 64 x 64 blocks made only where something is marked:
 * what is built on is a small part of a big map (a dense grid over the 40 km map would be 33 MB, and
 * clearing it on every edit would cost more than the edit).
 */
class Mask {
  private blocks = new Map<number, Uint8Array>();
  clear(): void { this.blocks.clear(); }
  set(i: number, j: number): void {
    const k = (j >> 6) * 4096 + (i >> 6);
    let b = this.blocks.get(k);
    if (!b) this.blocks.set(k, (b = new Uint8Array(4096)));
    b[((j & 63) << 6) | (i & 63)] = 1;
  }
  get(i: number, j: number): boolean {
    const b = this.blocks.get((j >> 6) * 4096 + (i >> 6));
    return !!b && b[((j & 63) << 6) | (i & 63)] === 1;
  }
  /** By the cell's index on the map-wide grid (j * N + i). */
  at(c: number): boolean { return this.get(c % N, Math.floor(c / N)); }
}
/**
 * The same, counting: how many roads cover each cell, so that one road can be taken off again without marking all the
 * others afresh (on New York, marking every road anew came to 70 ms of every road built).
 */
class CountMask {
  private blocks = new Map<number, Uint16Array>();
  clear(): void { this.blocks.clear(); }
  add(i: number, j: number, d: number): void {
    const k = (j >> 6) * 4096 + (i >> 6);
    let b = this.blocks.get(k);
    if (!b) this.blocks.set(k, (b = new Uint16Array(4096)));
    b[((j & 63) << 6) | (i & 63)] += d;
  }
  at(c: number): boolean {
    const i = c % N, j = Math.floor(c / N), b = this.blocks.get((j >> 6) * 4096 + (i >> 6));
    return !!b && b[((j & 63) << 6) | (i & 63)] > 0;
  }
}
const KINDS = 8; // 0 = spreading broadleaf, 1 = conifer, 2 = tall broadleaf, 3 = birch, 4 = cypress, 5 = umbrella pine, 6 = olive, 7 = palm

const BARK = new THREE.Color('#7d5c3e'), BIRCH_BARK = new THREE.Color('#e6e2d8'), PINE_BARK = new THREE.Color('#8a5a3c'), OLIVE_BARK = new THREE.Color('#7a6a55'), PALM_BARK = new THREE.Color('#8a7356');

/**
 * Flat-shaded geometry from triangles. Leaf colours are brightnesses that multiply
 * the tree's own (instance) colour; the trunk keeps its bark colour (see the toon shader).
 */
function treeGeometry(build: (leaf: Emit, bark: Emit) => void, bark = BARK): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [];
  const put = (own: boolean): Emit => (a, b, c, shade) => {
    for (const q of [a, b, c]) {
      pos.push(q[0], q[1], q[2]);
      if (own) col.push(2 + bark.r * shade, 2 + bark.g * shade, 2 + bark.b * shade); else col.push(shade, shade, shade);
    }
  };
  build(put(false), put(true));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals(); // non-indexed: per-face normals, i.e. flat shading
  return g;
}

/** The trees seen up close: a few leafy blobs or tiers each, 30 to 70 triangles. */
function fullTrees(): THREE.BufferGeometry[] {
  return [
    treeGeometry((leaf, bark) => {
      trunk(0, 0, 0.45, 0.3, 2.8, 5, bark);
      blob(0, 4.7, 0, 2.7, 0.86, 11, leaf);
      blob(1.5, 4.2, 0.7, 1.8, 0.9, 12, leaf);
      blob(-0.9, 6.0, -0.6, 1.75, 0.9, 13, leaf);
    }),
    treeGeometry((leaf, bark) => {
      trunk(0, 0, 0.36, 0.28, 1.6, 5, bark);
      const tier: Emit = (a, b, c) => leaf(a, b, c, 0.8 + 0.04 * a[1]); // lower tiers sit in the shade of the ones above
      cone(0, 0, 2.5, 1.2, 4.3, 7, 0.2, tier);
      cone(0, 0, 1.95, 3.1, 6.0, 7, 0.65, tier);
      cone(0, 0, 1.35, 4.9, 7.9, 7, 0.1, tier);
    }),
    treeGeometry((leaf, bark) => {
      trunk(0, 0, 0.4, 0.28, 2.6, 5, bark);
      blob(0, 4.3, 0, 2.3, 1.1, 21, leaf);
      blob(0.35, 6.5, 0.25, 1.7, 1.15, 22, leaf);
      blob(-1.1, 3.6, 0.8, 1.4, 0.9, 23, leaf);
    }),
    // Birch: a slender white trunk, a light open crown in two loose clumps.
    treeGeometry((leaf, bark) => {
      trunk(0, 0, 0.26, 0.16, 4.2, 5, bark);
      blob(0, 5.6, 0, 1.6, 1.45, 51, leaf);
      blob(0.5, 4.2, 0.3, 1.2, 1.2, 52, leaf);
    }, BIRCH_BARK),
    // Cypress: a tall dark column.
    treeGeometry((leaf, bark) => {
      trunk(0, 0, 0.25, 0.2, 1, 4, bark);
      blob(0, 5.2, 0, 1.15, 4.3, 61, leaf);
    }),
    // Umbrella pine: a bare reddish trunk and a flat spreading crown.
    treeGeometry((leaf, bark) => {
      trunk(0, 0, 0.36, 0.26, 5.8, 5, bark);
      blob(0, 6.6, 0, 3.4, 0.38, 71, leaf);
      blob(1.3, 6.3, 0.6, 2.1, 0.4, 72, leaf);
    }, PINE_BARK),
    // Olive: a short twisted grey trunk and a low silvery crown.
    treeGeometry((leaf, bark) => {
      trunk(0, 0, 0.42, 0.3, 1.5, 5, bark);
      blob(0, 2.7, 0, 1.9, 0.7, 81, leaf);
      blob(-0.8, 2.4, 0.6, 1.2, 0.75, 82, leaf);
    }, OLIVE_BARK),
    // Palm: a tall bare trunk and a head of fronds.
    treeGeometry((leaf, bark) => {
      trunk(0, 0, 0.3, 0.22, 7.2, 4, bark);
      fronds(0, 7.3, 0, 3.6, 7, 91, leaf);
    }, PALM_BARK),
  ];
}

/** Planted bushes and flower beds (the brush): a low shrub, and a clump of blooms on a green tuft. */
function smallPlants(): THREE.BufferGeometry[] {
  return [
    treeGeometry((leaf) => {
      blob(0, 0.75, 0, 1.15, 0.75, 31, leaf);
      blob(0.75, 0.6, 0.35, 0.8, 0.8, 32, leaf);
      blob(-0.6, 0.55, -0.4, 0.75, 0.8, 33, leaf);
    }),
    treeGeometry((bloom, stems) => {
      blob(0, 0.28, 0, 0.75, 0.45, 41, stems);
      for (const [x, z, k] of [[0.35, 0.1, 42], [-0.3, 0.3, 43], [0.05, -0.4, 44], [-0.25, -0.15, 45], [0.45, -0.35, 46]]) blob(x, 0.5, z, 0.22, 0.8, k, bloom);
    }, new THREE.Color('#4c8a35')),
  ];
}

/** A bush or a flower bed on Low graphics, up close: one shape, eight triangles (the instance's colour tells them apart). */
function lowPlant(): THREE.BufferGeometry {
  return treeGeometry((leaf) => {
    const g = new THREE.OctahedronGeometry(1.2, 0).scale(1, 0.6, 1).translate(0, 0.5, 0).attributes.position;
    for (let i = 0; i < g.count; i += 3) leaf([g.getX(i), g.getY(i), g.getZ(i)], [g.getX(i + 1), g.getY(i + 1), g.getZ(i + 1)], [g.getX(i + 2), g.getY(i + 2), g.getZ(i + 2)], 1);
  });
}

/** Any tree from far away: one shape, about a dozen triangles. */
function simpleTree(): THREE.BufferGeometry {
  return treeGeometry((leaf, bark) => {
    trunk(0, 0, 0.42, 0.3, 2.4, 3, bark);
    const g = new THREE.OctahedronGeometry(1, 0).scale(2.7, 3.1, 2.7).translate(0, 5, 0).attributes.position; // (a polyhedron is already one triangle per three vertices)
    for (let i = 0; i < g.count; i += 3) {
      const v = [0, 1, 2].map((k) => [g.getX(i + k), g.getY(i + k), g.getZ(i + k)]);
      leaf(v[0], v[1], v[2], 0.95 + 0.1 * Math.sign((v[0][1] + v[1][1] + v[2][1]) / 3 - 5));
    }
  });
}

const GREENS = ['#3a8a35', '#4a9a3b', '#2c7a40', '#5ea544', '#286b3a', '#6fae49'].map((c) => new THREE.Color(c));
const AUTUMN = ['#e8a23a', '#d9623a'].map((c) => new THREE.Color(c));
/** Cherry blossom: Japan's and Korea's broadleaves, now and then. */
const CHERRY = ['#f2b8c6', '#e9a3b6'].map((c) => new THREE.Color(c));
/** The crowns that are not today's greens: birch light, cypress dark, olive silver-grey, umbrella pine a deep blue-green. */
const SPECIES_GREENS: Partial<Record<number, THREE.Color[]>> = {
  3: ['#7fb04a', '#8dbb52', '#9fc35c'].map((c) => new THREE.Color(c)),
  4: ['#2c5a32', '#335f36', '#28502e'].map((c) => new THREE.Color(c)),
  5: ['#3e6b3a', '#47743f', '#3a6236'].map((c) => new THREE.Color(c)),
  6: ['#8a9a6a', '#97a678', '#7f8f63'].map((c) => new THREE.Color(c)),
  7: ['#4f8a3a', '#5a9440', '#467f34'].map((c) => new THREE.Color(c)),
};
/**
 * The wild trees' species by region (world/regions.ts): a Nordic forest of spruce and pine with birch; the Mediterranean's umbrella
 * pines, cypresses and olive groves among a few broadleaves. Elsewhere, today's mix. `n` is the stand noise there, `h` a hash.
 */
export function speciesOf(region: RegionKey | undefined, n: number, h: number): number {
  if (region === 'nordic') return n > 0.45 ? 1 : h < 0.65 ? 3 : 0;
  if (region === 'mediterranean') return h < 0.3 ? 5 : h < 0.55 ? 4 : h < 0.85 ? 6 : 0;
  if (region === 'centralEurope') return n > 0.6 ? 1 : h < 0.45 ? 2 : h < 0.55 ? 3 : 0; // (mixed broadleaf, spruce stands, birches on the sandy north)
  if (region === 'westernEurope') return n > 0.72 ? 1 : h < 0.3 ? 2 : 0; // (oak and beech, planes and poplars, pine stands)
  if (region === 'britishIsles') return n > 0.75 ? 1 : h < 0.2 ? 2 : 0; // (oak and ash; a few plantations of conifers)
  if (region === 'japanKorea') return n > 0.5 ? 1 : h < 0.15 ? 5 : 0; // (cedar and cypress forest, pines, broadleaf: see CHERRY)
  if (region === 'usNortheast') return n > 0.65 ? 1 : h < 0.12 ? 3 : 0; // (maples and oaks, white pine stands, birches up north)
  if (region === 'sunBelt') return n > 0.6 ? 1 : h < 0.2 ? 7 : 0; // (live oaks, southern pines, palms)
  if (region === 'latinAmerica') return n > 0.65 ? 2 : h < 0.3 ? 7 : 0; // (tropical broadleaf, palms)
  if (region === 'southAsia') return n > 0.7 ? 2 : h < 0.25 ? 7 : 0; // (banyan and neem, palms in the south)
  if (region === 'china') return n > 0.55 ? 1 : h < 0.35 ? 2 : 0; // (pines on the hills, poplars and planes)
  if (region === 'southeastAsia') return h < 0.35 ? 7 : n > 0.6 ? 2 : 0; // (palms, rainforest)
  if (region === 'oceania') return h < 0.12 ? 7 : n > 0.7 ? 1 : h < 0.7 ? 2 : 0; // (gums, pine plantations, palms in the north)
  if (region === 'subSaharan') return h < 0.3 ? 5 : h < 0.4 ? 7 : n > 0.7 ? 2 : 0; // (flat-topped acacias, palms, broadleaf)
  if (region === 'easternEurope') return n > 0.5 ? 1 : h < 0.4 ? 3 : 0; // (spruce and pine, birch, broadleaf)
  if (region === 'mena') return h < 0.35 ? 7 : h < 0.6 ? 6 : h < 0.75 ? 4 : 0; // (date palms, olives, cypresses)
  return n > 0.55 ? 1 : h < 0.35 ? 2 : 0;
}
/** How a climate's woods differ from today's green (temperate), channel by channel: what the crowns are tinted by. */
const TEMPERATE = treeColour({ dryness: 0.1, warmth: 0.55 }, 0);
export function tintOf(c: Climate | null): THREE.Color | null {
  if (!c) return null;
  const t = treeColour(c, 0);
  return new THREE.Color(Math.pow(t[0] / TEMPERATE[0], 2.2), Math.pow(t[1] / TEMPERATE[1], 2.2), Math.pow(t[2] / TEMPERATE[2], 2.2)); // (sRGB ratios to linear ones)
}
const SHRUBS = ['#3f7d2c', '#4a8a32', '#356b27', '#5b9a3a'].map((c) => new THREE.Color(c));
const BLOOMS = ['#f2c94c', '#e86a8f', '#b07ad9', '#f4f2ec', '#f08a4b', '#e94f4f'].map((c) => new THREE.Color(c));
/** Planted foliage: how many spots a 7 m cell has for each kind, and the chance each takes a plant. */
const PLANTED: Record<FoliageKind, { p: number; per: number }> = { woods: { p: 0.8, per: 1 }, pines: { p: 0.85, per: 1 }, bushes: { p: 0.75, per: 3 }, flowers: { p: 0.9, per: 4 } };
const PLANT_KINDS = Object.keys(PLANTED) as FoliageKind[];
/** What a cell holds, as one number: the kind, and which step of brush.ts it was planted at. */
const cellCode = (s: FoliageStamp) => PLANT_KINDS.indexOf(s.kind as FoliageKind) * BRUSH_STRENGTHS.length + BRUSH_STRENGTHS.findIndex((b) => b.k === strengthOf(s.d));
/** How long replanting the tiles under a brush waits after the last time, in ms: a stroke's dabs come in runs, and each tile takes a moment. */
const REPLANT_GAP = 120;
/** How many tiles are replanted in one frame. */
const REPLANT_TILES = 2;

/** What the player planted in one 500 m square: one mesh per shape, and its shadow. */
interface PlantedTile {
  /** Hash of the plants standing when the meshes were last built. */
  sig: number;
  near: THREE.InstancedMesh[]; nearShadows: THREE.Mesh[];
  far: THREE.InstancedMesh | null; farShadow: THREE.Mesh | null;
  /** The bushes and flowers on Low graphics, up close (near isn't drawn there). */
  low: THREE.InstancedMesh | null;
}

/** One 500 m square of scenery. */
interface Tile {
  /** Every potential tree here (fixed for the whole game): map cell index, kind, 16-float matrix, colour. */
  cell: Int32Array; kind: Uint8Array; mat: Float32Array; col: Float32Array;
  /** Creek cells, as indices on the map-wide creek grid. */
  creek: Int32Array;
  /** Hash of the trees and creek cells standing when the meshes were last built. */
  sig: number;
  near: THREE.InstancedMesh[]; nearShadows: THREE.Mesh[];
  far: THREE.InstancedMesh | null; farShadow: THREE.Mesh | null;
  water: THREE.Mesh | null;
}

/** Metres per screen pixel beyond which trees are too small to draw (and beyond which their shadows are). */
const HIDE = 3.6, HIDE_SHADOWS = 1.8, NEAR = 0.9;
/** Milliseconds a frame for planting the tiles coming into view (see `frame`): one tile at least. */
const TREE_FRAME_MS = 6;

export class Trees {
  readonly group = new THREE.Group();
  /** Ground-shadow twins of the tree meshes. */
  readonly shadows = new THREE.Group();
  private full = fullTrees();
  private small = smallPlants();
  private simple = simpleTree();
  private lowSmall = lowPlant();
  /**
   * What the player planted (see world/foliage.ts), by tile: so that only what is on screen is drawn (Manhattan's parks
   * are forty thousand trees), and a brush only replants the tiles under it.
   */
  private planted = new Map<number, PlantedTile>();
  /** The brush stamps, cell by cell and by tile: what the last one over each 7 m cell planted (see cellCode). */
  private plantedCells = new Map<number, Map<number, number>>();
  /** The stamps worked in so far, and how many: new ones can be added to what is there, unless one has gone. */
  private seen = new WeakSet<object>();
  private seenCount = 0;
  /** Tiles under a brush, waiting to be replanted (frame), and when that last happened. */
  private dirty = new Set<number>();
  private replantedAt = 0;
  /** Where a road, lot or paving is (planted foliage keeps off it; the wild trees keep off bare ground as well). Roads and lots are marked apart, each when it changes. */
  private roadMask = new CountMask();
  /** The discs each road (and the highways' turnarounds, together) marked in roadMask, by a key that changes with its shape. */
  private roadDiscs = new Map<string, number[]>();
  private lotMask = new Mask();
  private builtAt(c: number): boolean { return this.roadMask.at(c) || this.lotMask.at(c); }
  private keys = { roads: '', lots: '', cleared: '' };
  private net: RoadNetwork | null = null;
  /** Ground dug, filled, raised, planted or cleared by the player (the wild trees keep off it). */
  private cleared = new Mask();
  private mat = toonMaterial({ snow: true });
  private waterMat = toonMaterial({ tint: WATER_TINT });
  private far = new THREE.Group();
  private farShadows = new THREE.Group();
  private near = new THREE.Group();
  private nearShadows = new THREE.Group();
  private creeks = new THREE.Group();
  private lowSmallGroup = new THREE.Group();
  private tiles: (Tile | undefined)[] = new Array(TN * TN);
  private key = '';
  private urban: Set<number> | undefined;
  /** May a wild tree stand in this cell (nothing built, nothing dug or planted)? */
  private free(c: number): boolean { return !this.builtAt(c) && !this.cleared.at(c); }

  private dropTile(t: Tile): void {
    for (const m of t.near) { this.near.remove(m); m.dispose(); }
    for (const m of t.nearShadows) this.nearShadows.remove(m);
    if (t.far) { this.far.remove(t.far); t.far.dispose(); }
    if (t.farShadow) this.farShadows.remove(t.farShadow);
    if (t.water) { this.creeks.remove(t.water); t.water.geometry.dispose(); }
  }
  private regrowing = new Set<number>();
  /** What the land is made of has come in (setWoodsAt): every tile planted so far is planted again, a few a frame. */
  regrow(): void { this.tiles.forEach((t, k) => { if (t) this.regrowing.add(k); }); }

  /** Start again (another map): every tile is planted afresh as it comes into view. */
  reset(): void {
    for (const t of this.tiles) if (t) this.dropTile(t);
    this.regrowing.clear();
    this.tiles = new Array(TN * TN);
    this.roadMask.clear(); this.roadDiscs.clear(); this.lotMask.clear(); this.cleared.clear();
    this.key = '';
    this.keys = { roads: '', lots: '', cleared: '' };
    this.net = null;
    for (const tile of this.planted.keys()) this.dropPlanted(tile);
    this.plantedCells.clear(); this.dirty.clear();
    this.seen = new WeakSet(); this.seenCount = 0;
  }

  constructor() {
    this.group.add(this.far, this.near, this.creeks, this.lowSmallGroup);
    this.shadows.add(this.farShadows, this.nearShadows);
  }

  /** Work out a tile's potential trees and creek cells. */
  private generate(tx: number, ty: number): Tile {
    const cell: number[] = [], kind: number[] = [], mat: number[] = [], col: number[] = [];
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), sc = new THREE.Vector3(), pos = new THREE.Vector3();
    const x0 = -MAP_HALF + tx * TILE, y0 = -MAP_HALF + ty * TILE, x1 = x0 + TILE, y1 = y0 + TILE;
    const regionKey = regionById(worldRegion().id)?.key, typical = regionKey && regionKey !== 'northAmerica' ? TYPICAL_CLIMATE[regionKey] ?? null : null;
    const i0 = Math.max(0, Math.floor((x0 + MAP_HALF) / CELL) - 1), i1 = Math.min(N - 1, Math.ceil((x1 + MAP_HALF) / CELL));
    const j0 = Math.max(0, Math.floor((y0 + MAP_HALF) / CELL) - 1), j1 = Math.min(N - 1, Math.ceil((y1 + MAP_HALF) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = -MAP_HALF + (i + 0.15 + 0.7 * hash(i, j, 1)) * CELL, y = -MAP_HALF + (j + 0.15 + 0.7 * hash(i, j, 2)) * CELL;
      if (x < x0 || x >= x1 || y < y0 || y >= y1) continue; // belongs to a neighbouring tile
      const wd = waterDepth(x, y);
      if (wd > -5) continue; // shore and water
      const creek = creekField(x, y), belt = 26 + 22 * valueNoise(x / 120 - 40, y / 120);
      const copse = valueNoise(x / 160, y / 160);
      // Riverbanks and lakeshores are wooded too (except the sea, which gets a beach).
      const bank = wd > -40 && !isBeach(x, y) ? 0.5 : 0;
      let p = creek < 5 ? 0 : Math.max(bank, creek < belt ? 0.6 : creek < belt + 14 ? 0.2 : copse > 0.78 ? 0.45 : 0.025);
      // Where the land is known (render/ground.ts), woods where it has trees and few on open land; next to none on bare ground and ice.
      const land = woodsAt?.(x, y);
      // (in a dry climate what WorldCover calls trees is mostly scrub: a few trees, not woods)
      const wooded = land ? land[2] * (1 - Math.max(0, Math.min(1, (land[4] - 0.55) / 0.35))) : 0;
      if (land) p = creek < 5 ? 0 : (land[0] + land[3] > 0.6 ? p * 0.08 : Math.min(WOODS_MOST, p * (0.25 + 0.75 * land[1]) + wooded * WOODS_MOST));
      if (hash(i, j, 3) > p) continue;
      // Conifer stands and broadleaf woods (a third of the broadleaves the tall kind), or the region's own species.
      const k = speciesOf(regionKey, valueNoise(x / 400 + 50, y / 400), hash(i, j, 8));
      const s = 0.75 + hash(i, j, 4) * 0.6;
      q.setFromAxisAngle(up, hash(i, j, 5) * Math.PI * 2);
      m.compose(pos.set(x, 0, -y), q, sc.set(s, s * (0.9 + hash(i, j, 6) * 0.3), s));
      const h = hash(i, j, 7);
      const own = SPECIES_GREENS[k], c = own ? own[Math.floor(h * own.length)] : regionKey === 'japanKorea' && k === 0 && h > 0.86 ? CHERRY[h > 0.93 ? 0 : 1] : k !== 1 && h < 0.06 ? AUTUMN[h < 0.03 ? 0 : 1] : GREENS[Math.floor(h * GREENS.length)];
      // (crowns take the climate's colour: darker in the boreal north, olive-drab where it is dry)
      const tint = climateAt ? tintOf(climateAt(x, y) ?? typical) : tintOf(typical);
      // (a species of its own colour, paler than the greens the tint is made for, only a little: an olive or a palm in a desert isn't pink)
      const by = (v: number | undefined) => (v === undefined ? 1 : own ? Math.max(0.7, Math.min(1.2, v)) : v);
      cell.push(j * N + i); kind.push(k); mat.push(...m.elements); col.push(c.r * by(tint?.r), c.g * by(tint?.g), c.b * by(tint?.b));
    }
    // (no tile more than the most: the busiest tile there was before the land had its own woods)
    if (cell.length > TREES_MOST) thin(TREES_MOST, cell, kind, mat, col);
    const creek: number[] = [];
    const a0 = Math.floor((x0 + MAP_HALF) / WCELL), a1 = Math.min(WN, Math.floor((x1 + MAP_HALF) / WCELL)), b0 = Math.floor((y0 + MAP_HALF) / WCELL), b1 = Math.min(WN, Math.floor((y1 + MAP_HALF) / WCELL));
    for (let j = b0; j < b1; j++) for (let i = a0; i < a1; i++) {
      const x = -MAP_HALF + (i + 0.5) * WCELL, y = -MAP_HALF + (j + 0.5) * WCELL;
      if (creekField(x, y) < 2.6 + 1.2 * valueNoise(x / 90, y / 90) && waterDepth(x, y) < -2) creek.push(j * WN + i);
    }
    return { cell: Int32Array.from(cell), kind: Uint8Array.from(kind), mat: Float32Array.from(mat), col: Float32Array.from(col), creek: Int32Array.from(creek), sig: NaN, near: [], nearShadows: [], far: null, farShadow: null, water: null };
  }

  /** An instanced mesh of some of a tile's trees, and its shadow twin (both skipped when the tile is off screen). */
  private instanced(geo: THREE.BufferGeometry, t: Tile, trees: number[]): [THREE.InstancedMesh, THREE.Mesh] {
    const m = new THREE.InstancedMesh(geo, this.mat, trees.length);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(trees.length * 3), 3);
    trees.forEach((c, i) => {
      (m.instanceMatrix.array as Float32Array).set(t.mat.subarray(c * 16, c * 16 + 16), i * 16);
      (m.instanceColor!.array as Float32Array).set(t.col.subarray(c * 3, c * 3 + 3), i * 3);
    });
    m.computeBoundingSphere();
    const s = shadowOf(m) as THREE.InstancedMesh;
    s.boundingSphere = m.boundingSphere!.clone();
    s.boundingSphere.radius += 25; // shadows reach a little further than the trees
    s.frustumCulled = true;
    m.matrixAutoUpdate = m.matrixWorldAutoUpdate = s.matrixAutoUpdate = s.matrixWorldAutoUpdate = false; // (trees stay put)
    return [m, s];
  }

  /** Rebuild a tile's meshes if the trees or creek cells left standing there have changed. */
  private refresh(t: Tile): boolean {
    const urban = this.urban;
    const standing: number[] = [];
    let sig = 17;
    for (let k = 0; k < t.cell.length; k++) {
      const c = t.cell[k];
      if (!this.free(c)) continue;
      // Paved downtown cells count as occupied too.
      if (urban && isUrbanCell(urban, -MAP_HALF + ((c % N) + 0.5) * CELL, -MAP_HALF + (Math.floor(c / N) + 0.5) * CELL)) continue;
      standing.push(k);
      sig = (Math.imul(sig, 31) + k) | 0;
    }
    const wet = (c: number) => this.free(Math.floor((Math.floor(c / WN) * WCELL) / CELL) * N + Math.floor(((c % WN) * WCELL) / CELL));
    for (let k = 0; k < t.creek.length; k++) if (wet(t.creek[k])) sig = (Math.imul(sig, 33) + k) | 0;
    if (sig === t.sig) return false;
    t.sig = sig;
    for (const m of t.near) { this.near.remove(m); m.dispose(); }
    for (const s of t.nearShadows) this.nearShadows.remove(s);
    if (t.far) { this.far.remove(t.far); t.far.dispose(); }
    if (t.farShadow) this.farShadows.remove(t.farShadow);
    if (t.water) { this.creeks.remove(t.water); t.water.geometry.dispose(); }
    t.near = []; t.nearShadows = []; t.far = t.farShadow = t.water = null;
    if (standing.length) {
      for (let kind = 0; kind < KINDS; kind++) {
        const some = standing.filter((k) => t.kind[k] === kind);
        if (!some.length) continue;
        const [m, s] = this.instanced(this.full[kind], t, some);
        t.near.push(m); t.nearShadows.push(s);
      }
      [t.far, t.farShadow] = this.instanced(this.simple, t, standing);
      this.near.add(...t.near); this.nearShadows.add(...t.nearShadows);
      this.far.add(t.far); this.farShadows.add(t.farShadow!);
    }
    // Creek water wherever no road or lot covers it (roads cross creeks on culverts), merged into runs.
    const cells = t.creek;
    if (cells.length) {
      const mb = new MeshBuilder(), y = 0.03;
      for (let a = 0; a < cells.length;) {
        if (!wet(cells[a])) { a++; continue; }
        let b = a;
        while (b + 1 < cells.length && cells[b + 1] === cells[b] + 1 && wet(cells[b + 1])) b++;
        const j = Math.floor(cells[a] / WN), xa = -MAP_HALF + (cells[a] % WN) * WCELL, xb = -MAP_HALF + ((cells[b] % WN) + 1) * WCELL;
        const ya = -MAP_HALF + j * WCELL, yb = ya + WCELL;
        mb.quad([xa, y, -ya], [xb, y, -ya], [xb, y, -yb], [xa, y, -yb], WATER, [0, 1, 0]);
        a = b + 1;
      }
      if (mb.n) { t.water = new THREE.Mesh(mb.build(), this.waterMat); this.creeks.add(t.water); }
    }
    return true;
  }

  /** Note where roads, lots and paving are (skipped when nothing changed) and re-plant the tiles they touch. */
  update(net: RoadNetwork, buildings: Map<number, Building>, buildingVersion: number | string, urban?: Set<number>, terrain: readonly { x: number; y: number; r: number }[] = []): void {
    const key = `${net.version}:${buildingVersion}:${buildings.size}:${terrain.length}:${foliageVersion}`;
    if (key === this.key && net === this.net) return;
    this.key = key;
    urban ??= this.urban;
    let into: Mask = this.lotMask;
    const mark = (x: number, y: number, r: number) => {
      const i0 = Math.floor((x - r + MAP_HALF) / CELL), i1 = Math.floor((x + r + MAP_HALF) / CELL);
      const j0 = Math.floor((y - r + MAP_HALF) / CELL), j1 = Math.floor((y + r + MAP_HALF) / CELL);
      for (let j = Math.max(0, j0); j <= Math.min(N - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(N - 1, i1); i++) into.set(i, j);
    };
    const keys = { roads: `${net.version}`, lots: `${buildingVersion}:${buildings.size}`, cleared: `${terrain.length}:${foliageVersion}` };
    const roadsMoved = keys.roads !== this.keys.roads || net !== this.net, lotsMoved = keys.lots !== this.keys.lots, urbanMoved = urban !== this.urban;
    if (roadsMoved) this.markRoads(net);
    this.net = net;
    if (lotsMoved) { this.lotMask.clear(); this.markLots(buildings, mark); }
    into = this.cleared;
    // Most changes here are a brush's dabs: stamps added to the lists. Only the tiles under them change.
    const fresh = keys.cleared !== this.keys.cleared ? this.newStamps(terrain) : { ground: [], plants: [] };
    if (!fresh) {
      this.cleared.clear();
      this.plantedCells.clear();
      this.seen = new WeakSet(); this.seenCount = 0;
    }
    // Dug or filled ground is bare: no woods in a new pond, none yet on new land. Where the player cleared or planted,
    // the wild trees give way (to bare ground, or to what was planted: see plant()).
    const ground = fresh ? fresh.ground : terrain, plants = fresh ? fresh.plants : foliageStamps();
    for (const s of ground) { mark(s.x, s.y, s.r + 6); this.seen.add(s); this.touch(s, s.r + 6); }
    for (const s of plants) { mark(s.x, s.y, s.r); this.seen.add(s); this.rasterize(s); this.touch(s, s.r); }
    this.seenCount = terrain.length + foliageStamps().length;
    this.keys = keys;
    this.urban = urban;
    if (fresh && !roadsMoved && !lotsMoved && !urbanMoved) return; // (frame replants them)
    const force = !fresh || fresh.ground.length + fresh.plants.length > 0;
    this.dirty.clear();
    for (const t of this.tiles) if (t) this.refresh(t);
    for (const tile of new Set([...this.planted.keys(), ...this.plantedCells.keys()])) this.plantTile(tile, force);
  }

  /** The stamps not yet worked in, or null if any that was has gone (a stroke undone, another world): then start again. */
  private newStamps(terrain: readonly { x: number; y: number; r: number }[]): { ground: { x: number; y: number; r: number }[]; plants: FoliageStamp[] } | null {
    const ground: { x: number; y: number; r: number }[] = [], plants: FoliageStamp[] = [];
    let kept = 0;
    for (const s of terrain) if (this.seen.has(s)) kept++; else ground.push(s);
    for (const s of foliageStamps()) if (this.seen.has(s)) kept++; else plants.push(s);
    return kept === this.seenCount ? { ground, plants } : null;
  }

  /** Note the tiles a disc reaches as waiting to be replanted. */
  private touch(s: { x: number; y: number }, r: number): void {
    const pad = r + CELL * 2;
    const tx0 = Math.max(0, Math.floor((s.x - pad + MAP_HALF) / TILE)), tx1 = Math.min(TN - 1, Math.floor((s.x + pad + MAP_HALF) / TILE));
    const ty0 = Math.max(0, Math.floor((s.y - pad + MAP_HALF) / TILE)), ty1 = Math.min(TN - 1, Math.floor((s.y + pad + MAP_HALF) / TILE));
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) this.dirty.add(ty * TN + tx);
  }

  /** Bring roadMask in line with the roads: take off the roads that are gone or have changed, mark the new ones. */
  private markRoads(net: RoadNetwork): void {
    const stamp = (discs: number[], d: number) => {
      for (let q = 0; q < discs.length; q += 3) {
        const x = discs[q], y = discs[q + 1], r = discs[q + 2];
        const i0 = Math.floor((x - r + MAP_HALF) / CELL), i1 = Math.floor((x + r + MAP_HALF) / CELL);
        const j0 = Math.floor((y - r + MAP_HALF) / CELL), j1 = Math.floor((y + r + MAP_HALF) / CELL);
        for (let j = Math.max(0, j0); j <= Math.min(N - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(N - 1, i1); i++) this.roadMask.add(i, j, d);
      }
    };
    const now = new Map<string, () => number[]>();
    for (const s of net.segs.values()) {
      const c = net.cubic(s), r = net.halfWidth(s) + 4;
      now.set(`${s.id}|${c.p0.x},${c.p0.y},${c.p1.x},${c.p1.y},${c.p2.x},${c.p2.y},${c.p3.x},${c.p3.y}|${r}|${s.tunnel ? 1 : 0}`, () => {
        const discs: number[] = [], n = Math.max(2, Math.ceil(Math.hypot(c.p3.x - c.p0.x, c.p3.y - c.p0.y) / 3));
        for (let k = 0; k <= n; k++) {
          if (s.tunnel && k > n * 0.2 && k < n * 0.8 && n * 3 > 2 * TUNNEL_RAMP) continue; // woods grow over the bore
          const p = bez(c, k / n); discs.push(p.x, p.y, r);
        }
        return discs;
      });
    }
    // (and none on the turnarounds at highways' open ends: see net/uturns.ts)
    const uturns: number[] = [];
    for (const u of highwayUturns(net.snapshot())) {
      if (u.arrive.tunnel) continue;
      const c = uturnCurve(u);
      for (let k = 0; k <= 12; k++) { const p = bez(c, k / 12); uturns.push(p.x, p.y, u.arrive.lanes * 2 + 8); }
    }
    now.set(`uturns|${uturns.join()}`, () => uturns);
    for (const [key, discs] of this.roadDiscs) if (!now.has(key)) { stamp(discs, -1); this.roadDiscs.delete(key); }
    for (const [key, make] of now) if (!this.roadDiscs.has(key)) { const discs = make(); stamp(discs, 1); this.roadDiscs.set(key, discs); }
  }

  private markLots(buildings: Map<number, Building>, mark: (x: number, y: number, r: number) => void): void {
    for (const b of buildings.values()) {
      const q = lotCorners(b);
      const xs = q.map((p) => p.x), ys = q.map((p) => p.y);
      // The lot's bounding box (slightly generous; a few yard trees go missing, nothing grows through a roof).
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      // Downtown lots are paved well past their edges (see the plaza in buildingMesh): no woodland there.
      const dense = isCityBlock(b.kind) || b.kind === 'shops' || b.kind === 'storefront' || b.kind === 'walkup';
      const r = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2 + (dense ? 12 : 2);
      mark(cx, cy, r);
    }
  }

  /**
   * Draw what the player planted in one tile. Each 7 m cell takes the kind of the last brush stamp over it (a clearing
   * stamp empties it); its plants stand on jittered spots, kept off roads, lots, paving and water, and up on any hill.
   * Planted thinner, a cell takes fewer of the same spots, so going over it again more thickly only adds to them.
   * Left alone if the same plants stand there, unless `force` (the ground under them may have moved).
   */
  private plantTile(tile: number, force: boolean): void {
    const cells = this.plantedCells.get(tile);
    const spots: number[] = []; // cell, plant in the cell, code, x, y
    let sig = 19;
    if (cells) for (const [c, code] of cells) {
      if (this.builtAt(c)) continue;
      const i = c % N, j = Math.floor(c / N), rule = PLANTED[PLANT_KINDS[Math.floor(code / BRUSH_STRENGTHS.length)]], d = BRUSH_STRENGTHS[code % BRUSH_STRENGTHS.length].k;
      for (let k = 0; k < rule.per; k++) {
        if (hash(i, j, 20 + k) > rule.p * d) continue;
        const x = -MAP_HALF + (i + 0.1 + 0.8 * hash(i, j, 30 + k)) * CELL, y = -MAP_HALF + (j + 0.1 + 0.8 * hash(i, j, 40 + k)) * CELL;
        if (waterDepth(x, y) > -3) continue;
        if (this.urban && isUrbanCell(this.urban, x, y)) continue;
        spots.push(c, k, code, x, y);
        sig = (Math.imul(sig, 31) + c * 5 + k + code * 7) | 0;
      }
    }
    if (!force && this.planted.get(tile)?.sig === sig) return;
    this.dropPlanted(tile);
    if (!spots.length) return;
    const shapes = [...this.full.slice(0, 3), ...this.small]; // 0-2 trees (see fullTrees: the wild trees' own species come after), 3 bush, 4 flowers
    const by: number[][] = shapes.map(() => []), low: number[] = [];
    const n = spots.length / 5, mat = new Float32Array(n * 16), col = new Float32Array(n * 3);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), sc = new THREE.Vector3(), pos = new THREE.Vector3();
    for (let a = 0; a < n; a++) {
      const c = spots[a * 5], k = spots[a * 5 + 1], kind = PLANT_KINDS[Math.floor(spots[a * 5 + 2] / BRUSH_STRENGTHS.length)], x = spots[a * 5 + 3], y = spots[a * 5 + 4];
      const i = c % N, j = Math.floor(c / N), h = hash(i, j, 50 + k), small = kind === 'bushes' || kind === 'flowers';
      const shape = kind === 'pines' ? 1 : kind === 'woods' ? (h < 0.35 ? 2 : 0) : kind === 'bushes' ? 3 : 4;
      const s = small ? 0.8 + hash(i, j, 60 + k) * 0.5 : 0.8 + hash(i, j, 60 + k) * 0.55;
      q.setFromAxisAngle(up, hash(i, j, 70 + k) * Math.PI * 2);
      m.compose(pos.set(x, hillHeight(x, y), -y), q, sc.set(s, s * (0.9 + hash(i, j, 80 + k) * 0.3), s));
      const pal = kind === 'flowers' ? BLOOMS : kind === 'bushes' ? SHRUBS : kind === 'woods' && h > 0.9 ? AUTUMN : GREENS;
      const tint = pal[Math.floor(hash(i, j, 90 + k) * pal.length)];
      mat.set(m.elements, a * 16);
      col[a * 3] = tint.r; col[a * 3 + 1] = tint.g; col[a * 3 + 2] = tint.b;
      by[shape].push(a);
      if (small && k === 0) low.push(a); // (one to a cell: phones draw a good deal fewer of them)
    }
    const all = { mat, col } as Tile;
    const out: PlantedTile = { sig, near: [], nearShadows: [], far: null, farShadow: null, low: null };
    by.forEach((list, k) => {
      if (!list.length) return;
      const [mesh, shadow] = this.instanced(shapes[k], all, list);
      out.near.push(mesh); out.nearShadows.push(shadow);
    });
    // From further off, the trees as one shape (bushes and flowers are too small to see).
    const trees = [...by[0], ...by[1], ...by[2]];
    if (trees.length) [out.far, out.farShadow] = this.instanced(this.simple, all, trees);
    if (low.length) { [out.low] = this.instanced(this.lowSmall, all, low); this.lowSmallGroup.add(out.low); }
    if (out.near.length) { this.near.add(...out.near); this.nearShadows.add(...out.nearShadows); }
    if (out.far) { this.far.add(out.far); this.farShadows.add(out.farShadow!); }
    this.planted.set(tile, out);
  }

  /** Take a tile's planted meshes away. */
  private dropPlanted(tile: number): void {
    const p = this.planted.get(tile);
    if (!p) return;
    for (const x of p.near) { this.near.remove(x); x.dispose(); }
    for (const x of p.nearShadows) this.nearShadows.remove(x);
    if (p.far) { this.far.remove(p.far); p.far.dispose(); }
    if (p.farShadow) this.farShadows.remove(p.farShadow);
    if (p.low) { this.lowSmallGroup.remove(p.low); p.low.dispose(); }
    this.planted.delete(tile);
  }

  /** One brush stamp, into the cells: the last one over a cell decides what it holds. */
  private rasterize(s: FoliageStamp): void {
    const code = s.kind === 'clear' ? -1 : cellCode(s);
    const i0 = Math.max(0, Math.floor((s.x - s.r + MAP_HALF) / CELL)), i1 = Math.min(N - 1, Math.floor((s.x + s.r + MAP_HALF) / CELL));
    const j0 = Math.max(0, Math.floor((s.y - s.r + MAP_HALF) / CELL)), j1 = Math.min(N - 1, Math.floor((s.y + s.r + MAP_HALF) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      if (Math.hypot(-MAP_HALF + (i + 0.5) * CELL - s.x, -MAP_HALF + (j + 0.5) * CELL - s.y) > s.r) continue;
      const tile = Math.min(TN - 1, Math.floor(((j + 0.5) * CELL) / TILE)) * TN + Math.min(TN - 1, Math.floor(((i + 0.5) * CELL) / TILE));
      let cells = this.plantedCells.get(tile);
      if (code < 0) { cells?.delete(j * N + i); continue; }
      if (!cells) this.plantedCells.set(tile, (cells = new Map()));
      cells.set(j * N + i, code);
    }
  }

  /** Replant tiles a brush has been over: a couple a frame, and not every frame of a stroke. */
  private replant(all: boolean, now: number): boolean {
    if (!this.dirty.size || (!all && now - this.replantedAt < REPLANT_GAP)) return false;
    this.replantedAt = now;
    let budget = all ? Infinity : REPLANT_TILES;
    for (const tile of this.dirty) {
      if (budget-- <= 0) break;
      this.dirty.delete(tile);
      const t = this.tiles[tile];
      if (t) this.refresh(t);
      this.plantTile(tile, true);
    }
    return true;
  }

  /**
   * Each frame: show the right level of detail for the zoom, and plant any tile
   * that has come into view (a few per call, or all of them with `all`).
   * Returns true if the picture changed.
   */
  /** Only ever the one-shape trees (Low graphics). */
  cheap = false;

  frame(view: { metresPerPixel: number; groundBounds(): { x0: number; x1: number; y0: number; y1: number } }, all = false): boolean {
    const mpp = view.metresPerPixel;
    const near = mpp < NEAR && !this.cheap, shown = mpp < HIDE, shade = mpp < HIDE_SHADOWS;
    const lowSmall = mpp < NEAR && this.cheap;
    let changed = this.near.visible !== near || this.far.visible !== (shown && !near) || this.farShadows.visible !== (shade && !near) || this.lowSmallGroup.visible !== lowSmall;
    if (this.replant(all, performance.now())) changed = true;
    this.near.visible = this.nearShadows.visible = near;
    this.lowSmallGroup.visible = lowSmall;
    this.far.visible = shown && !near;
    this.farShadows.visible = shade && !near;
    this.creeks.visible = shown;
    if (!shown) return changed;
    const b = view.groundBounds(), pad = 40;
    const tx0 = Math.max(0, Math.floor((b.x0 - pad + MAP_HALF) / TILE)), tx1 = Math.min(TN - 1, Math.floor((b.x1 + pad + MAP_HALF) / TILE));
    const ty0 = Math.max(0, Math.floor((b.y0 - pad + MAP_HALF) / TILE)), ty1 = Math.min(TN - 1, Math.floor((b.y1 + pad + MAP_HALF) / TILE));
    let budget = all ? Infinity : 3;
    // (and no more than a few milliseconds of it: a tile in a place just arrived at works its water out as it goes, 10-20 ms
    // each, and three a frame held up the city's roads and buildings arriving meanwhile)
    const t0 = performance.now(), spent = () => !all && performance.now() - t0 > TREE_FRAME_MS;
    // Tiles to plant again (the land's woods have come): a few a frame, each swapped for its new self, so nothing goes bare meanwhile.
    for (const k of this.regrowing) {
      if (budget <= 0 || spent()) break;
      this.regrowing.delete(k);
      const old = this.tiles[k];
      if (!old) continue;
      this.dropTile(old);
      const t = (this.tiles[k] = this.generate(k % TN, Math.floor(k / TN)));
      this.refresh(t);
      budget--;
      changed = true;
    }
    for (let ty = ty0; ty <= ty1 && budget > 0 && !spent(); ty++) for (let tx = tx0; tx <= tx1 && budget > 0 && !spent(); tx++) {
      if (this.tiles[ty * TN + tx]) continue;
      const t = (this.tiles[ty * TN + tx] = this.generate(tx, ty));
      this.refresh(t);
      budget--;
      changed = true;
    }
    return changed;
  }

  /** Trees standing in the tiles planted so far. */
  get count(): number {
    let n = 0;
    for (const t of this.tiles) if (t?.far) n += t.far.count;
    return n;
  }
}
