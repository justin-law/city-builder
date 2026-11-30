import { localPoint, type Block, type Building, type BuildingKind } from '../world/buildings';
import { DUST_EARTH, RED_EARTH, SAND_EARTH } from '../world/layouts/regional';
import { bareColour } from '../world/climate';
import { regionById, worldRegion } from '../world/regions';
import { sizeOf } from '../world/sizes';
import { crown } from './foliage';
import type { MeshBuilder } from './meshBuilder';
import { unpaved } from './toon';

/**
 * The ground of a city lot, by what it is for (docs/ART_STYLE.md, "The ground"): worked out from the layout's own blocks and paving, so
 * nothing about it is saved or sent online, and every city already built gets it.
 *
 * - frontage: from the sidewalk to the building line, in the sidewalk's colour, so the street's paving runs up to the walls.
 * - forecourt / plaza: the ground in front of a building set further back (a tower's plaza is brick; nothing else gets a plaza).
 * - garden: behind homes, and in front of those set back. It is the ground itself (the terrain, in the place's own colour), with low
 *   walls or hedges round it and a planted bed or a tree.
 * - service: the yard behind shops and offices, concrete, or gravel where the climate is dry.
 * - parking: the layout's own paving (Building.paved), drawn as it was.
 */
export type GroundKind = 'frontage' | 'forecourt' | 'plaza' | 'garden' | 'service' | 'parking';
/** A patch of a lot's ground, in lot coordinates (u along the street, v back from the lot's front edge). */
export interface GroundPatch { kind: GroundKind; u0: number; u1: number; v0: number; v1: number }

/**
 * The ground's materials: the palette regions may recolour later. `null` is the ground itself: the grass shader's colour for the place
 * (world/climate.ts grassColour and bareColour), so lawns and dirt always match the land round them. Neutral greys are paving: the toon
 * shader gives them the look's paving colours (LOOK.uPaveLight and uPaveDark), as it does the sidewalks, by their lightness.
 */
export const GROUND_MATERIALS = {
  sidewalk: '#d6d0c2',
  concrete: '#bdb8ae',
  serviceConcrete: '#96938c',
  brickPaving: '#b4745c',
  asphalt: '#555a66',
  gravel: '#c9b48e',
  packedDirt: null,
  lawn: null,
  plantedBed: '#4f7a35',
  hedge: '#3f6f2f',
  lowWall: '#9a6250',
  fence: '#5c6168',
} as const;

/** Paving a material keeps its own colour for (not the look's paving: see unpaved in toon.ts). */
const KEEP = new Set<string>([GROUND_MATERIALS.brickPaving, GROUND_MATERIALS.gravel, GROUND_MATERIALS.plantedBed, RED_EARTH, SAND_EARTH, DUST_EARTH]);

/**
 * Where the layouts' own compound yards (a house's paved earth: layouts/regional.ts yardPaved, fencedEarth) are bare earth, not lawn (the real-places check, 20 November, from above: Lagos, Aburi,
 * Soweto, Cairo, Riyadh, Delhi): Sub-Saharan Africa, the Middle East and North Africa, and South Asia where it is dry. Null: lawn, the
 * ground itself.
 *
 * The earth is the land's own bare ground for the place (world/climate.ts bareColour, as the terrain draws it: red laterite in West Africa,
 * sand in the Sahel and the deserts, tan soil elsewhere), a touch darker for being trodden, so a yard reads as the same earth as the land
 * round it. (It was one red laterite for all of Africa, which stood out as a different brown wherever the land isn't red.)
 */
export function yardEarth(region: string | undefined, dryness: number, warmth = 0.95, flavour = 0): string | null {
  if (region !== 'subSaharan' && region !== 'mena' && !(region === 'southAsia' && dryness >= 0.45)) return null;
  const [r, g, b] = bareColour({ dryness, warmth }, flavour);
  const hex2 = (x: number) => Math.round(Math.max(0, Math.min(1, x * TRODDEN)) * 255).toString(16).padStart(2, '0');
  return `#${hex2(r)}${hex2(g)}${hex2(b)}`;
}
/** How much darker a yard's earth is than the bare land round it (packed by feet). */
const TRODDEN = 0.94;
/** The layouts' own earth colours (layouts/regional.ts), drawn as the place's earth (yardEarth) where there is one. */
const LAYOUT_EARTHS = new Set<string>([RED_EARTH, SAND_EARTH, DUST_EARTH]);

let dry = false;
let earth: string | null = null;
let era = 0;
const listeners: (() => void)[] = [];
/**
 * How dry the place is (0 to 1, world/climate.ts): over 0.6 the service yards are gravel; and its warmth and bare ground's flavour
 * (climate.ts flavourAt), for the colour of bare-earth yards. Tells `onGroundEra` when that changes.
 */
export function setDryness(d: number, warmth?: number, flavour = 0): void {
  // (and the world's region: where yards are bare earth, see yardEarth)
  const e = yardEarth(regionById(worldRegion().id)?.key, d, warmth, flavour);
  if ((d > 0.6) === dry && e === earth) return;
  dry = d > 0.6;
  earth = e;
  era++;
  for (const f of listeners) f();
}
/** Goes up whenever the lots' ground is drawn differently (see setDryness): part of what a cached lot mesh was built in. */
export const groundEra = (): number => era;
export function onGroundEra(f: () => void): void { listeners.push(f); }

/** The material a kind of ground is drawn in (null: the ground itself, nothing drawn). */
export function materialOf(kind: GroundKind): string | null {
  switch (kind) {
    case 'frontage': return GROUND_MATERIALS.sidewalk;
    case 'forecourt': return GROUND_MATERIALS.concrete;
    case 'plaza': return GROUND_MATERIALS.brickPaving;
    case 'service': return dry ? GROUND_MATERIALS.gravel : GROUND_MATERIALS.serviceConcrete;
    case 'parking': return GROUND_MATERIALS.asphalt;
    // (the ground itself, everywhere: the land's own colour as the terrain draws it, so a garden always matches the land round it. It was
    // bare earth in the climate's bare colour where nobody keeps a lawn, which stood out as a brown or tan block behind rowhouses, walk-ups
    // and flats wherever the land round them is grass, as most of it is even in dry places: toon.ts groundColour)
    case 'garden': return null;
  }
}
/** A material as the vertex colour the lot meshes take (paving greys as they are, the rest marked to keep their own colour). */
export const groundColour = (c: string): string | [number, number, number] => (KEEP.has(c) || c === earth ? unpaved(c) : c);
/** A layout's paving (Building.paved) as drawn: its earth as the place's earth (see yardEarth), kept from the paving's recolouring. */
export const pavedColour = (c: string): string | [number, number, number] => (LAYOUT_EARTHS.has(c) ? unpaved(earth ?? c) : c);

const RESIDENTIAL = new Set<BuildingKind>(['apartments', 'walkup', 'rowhouse']);
const COMMERCIAL = new Set<BuildingKind>(['tower', 'shops', 'storefront', 'smalloffice']);
/** Lots with city ground: homes and shops built to the street, and the tall services built for downtown. */
export const cityLot = (b: Building): boolean => RESIDENTIAL.has(b.kind) || COMMERCIAL.has(b.kind) || sizeOf(b) === 'tall';
/** What a city lot's back ground is: a garden behind homes, a service yard behind everything else. */
export const backOf = (b: Building): 'garden' | 'service' => (RESIDENTIAL.has(b.kind) ? 'garden' : 'service');

/** The blocks that stand on the ground (not stoops, fences, hedges, parked cars or anything up in the air). */
const standing = (k: Block) => (k.y0 ?? 0) === 0 && k.h >= 2.5 && Math.min(k.w, k.d) >= 1;

/** Deepest a frontage runs before the ground in front of a building is a forecourt (or a plaza, or a front garden). */
const FRONTAGE = 6, HOME_FRONTAGE = 3;
/** Shallowest a garden or yard is worth walls and beds. */
const GARDEN = 2.5;

/** A city lot's ground, front to back (empty for every other lot: its ground is the grass, or its own paving). */
export function groundPatches(b: Building): GroundPatch[] {
  if (!cityLot(b)) return [];
  const blocks = b.blocks.filter(standing);
  if (!blocks.length) return [];
  const front = Math.max(0, Math.min(b.d, ...blocks.map((k) => k.v - k.d / 2)));
  const back = Math.min(b.d, Math.max(...blocks.map((k) => k.v + k.d / 2)));
  const u0 = -b.w / 2, u1 = b.w / 2, home = RESIDENTIAL.has(b.kind);
  const out: GroundPatch[] = [];
  // (from just in front of the lot: the sidewalk stops 0.2 m short of it)
  const deep = home ? HOME_FRONTAGE : FRONTAGE;
  const fEnd = front <= deep ? Math.max(front, 0.05) : home ? 1.2 : 2.5;
  out.push({ kind: 'frontage', u0, u1, v0: -0.25, v1: fEnd });
  if (fEnd < front) out.push({ kind: home ? 'garden' : b.kind === 'tower' ? 'plaza' : 'forecourt', u0, u1, v0: fEnd, v1: front });
  if (!home) { out.push({ kind: 'service', u0, u1, v0: front, v1: b.d }); return out; }
  // Behind homes: the garden, up to their parking if it is at the back.
  let end = b.d;
  for (const p of b.paved) if (p.v - p.d / 2 >= back - 0.5) end = Math.min(end, p.v - p.d / 2);
  if (end - back > 0.5) out.push({ kind: 'garden', u0, u1, v0: back, v1: end });
  // (and beside them, where they don't fill the lot's width: see drawLotGround)
  return out;
}

/** A lot's half-width at depth v: a wedge lot narrows towards the back (see wedge.ts). */
const sideAt = (b: Building, v: number, s: -1 | 1) => s * b.w / 2 - (s < 0 ? -(b.taper?.l ?? 0) : (b.taper?.r ?? 0)) * Math.max(0, Math.min(1, v / b.d));

/** A flat patch of the lot, clipped to its sides (a wedge's narrowing back). */
function flat(m: MeshBuilder, b: Building, p: GroundPatch, y: number, color: string | [number, number, number]): void {
  const at = (u: number, v: number) => { const q = localPoint(b, u, v); return [q.x, y, -q.y]; };
  const l0 = Math.max(p.u0, sideAt(b, p.v0, -1)), r0 = Math.min(p.u1, sideAt(b, p.v0, 1));
  const l1 = Math.max(p.u0, sideAt(b, p.v1, -1)), r1 = Math.min(p.u1, sideAt(b, p.v1, 1));
  if (r0 - l0 < 0.05 && r1 - l1 < 0.05) return;
  m.quad(at(l0, p.v0), at(r0, p.v0), at(r1, p.v1), at(l1, p.v1), color, [0, 1, 0]);
}

/** A low wall or hedge from (u0, v0) to (u1, v1), t thick: its top and long faces (the ends are too small to see). */
function wall(m: MeshBuilder, b: Building, u0: number, v0: number, u1: number, v1: number, h: number, t: number, color: string): void {
  const len = Math.hypot(u1 - u0, v1 - v0);
  if (len < 0.5) return;
  const nu = -(v1 - v0) / len * t / 2, nv = (u1 - u0) / len * t / 2;
  const at = (u: number, v: number, y: number) => { const q = localPoint(b, u, v); return [q.x, y, -q.y]; };
  const a = [u0 - nu, v0 - nv], c = [u1 - nu, v1 - nv], d = [u1 + nu, v1 + nv], e = [u0 + nu, v0 + nv];
  // (corners anticlockwise in (u, v) seen from above, as box draws them)
  const ccw = (c[0] - a[0]) * (d[1] - a[1]) - (c[1] - a[1]) * (d[0] - a[0]) > 0;
  const ring = ccw ? [a, c, d, e] : [e, d, c, a];
  m.quad(at(ring[0][0], ring[0][1], h), at(ring[1][0], ring[1][1], h), at(ring[2][0], ring[2][1], h), at(ring[3][0], ring[3][1], h), color, [0, 1, 0]);
  for (const [i, j] of [[0, 1], [2, 3]]) m.quad(at(ring[i][0], ring[i][1], 0), at(ring[j][0], ring[j][1], 0), at(ring[j][0], ring[j][1], h), at(ring[i][0], ring[i][1], h), color);
}

/** Heights of the patches (above the grass and the downtown ground, under the lot's own paving at 0.04). */
const Y: Record<GroundKind, number> = { frontage: 0.03, forecourt: 0.032, plaza: 0.032, service: 0.025, garden: 0.022, parking: 0.04 }; // (a garden's patch isn't drawn: see materialOf)

/**
 * Draw a lot's ground (the patches); `full` adds what is only seen up close: walls, hedges and fences round gardens and yards, a planted
 * bed, the odd tree. A few triangles a lot: flat patches are two each, a wall six.
 */
export function drawLotGround(m: MeshBuilder, b: Building, full: boolean, greens: readonly string[]): GroundPatch[] {
  const patches = groundPatches(b);
  for (const p of patches) {
    const c = materialOf(p.kind);
    if (c) flat(m, b, p, Y[p.kind], groundColour(c));
  }
  if (!full || !patches.length) return patches;
  const garden = patches.find((p) => p.kind === 'garden' && p.v1 - p.v0 >= GARDEN);
  if (garden) {
    // Low brick walls between the gardens of walk-ups and terraces; hedges round an apartment block's.
    const hedge = b.kind === 'apartments', h = hedge ? 1.1 : 1.3, t = hedge ? 0.8 : 0.3, c = hedge ? GROUND_MATERIALS.hedge : GROUND_MATERIALS.lowWall;
    const i = t / 2 + 0.1; // (inside the lot: a neighbour's wall stands beside this one, not in it)
    for (const s of [-1, 1] as const) wall(m, b, sideAt(b, garden.v0, s) - s * i, garden.v0, sideAt(b, garden.v1, s) - s * i, garden.v1 - (garden.v1 >= b.d - 0.01 ? i : 0), h, t, c);
    if (garden.v1 >= b.d - 0.01) wall(m, b, sideAt(b, b.d, -1) + i, b.d - i, sideAt(b, b.d, 1) - i, b.d - i, h, t, c);
    // A planted bed along one side, and now and then a tree.
    const depth = garden.v1 - garden.v0;
    if (depth >= 4) {
      const s = b.id & 1 ? 1 : -1, u = sideAt(b, (garden.v0 + garden.v1) / 2, s) - s * (i + t / 2 + 0.8);
      flat(m, b, { kind: 'garden', u0: u - 0.7, u1: u + 0.7, v0: garden.v0 + 0.8, v1: garden.v1 - 0.8 }, 0.2, unpaved(GROUND_MATERIALS.plantedBed));
    }
    if (depth >= 9 && b.w >= 12 && b.id % 3 === 0 && !b.trees?.length) {
      const q = localPoint(b, (b.id & 2 ? 0.2 : -0.2) * b.w, (garden.v0 + garden.v1) / 2);
      m.box(q.x, q.y, 0.4, 0.4, 0, 2, b.ux, b.uy, '#6b4a2e');
      crown(m, q.x, q.y, 3.6, 2.1, greens[b.id % greens.length]);
    }
  }
  const yard = patches.find((p) => p.kind === 'service');
  if (yard) {
    // A fence along the back of the yard, where there is any yard behind the building.
    const back = Math.max(...b.blocks.filter(standing).map((k) => k.v + k.d / 2));
    if (b.d - back >= GARDEN && b.kind !== 'tower') wall(m, b, sideAt(b, b.d, -1) + 0.2, b.d - 0.2, sideAt(b, b.d, 1) - 0.2, b.d - 0.2, 1.8, 0.12, GROUND_MATERIALS.fence);
  }
  return patches;
}
