import { SERVICE } from '../sim/fleets';
import { cubicLength } from '../net/geometry';
import { TUNNEL_RAMP } from '../net/bridges';
import { waterDepth } from './water';
import { seaRoute } from './outside';
import { onHill } from './hills';
import { add, bez, dist, mul, right, tangent, type Cubic, type V2 } from '../net/geometry';
import type { RoadNetwork, RSeg } from '../net/network';
import { ROAD_TYPES } from '../net/roadTypes';
import { fillLot } from './lotfill';

export type BuildingKind = 'house' | 'rowhouse' | 'apartments' | 'megamart' | 'office' | 'tower' | 'strip' | 'shops' | 'burger' | 'gas' | 'school' | 'warehouse' | 'factory' | 'power' | 'waterworks' | 'landfill' | 'smalloffice' | 'storefront' | 'walkup' | 'police' | 'fire' | 'hospital' | 'cemetery' | 'park' | 'sportsfield' | 'stadium' | 'cinema' | 'amusement' | 'parking' | 'parkinglarge' | 'garage'
  | 'sewage' | 'wind' | 'solar' | 'hydro' | 'recycling' | 'incinerator' | 'primary' | 'college' | 'farm' | 'datacenter'
  | 'mine' | 'forestry' | 'seaport' | 'railyard' | 'airport';

/** Utilities: power (from coal, wind, sun or a river), water, sewage and waste works. Built by players, not by developers. */
const UTILITY_KINDS = new Set<BuildingKind>(['power', 'wind', 'solar', 'hydro', 'waterworks', 'sewage', 'landfill', 'recycling', 'incinerator']);
export const isUtility = (k: BuildingKind) => UTILITY_KINDS.has(k);
/** Schools of every level. */
export const isSchool = (k: BuildingKind) => k === 'primary' || k === 'school' || k === 'college';

/** Industry: where the trucks live. */
export const isIndustry = (k: BuildingKind) => k === 'warehouse' || k === 'factory';
/** Where raw materials come from: mines and logging camps (farms grow on farmland). Placed by hand. */
export const isExtractor = (k: BuildingKind) => k === 'mine' || k === 'forestry';
/** The ways in and out of the map, for people and freight: ports, rail yards and airports. Built by players. */
export const isTerminal = (k: BuildingKind) => k === 'seaport' || k === 'railyard' || k === 'airport';

/** Homes of any kind. */
export const isHome = (k: BuildingKind) => k === 'house' || k === 'rowhouse' || k === 'apartments' || k === 'walkup';
/** Somewhere to buy things (what residents mean by "a shop"). */
export const isShop = (k: BuildingKind) => k === 'megamart' || k === 'strip' || k === 'shops' || k === 'storefront' || k === 'burger' || k === 'gas';
/** The big buildings of a city centre. */
export const isCityBlock = (k: BuildingKind) => k === 'tower' || k === 'apartments';
/** The small ones that fill a city street between them. */
export const isCityInfill = (k: BuildingKind) => k === 'rowhouse' || k === 'shops' || k === 'smalloffice' || k === 'storefront' || k === 'walkup';
/** Kinds that take whatever lot size they are given (see planBuilding's `size`), and the range they come in. */
export const FLEXIBLE: Partial<Record<BuildingKind, { minW: number; maxW: number; minD: number; maxD?: number }>> = {
  storefront: { minW: 10, maxW: 40, minD: 13 }, walkup: { minW: 12, maxW: 40, minD: 19 },
  house: { minW: 12, maxW: 18, minD: 32 }, // (a house on a narrow lot is a smaller house: see houseLayout)
  farm: { minW: 140, maxW: 420, minD: 120, maxD: 360 }, // (from a smallholding to a big spread: see FARM_SIZES)
};

/**
 * City kinds that growth may build on a bigger lot than their standard one, to fill a block (see deepLot in
 * infill.ts): up to these sizes, wide enough to take the frontage between two neighbours and deep enough to
 * meet the lots from the street behind. The layout is drawn at its usual size and the rest of the lot built on
 * (see lotfill.ts).
 */
export const DEEP: Partial<Record<BuildingKind, { maxW: number; maxD: number }>> = {
  tower: { maxW: 72, maxD: 72 }, apartments: { maxW: 66, maxD: 66 },
  shops: { maxW: 52, maxD: 50 }, smalloffice: { maxW: 52, maxD: 56 },
  storefront: { maxW: 40, maxD: 46 }, walkup: { maxW: 40, maxD: 46 },
};

/** The sizes a farm comes in (w x d, metres), biggest first: growth takes the biggest that fits the land. */
export const FARM_SIZES: { w: number; d: number }[] = [{ w: 420, d: 360 }, { w: 320, d: 280 }, { w: 230, d: 200 }, { w: 140, d: 120 }];
/** How many times a smallholding's area a farm covers (its jobs and its income go with it). */
export const farmScale = (b: { w: number; d: number }) => (b.w * b.d) / (KINDS.farm.w * KINDS.farm.d);

export interface Space {
  x: number;
  y: number;
  /** Heading of a parked car, radians. */
  a: number;
  /** Underground or inside a parking structure: the car isn't drawn while parked. */
  hidden?: boolean;
  /** A loading dock, for trucks only: 2 = home of one of this building's own trucks, 1 = for trucks making a delivery. */
  truck?: 1 | 2;
}

/** A loading dock at lot position (u, v): the truck backs in, nose towards the road. */
function dock(b: Building, u: number, v: number, kind: 1 | 2): void {
  b.spaces.push({ ...localSpace(b, u, v, -1), truck: kind });
}

/** n parking spaces underground (or inside a garage), entered at lot position (u, v). */
function underground(b: Building, n: number, u: number, v: number): void {
  const sp = localSpace(b, u, v, 1);
  for (let k = 0; k < n; k++) b.spaces.push({ ...sp, hidden: true });
}

/**
 * Entrance to an underground garage at (u, v), cars driving in towards +v: a
 * ramp darkening as it goes down, side walls, a concrete portal with a dark
 * opening and a striped header, and a blue P sign on top. Kept clear of trees.
 */
function garageRamp(b: Building, u: number, v: number): void {
  const shades = ['#55585f', '#44474e', '#33353b', '#232428'];
  shades.forEach((c, k) => b.blocks.push({ u, v: v - 3 + k * 2, w: 6.4, d: 2, h: 0.08, color: c, plain: true }));
  for (const s of [-1, 1]) b.blocks.push({ u: u + s * 3.45, v: v + 0.5, w: 0.5, d: 7, h: 1.1, color: '#b9b3a7', plain: true });
  const pv = v + 5; // portal
  b.blocks.push({ u, v: pv, w: 8.4, d: 3, h: 3.4, color: '#c9c3b6', roof: 'flat', plain: true });
  b.blocks.push({ u, v: pv - 1.55, w: 6, d: 0.1, h: 2.5, color: '#111216', plain: true }); // opening
  b.blocks.push({ u, v: pv - 1.6, w: 6.8, d: 0.12, h: 0.45, y0: 2.6, color: '#f2c14e', plain: true }); // header stripe
  b.blocks.push({ u, v: pv - 0.6, w: 2.2, d: 0.25, h: 2.2, y0: 3.4, color: '#1f5fbf', plain: true }); // P sign
  b.blocks.push({ u: u - 0.4, v: pv - 0.75, w: 0.35, d: 0.06, h: 1.5, y0: 3.75, color: '#ffffff', plain: true });
  b.blocks.push({ u: u + 0.05, v: pv - 0.75, w: 0.85, d: 0.06, h: 0.3, y0: 4.95, color: '#ffffff', plain: true });
  b.blocks.push({ u: u + 0.05, v: pv - 0.75, w: 0.85, d: 0.06, h: 0.3, y0: 4.35, color: '#ffffff', plain: true });
  b.blocks.push({ u: u + 0.45, v: pv - 0.75, w: 0.3, d: 0.06, h: 0.9, y0: 4.35, color: '#ffffff', plain: true });
  (b.clear ??= []).push({ u, v: v + 1, w: 9, d: 12 });
  b.paved.push({ u, v: Math.max(0.5, v - 3) / 2, w: 6.4, d: Math.max(1, v - 3) }); // drive from the street (with an apron over the sidewalk)
}

/** Parallel parking along the kerb in front of a lot (on streets and avenues). */
function kerbside(b: Building): void {
  for (let u = -b.w / 2 + 4; u <= b.w / 2 - 4; u += 6.5) b.spaces.push(laneSpot(b, u, -3.2, 1, 0));
}

/** A box in the building's local frame: u along the road, v away from it. */
export interface Block {
  u: number;
  v: number;
  w: number;
  d: number;
  h: number;
  color: string;
  roof?: 'gable' | 'hip' | 'flat';
  /** Gable rise in metres (default 2.6). */
  rise?: number;
  /** Roof colour for gables (default: the house's roof marker). */
  roofColor?: string;
  /** No windows (garages, doors). */
  plain?: boolean;
  /** Height the block starts at (stacked tiers, rooftop equipment). */
  y0?: number;
  /** Window style: punched grid (default), continuous ribbon bands, or a glass curtain wall. */
  windows?: 'grid' | 'bands' | 'curtain';
  /** Window glass colour override. */
  glass?: string;
}

export interface Access {
  seg: number;
  t: number;
  /** +1 if the building is to the right of a→b, −1 if left. */
  side: 1 | -1;
  x: number;
  y: number;
}

export interface Building {
  id: number;
  kind: BuildingKind;
  /** Share of households with a car, where it isn't the usual for this kind of home. */
  cars?: number;
  /** Towers and apartment blocks: which style it is, and which form of that style (see towerLayout, apartmentLayout). */
  form?: [number, number];
  /** Front-centre of the lot, at the road edge. */
  ox: number;
  oy: number;
  /** Unit vectors: u along the road, v into the lot. */
  ux: number;
  uy: number;
  vx: number;
  vy: number;
  w: number;
  d: number;
  access: Access | null;
  spaces: Space[];
  /** Drive-through lane, window first. */
  queue?: Space[];
  blocks: Block[];
  /** Yard trees in local coordinates (s = scale). */
  trees?: { u: number; v: number; s: number }[];
  /** Paved areas (parking, driveways) in local coordinates. */
  /** Areas (lot coordinates) to keep free of trees and planters, e.g. garage entrances. */
  clear?: { u: number; v: number; w: number; d: number }[];
  paved: { u: number; v: number; w: number; d: number; stalls?: boolean; color?: string; noApron?: boolean }[];
  households: number;
  jobs: number;
  sign?: { text: string; bg: string; fg: string };
  /** Homes only (see living.ts): income band (0 low, 1 middle, 2 high) and desirability 0-100 as last scored. */
  wealth?: 0 | 1 | 2;
  desire?: number;
  /** Farms only (see living.ts): this season's harvest, 0 to 1 (water, and clean soil). */
  harvest?: number;
}

interface KindInfo {
  name: string;
  w: number;
  d: number;
  jobs: number;
  households: number;
  cost: number;
  /** `seed`: the building's own (kinds that come in brands take theirs from it, in turn). */
  layout(b: Building, rnd: () => number, seed: number): void;
}

// Suburban siding and shingles.
const HOUSE_COLORS = ['#fff4dc', '#ffe39a', '#ffffff', '#bfe3ff', '#ffd2b8', '#cdf0b8', '#f7c8e0', '#9ed8e8', '#ffeec8', '#e8e0ff'];
const ROOF_COLORS = ['#d8382c', '#2c6fd0', '#1f8a6a', '#7a3fb0', '#454b5a', '#c25a1c', '#2b4f8f'];
const FLOWERS = ['#ff3b6b', '#ffd21a', '#ff8c1a', '#c84bff', '#ff5fd0', '#ffffff'];
const DRIVEWAY = '#c9c3b6';

/** Downtown grows taller as the city grows (set by the growth model; 1 = a small town). */
let towerScale = 1;
export function setTowerScale(s: number): void {
  towerScale = Math.max(0.7, Math.min(2.2, s));
}

const GLASS_TONES = ['#4f8fbf', '#3aa1a8', '#6fb3d9', '#2f6f9f', '#5a9e7c', '#2e4a63'];
const STONE = ['#d9c7a3', '#c7a77a', '#e8e4dc', '#b08968', '#cdbfae', '#9c8a78'];
const ACCENTS = ['#d9b23a', '#c0392b', '#2c3e50', '#e8e4dc', '#1f8a6a'];

/** Water tanks, plant rooms and antennas on a roof at height y over a w x d top. */
function rooftop(b: Building, rnd: () => number, u: number, v: number, w: number, d: number, y: number): void {
  if (rnd() < 0.7) b.blocks.push({ u: u + (rnd() - 0.5) * w * 0.4, v: v + (rnd() - 0.5) * d * 0.4, w: w * 0.35, d: d * 0.3, h: 3.5, y0: y, color: '#8d9096', plain: true });
  if (rnd() < 0.4) b.blocks.push({ u: u - w * 0.25, v: v + d * 0.25, w: 3.2, d: 3.2, h: 4, y0: y, color: '#8a5a3c', plain: true }); // water tank
  if (rnd() < 0.35) b.blocks.push({ u: u + w * 0.2, v: v - d * 0.2, w: 0.6, d: 0.6, h: 10 + rnd() * 12, y0: y, color: '#c8c8c0', plain: true }); // antenna
}

const BRICK = ['#a8553f', '#b86b4a', '#8e4a3a', '#c9a77c', '#d9cdb5', '#9a6b52', '#c4b49a'];
const CORNICE = ['#e8e2d4', '#d9cdb5', '#5a5248', '#efe9dc'];
const PARKED = ['#d8d8d8', '#2a2a2e', '#f4f4f0', '#8a8f96', '#b83a32', '#2f4f8f', '#5a6470', '#e0d6c0'];

/** Static parked cars on a lot's stalls (or a garage deck at height y): pure scenery. */
function parkCars(b: Building, rnd: () => number, from: number, fill: number, y = 0): void {
  for (let i = from; i < b.spaces.length; i++) {
    if (rnd() > fill) continue;
    const s = b.spaces[i];
    // Back into lot coordinates: spaces store world positions, blocks want (u, v).
    const dx = s.x - b.ox, dy = s.y - b.oy;
    const u = dx * b.ux + dy * b.uy, v = dx * b.vx + dy * b.vy;
    b.blocks.push({ u, v, w: 1.9, d: 4.4, h: 1.4, y0: y, color: PARKED[(rnd() * PARKED.length) | 0], plain: true });
  }
}

/**
 * Downtown filler between the towers, as in real American downtowns: old brick
 * and stone mid-rises built out to the sidewalk, multi-storey parking garages,
 * and surface lots where buildings used to be. Returns false to build a tower.
 */
/**
 * The next tower or apartment block laid out takes this style and form instead
 * of drawing lots ('filler': one of the lesser things that stand between
 * towers). For places built to show every kind there is, such as the region's
 * downtown.
 */
let forced: { style: number; form: number } | 'filler' | null = null;
export function forceNextStyle(f: { style: number; form: number } | 'filler' | null): void {
  forced = f;
}
/** Every style and form there is of each: [style, form] pairs. */
export const TOWER_FORMS: [number, number][] = [0, 1, 2, 4, 5, 6, 8, 11, 12].flatMap((s) => [0, 1, 2].map((f) => [s, f] as [number, number])).concat([[3, 0], [7, 0], [9, 0], [10, 0]]);
export const APARTMENT_FORMS: [number, number][] = [0, 1, 2, 3, 4, 6, 7, 8].flatMap((s) => [0, 1, 2].map((f) => [s, f] as [number, number])).concat([[5, 0]]);

function downtownFiller(b: Building, rnd: () => number, force?: boolean): boolean {
  let r = rnd();
  if (force === false) return false;
  if (force && r >= 0.5) r -= 0.5;
  if (r < 0.26) { // a row of mid-rises built to the lot line
    let u = -b.w / 2 + 1, tallest = 0;
    while (u < b.w / 2 - 8) {
      const w = Math.min(b.w / 2 - 1 - u, 14 + rnd() * 12), h = 12 + rnd() * 26 * Math.min(1.4, towerScale);
      const d = 30 + rnd() * 16, brick = BRICK[(rnd() * BRICK.length) | 0];
      b.blocks.push({ u: u + w / 2, v: 2 + d / 2, w: w - 0.3, d, h, color: brick, roof: 'flat', glass: '#3d4d6b' });
      b.blocks.push({ u: u + w / 2, v: 2 + d / 2, w: w + 0.3, d: d + 0.3, h: 1, y0: h, color: CORNICE[(rnd() * CORNICE.length) | 0], plain: true });
      if (rnd() < 0.4) rooftop(b, rnd, u + w / 2, 2 + d / 2, w, d, h + 1);
      tallest = Math.max(tallest, h);
      u += w;
    }
    b.paved.push({ u: 0, v: 1, w: b.w, d: 2, noApron: true });
    for (let k = 0; k < 4; k++) b.spaces.push(localSpace(b, -b.w / 2 + 4 + k * 3, b.d - 4, 1));
    b.jobs = Math.round(60 + tallest * 3);
    underground(b, Math.round(b.jobs * 0.5), 0, b.d - 4);
    return true;
  }
  if (r < 0.4) { // parking garage: open decks with cars on the roof
    const levels = 4 + ((rnd() * 4) | 0), lh = 3.1, gw = 44, gd = 40, cu = -2, cv = 23;
    b.blocks.push({ u: cu, v: cv, w: gw - 1.2, d: gd - 1.2, h: levels * lh - 0.45, color: '#4b4f57', roof: 'flat', plain: true }); // (stops inside the top deck: two roofs at one height flicker)
    for (let l = 0; l <= levels; l++) b.blocks.push({ u: cu, v: cv, w: gw, d: gd, h: 0.9, y0: l * lh - (l ? 0.9 : 0), color: '#d2cdc2', plain: true });
    b.blocks.push({ u: cu + gw / 2 - 3, v: cv - gd / 2 + 3, w: 5, d: 5, h: levels * lh + 3, color: '#c7bfae', roof: 'flat', plain: true }); // stair tower
    b.blocks.push({ u: cu - gw / 2 + 6, v: 2.5, w: 8, d: 1, h: 2.2, color: '#d9b23a', plain: true }); // PARK sign band
    const n = b.spaces.length;
    for (let row = 0; row < 4; row++) for (let k = 0; k < 13; k++) b.spaces.push(localSpace(b, cu - gw / 2 + 3 + k * 3, cv - gd / 2 + 4 + row * 10.5, row % 2 ? -1 : 1));
    parkCars(b, rnd, n, 0.75, levels * lh);
    b.spaces.length = n; // roof cars are scenery; the decks below hold the real spaces
    underground(b, levels * 52, cu - gw / 2 + 6, 3);
    b.paved.push({ u: 18, v: 2, w: 8, d: 4 });
    b.jobs = 15;
    return true;
  }
  if (r < 0.5) { // surface lot (a standard lot's worth at most: on a deeper one, the back of the lot is built on, see lotfill.ts)
    const n = b.spaces.length, pw = Math.min(b.w, KINDS.tower.w), pd = Math.min(b.d, KINDS.tower.d);
    stallRows(b, -b.w / 2 + 2, -b.w / 2 + pw - 2, 2, pd - 2);
    parkCars(b, rnd, n, 0.7);
    b.blocks.push({ u: -b.w / 2 + 5, v: 3.5, w: 2.4, d: 2.4, h: 2.6, color: '#e8e2d4', roof: 'flat', plain: true }); // pay booth
    b.jobs = 4;
    return true;
  }
  return false;
}

/**
 * A downtown office tower from one of thirteen moments in the history of the
 * tall building, so that a skyline reads as a city that grew over a century:
 *
 *  0 Chicago School, 1890s: a brick block in three parts, base, shaft and a heavy cornice
 *  1 Beaux-Arts, 1910s: a wide block with a slender tower and a copper pyramid on top
 *  2 Art Deco, 1930: stone tiers stepping back to a crown and a mast
 *  3 Setback tiers, 1930s: three broad steps, as the zoning laws shaped them
 *  4 International Style, 1950s: a thin glass slab standing on a low podium
 *  5 Miesian, 1960s: a dark bronze-and-glass box raised over a recessed lobby
 *  6 Brutalist, 1970: concrete, a top heavier than the base, a service core up the side
 *  7 Twin towers on a podium, 1970s
 *  8 Postmodern, 1985: pink granite, punched windows and a gabled top
 *  9 Glass and spire, 1990s
 * 10 Corporate glass box, 2000s
 * 11 Tapering glass, 2010s: each stage smaller than the last, a blade at the top
 * 12 Stacked boxes, 2015: offset glass volumes with dark gaps between
 *
 * Most of them come in two or three forms (a Chicago block may be solid, or a
 * U round a light court; a Miesian tower may be bronze, or white, or a pair).
 * Height (and jobs) grow with the city.
 */
function towerLayout(b: Building, rnd: () => number): void {
  const H = (45 + rnd() * 70) * towerScale * (rnd() < 0.15 ? 1.5 : 1);
  const glass = GLASS_TONES[(rnd() * GLASS_TONES.length) | 0], stone = STONE[(rnd() * STONE.length) | 0], accent = ACCENTS[(rnd() * ACCENTS.length) | 0];
  const want = forced;
  forced = null;
  if (downtownFiller(b, rnd, want === null ? undefined : want === 'filler')) return;
  const drawn = [(rnd() * 13) | 0, (rnd() * 3) | 0]; // most styles come in two or three forms
  const style = want && want !== 'filler' ? want.style : drawn[0], form = want && want !== 'filler' ? want.form : drawn[1];
  b.form = [style, form];
  const cu = -6, cv = 24; // footprint centre, leaving a strip for the garage entrance
  const add = (k: Building['blocks'][number]) => b.blocks.push(k);
  switch (style) {
    case 0: { // Chicago School: base, shaft, cornice
      const brick = BRICK[(rnd() * BRICK.length) | 0], h = Math.min(H, 62), cornice = CORNICE[(rnd() * CORNICE.length) | 0];
      add({ u: cu, v: cv, w: 35, d: 31, h: 8, color: stone, roof: 'flat' });
      if (form === 1) { // a U round a light court, open to the street
        add({ u: cu, v: cv + 9, w: 34, d: 12, h: h - 8, y0: 8, color: brick, roof: 'flat' });
        for (const su of [-1, 1]) {
          add({ u: cu + su * 11.5, v: cv - 6, w: 11, d: 18, h: h - 8, y0: 8, color: brick, roof: 'flat' });
          add({ u: cu + su * 11.5, v: cv - 6, w: 12.6, d: 19.6, h: 1.4, y0: h - 1.6, color: cornice, plain: true });
        }
        add({ u: cu, v: cv + 9, w: 35.6, d: 13.6, h: 1.4, y0: h - 1.6, color: cornice, plain: true });
      } else {
        add({ u: cu, v: cv, w: 34, d: 30, h: h - 8, y0: 8, color: brick, roof: 'flat' });
        if (form === 2) add({ u: cu, v: cv, w: 34.6, d: 30.6, h: 6.4, y0: h - 8, color: stone, roof: 'flat' }); // an attic storey in stone under the cornice
        add({ u: cu, v: cv, w: 36.4, d: 32.4, h: 1.6, y0: h - 1.8, color: cornice, plain: true }); // (stops short of the roof: two surfaces at one height flicker)
      }
      add({ u: cu - 8, v: cv + 9, w: 3.4, d: 3.4, h: 4.5, y0: h + 1, color: '#8a5a3c', plain: true }); // the water tank
      break;
    }
    case 1: { // Beaux-Arts: a block, a tower and a copper top
      const copper = '#5fa08a', hb = H * 0.42;
      add({ u: cu, v: cv, w: 36, d: 30, h: hb, color: stone, roof: 'flat' });
      add({ u: cu, v: cv, w: 37, d: 31, h: 1.2, y0: hb - 1.4, color: '#efe9dc', plain: true });
      if (form === 1) { // a clock tower at the front, with a lantern
        add({ u: cu, v: cv - 8, w: 13, d: 13, h: H - hb, y0: hb, color: stone, roof: 'flat' });
        add({ u: cu, v: cv - 8, w: 14.4, d: 14.4, h: 1.2, y0: H - 1.4, color: '#efe9dc', plain: true });
        add({ u: cu, v: cv - 14.6, w: 5, d: 0.4, h: 5, y0: H - 9, color: '#f4efe2', plain: true }); // the clock face
        add({ u: cu, v: cv - 8, w: 7, d: 7, h: H * 0.08, y0: H, color: stone, plain: true });
        add({ u: cu, v: cv - 8, w: 5, d: 5, h: H * 0.05, y0: H * 1.08, color: copper, plain: true });
        add({ u: cu, v: cv - 8, w: 0.8, d: 0.8, h: H * 0.09, y0: H * 1.13, color: '#d9b23a', plain: true });
      } else {
        add({ u: cu, v: cv, w: 17, d: 17, h: H - hb, y0: hb, color: stone, roof: 'flat' });
        if (form === 2) { // a mansard: two steep copper stages and corner pavilions on the block
          for (const su of [-1, 1]) add({ u: cu + su * 14, v: cv - 11, w: 7, d: 7, h: 5, y0: hb, color: copper, plain: true });
          add({ u: cu, v: cv, w: 15, d: 15, h: H * 0.06, y0: H, color: copper, plain: true });
          add({ u: cu, v: cv, w: 11, d: 11, h: H * 0.05, y0: H * 1.06, color: copper, plain: true });
        } else for (let k = 0; k < 4; k++) add({ u: cu, v: cv, w: 15 - k * 3.4, d: 15 - k * 3.4, h: H * 0.035, y0: H + k * H * 0.035, color: copper, plain: true });
        add({ u: cu, v: cv, w: 0.9, d: 0.9, h: H * 0.1, y0: H * (form === 2 ? 1.11 : 1.14), color: '#d9b23a', plain: true });
      }
      break;
    }
    case 2: { // Art Deco
      if (form === 1) { // a slender shaft between four buttresses that stop at different heights
        add({ u: cu, v: cv, w: 20, d: 20, h: H * 0.9, color: stone, roof: 'flat' });
        [[-1, -1, 0.5], [1, -1, 0.62], [-1, 1, 0.62], [1, 1, 0.5]].forEach(([su, sv, f]) => add({ u: cu + su * 11, v: cv + sv * 10, w: 12, d: 11, h: H * f, color: stone, roof: 'flat' }));
        add({ u: cu, v: cv, w: 12, d: 12, h: H * 0.08, y0: H * 0.9, color: accent, plain: true });
        add({ u: cu, v: cv, w: 6, d: 6, h: H * 0.06, y0: H * 0.98, color: accent, plain: true });
        add({ u: cu, v: cv, w: 1.2, d: 1.2, h: H * 0.16, y0: H * 1.04, color: '#d8d8d2', plain: true });
      } else if (form === 2) { // a thin slab stepping down at each end
        add({ u: cu, v: cv, w: 14, d: 22, h: H, color: stone, roof: 'flat' });
        for (const su of [-1, 1]) {
          add({ u: cu + su * 11, v: cv, w: 8, d: 20, h: H * 0.82, color: stone, roof: 'flat' });
          add({ u: cu + su * 17.5, v: cv, w: 5, d: 18, h: H * 0.6, color: stone, roof: 'flat' });
        }
        add({ u: cu, v: cv, w: 38, d: 26, h: 9, color: stone, roof: 'flat' });
      } else { // stone tiers and a crown
        add({ u: cu, v: cv, w: 34, d: 32, h: H * 0.55, color: stone, roof: 'flat' });
        add({ u: cu, v: cv, w: 24, d: 22, h: H * 0.3, y0: H * 0.55, color: stone, roof: 'flat' });
        for (const su of [-1, 1]) add({ u: cu + su * 14.5, v: cv, w: 5, d: 20, h: H * 0.12, y0: H * 0.55, color: stone, roof: 'flat' }); // shoulders
        add({ u: cu, v: cv, w: 14, d: 12, h: H * 0.12, y0: H * 0.85, color: accent, roof: 'flat', plain: true });
        add({ u: cu, v: cv, w: 2, d: 2, h: H * 0.15, y0: H * 0.97, color: accent, plain: true });
      }
      break;
    }
    case 3: { // setback tiers
      const h1 = H * 0.35, h2 = H * 0.35, h3 = H * 0.3;
      add({ u: cu, v: cv, w: 38, d: 34, h: h1, color: stone, roof: 'flat', glass });
      add({ u: cu, v: cv, w: 28, d: 26, h: h2, y0: h1, color: stone, roof: 'flat', glass });
      add({ u: cu, v: cv, w: 18, d: 17, h: h3, y0: h1 + h2, color: stone, roof: 'flat', glass });
      rooftop(b, rnd, cu, cv, 18, 17, H);
      break;
    }
    case 4: { // International Style
      const green = ['#7fb8a8', '#8fc1cf', '#9ccbb9'][(rnd() * 3) | 0];
      if (form === 1) { // the slab alone, on stilts, with a low glass pavilion beside it
        for (let k = 0; k < 5; k++) add({ u: cu - 16 + k * 8, v: cv + 6, w: 1.2, d: 9, h: 6, color: '#d8d8d2', plain: true });
        add({ u: cu, v: cv + 6, w: 38, d: 13, h: H - 6, y0: 6, color: '#dfe6e4', roof: 'flat', windows: 'bands', glass: green });
        add({ u: cu - 8, v: cv - 9, w: 20, d: 10, h: 5, color: '#e8e4dc', roof: 'flat', windows: 'bands', glass: green });
        add({ u: cu + 8, v: cv + 6, w: 14, d: 8, h: 3.5, y0: H, color: '#59626b', plain: true });
      } else if (form === 2) { // a tall slab and a lower one at right angles
        add({ u: cu, v: cv + 9, w: 40, d: 12, h: H, color: '#dfe6e4', roof: 'flat', windows: 'bands', glass: green });
        add({ u: cu - 11, v: cv - 5, w: 13, d: 20, h: H * 0.4, color: '#e8e4dc', roof: 'flat', windows: 'bands', glass: green });
        add({ u: cu + 10, v: cv + 9, w: 14, d: 8, h: 3.5, y0: H, color: '#59626b', plain: true });
      } else { // a slab on a podium
        add({ u: cu, v: cv, w: 42, d: 34, h: 8, color: '#e8e4dc', roof: 'flat', windows: 'bands', glass: green });
        add({ u: cu, v: cv + 8, w: 40, d: 13, h: H - 8, y0: 8, color: '#dfe6e4', roof: 'flat', windows: 'bands', glass: green });
        add({ u: cu + 6, v: cv + 8, w: 22, d: 9, h: 4, y0: H, color: '#59626b', plain: true }); // plant room
      }
      break;
    }
    case 5: { // Miesian: a box over a glass lobby
      const frame = form === 2 ? '#e9e6df' : '#3a342e', pane = form === 2 ? '#4f6a7d' : '#6b7f8c'; // (the white ones are the travertine kind)
      const box = (u: number, w: number, d: number, h: number) => {
        add({ u, v: cv, w: w - 6, d: d - 5, h: 7, color: '#8fa9b8', plain: true }); // the lobby, set back behind the columns
        for (const su of [-1, 1]) for (const sv of [-1, 1]) add({ u: u + su * (w / 2 - 1), v: cv + sv * (d / 2 - 1), w: 1.4, d: 1.4, h: 7, color: frame, plain: true });
        add({ u, v: cv, w, d, h: h - 7, y0: 7, color: frame, roof: 'flat', windows: 'curtain', glass: pane });
      };
      if (form === 1) { box(cu - 10, 17, 24, H); box(cu + 10, 17, 24, H * 0.72); } // a pair, one shorter
      else box(cu, 30, 25, H);
      break;
    }
    case 6: { // Brutalist
      const conc = ['#b9b2a4', '#a9a498', '#c4bdb0'][(rnd() * 3) | 0];
      if (form === 1) { // an upside-down ziggurat: every stage wider than the one below
        for (let k = 0; k < 3; k++) add({ u: cu + 2, v: cv, w: 24 + k * 6, d: 22 + k * 5, h: H / 3, y0: (k * H) / 3, color: conc, roof: 'flat', windows: k === 2 ? 'bands' : 'grid', glass: '#4d5a66' });
        add({ u: cu - 17, v: cv, w: 6, d: 9, h: H + 5, color: '#a39d90', plain: true });
      } else if (form === 2) { // a slab hung between two cores, banded with concrete fins
        add({ u: cu + 1, v: cv, w: 26, d: 24, h: H, color: conc, roof: 'flat', windows: 'bands', glass: '#4d5a66' });
        for (const su of [-1, 1]) add({ u: cu + 1 + su * 16, v: cv, w: 6, d: 12, h: H + 5, color: '#a39d90', plain: true });
        for (let y = 12; y < H - 4; y += 12.8) add({ u: cu + 1, v: cv, w: 27.4, d: 25.4, h: 1, y0: y, color: '#cfc8ba', plain: true });
      } else { // heavier at the top, the service core standing proud
        const ht = H * 0.78;
        add({ u: cu + 2, v: cv, w: 30, d: 28, h: ht, color: conc, roof: 'flat' });
        add({ u: cu + 2, v: cv, w: 35, d: 33, h: H - ht, y0: ht, color: conc, roof: 'flat', windows: 'bands', glass: '#4d5a66' });
        add({ u: cu - 17, v: cv + 4, w: 7, d: 10, h: H + 6, color: '#a39d90', plain: true }); // the service core
      }
      break;
    }
    case 7: { // twin towers on a podium
      add({ u: cu, v: cv, w: 42, d: 34, h: 12, color: stone, roof: 'flat', windows: 'bands', glass });
      add({ u: cu - 11, v: cv, w: 16, d: 16, h: H, y0: 12, color: glass, roof: 'flat', windows: 'curtain', glass: '#9fd0ee' });
      add({ u: cu + 11, v: cv, w: 16, d: 16, h: H * 0.8, y0: 12, color: glass, roof: 'flat', windows: 'curtain', glass: '#9fd0ee' });
      break;
    }
    case 8: { // Postmodern: granite, and a top with a joke in it
      const granite = ['#c9a08f', '#b9a999', '#c7b08a'][(rnd() * 3) | 0], hs = H * 0.86, copper = '#5fa08a';
      add({ u: cu, v: cv, w: 34, d: 28, h: 9, color: '#8a7f78', roof: 'flat', windows: 'bands', glass: '#3f4f5c' });
      add({ u: cu, v: cv, w: 32, d: 26, h: hs - 9, y0: 9, color: granite, roof: 'flat' });
      if (form === 1) { // a stepped pyramid
        for (let k = 0; k < 4; k++) add({ u: cu, v: cv, w: 26 - k * 6, d: 21 - k * 5, h: H * 0.045, y0: hs + k * H * 0.045, color: k === 3 ? copper : granite, plain: true });
      } else if (form === 2) { // a broken pediment: two gables with a gap between
        add({ u: cu, v: cv, w: 30, d: 24, h: H * 0.05, y0: hs, color: granite, roof: 'flat' });
        for (const su of [-1, 1]) add({ u: cu + su * 9, v: cv, w: 10, d: 24, h: H * 0.05, y0: hs + H * 0.05, color: granite, roof: 'gable', rise: H * 0.08, roofColor: copper, plain: true });
      } else { // one great gable
        add({ u: cu, v: cv, w: 26, d: 22, h: H * 0.07, y0: hs, color: granite, roof: 'flat' });
        add({ u: cu, v: cv, w: 20, d: 22, h: H * 0.07, y0: hs + H * 0.07, color: granite, roof: 'gable', rise: H * 0.09, roofColor: copper, plain: true });
      }
      break;
    }
    case 9: { // glass and a spire
      add({ u: cu, v: cv, w: 26, d: 26, h: H, color: glass, roof: 'flat', windows: 'curtain', glass: '#a8dcf5' });
      add({ u: cu, v: cv, w: 16, d: 16, h: H * 0.12, y0: H, color: glass, roof: 'flat', windows: 'curtain', glass: '#a8dcf5' });
      add({ u: cu, v: cv, w: 1.4, d: 1.4, h: H * 0.3, y0: H * 1.12, color: '#e0e0e0', plain: true });
      break;
    }
    case 10: { // corporate glass box
      const h = H * 0.7;
      add({ u: cu, v: cv, w: 40, d: 34, h, color: '#2e4a63', roof: 'flat', windows: 'curtain', glass });
      add({ u: cu, v: cv, w: 41, d: 35, h: 1.5, y0: h, color: '#c8ccd2', plain: true });
      rooftop(b, rnd, cu, cv, 40, 34, h + 1.5);
      break;
    }
    case 11: { // contemporary glass that changes as it rises
      const stages = 5, pale = ['#a8dcf5', '#b5e3e0', '#c2dcf2'][(rnd() * 3) | 0], lean = rnd() < 0.5 ? 1 : -1;
      if (form === 1) { // a twist: each stage turned a little off the one below
        for (let k = 0; k < stages; k++) add({ u: cu + [0, 1.6, 2.2, 1.6, 0][k] * lean, v: cv + [0, -1.2, 0, 1.2, 2][k], w: 26 - (k % 2) * 3, d: 23 + (k % 2) * 3, h: H / stages, y0: (k * H) / stages, color: glass, roof: 'flat', windows: 'curtain', glass: pale });
      } else if (form === 2) { // a wedge: the top cut on a slope
        add({ u: cu, v: cv, w: 28, d: 24, h: H * 0.7, color: glass, roof: 'flat', windows: 'curtain', glass: pale });
        for (let k = 0; k < 4; k++) add({ u: cu + lean * (k * 3.5), v: cv, w: 28 - k * 7, d: 24, h: H * 0.075, y0: H * 0.7 + k * H * 0.075, color: glass, roof: 'flat', windows: 'curtain', glass: pale });
      } else { // a taper, with a blade at the top
        for (let k = 0; k < stages; k++) add({ u: cu + lean * k * 0.9, v: cv, w: 30 - k * 2.6, d: 27 - k * 2.2, h: H / stages, y0: (k * H) / stages, color: glass, roof: 'flat', windows: 'curtain', glass: pale });
        add({ u: cu + lean * 5.5, v: cv, w: 1, d: 12, h: H * 0.16, y0: H, color: '#e6ecf0', plain: true });
      }
      break;
    }
    default: { // stacked boxes
      const tones = [glass, GLASS_TONES[(rnd() * GLASS_TONES.length) | 0], '#2e4a63', '#3aa1a8'], n = form === 1 ? 4 : 3, gap = 2.4, hb = (H - gap * (n - 1)) / n;
      for (let k = 0; k < n; k++) {
        const y0 = k * (hb + gap), off = (k % 2 ? 1 : -1) * 3, top = form === 2 && k === n - 1; // (form 2: the top box overhangs the rest)
        add({ u: cu + (form === 1 ? 0 : off) + (top ? 2 : 0), v: cv - (form === 1 ? off : off * 0.5), w: top ? 36 : 30, d: top ? 30 : 26, h: hb, y0, color: tones[k], roof: 'flat', windows: 'curtain', glass: '#a8dcf5' });
        if (k < n - 1) add({ u: cu, v: cv, w: 22, d: 19, h: gap, y0: y0 + hb, color: '#27313b', plain: true });
      }
    }
  }
  // Drop-off lane, a few visitor spaces, and an underground garage for most of the staff.
  b.paved.push({ u: 20, v: 25, w: 10, d: 44 });
  for (let k = 0; k < 8; k++) b.spaces.push(localSpace(b, 17.5 + (k % 2) * 5, 10 + Math.floor(k / 2) * 5.4, 0));
  b.jobs = Math.round(100 + H * 2);
  garageRamp(b, 20, 34);
  underground(b, Math.round(b.jobs * 0.6), 20, 34);
}

/**
 * City apartments from one of nine periods (the lower ones only where the
 * block is low enough to have been built that way):
 *
 *  0 Tenement row, 1900: narrow brick walk-ups side by side, cornices, fire escapes, roof tanks
 *  1 Pre-war apartment house, 1925: brick over a limestone base, a penthouse set back, a water tower
 *  2 Garden apartments, 1930s: a stucco U round a planted court
 *  3 Tower in the park, 1955: a plain brick slab standing back on a lawn
 *  4 Brutalist, 1970: concrete, a balcony along every floor, the stair core standing proud
 *  5 Painted slab, 1980s: a slab with a wing and a coloured parapet
 *  6 Postmodern, 1990: brick with pale bays and a stepped skyline
 *  7 Podium and tower, 2010: glass flats rising from a low stone base
 *  8 Five-over-one, 2015: panels in several colours over a concrete ground floor
 *
 * Most come in two or three forms (a pre-war house may be a plain block, an H
 * round an entrance court, or stepped back at the top). All of them park
 * behind and below.
 */
function apartmentLayout(b: Building, rnd: () => number): void {
  const want = forced !== 'filler' ? forced : null;
  forced = null;
  let floors = 5 + ((rnd() * 7) | 0);
  // (asked for a low kind or a tall one: build it at a height that kind was built at)
  if (want) floors = [0, 2, 8].includes(want.style) ? Math.min(floors, 7) : [3, 4, 7].includes(want.style) ? Math.max(floors, 8) : floors;
  const h = floors * 3.2 * Math.min(1.5, towerScale);
  const wall = ['#e8d9c0', '#d6e2e9', '#f1e7d0', '#c9b8a6', '#e3c9b8', '#cfd8c4'][(rnd() * 6) | 0];
  const trim = ['#c0392b', '#2c6fd0', '#1f8a6a', '#7a3fb0', '#d9b23a'][(rnd() * 5) | 0];
  const pick = <T,>(a: T[]) => a[(rnd() * a.length) | 0];
  const add = (k: Building['blocks'][number]) => b.blocks.push(k);
  const drawn = [floors <= 7 ? pick([0, 0, 2, 5, 6, 8, 8, 1]) : pick([1, 3, 3, 4, 4, 5, 6, 7, 7]), (rnd() * 3) | 0]; // most styles come in two or three forms
  const style = want ? want.style : drawn[0], form = want ? want.form : drawn[1];
  b.form = [style, form];
  switch (style) {
    case 0: { // tenement row
      const n = form === 1 ? 4 : 3, wk = 40.5 / n; // (form 1: four narrower houses, each with a stoop)
      for (let k = 0; k < n; k++) {
        const u = -20.25 + wk * (k + 0.5), hk = h + (k === 1 ? 3.2 : 0) - (k === n - 1 ? 3.2 : 0);
        add({ u, v: 12, w: wk - 0.1, d: 15, h: hk, color: pick(BRICK), roof: 'flat' });
        add({ u, v: 4.7, w: wk + 0.3, d: 0.9, h: 1.1, y0: hk - 0.6, color: pick(CORNICE), plain: true });
        add({ u: u + wk * 0.22, v: 4.1, w: Math.min(3.2, wk * 0.3), d: 0.9, h: hk - 6.5, y0: 3.4, color: '#33363b', plain: true }); // fire escape
        if (form === 1) add({ u: u - wk * 0.2, v: 3.4, w: 2.2, d: 2.2, h: 1.1, color: '#b9b2a4', plain: true }); // the stoop
        if (form === 2) add({ u, v: 3.9, w: wk - 1, d: 1.4, h: 0.25, y0: 3.3, color: pick(AWNINGS), plain: true }); // shops along the pavement
        if (rnd() < 0.7) add({ u: u - 3, v: 15, w: 2.6, d: 2.6, h: 3.4, y0: hk + 1.2, color: '#8a5a3c', plain: true });
      }
      break;
    }
    case 1: { // pre-war apartment house
      const brick = pick(BRICK), cornice = pick(CORNICE), base = '#e4dccb';
      const tank = (u: number, v: number, y: number) => {
        for (const [du, dv] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) add({ u: u + du * 1.2, v: v + dv * 1.2, w: 0.3, d: 0.3, h: 3, y0: y, color: '#4a4a4a', plain: true });
        add({ u, v, w: 3.4, d: 3.4, h: 3.6, y0: y + 3, color: '#8a5a3c', plain: true });
      };
      if (form === 1) { // an H: two wings to the street, the entrance in the court between
        add({ u: 0, v: 15.5, w: 40, d: 9, h, color: brick, roof: 'flat' });
        for (const su of [-1, 1]) {
          add({ u: su * 13.5, v: 8, w: 13.6, d: 6.6, h: 6.4, color: base, roof: 'flat' });
          add({ u: su * 13.5, v: 8, w: 13, d: 6, h: h - 6.4, y0: 6.4, color: brick, roof: 'flat' });
          add({ u: su * 13.5, v: 8, w: 14.2, d: 7.2, h: 1, y0: h - 1.2, color: cornice, plain: true });
        }
        add({ u: 0, v: 9.5, w: 5, d: 3, h: 0.3, y0: 3.2, color: '#2f5a4a', plain: true }); // the canopy
        tank(8, 16, h);
      } else if (form === 2) { // the top steps back twice, as the later ones did
        add({ u: 0, v: 13, w: 40.6, d: 15.6, h: 6.4, color: base, roof: 'flat' });
        add({ u: 0, v: 13, w: 40, d: 15, h: h * 0.72 - 6.4, y0: 6.4, color: brick, roof: 'flat' });
        add({ u: 0, v: 13.5, w: 30, d: 12, h: h * 0.16, y0: h * 0.72, color: brick, roof: 'flat' });
        add({ u: 0, v: 14, w: 18, d: 9, h: h * 0.12, y0: h * 0.88, color: brick, roof: 'flat' });
        tank(0, 14, h);
      } else {
        add({ u: 0, v: 13, w: 40.6, d: 15.6, h: 6.4, color: base, roof: 'flat' });
        add({ u: 0, v: 13, w: 40, d: 15, h: h - 6.4, y0: 6.4, color: brick, roof: 'flat' });
        add({ u: 0, v: 13, w: 41.2, d: 16.2, h: 1, y0: h - 1.2, color: cornice, plain: true });
        add({ u: -3, v: 14, w: 26, d: 9, h: 3.4, y0: h, color: brick, roof: 'flat' }); // penthouse
        tank(14, 14, h);
        if (rnd() < 0.5) add({ u: 13, v: 26, w: 14, d: 16, h: h * 0.9, color: brick, roof: 'flat' });
      }
      break;
    }
    case 2: { // garden apartments
      const stucco = pick(['#f1e7d0', '#efe2c4', '#e9dccb', '#f4ecd9']), tile = pick(['#b5553c', '#a6492f', '#8f5a3e']);
      if (form === 1) { // two ranges end-on to the street, a garden walk between them
        for (const su of [-1, 1]) add({ u: su * 12.5, v: 12.5, w: 9, d: 15, h, color: stucco, roof: 'gable', rise: 2.4, roofColor: tile });
        b.trees = [{ u: 0, v: 7, s: 0.9 }, { u: 0, v: 14, s: 1 }];
      } else if (form === 2) { // an L with brick ends
        const brick = pick(BRICK);
        add({ u: -3, v: 16.5, w: 34, d: 8, h, color: stucco, roof: 'hip', rise: 2.2, roofColor: tile });
        add({ u: 15, v: 11, w: 9, d: 16, h, color: brick, roof: 'hip', rise: 2.2, roofColor: tile });
        b.trees = [{ u: -12, v: 7, s: 1 }, { u: 0, v: 8, s: 0.85 }];
      } else { // a U round a court
        add({ u: 0, v: 17, w: 40, d: 7, h, color: stucco, roof: 'hip', rise: 2.2, roofColor: tile });
        for (const su of [-1, 1]) add({ u: su * 16, v: 8.5, w: 8, d: 10, h, color: stucco, roof: 'hip', rise: 2.2, roofColor: tile });
        b.trees = [{ u: -4, v: 8, s: 1 }, { u: 5, v: 9.5, s: 0.85 }];
      }
      break;
    }
    case 3: { // tower in the park
      const brick = pick(['#a8553f', '#9a6b52', '#b86b4a', '#8e4a3a']);
      if (form === 1) { // a cross: four wings off one lift shaft
        add({ u: 2, v: 13, w: 34, d: 9, h, color: brick, roof: 'flat' });
        add({ u: 8, v: 14, w: 9, d: 17, h, color: brick, roof: 'flat' });
        add({ u: 8, v: 13, w: 7, d: 7, h: 3.6, y0: h, color: brick, plain: true });
      } else if (form === 2) { // two point blocks
        for (const [u, f] of [[-11, 1], [10, 0.8]]) {
          add({ u, v: 13, w: 14, d: 13, h: h * f, color: brick, roof: 'flat' });
          add({ u, v: 13, w: 5, d: 5, h: 3.2, y0: h * f, color: brick, plain: true });
        }
      } else { // a slab
        add({ u: -2, v: 15, w: 34, d: 11, h, color: brick, roof: 'flat' });
        add({ u: -2, v: 9.3, w: 5, d: 0.6, h, color: '#d8d2c4', plain: true }); // the stair window strip
        add({ u: -2, v: 15, w: 8, d: 6, h: 3.6, y0: h, color: brick, plain: true }); // lift motor room
      }
      b.trees = [{ u: -18, v: 4, s: 1 }, { u: 0, v: 4.5, s: 0.9 }, { u: 19, v: 5, s: 1 }];
      break;
    }
    case 4: { // brutalist
      const conc = pick(['#bdb6a8', '#aaa598', '#c7c0b2']), slab = '#d2ccc0';
      if (form === 1) { // terraces: every two floors step back from the street
        const steps = Math.max(2, Math.ceil(floors / 2));
        for (let k = 0; k < steps; k++) {
          const y0 = k * 6.4, hk = Math.min(6.4, h - y0);
          if (hk <= 0) break;
          add({ u: 2, v: 13.5 + k * 1.1, w: 36, d: 13 - k * 2.2, h: hk, y0, color: conc, roof: 'flat', windows: 'bands', glass: '#4d5a66' });
        }
        add({ u: -18.5, v: 14, w: 5, d: 9, h: h + 3, color: '#9d978a', plain: true });
      } else if (form === 2) { // balcony boxes, staggered floor by floor
        add({ u: 2, v: 13.5, w: 36, d: 13, h, color: conc, roof: 'flat' });
        for (let f = 1; f * 3.2 < h - 1; f++) for (let k = 0; k < 5; k++) if ((f + k) % 2 === 0) add({ u: -12 + k * 7, v: 6.3, w: 4.6, d: 1.5, h: 1.2, y0: f * 3.2, color: slab, plain: true });
        add({ u: -18.5, v: 13.5, w: 5, d: 9, h: h + 4.5, color: '#9d978a', plain: true });
      } else { // a balcony along every floor
        add({ u: 2, v: 13.5, w: 36, d: 13, h, color: conc, roof: 'flat', windows: 'bands', glass: '#4d5a66' });
        for (let f = 1; f * 3.2 < h; f++) add({ u: 2, v: 6.2, w: 35, d: 1.7, h: 0.4, y0: f * 3.2 - 0.2, color: slab, plain: true });
        add({ u: -18.5, v: 13.5, w: 5, d: 9, h: h + 4.5, color: '#9d978a', plain: true }); // the stair core
      }
      break;
    }
    case 6: { // postmodern brick
      const brick = pick(BRICK), pale = '#e9e2d3';
      if (form === 1) { // gables to the street and a corner turret
        add({ u: 0, v: 13, w: 40, d: 14, h, color: brick, roof: 'flat' });
        for (const u of [-11, 3]) add({ u, v: 9, w: 11, d: 6, h: 2, y0: h, color: brick, roof: 'gable', rise: 3.4, roofColor: '#5d5a57', plain: true });
        add({ u: 17, v: 7.5, w: 7, d: 7, h: h + 4, color: pale, roof: 'hip', rise: 3.5, roofColor: '#5fa08a' });
      } else {
        add({ u: 0, v: 13, w: 40, d: 14, h, color: brick, roof: 'flat' });
        for (const u of form === 2 ? [-10, 10] : [-13, 0, 13]) {
          add({ u, v: 5.4, w: form === 2 ? 7 : 5, d: 1.6, h: h - 3.2, y0: 3.2, color: pale, roof: 'flat' });
          add({ u, v: 12, w: form === 2 ? 11 : 8, d: 12, h: 2.4, y0: h, color: brick, plain: true }); // the stepped skyline
        }
        if (form === 2) add({ u: 0, v: 5.8, w: 6, d: 0.6, h: 6, color: pale, plain: true }); // a tall arched doorway, more or less
      }
      if (rnd() < 0.6) add({ u: 13, v: 26, w: 14, d: 16, h: h * 0.85, color: brick, roof: 'flat' });
      break;
    }
    case 7: { // podium and tower
      const pale = pick(['#a8dcf5', '#b9e0ea', '#c7dff0']), ht = h * 1.35, tone = pick(GLASS_TONES);
      add({ u: 0, v: 13, w: 40, d: 15, h: 7, color: pick(STONE), roof: 'flat', windows: 'bands', glass: '#3f4f5c' });
      const tower = (u: number, w: number, top: number) => {
        add({ u, v: 13, w, d: 14, h: top - 7, y0: 7, color: tone, roof: 'flat', windows: 'curtain', glass: pale });
        for (let f = 3; f * 3.2 < top - 1 && f < 20; f++) add({ u, v: 5.4, w: w * 0.6, d: 1.3, h: 0.3, y0: f * 3.2, color: '#eef1f3', plain: true }); // balconies
        add({ u, v: 13, w: w * 0.4, d: 6, h: 2.6, y0: top, color: '#59626b', plain: true });
      };
      if (form === 1) { tower(-11, 14, ht); tower(9, 14, ht * 0.75); } // two towers, one shorter
      else if (form === 2) { // one tower, with a coloured fin up each side
        tower(-6, 20, ht);
        for (const su of [-1, 1]) add({ u: -6 + su * 10.4, v: 13, w: 0.8, d: 15, h: ht - 4, y0: 7, color: trim, plain: true });
      } else tower(-8, 20, ht);
      break;
    }
    case 8: { // five-over-one
      const tones = [pick(['#d97b4a', '#c9503c', '#e0a13a']), pick(['#e9e4d8', '#d6dde2']), pick(['#4d6f8f', '#5f7f6a', '#555d68'])];
      add({ u: 0, v: 13, w: 40, d: 14, h: 4.6, color: '#8f9299', roof: 'flat', windows: 'bands', glass: '#34425c' });
      if (form === 1) { // two blocks with a bridge of flats across the gap
        for (const su of [-1, 1]) add({ u: su * 12, v: 13, w: 16, d: 14, h: h - 4.6, y0: 4.6, color: tones[su < 0 ? 0 : 2], roof: 'flat' });
        add({ u: 0, v: 14, w: 8, d: 8, h: h - 4.6 - 6.4, y0: 11, color: tones[1], roof: 'flat' });
      } else if (form === 2) { // a corner that rises a floor higher under a tilted roof
        add({ u: -5, v: 13, w: 30, d: 14, h: h - 4.6, y0: 4.6, color: tones[1], roof: 'flat' });
        add({ u: 15, v: 12.5, w: 10, d: 15, h: h - 4.6 + 3.2, y0: 4.6, color: tones[0], roof: 'flat' });
        add({ u: 15, v: 12.5, w: 11.5, d: 16.5, h: 0.5, y0: h + 3.6, color: '#3d444d', plain: true });
        for (const u of [-14, -4]) add({ u, v: 5.7, w: 4, d: 0.8, h: h - 8, y0: 6, color: tones[2], plain: true });
      } else {
        for (let k = 0; k < 4; k++) add({ u: -15 + k * 10, v: 13 - (k % 2 ? 0.5 : 0), w: 10, d: 14 + (k % 2 ? 1 : 0), h: h - 4.6, y0: 4.6, color: tones[k % 3], roof: 'flat' });
      }
      if (rnd() < 0.6) add({ u: 13, v: 26, w: 14, d: 16, h, color: tones[1], roof: 'flat' });
      break;
    }
    default: { // painted slab
      add({ u: 0, v: 13, w: 40, d: 14, h, color: wall, roof: 'flat' });
      if (rnd() < 0.6) add({ u: 13, v: 26, w: 14, d: 16, h: h * 0.85, color: wall, roof: 'flat' }); // L wing
      add({ u: 0, v: 13, w: 41, d: 15, h: 1.2, y0: h, color: trim, plain: true }); // parapet
    }
  }
  stallRows(b, -21, 4, 22, 44);
  b.households = Math.round(floors * 6);
  garageRamp(b, -10, 1);
  underground(b, b.households, -10, 1);
}
const GARAGE_DOOR = '#ece8dd', FRONT_DOORS = ['#6b3f2a', '#2f4a6b', '#7a2a2a', '#2e5a3e'];

// Real suburbs (satellite views of Plano, Frisco): grey and brown shingle hip roofs, a few colourful ones.
const REAL_ROOFS = ['#5d5a57', '#6e655c', '#4f4c4a', '#7a6a5a', '#5b5f66', '#8a7560', '#45494f'];
// Brick, stone and stucco: most Texas tract homes.
const REAL_WALLS = ['#e6d2aa', '#c0674c', '#cf9468', '#f0e4c8', '#d4ccbd', '#f7f3ea', '#bccaa6', '#a8553f'];
const FENCE = '#a9825a', POOL = '#3fb8ea', COPING = '#e8e2d4';

/**
 * A suburban house, modelled on satellite views of Sun Belt suburbs: a big
 * footprint filling most of an 18 m lot (2 m side yards), usually a hip roof in
 * shingle tones, an attached front-loading garage with a double driveway, a
 * fenced back yard (often with a pool) and a street tree out front. Narrow lots
 * around cul-de-sac bulbs get a smaller house.
 */
function houseLayout(b: Building, rnd: () => number): void {
  const wall = rnd() < 0.6 ? REAL_WALLS[(rnd() * REAL_WALLS.length) | 0] : HOUSE_COLORS[(rnd() * HOUSE_COLORS.length) | 0];
  const roof = rnd() < 0.65 ? REAL_ROOFS[(rnd() * REAL_ROOFS.length) | 0] : ROOF_COLORS[(rnd() * ROOF_COLORS.length) | 0];
  const door = FRONT_DOORS[(rnd() * FRONT_DOORS.length) | 0];
  const gs = rnd() < 0.5 ? -1 : 1; // garage side
  const style = rnd(), narrow = b.w < 16;
  const setback = 6.5 + rnd() * 2;
  const roofType: 'hip' | 'gable' = rnd() < 0.7 ? 'hip' : 'gable';
  b.blocks.push({ u: 0, v: 0, w: 0, d: 0, h: 0.01, color: roof }); // roof colour marker (no geometry)
  const side = 2; // side yards
  const W = b.w - 2 * side;
  let back: number; // where the house ends (back yard starts)
  if (narrow) {
    const md = 11 + rnd() * 2, h = style < 0.5 ? 3.5 : 6.2;
    b.blocks.push({ u: 0, v: setback + md / 2, w: W, d: md, h, color: wall, roof: roofType, rise: h > 5 ? 2.6 : 2 });
    b.blocks.push({ u: -gs * W * 0.2, v: setback - 0.06, w: 1.1, d: 0.12, h: 2.1, color: door, plain: true });
    b.blocks.push({ u: gs * W * 0.22, v: setback - 0.06, w: 3, d: 0.12, h: 2.3, color: GARAGE_DOOR, plain: true });
    b.paved.push({ u: gs * W * 0.22, v: setback / 2, w: 3.4, d: setback, color: DRIVEWAY });
    b.spaces.push(localSpace(b, gs * W * 0.22, 2.8, 1), localSpace(b, gs * W * 0.22, setback - 1.2, 1));
    back = setback + md;
  } else {
    const twoStorey = style > 0.55;
    const md = 12 + rnd() * 2.5;
    const gw = 6.4, gd = 7.2;
    // Garage wing sticks forward of the house on the garage side; the house fills the rest of the width.
    const mw = W - gw + 1.5;
    const hu = -gs * (W / 2 - mw / 2), gu = gs * (W / 2 - gw / 2);
    const h = twoStorey ? 6.4 : 3.6;
    b.blocks.push({ u: hu, v: setback + 2 + md / 2, w: mw, d: md, h, color: wall, roof: roofType, rise: twoStorey ? 2.8 : 2.2 });
    b.blocks.push({ u: gu, v: setback + gd / 2, w: gw, d: gd, h: 3.2, color: wall, roof: roofType, rise: 1.6, plain: true, roofColor: roof });
    b.blocks.push({ u: gu, v: setback - 0.06, w: gw - 1.4, d: 0.12, h: 2.3, color: GARAGE_DOOR, plain: true });
    b.blocks.push({ u: hu + gs * mw * 0.15, v: setback + 2 - 0.06, w: 1.1, d: 0.12, h: 2.1, color: door, plain: true });
    b.paved.push({ u: gu, v: setback / 2, w: 5.4, d: setback, color: DRIVEWAY });
    b.spaces.push(localSpace(b, gu - 1.3, setback / 2, 1), localSpace(b, gu + 1.3, setback / 2, 1));
    // Front walk and flower beds.
    b.paved.push({ u: hu + gs * mw * 0.15, v: (setback + 2) / 2, w: 1.2, d: setback + 2, color: COPING, noApron: true });
    const fl = FLOWERS[(rnd() * FLOWERS.length) | 0];
    if (rnd() < 0.7) b.blocks.push({ u: hu - gs * mw * 0.2, v: setback + 1.4, w: mw * 0.35, d: 1, h: 0.5, color: fl, plain: true });
    back = setback + 2 + md;
  }
  // Fenced back yard (wood privacy fence on three sides), sometimes with a pool.
  const yard = b.d - back - 0.3;
  if (yard > 4) {
    const fv = back + yard / 2;
    for (const su of [-1, 1]) b.blocks.push({ u: su * (b.w / 2 - 0.15), v: fv, w: 0.15, d: yard, h: 1.8, color: FENCE, plain: true });
    b.blocks.push({ u: 0, v: b.d - 0.3, w: b.w - 0.3, d: 0.15, h: 1.8, color: FENCE, plain: true });
    if (!narrow && rnd() < 0.28 && yard > 9) {
      const pu = (rnd() - 0.5) * (b.w - 12), pv = back + yard * 0.55;
      b.blocks.push({ u: pu, v: pv, w: 5.6, d: 9, h: 0.06, color: COPING, plain: true });
      b.blocks.push({ u: pu, v: pv, w: 4.4, d: 7.8, h: 0.08, color: POOL, plain: true });
    }
  }
  b.trees = [];
  if (rnd() < 0.6) b.trees.push({ u: (rnd() - 0.5) * (b.w - 6), v: Math.min(b.d - 3, back + 3 + rnd() * Math.max(1, yard - 6)), s: 0.85 + rnd() * 0.45 });
  if (rnd() < 0.55) b.trees.push({ u: -gs * (b.w / 2 - 3), v: 1.2, s: 0.7 + rnd() * 0.3 }); // street tree
}

/** Rows of parking stalls filling a rectangle, cars nose-in, aisles between double rows. */
const ISLAND = '#5d9e3c';

function stallRows(b: Building, u0: number, u1: number, v0: number, v1: number): void {
  const stallW = 2.7, stallD = 5.5, aisle = 7;
  b.paved.push({ u: (u0 + u1) / 2, v: (v0 + v1) / 2, w: u1 - u0, d: v1 - v0, stalls: true });
  const big = u1 - u0 > 30; // big lots get planted islands every ten stalls, as city codes require
  let v = v0 + 1;
  let facing = 1;
  while (v + stallD <= v1 - 0.5) {
    let k = 0;
    for (let u = u0 + 1 + stallW / 2; u <= u1 - 1 - stallW / 2; u += stallW, k++) {
      if (big && k % 11 === 5) {
        b.blocks.push({ u, v: v + stallD / 2, w: stallW - 0.3, d: stallD - 0.3, h: 0.25, color: ISLAND, plain: true });
        (b.trees ??= []).push({ u, v: v + stallD / 2, s: 0.8 });
        continue;
      }
      b.spaces.push(localSpace(b, u, v + stallD / 2, facing));
    }
    v += stallD;
    if (facing === 1) { v += aisle; facing = -1; } else facing = 1;
    if (facing === -1 && v + stallD > v1 - 0.5) break;
  }
}

function localPoint(b: Building, u: number, v: number): V2 {
  return { x: b.ox + b.ux * u + b.vx * v, y: b.oy + b.uy * u + b.vy * v };
}

/** A car position with an arbitrary heading (du, dv) in the lot frame. */
function laneSpot(b: Building, u: number, v: number, du: number, dv: number): Space {
  const p = localPoint(b, u, v);
  return { x: p.x, y: p.y, a: Math.atan2(b.uy * du + b.vy * dv, b.ux * du + b.vx * dv) };
}

function localSpace(b: Building, u: number, v: number, facing: number): Space {
  const p = localPoint(b, u, v);
  return { x: p.x, y: p.y, a: Math.atan2(b.vy * facing, b.vx * facing) };
}

/**
 * A suburban high school, as seen from above anywhere in Texas: a sprawling
 * one/two-storey brick building with a gym, a big parking lot, and a football
 * stadium ringed by a running track, plus a practice diamond.
 */
function schoolLayout(b: Building, rnd: () => number): void {
  const brick = ['#b86b4a', '#c9a77c', '#a8553f', '#d4b896'][(rnd() * 4) | 0];
  const flip = rnd() < 0.5 ? -1 : 1; // stadium side
  // Building: a long classroom wing, a cross wing and a tall gym.
  b.blocks.push({ u: -flip * 12, v: 24, w: 66, d: 18, h: 8, color: brick, roof: 'flat' });
  b.blocks.push({ u: -flip * 36, v: 44, w: 18, d: 30, h: 4.5, color: brick, roof: 'flat' });
  b.blocks.push({ u: -flip * 8, v: 44, w: 28, d: 22, h: 11, color: '#e3dccb', roof: 'flat', plain: true });
  b.blocks.push({ u: -flip * 12, v: 14.5, w: 14, d: 2.5, h: 4, color: '#2c5aa0', plain: true }); // entrance canopy
  b.paved.push({ u: -flip * 12, v: 7, w: 16, d: 14, noApron: true });
  // Parking for staff and seniors.
  const n = b.spaces.length;
  stallRows(b, flip > 0 ? 24 : -54, flip > 0 ? 54 : -24, 3, 40);
  parkCars(b, rnd, n, 0.55);
  b.paved.push({ u: flip * 39, v: 1.5, w: 9, d: 3 });
  // Stadium: track around the football field, home and visitor stands.
  const su = flip * 20, sv = 96;
  b.blocks.push({ u: su, v: sv, w: 38, d: 74, h: 0.06, color: '#b5523b', plain: true });
  b.blocks.push({ u: su, v: sv, w: 24, d: 56, h: 0.09, color: '#3f9c32', plain: true });
  for (const e of [-1, 1]) b.blocks.push({ u: su, v: sv + e * 25, w: 24, d: 6, h: 0.1, color: '#c0392b', plain: true }); // end zones
  for (let k = -3; k <= 3; k++) b.blocks.push({ u: su, v: sv + k * 6, w: 24, d: 0.35, h: 0.11, color: '#f4f4f0', plain: true });
  for (const e of [-1, 1]) for (let r = 0; r < 3; r++) {
    b.blocks.push({ u: su + e * (21.5 + r * 1.4), v: sv, w: 1.4, d: 40, h: 1.2 + r * 1.2, color: r % 2 ? '#a7abb2' : '#8d9198', plain: true });
  }
  b.blocks.push({ u: su + 25.5, v: sv, w: 1.6, d: 14, h: 6.5, color: '#2c5aa0', plain: true }); // press box
  for (const e of [-1, 1]) b.blocks.push({ u: su, v: sv + e * 34, w: 0.6, d: 0.6, h: 8, color: '#f2d64a', plain: true }); // goal posts
  // Practice diamond on the other side.
  const du = -flip * 30, dv = 98;
  b.blocks.push({ u: du, v: dv, w: 30, d: 30, h: 0.06, color: '#4fae3a', plain: true });
  b.blocks.push({ u: du, v: dv + 4, w: 13, d: 13, h: 0.08, color: '#c49a6c', plain: true });
  b.trees = [];
  for (let v = 60; v < b.d - 4; v += 12) b.trees.push({ u: -flip * (b.w / 2 - 3), v, s: 0.9 + rnd() * 0.3 });
  for (let u = -b.w / 2 + 6; u < b.w / 2 - 4; u += 13) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
}

// ---- commercial variety

const STORE_FRONTS = ['#e05a47', '#f2b134', '#4a9b7f', '#8a63c9', '#e8e2d0', '#3f8fd0', '#d9c7a0', '#c46d5e', '#7a9c8e', '#f07ab0'];
const AWNINGS = ['#c0392b', '#1f6fb2', '#2e8b57', '#f2b134', '#6b3fa0', '#ffffff'];
const MALL_NAMES: [string, string, string][] = [
  ['STRIP-O-RAMA', '#e05a47', '#fff6e0'], ['PARKWAY CROSSING', '#2f4f8f', '#ffffff'], ['PLAZA DEL SPRAWL', '#c46d5e', '#fff3d6'],
  ['OAK HOLLOW CENTER', '#2e6b4f', '#f4efe0'], ['SIXLANE SQUARE', '#4a4e5c', '#ffd23f'],
];

/** A row of storefronts with awnings and a parapet, one block per tenant. */
function storefronts(b: Building, rnd: () => number, u0: number, u1: number, v: number, d: number, h: number): void {
  let u = u0;
  while (u < u1 - 6) {
    const w = Math.min(u1 - u, 12 + rnd() * 14);
    const hh = h + (rnd() < 0.3 ? 1.5 : 0);
    b.blocks.push({ u: u + w / 2, v, w: w - 0.3, d, h: hh, color: STORE_FRONTS[(rnd() * STORE_FRONTS.length) | 0], roof: 'flat' });
    b.blocks.push({ u: u + w / 2, v: v - d / 2 - 0.9, w: w - 1.2, d: 1.8, h: 0.25, y0: 3, color: AWNINGS[(rnd() * AWNINGS.length) | 0], plain: true });
    u += w;
  }
}

/** Strip malls: a classic row, an L with a grocery anchor, or a row with a pharmacy pad by the road. */
function stripLayout(b: Building, rnd: () => number): void {
  const [name, bg, fg] = MALL_NAMES[(rnd() * MALL_NAMES.length) | 0];
  const style = (rnd() * 3) | 0;
  if (style === 1) {
    // Grocery anchor at one end, smaller shops beside it.
    const side = rnd() < 0.5 ? -1 : 1;
    b.blocks.push({ u: side * 40, v: 54, w: 38, d: 30, h: 8.5, color: ['#e8e2d0', '#d9c7a0', '#cfd8c4'][(rnd() * 3) | 0], roof: 'flat' });
    b.blocks.push({ u: side * 40, v: 38.4, w: 14, d: 1.2, h: 3, y0: 5.5, color: '#2e8b57', plain: true }); // FRESHCO band
    storefronts(b, rnd, side < 0 ? -20 : -58, side < 0 ? 58 : 20, 58, 18, 6);
  } else storefronts(b, rnd, -58, 58, 58, 18, 6);
  stallRows(b, -58, 58, 6, 46);
  if (style === 2) {
    // Pharmacy pad with its own drive-through window, out by the road.
    b.blocks.push({ u: 44, v: 14, w: 18, d: 14, h: 5.5, color: '#f4f1ea', roof: 'flat' });
    b.blocks.push({ u: 44, v: 14, w: 18.4, d: 14.4, h: 0.8, y0: 5.5, color: '#c0392b', plain: true });
    b.blocks.push({ u: 53.3, v: 14, w: 0.3, d: 3, h: 1.4, y0: 1, color: '#3d4d6b', plain: true });
  }
  b.sign = { text: name, bg, fg };
}

const FAST_FOOD: { name: string; bg: string; fg: string; wall: string; roof: string; type: 'gable' | 'hip' | 'flat' }[] = [
  { name: 'BURGER BARN', bg: '#c9322c', fg: '#f2c14e', wall: '#c9322c', roof: '#f2c14e', type: 'gable' },
  { name: 'TACO HUT', bg: '#6b3fa0', fg: '#ffd23f', wall: '#e8d2a8', roof: '#6b3fa0', type: 'hip' },
  { name: 'CLUCK SHACK', bg: '#c8322c', fg: '#ffffff', wall: '#f4f1ea', roof: '#c8322c', type: 'hip' },
  { name: 'BEAN THERE', bg: '#2e5a3e', fg: '#f4efe0', wall: '#6b4a2e', roof: '#2e5a3e', type: 'flat' },
  { name: 'DONUT WORRY', bg: '#f07ab0', fg: '#ffffff', wall: '#f7e1ea', roof: '#f07ab0', type: 'flat' },
];
const LANE = '#3b3f4b', CURB = '#d6d0c2';

/**
 * Fast food, every one with a drive-through: a lane enters on the right, wraps
 * round the back past a menu board, and leaves past the pickup window on the left.
 */
function fastFoodLayout(b: Building, rnd: () => number, seed = 0): void {
  const f = FAST_FOOD[turn(seed, FAST_FOOD.length)];
  const w = 12 + rnd() * 2, d = 10 + rnd() * 1.5;
  b.blocks.push({ u: 6, v: 30, w, d, h: f.type === 'flat' ? 4.4 : 4.8, color: f.wall, roof: f.type, rise: 2, roofColor: f.roof });
  if (f.type === 'flat') b.blocks.push({ u: 6, v: 30, w: w + 0.4, d: d + 0.4, h: 0.9, y0: 4.4, color: f.roof, plain: true });
  b.blocks.push({ u: 6, v: 30, w: 14.6, d: 11.6, h: 0.01, color: f.roof });
  b.paved.push({ u: 6, v: 30, w: 30, d: 26 });
  stallRows(b, -20, 20, 4, 18);
  // The drive-through lane, painted lighter, with a kerb between it and the building.
  b.blocks.push({ u: 17, v: 31.5, w: 3.6, d: 19, h: 0.07, color: LANE, plain: true });
  b.blocks.push({ u: 6.25, v: 40.5, w: 25.1, d: 3.6, h: 0.07, color: LANE, plain: true });
  b.blocks.push({ u: -4.5, v: 31.5, w: 3.6, d: 19, h: 0.07, color: LANE, plain: true });
  b.blocks.push({ u: 14.6, v: 31, w: 0.5, d: 15, h: 0.2, color: CURB, plain: true });
  b.blocks.push({ u: 6, v: 38.1, w: 17, d: 0.5, h: 0.2, color: CURB, plain: true });
  b.blocks.push({ u: -2.1, v: 31, w: 0.5, d: 15, h: 0.2, color: CURB, plain: true });
  for (const v of [26, 33]) b.blocks.push({ u: 17, v, w: 0.5, d: 2, h: 0.09, color: '#ffffff', plain: true }); // arrows
  for (const v of [35, 27]) b.blocks.push({ u: -4.5, v, w: 0.5, d: 2, h: 0.09, color: '#ffffff', plain: true });
  // Menu board, pickup window with an awning, and a DRIVE THRU sign at the entrance.
  b.blocks.push({ u: 19.6, v: 37, w: 0.4, d: 2.8, h: 2.3, color: '#2b2b2b', plain: true });
  b.blocks.push({ u: 19.6, v: 37, w: 0.5, d: 2.9, h: 0.5, y0: 2.3, color: f.bg, plain: true });
  b.blocks.push({ u: 6 - w / 2 - 0.1, v: 29, w: 0.3, d: 2.6, h: 1.3, y0: 1, color: '#3d4d6b', plain: true });
  b.blocks.push({ u: 6 - w / 2 - 0.6, v: 29, w: 1.3, d: 3.4, h: 0.2, y0: 2.6, color: f.fg === '#ffffff' ? f.bg : f.fg, plain: true });
  b.blocks.push({ u: 17, v: 21.2, w: 0.3, d: 0.3, h: 2, color: '#c8c8c0', plain: true });
  b.blocks.push({ u: 17, v: 21.2, w: 1.6, d: 0.3, h: 0.6, y0: 2, color: f.bg, plain: true });
  b.queue = [
    laneSpot(b, 17, 27, 0, -1), laneSpot(b, 17, 34, 0, -1), laneSpot(b, 13, 40.5, 1, 0), laneSpot(b, 7, 40.5, 1, 0),
    laneSpot(b, 1, 40.5, 1, 0), laneSpot(b, -4.5, 37, 0, 1), laneSpot(b, -4.5, 31, 0, 1), laneSpot(b, -4.5, 25, 0, 1),
  ];
  b.sign = { text: f.name, bg: f.bg, fg: f.fg };
}

// ---- chains: supercenters and gas stations come in brands, each with its own building

/** Which of n looks a building with this seed gets: they come round in turn, so a town gets all of them. */
const turn = (seed: number, n: number) => (((seed | 0) % n) + n) % n;

const SUPERCENTERS = ['MEGAMART', 'COSTLO WHOLESALE', 'BULLSEYE', 'HAMMER DEPOT'];
const GAS_BRANDS = ['GULP GAS', 'SHALE', "PETRO PETE'S", 'QUIK-N-GO'];

/** The brand a building of this kind and seed will be (for kinds that come in brands). */
export function brandOf(kind: BuildingKind, seed: number): string | null {
  const list = kind === 'megamart' ? SUPERCENTERS : kind === 'gas' ? GAS_BRANDS : kind === 'burger' ? FAST_FOOD.map((f) => f.name) : null;
  return list ? list[turn(seed, list.length)] : null;
}

/** The same, as you would write it in a sentence ("Costlo Wholesale"). */
export function brandName(kind: BuildingKind, seed: number): string | null {
  const b = brandOf(kind, seed);
  return b === 'MEGAMART' ? 'MegaMart' : b && b.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_m, p: string, c: string) => p + c.toUpperCase());
}

/** A canopy on four posts (a fuel court, a garden centre's shade). */
function canopy(b: Building, u: number, v: number, w: number, d: number, y: number, color: string): void {
  b.blocks.push({ u, v, w, d, h: 1, y0: y, color, plain: true });
  for (const su of [-1, 1]) for (const sv of [-1, 1]) b.blocks.push({ u: u + su * (w / 2 - 0.8), v: v + sv * (d / 2 - 0.8), w: 0.5, d: 0.5, h: y, color: '#d8d8d2', plain: true });
}

/**
 * Supercenters, by chain. All of them: a big box at the back of a big car
 * park, with a service drive and two loading docks round the side.
 */
function supercenterLayout(b: Building, _rnd: () => number, seed = 0): void {
  const brand = turn(seed, SUPERCENTERS.length);
  let lot = 82; // how far right the car park runs
  if (brand === 0) {
    // MegaMart: the blue box with a yellow porch.
    b.blocks.push({ u: 0, v: 112, w: 120, d: 70, h: 11, color: '#2f63b8', roof: 'flat' });
    b.blocks.push({ u: 0, v: 76, w: 34, d: 4, h: 13, color: '#f4c430', roof: 'flat' });
    b.sign = { text: 'MEGAMART', bg: '#2f63b8', fg: '#f4c430' };
  } else if (brand === 1) {
    // Costlo Wholesale: a plain pale warehouse with a red stripe, the way in at one corner, a tyre centre at the
    // other, and the members' fuel court out in the car park.
    b.blocks.push({ u: 0, v: 112, w: 126, d: 70, h: 12, color: '#e4e1d8', roof: 'flat' });
    b.blocks.push({ u: 0, v: 76.8, w: 126.4, d: 0.5, h: 1.5, y0: 9.4, color: '#d2232a', plain: true });
    b.blocks.push({ u: 0, v: 76.8, w: 126.4, d: 0.5, h: 0.5, y0: 8.6, color: '#1f4f9c', plain: true });
    b.blocks.push({ u: 48, v: 74, w: 26, d: 8, h: 8.5, color: '#c7c3b8', roof: 'flat' }); // entrance
    b.blocks.push({ u: -46, v: 74.5, w: 24, d: 5, h: 6, color: '#b9b5aa', roof: 'flat', plain: true }); // tyre centre
    for (const du of [-8, -2.7, 2.7, 8]) b.blocks.push({ u: -46 + du, v: 71.9, w: 4, d: 0.2, h: 3.6, color: '#3d4350', plain: true });
    lot = 40;
    b.paved.push({ u: 62, v: 41, w: 40, d: 66 });
    canopy(b, 62, 30, 26, 30, 5, '#d2232a');
    for (const du of [-8, 0, 8]) for (const dv of [-9, 0, 9]) b.blocks.push({ u: 62 + du, v: 30 + dv, w: 0.9, d: 3, h: 1.5, color: '#eeeeea', plain: true }); // pumps
    b.sign = { text: 'COSTLO WHOLESALE', bg: '#ffffff', fg: '#d2232a' };
  } else if (brand === 2) {
    // Bullseye: red box, a tall cream entrance, and a row of red balls to keep cars off the pavement.
    b.blocks.push({ u: 0, v: 114, w: 116, d: 64, h: 10, color: '#c8102e', roof: 'flat' });
    b.blocks.push({ u: -26, v: 79, w: 42, d: 6, h: 12.5, color: '#f4efe6', roof: 'flat' });
    b.blocks.push({ u: 30, v: 81.6, w: 60, d: 0.5, h: 1.6, y0: 6.6, color: '#f4efe6', plain: true });
    for (let u = -44; u <= -8; u += 4) b.blocks.push({ u, v: 73.5, w: 1.2, d: 1.2, h: 1.2, color: '#c8102e', plain: true });
    b.trees = [{ u: 12, v: 78, s: 0.9 }, { u: 26, v: 78, s: 1 }, { u: 40, v: 78, s: 0.9 }, { u: 54, v: 78, s: 1 }];
    b.sign = { text: 'BULLSEYE', bg: '#c8102e', fg: '#ffffff' };
  } else {
    // Hammer Depot: a tan shed under an orange band, a lumber canopy on the front, and a fenced garden centre beside it.
    b.blocks.push({ u: -12, v: 112, w: 98, d: 70, h: 11.5, color: '#d8d0bd', roof: 'flat' });
    b.blocks.push({ u: -12, v: 76.8, w: 98.4, d: 0.5, h: 2.2, y0: 8.6, color: '#f96302', plain: true });
    canopy(b, -44, 72.5, 26, 8, 6, '#f96302');
    for (let k = 0; k < 4; k++) b.blocks.push({ u: -52 + k * 5.4, v: 73, w: 4, d: 2.4, h: 1.6, color: k % 2 ? '#c9a66b' : '#b98f52', plain: true }); // stacked timber
    b.blocks.push({ u: 56, v: 112, w: 34, d: 70, h: 0.08, color: '#a9ad9c', plain: true }); // garden centre yard
    canopy(b, 56, 126, 30, 38, 5.5, '#2f7d4f');
    for (const [u, v, w, d] of [[56, 77.2, 34, 0.3], [72.9, 112, 0.3, 70], [56, 146.8, 34, 0.3]]) b.blocks.push({ u, v, w, d, h: 2.6, color: '#3f4a45', plain: true }); // fence
    for (let r = 0; r < 4; r++) for (let k = 0; k < 5; k++) b.blocks.push({ u: 44 + k * 6, v: 82 + r * 6, w: 4, d: 2.2, h: 0.9, color: ['#3f9c4a', '#5cab3e', '#c85a8a', '#e0b23a'][(r + k) % 4], plain: true }); // plants
    b.sign = { text: 'HAMMER DEPOT', bg: '#f96302', fg: '#ffffff' };
  }
  stallRows(b, -82, lot, 8, 74);
  // Goods come in round the side: a service drive and two loading docks.
  b.paved.push({ u: -73, v: 113, w: 12, d: 74 });
  dock(b, -76, 106, 1);
  dock(b, -70.4, 106, 1);
}

/** Gas stations, by brand: a canopy over the pumps (raised on posts when drawn) and a shop, on a paved lot. */
function gasLayout(b: Building, _rnd: () => number, seed = 0): void {
  const brand = turn(seed, GAS_BRANDS.length);
  b.paved.push({ u: 0, v: 20, w: 42, d: 38 });
  const pumps = (us: number[], vs: number[], along: boolean) => {
    for (const u of us) for (const v of vs) {
      b.blocks.push({ u: u + (along ? 0 : 2.6), v: v + (along ? 3 : 0), w: along ? 2.4 : 0.8, d: along ? 0.8 : 2.4, h: 1.5, color: '#eeeeea', plain: true });
      b.spaces.push(localSpace(b, u, v, 1));
    }
  };
  if (brand === 0) {
    b.blocks.push({ u: 0, v: 16, w: 24, d: 12, h: 0.6, color: '#1fa37a', roof: 'flat' }); // canopy
    b.blocks.push({ u: 0, v: 33, w: 16, d: 8, h: 4, color: '#f2f2ee', roof: 'flat' });
    pumps([-8, 0, 8], [12, 20], false);
    b.sign = { text: 'GULP GAS', bg: '#1fa37a', fg: '#ffffff' };
  } else if (brand === 1) {
    // Shale: a long yellow canopy edged in red, and a shop with a red fascia.
    b.blocks.push({ u: 0, v: 15, w: 30, d: 11, h: 0.6, color: '#f7d117', roof: 'flat' });
    b.blocks.push({ u: 0, v: 9.4, w: 30, d: 0.3, h: 1, y0: 4.4, color: '#d8232a', plain: true });
    b.blocks.push({ u: 0, v: 33, w: 22, d: 9, h: 4.2, color: '#f6f0dc', roof: 'flat' });
    b.blocks.push({ u: 0, v: 33, w: 22.4, d: 9.4, h: 1, y0: 4.2, color: '#d8232a', plain: true });
    pumps([-9, 0, 9], [11, 19], false);
    b.sign = { text: 'SHALE', bg: '#f7d117', fg: '#d8232a' };
  } else if (brand === 2) {
    // Petro Pete's: blue canopy, a small shop, and a car wash tunnel beside it.
    b.blocks.push({ u: -4, v: 15, w: 26, d: 12, h: 0.6, color: '#1f5fbf', roof: 'flat' });
    b.blocks.push({ u: -8, v: 33, w: 14, d: 8, h: 4, color: '#eef2f6', roof: 'flat' });
    b.blocks.push({ u: -8, v: 33, w: 14.4, d: 8.4, h: 1, y0: 4, color: '#1f5fbf', plain: true });
    b.blocks.push({ u: 14, v: 30, w: 7, d: 16, h: 4.4, color: '#dfe6ee', roof: 'flat', plain: true }); // car wash
    b.blocks.push({ u: 14, v: 21.9, w: 4.4, d: 0.2, h: 3.2, color: '#2a3344', plain: true });
    b.blocks.push({ u: 14, v: 21.8, w: 7.2, d: 0.3, h: 1, y0: 3.4, color: '#35b6e8', plain: true });
    pumps([-12, -4, 4], [11, 19], false);
    b.sign = { text: "PETRO PETE'S", bg: '#1f5fbf', fg: '#ffffff' };
  } else {
    // Quik-N-Go: more shop than pumps. The canopy runs away from the road down one side, a big store on the other.
    b.blocks.push({ u: -10, v: 19, w: 13, d: 26, h: 0.6, color: '#d2232a', roof: 'flat' });
    b.blocks.push({ u: 11, v: 23, w: 17, d: 26, h: 4.8, color: '#f4f1ea', roof: 'flat' });
    b.blocks.push({ u: 11, v: 23, w: 17.4, d: 26.4, h: 1.1, y0: 4.8, color: '#d2232a', plain: true });
    b.blocks.push({ u: 2.4, v: 23, w: 0.3, d: 10, h: 1.1, y0: 3, color: '#f2b134', plain: true }); // awning over the door
    pumps([-13, -7], [10, 19, 28], true);
    b.sign = { text: 'QUIK-N-GO', bg: '#d2232a', fg: '#ffffff' };
  }
}

// ---- emergency and civic services: each has bays for its own vehicles (see sim/fleets.ts)

/** Police, fire, hospital, cemetery: built by hand, staffed, and the home of a few vehicles that go out on calls. */
export const isService = (k: BuildingKind) => k === 'police' || k === 'fire' || k === 'hospital' || k === 'cemetery';

/** How long the painted bay at a home dock is: a truck's, or the service vehicle's that lives there. */
export const bayLength = (kind: BuildingKind) => (SERVICE[kind] ? SERVICE[kind]!.len + 1.2 : 15);

/** The landfill's garbage trucks park beside the weighbridge. (Also given to landfills from older saves.) */
export function landfillDocks(b: Building): void {
  for (const u of [-24.5, -20.5, -16.5]) dock(b, u, 17, 2);
}

const POLICE_NAMES = ['POLICE DEPT.', 'METRO POLICE', 'COUNTY SHERIFF'], FIRE_NAMES = ['FIRE STATION 1', 'ENGINE CO. 7', 'FIRE & RESCUE'];
const HOSPITAL_NAMES = ['GENERAL HOSPITAL', 'ST. ELSEWHERE MEDICAL', 'MERCY REGIONAL'], CEMETERY_NAMES = ['EVERGREEN CEMETERY', 'ETERNAL REST', 'SHADY ACRES MEMORIAL'];

/** A police station: a two-storey block with a blue band, a garage wing, and patrol cars lined up out front. */
function policeLayout(b: Building, rnd: () => number): void {
  const wall = ['#c9c2b2', '#b9a892', '#d5d8dc'][(rnd() * 3) | 0], flip = rnd() < 0.5 ? -1 : 1;
  b.blocks.push({ u: -flip * 9, v: 38, w: 34, d: 20, h: 8, color: wall, roof: 'flat', windows: 'bands', glass: '#3f5f86' });
  b.blocks.push({ u: -flip * 9, v: 38, w: 34.4, d: 20.4, h: 1, y0: 8, color: '#1f3f7a', plain: true });
  b.blocks.push({ u: flip * 18, v: 38, w: 16, d: 16, h: 5, color: wall, roof: 'flat', plain: true }); // garage
  for (const du of [-4, 4]) b.blocks.push({ u: flip * 18 + du, v: 29.9, w: 5.4, d: 0.2, h: 3.6, color: '#4a5260', plain: true });
  b.blocks.push({ u: -flip * 9, v: 26.5, w: 9, d: 3, h: 0.5, y0: 3.4, color: '#1f3f7a', plain: true }); // porch
  for (const du of [-3.8, 3.8]) b.blocks.push({ u: -flip * 9 + du, v: 25.4, w: 0.4, d: 0.4, h: 3.4, color: '#d8d8d2', plain: true });
  b.blocks.push({ u: -flip * 24, v: 24, w: 0.3, d: 0.3, h: 11, color: '#d8d8d2', plain: true }); // flagpole
  b.blocks.push({ u: -flip * 24 + 1.1, v: 24, w: 2, d: 0.1, h: 1.3, y0: 9.5, color: '#b8201c', plain: true });
  b.paved.push({ u: 0, v: 13, w: 56, d: 26 });
  for (let k = 0; k < 4; k++) dock(b, flip * (10 + k * 3.6), 15, 2);
  for (let k = 0; k < 6; k++) b.spaces.push(localSpace(b, -flip * (4 + k * 3), 9, 1));
  b.trees = [{ u: -flip * 26, v: 50, s: 1 }, { u: flip * 27, v: 50, s: 0.9 }];
  b.sign = { text: POLICE_NAMES[(rnd() * POLICE_NAMES.length) | 0], bg: '#1f3f7a', fg: '#ffffff' };
}

/** A fire station: brick, two tall bay doors with the engines on the apron, a hose tower at the back. */
function fireLayout(b: Building, rnd: () => number): void {
  const brick = ['#a8402f', '#b5553c', '#8e3a2f'][(rnd() * 3) | 0], flip = rnd() < 0.5 ? -1 : 1;
  b.blocks.push({ u: flip * 12, v: 36, w: 24, d: 22, h: 7, color: brick, roof: 'flat', plain: true }); // apparatus bay
  for (const du of [-5.5, 5.5]) {
    b.blocks.push({ u: flip * 12 + du, v: 24.9, w: 7, d: 0.2, h: 5, color: '#e9e4d8', plain: true });
    for (const y of [1.2, 2.4, 3.6]) b.blocks.push({ u: flip * 12 + du, v: 24.85, w: 6.4, d: 0.2, h: 0.7, y0: y, color: '#40566e', plain: true }); // glazed panels
  }
  b.blocks.push({ u: -flip * 13, v: 37, w: 22, d: 18, h: 8.2, color: brick, roof: 'flat', windows: 'bands' }); // quarters
  b.blocks.push({ u: -flip * 13, v: 37, w: 22.4, d: 18.4, h: 0.9, y0: 8.2, color: '#efe9da', plain: true });
  b.blocks.push({ u: -flip * 21, v: 46, w: 5, d: 5, h: 17, color: brick, plain: true }); // hose tower
  b.blocks.push({ u: -flip * 21, v: 46, w: 5.4, d: 5.4, h: 1, y0: 17, color: '#efe9da', plain: true });
  b.paved.push({ u: flip * 12, v: 12.5, w: 28, d: 25 });
  for (const du of [-5.5, 5.5]) dock(b, flip * 12 + du, 15, 2);
  b.paved.push({ u: -flip * 14, v: 9, w: 22, d: 16 });
  for (let k = 0; k < 6; k++) b.spaces.push(localSpace(b, -flip * (5 + k * 3), 8, 1));
  b.sign = { text: FIRE_NAMES[(rnd() * FIRE_NAMES.length) | 0], bg: '#b8201c', fg: '#ffffff' };
}

/** A hospital: a ward tower with a helipad, a lower wing, and an emergency entrance under a red canopy where the ambulances wait. */
function hospitalLayout(b: Building, rnd: () => number): void {
  const wall = ['#e8ecef', '#e6dfd0', '#dfe6e2'][(rnd() * 3) | 0], glass = ['#5b8fb5', '#4f9c94', '#6f86b8'][(rnd() * 3) | 0], H = 26 + ((rnd() * 3) | 0) * 4;
  b.blocks.push({ u: -18, v: 92, w: 60, d: 36, h: H, color: wall, roof: 'flat', windows: 'bands', glass });
  b.blocks.push({ u: -18, v: 92, w: 14, d: 14, h: 0.4, y0: H, color: '#4a5260', plain: true }); // helipad
  for (const [w, d] of [[1, 7], [5, 1]]) b.blocks.push({ u: -18, v: 92, w, d, h: 0.15, y0: H + 0.4, color: '#f4f4f0', plain: true });
  for (const du of [-2.5, 2.5]) b.blocks.push({ u: -18 + du, v: 92, w: 1, d: 7, h: 0.15, y0: H + 0.4, color: '#f4f4f0', plain: true });
  b.blocks.push({ u: -18, v: 73.8, w: 2.2, d: 0.3, h: 7, y0: H - 10, color: '#c8201c', plain: true }); // the cross on the front
  b.blocks.push({ u: -18, v: 73.8, w: 7, d: 0.3, h: 2.2, y0: H - 7.6, color: '#c8201c', plain: true });
  b.blocks.push({ u: 34, v: 90, w: 40, d: 32, h: 13, color: wall, roof: 'flat', windows: 'bands', glass });
  b.blocks.push({ u: 38, v: 66, w: 30, d: 16, h: 6, color: '#d3d9de', roof: 'flat' }); // emergency department
  b.blocks.push({ u: -18, v: 70, w: 22, d: 8, h: 5, color: '#d3d9de', roof: 'flat' }); // main entrance
  canopy(b, 38, 53, 24, 10, 4.6, '#c8201c');
  b.paved.push({ u: 38, v: 31, w: 40, d: 62 });
  for (const du of [-6, 0, 6]) dock(b, 38 + du, 40, 2);
  stallRows(b, -62, 14, 6, 62);
  b.trees = [...(b.trees ?? [])];
  for (let u = -56; u < 60; u += 16) b.trees.push({ u, v: 114, s: 0.9 + rnd() * 0.3 });
  b.sign = { text: HOSPITAL_NAMES[(rnd() * HOSPITAL_NAMES.length) | 0], bg: '#ffffff', fg: '#c8201c' };
}

/** A cemetery: rows of headstones under trees, a small chapel by the gate, and the hearse waiting outside it. */
function cemeteryLayout(b: Building, rnd: () => number): void {
  const stones = ['#c9c9c4', '#b5b3ac', '#dedcd4', '#9c9a94', '#8d8f93'], stone = ['#cfc8b8', '#b9b2a4', '#d9d2c2'][(rnd() * 3) | 0], flip = rnd() < 0.5 ? -1 : 1;
  b.blocks.push({ u: 0, v: 68, w: 104, d: 84, h: 0.06, color: '#6fae52', plain: true }); // lawn
  b.blocks.push({ u: 0, v: 68, w: 3, d: 84, h: 0.08, color: '#d9d2c2', plain: true }); // paths
  b.blocks.push({ u: 0, v: 68, w: 104, d: 3, h: 0.08, color: '#d9d2c2', plain: true });
  for (let v = 31; v < 108; v += 6.5) for (let u = -48; u <= 48; u += 4.2) {
    if (Math.abs(u) < 3 || Math.abs(v - 68) < 3.5 || rnd() < 0.14) continue;
    const kind = rnd();
    if (kind < 0.08) { // a cross
      b.blocks.push({ u, v, w: 0.3, d: 0.3, h: 1.9, color: '#e6e4dc', plain: true }, { u, v, w: 1.1, d: 0.3, h: 0.3, y0: 1.2, color: '#e6e4dc', plain: true });
    } else if (kind < 0.13) b.blocks.push({ u, v, w: 0.9, d: 0.9, h: 2.6 + rnd(), color: stones[(rnd() * stones.length) | 0], plain: true }); // an obelisk
    else b.blocks.push({ u, v, w: 1.1, d: 0.35, h: 0.8 + rnd() * 0.5, color: stones[(rnd() * stones.length) | 0], plain: true });
  }
  b.blocks.push({ u: flip * 30, v: 14, w: 12, d: 18, h: 6.5, color: stone, roof: 'gable', rise: 4.5, roofColor: '#4a4f58' }); // chapel
  b.blocks.push({ u: flip * 30, v: 6.5, w: 3.4, d: 3.4, h: 11, color: stone, roof: 'hip', rise: 4, roofColor: '#4a4f58', plain: true });
  for (const su of [-1, 1]) b.blocks.push({ u: su * 5, v: 25.4, w: 1.4, d: 1.4, h: 3, color: stone, plain: true }); // gate posts
  b.paved.push({ u: -flip * 4, v: 12, w: 46, d: 24 });
  dock(b, flip * 16, 12, 2);
  for (let k = 0; k < 8; k++) b.spaces.push(localSpace(b, -flip * (2 + k * 3), 9, 1));
  b.trees = [];
  for (let k = 0; k < 16; k++) b.trees.push({ u: -46 + rnd() * 92, v: 32 + rnd() * 74, s: 0.9 + rnd() * 0.5 });
  b.sign = { text: CEMETERY_NAMES[(rnd() * CEMETERY_NAMES.length) | 0], bg: '#2f4a3a', fg: '#f4efe0' };
}

// ---- parks, sport and entertainment: places that make the homes around them nicer to live in (see living.ts)

export const isLeisure = (k: BuildingKind) => k === 'park' || k === 'sportsfield' || k === 'stadium' || k === 'cinema' || k === 'amusement';

const PARK_NAMES = ['CITY PARK', 'WILLOW GREEN', 'FOUNDERS PARK', 'MEADOW COMMON'], CINEMA_NAMES = ['CINEPLEX 12', 'STARLITE CINEMAS', 'THE ROXY', 'MEGAPLEX'];
const STADIUM_NAMES = ['SPRAWLVILLE FIELD', 'MEGAMART ARENA', 'MUNICIPAL STADIUM'], FUN_NAMES = ['FUNLAND', 'WONDER PIER', 'THRILL CITY'];
const BRIGHT = ['#e05a47', '#f2b134', '#3f8fd0', '#4a9b7f', '#8a63c9', '#f07ab0'];

/** A neighbourhood park: lawn, paths, a pond, a playground, a bandstand, and a lot of trees. */
function parkLayout(b: Building, rnd: () => number): void {
  const flip = rnd() < 0.5 ? -1 : 1, hw = b.w / 2 - 2;
  // Lawn everywhere but a small car park in one front corner.
  b.blocks.push({ u: 0, v: b.d / 2 + 7, w: b.w - 4, d: b.d - 18, h: 0.06, color: '#74b558', plain: true });
  b.blocks.push({ u: -flip * 13, v: 9, w: b.w - 30, d: 14, h: 0.06, color: '#74b558', plain: true });
  b.paved.push({ u: flip * (hw - 13), v: 8, w: 26, d: 16 });
  for (let k = 0; k < 8; k++) b.spaces.push(localSpace(b, flip * (hw - 2.5 - k * 3), 9, 1));
  b.blocks.push({ u: 0, v: b.d / 2, w: 2.4, d: b.d - 4, h: 0.08, color: '#dcd3bd', plain: true }, { u: 0, v: b.d / 2, w: b.w - 4, d: 2.4, h: 0.08, color: '#dcd3bd', plain: true });
  // Pond, with a paler shore.
  b.blocks.push({ u: flip * hw * 0.52, v: b.d * 0.72, w: 19, d: 15, h: 0.09, color: '#d9d2b8', plain: true }, { u: flip * hw * 0.52, v: b.d * 0.72, w: 16, d: 12, h: 0.11, color: '#4fa9d6', plain: true });
  // Playground: a rubber pad, a climbing frame, a slide and swings.
  const pu = -flip * hw * 0.5, pv = b.d * 0.72;
  b.blocks.push({ u: pu, v: pv, w: 16, d: 12, h: 0.1, color: '#d98f4a', plain: true });
  b.blocks.push({ u: pu - 3, v: pv, w: 3, d: 3, h: 2.2, color: BRIGHT[(rnd() * BRIGHT.length) | 0], plain: true }, { u: pu - 3, v: pv, w: 3.4, d: 3.4, h: 0.3, y0: 2.2, color: '#f2b134', plain: true });
  b.blocks.push({ u: pu + 0.4, v: pv, w: 4, d: 1, h: 1.1, color: '#3f8fd0', plain: true });
  for (const du of [3.5, 6]) b.blocks.push({ u: pu + du, v: pv, w: 0.25, d: 3.4, h: 2.4, color: '#c8443a', plain: true });
  b.blocks.push({ u: pu + 4.75, v: pv, w: 2.8, d: 0.25, h: 0.25, y0: 2.4, color: '#c8443a', plain: true });
  // Bandstand where the paths cross the front lawn.
  canopy(b, -flip * hw * 0.5, b.d * 0.28, 7, 7, 3.2, '#f4efe0');
  b.blocks.push({ u: -flip * hw * 0.5, v: b.d * 0.28, w: 7.6, d: 7.6, h: 0.5, color: '#cfc8b8', plain: true });
  // Flower beds along the main path, and benches.
  for (let v = 8; v < b.d - 6; v += 9) for (const su of [-1, 1]) {
    b.blocks.push({ u: su * 3.4, v, w: 2, d: 4, h: 0.35, color: BRIGHT[(rnd() * BRIGHT.length) | 0], plain: true });
    b.blocks.push({ u: su * 5.6, v: v + 4.5, w: 0.6, d: 1.8, h: 0.5, color: '#7a5a3c', plain: true });
  }
  b.trees = [];
  for (let k = 0; k < Math.round((b.w * b.d) / 130); k++) {
    const u = -hw + rnd() * hw * 2, v = 4 + rnd() * (b.d - 8);
    if (Math.abs(u) < 3 || Math.abs(v - b.d / 2) < 3 || Math.hypot(u - flip * hw * 0.52, v - b.d * 0.72) < 11 || Math.hypot(u - pu, v - pv) < 10 || (v < 18 && u * flip > hw - 28)) continue;
    b.trees.push({ u, v, s: 0.9 + rnd() * 0.6 });
  }
  b.sign = { text: PARK_NAMES[(rnd() * PARK_NAMES.length) | 0], bg: '#2f6f4a', fg: '#f4efe0' };
}

/** A pitch with its lines, at (u, v), `w` across and `d` deep. */
function pitch(b: Building, u: number, v: number, w: number, d: number, grass = '#3f9c32'): void {
  b.blocks.push({ u, v, w, d, h: 0.07, color: grass, plain: true });
  for (let k = 0; k < 6; k++) if (k % 2) b.blocks.push({ u, v: v - d / 2 + (k + 0.5) * (d / 6), w, d: d / 6, h: 0.08, color: '#4aa83c', plain: true }); // mown stripes
  const L = '#f4f4f0';
  for (const [du, dv, lw, ld] of [[0, -d / 2, w, 0.4], [0, d / 2, w, 0.4], [-w / 2, 0, 0.4, d], [w / 2, 0, 0.4, d], [0, 0, w, 0.4]]) b.blocks.push({ u: u + du, v: v + dv, w: lw, d: ld, h: 0.1, color: L, plain: true });
  b.blocks.push({ u, v, w: 6, d: 6, h: 0.09, color: L, plain: true }, { u, v, w: 5.2, d: 5.2, h: 0.1, color: grass, plain: true }); // centre circle, near enough
  for (const e of [-1, 1]) b.blocks.push({ u, v: v + e * (d / 2 - 0.3), w: 5, d: 0.25, h: 2.2, color: L, plain: true }); // goals
}

/** Community sports fields: a football pitch with bleachers, a ball diamond, tennis and basketball courts, a clubhouse. */
function sportsLayout(b: Building, rnd: () => number): void {
  const flip = rnd() < 0.5 ? -1 : 1;
  b.blocks.push({ u: 0, v: b.d / 2 + 8, w: b.w - 4, d: b.d - 20, h: 0.05, color: '#74b558', plain: true });
  pitch(b, flip * 22, 58, 44, 62);
  for (let r = 0; r < 3; r++) b.blocks.push({ u: flip * (46.5 + r * 1.3), v: 58, w: 1.3, d: 34, h: 0.9 + r * 0.9, color: r % 2 ? '#a7abb2' : '#8d9198', plain: true }); // bleachers
  // Ball diamond.
  const du = -flip * 30, dv = 70;
  b.blocks.push({ u: du, v: dv, w: 34, d: 34, h: 0.07, color: '#4fae3a', plain: true }, { u: du, v: dv - 6, w: 15, d: 15, h: 0.09, color: '#c49a6c', plain: true });
  b.blocks.push({ u: du, v: dv - 17.5, w: 12, d: 0.3, h: 3.4, color: '#8d9198', plain: true }); // backstop
  // Courts: two tennis, one basketball.
  for (const k of [0, 1]) {
    const cu = -flip * (20 + k * 18), cv = 36;
    b.blocks.push({ u: cu, v: cv, w: 15, d: 28, h: 0.07, color: '#3a7f5f', plain: true }, { u: cu, v: cv, w: 11, d: 23.8, h: 0.09, color: '#2f6fa8', plain: true }, { u: cu, v: cv, w: 12, d: 0.15, h: 1, color: '#f4f4f0', plain: true });
  }
  b.blocks.push({ u: flip * 22, v: 16, w: 15, d: 9, h: 0.08, color: '#b5523b', plain: true });
  for (const e of [-1, 1]) b.blocks.push({ u: flip * 22 + e * 7, v: 16, w: 0.2, d: 1.8, h: 3, color: '#f4f4f0', plain: true });
  b.blocks.push({ u: 0, v: 26, w: 12, d: 8, h: 4, color: ['#e3dccb', '#c9b8a6', '#d9cdb5'][(rnd() * 3) | 0], roof: 'gable', rise: 2.2, roofColor: '#3f6f8f' }); // clubhouse
  for (const [u, v] of [[flip * 2, 92], [flip * 44, 92], [flip * 2, 26], [flip * 44, 26]]) b.blocks.push({ u, v, w: 0.5, d: 0.5, h: 13, color: '#9aa0a6', plain: true }, { u, v, w: 2.6, d: 0.6, h: 1.2, y0: 13, color: '#f4f4e6', plain: true }); // floodlights
  stallRows(b, -34, 34, 2, 14);
  b.trees = [...(b.trees ?? [])];
  for (let u = -b.w / 2 + 5; u < b.w / 2 - 3; u += 12) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.4 });
  b.sign = { text: ['COMMUNITY SPORTS PARK', 'RECREATION GROUND', 'ATHLETIC FIELDS'][(rnd() * 3) | 0], bg: '#2f6f4a', fg: '#ffffff' };
}

/** A stadium: stepped stands all round a pitch, a roof over the main one, floodlight towers, and a sea of parking. */
function stadiumLayout(b: Building, rnd: () => number): void {
  const team = BRIGHT[(rnd() * BRIGHT.length) | 0], su = 0, sv = 104;
  pitch(b, su, sv, 46, 70);
  b.blocks.push({ u: su, v: sv, w: 58, d: 82, h: 0.05, color: '#b5523b', plain: true }); // running track under the pitch's edge
  for (let r = 0; r < 6; r++) {
    const c = r % 2 ? team : '#d5d8dc', h = 2 + r * 2.2, o = 30.5 + r * 2.4;
    for (const e of [-1, 1]) {
      b.blocks.push({ u: su + e * o, v: sv, w: 2.4, d: 84 + r * 4.8, h, color: c, plain: true }); // long sides
      b.blocks.push({ u: su, v: sv + e * (42.5 + r * 2.4), w: 58 + r * 4.8, d: 2.4, h, color: c, plain: true }); // ends
    }
  }
  b.blocks.push({ u: su - 38, v: sv, w: 15, d: 96, h: 1, y0: 17, color: '#e9ebec', plain: true }, { u: su + 38, v: sv, w: 15, d: 96, h: 1, y0: 17, color: '#e9ebec', plain: true }); // roofs over the side stands
  for (const eu of [-1, 1]) for (const ev of [-1, 1]) b.blocks.push({ u: su + eu * 47, v: sv + ev * 58, w: 1.6, d: 1.6, h: 34, color: '#9aa0a6', plain: true }, { u: su + eu * 47, v: sv + ev * 58, w: 7, d: 1.2, h: 4, y0: 33, color: '#f7f6e4', plain: true });
  b.blocks.push({ u: su, v: 44.5, w: 30, d: 6, h: 9, color: '#d5d8dc', roof: 'flat' }); // the main entrance
  b.blocks.push({ u: su, v: 41.4, w: 30.4, d: 0.3, h: 2.4, y0: 6, color: team, plain: true });
  stallRows(b, -82, 82, 4, 38);
  stallRows(b, -82, -52, 44, 160);
  stallRows(b, 52, 82, 44, 160);
  b.sign = { text: STADIUM_NAMES[(rnd() * STADIUM_NAMES.length) | 0], bg: team, fg: '#ffffff' };
}

/** A multiplex: a big dark box, a bright lobby with a marquee, and a tall fin sign. */
function cinemaLayout(b: Building, rnd: () => number): void {
  const box = ['#4a3f5c', '#3d4a63', '#5c3f47'][(rnd() * 3) | 0], neon = BRIGHT[(rnd() * BRIGHT.length) | 0], flip = rnd() < 0.5 ? -1 : 1;
  b.blocks.push({ u: 0, v: 64, w: 62, d: 34, h: 13, color: box, roof: 'flat', plain: true });
  b.blocks.push({ u: 0, v: 64, w: 62.4, d: 34.4, h: 0.8, y0: 11, color: neon, plain: true });
  b.blocks.push({ u: 0, v: 44, w: 30, d: 8, h: 8, color: '#f4efe0', roof: 'flat', windows: 'curtain', glass: '#7fc3e0' }); // lobby
  b.blocks.push({ u: 0, v: 38.5, w: 34, d: 4, h: 1.4, y0: 4.2, color: neon, plain: true }); // marquee
  b.blocks.push({ u: 0, v: 36.4, w: 30, d: 0.3, h: 1, y0: 4.4, color: '#fff7d6', plain: true });
  b.blocks.push({ u: flip * 19, v: 45, w: 1.4, d: 5, h: 19, color: neon, plain: true }); // the fin
  for (let k = 0; k < 5; k++) b.blocks.push({ u: -24 + k * 12, v: 46.9, w: 4, d: 0.2, h: 5.5, y0: 1.5, color: BRIGHT[(k + 1) % BRIGHT.length], plain: true }); // posters
  stallRows(b, -38, 38, 4, 34);
  b.sign = { text: CINEMA_NAMES[(rnd() * CINEMA_NAMES.length) | 0], bg: neon, fg: '#ffffff' };
}

/** A fairground: a big wheel, a coaster's hills, a carousel, striped tents, and an arch over the gate. */
function amusementLayout(b: Building, rnd: () => number): void {
  const flip = rnd() < 0.5 ? -1 : 1;
  b.blocks.push({ u: 0, v: 76, w: b.w - 6, d: 82, h: 0.06, color: '#d9cfb6', plain: true }); // the midway
  // The wheel: two legs, a hub, and gondolas round the rim.
  const wu = flip * 36, wv = 96, R = 15, top = R + 3.5;
  for (const e of [-1, 1]) b.blocks.push({ u: wu + e * 4, v: wv, w: 0.9, d: 0.9, h: top, color: '#e9ebec', plain: true });
  b.blocks.push({ u: wu, v: wv, w: 9, d: 1.6, h: 1.4, y0: top - 0.7, color: '#c8443a', plain: true });
  for (let k = 0; k < 14; k++) {
    const a = (k / 14) * Math.PI * 2, du = Math.cos(a) * R, y = top + Math.sin(a) * R;
    b.blocks.push({ u: wu + du, v: wv, w: 2.2, d: 2, h: 1.8, y0: y - 0.9, color: BRIGHT[k % BRIGHT.length], plain: true });
    b.blocks.push({ u: wu + du / 2, v: wv, w: Math.max(0.4, Math.abs(du)), d: 0.3, h: 0.3, y0: top + (Math.sin(a) * R) / 2, color: '#d5d8dc', plain: true });
  }
  // The coaster: a track of posts along the back, rising and falling.
  for (let k = 0; k < 26; k++) {
    const u = -flip * 56 + flip * k * 3.4, h = 5 + 9 * Math.abs(Math.sin(k * 0.42)) + (k < 6 ? k * 1.6 : 0);
    b.blocks.push({ u, v: 112, w: 0.5, d: 0.5, h, color: '#f4f4f0', plain: true }, { u, v: 112, w: 3.6, d: 1.6, h: 0.5, y0: h, color: '#c8443a', plain: true });
  }
  // Carousel, tents and stalls.
  b.blocks.push({ u: -flip * 30, v: 70, w: 12, d: 12, h: 3.4, color: '#f7e7b0', roof: 'hip', rise: 4, roofColor: '#e05a47', plain: true });
  for (let k = 0; k < 4; k++) b.blocks.push({ u: -flip * (8 + k * 13), v: 92, w: 9, d: 8, h: 3, color: k % 2 ? '#f4f4f0' : BRIGHT[(k + 2) % BRIGHT.length], roof: 'hip', rise: 3.4, roofColor: k % 2 ? BRIGHT[k % BRIGHT.length] : '#f4f4f0', plain: true });
  for (let k = 0; k < 6; k++) b.blocks.push({ u: -50 + k * 9, v: 52, w: 6, d: 4, h: 2.6, color: BRIGHT[k % BRIGHT.length], roof: 'flat', plain: true });
  // The gate.
  for (const e of [-1, 1]) b.blocks.push({ u: e * 7, v: 40, w: 2, d: 2, h: 8, color: '#f2b134', plain: true });
  b.blocks.push({ u: 0, v: 40, w: 16, d: 2, h: 2.2, y0: 8, color: '#e05a47', plain: true });
  stallRows(b, -62, 62, 4, 34);
  b.sign = { text: FUN_NAMES[(rnd() * FUN_NAMES.length) | 0], bg: '#e05a47', fg: '#fff7d6' };
}

// ---- parking: lots and a garage that the buildings around them share

export const isParking = (k: BuildingKind) => k === 'parking' || k === 'parkinglarge' || k === 'garage';
/** How far apart two lots may be (metres between their edges) and still share a car park across the gap. */
export const PARKING_REACH = 40;

/** Where lot o lies in b's own coordinates: its extent across (u) and back from the road (v). */
function boundsIn(b: Building, o: Building): { u0: number; u1: number; v0: number; v1: number } {
  const us: number[] = [], vs: number[] = [];
  for (const p of lotCorners(o)) { const dx = p.x - b.ox, dy = p.y - b.oy; us.push(dx * b.ux + dy * b.uy); vs.push(dx * b.vx + dy * b.vy); }
  return { u0: Math.min(...us), u1: Math.max(...us), v0: Math.min(...vs), v1: Math.max(...vs) };
}

/** Metres between the edges of two lots (0 where they touch or overlap). */
export function lotGap(b: Building, o: Building): number {
  const r = boundsIn(b, o);
  const du = Math.max(0, r.u0 - b.w / 2, -b.w / 2 - r.u1), dv = Math.max(0, r.v0 - b.d, -r.v1);
  return Math.hypot(du, dv);
}

/**
 * Tarmac across the gap from b to a neighbouring lot o, beside it or behind it (in b's coordinates), so that a
 * car park on one side can be driven to from the other. Null when they are not near enough side by side.
 */
export function padBetween(b: Building, o: Building): Building['paved'][number] | null {
  const r = boundsIn(b, o), hw = b.w / 2;
  const across = (lo: number, hi: number, width: number) => { const a = Math.max(lo, 6), z = Math.min(hi, b.d); return z - a >= 8 ? { mid: (a + z) / 2, len: Math.min(z - a, width) } : null; };
  if (r.u0 >= hw - 1 && r.u0 - hw <= PARKING_REACH) { const o2 = across(r.v0, r.v1, 22); if (o2) return { u: (hw - 1 + r.u0 + 1) / 2, v: o2.mid, w: r.u0 - hw + 2, d: o2.len, noApron: true }; }
  if (r.u1 <= -hw + 1 && -hw - r.u1 <= PARKING_REACH) { const o2 = across(r.v0, r.v1, 22); if (o2) return { u: (-hw + 1 + r.u1 - 1) / 2, v: o2.mid, w: -hw - r.u1 + 2, d: o2.len, noApron: true }; }
  if (r.v0 >= b.d - 1 && r.v0 - b.d <= PARKING_REACH) {
    const a = Math.max(r.u0, -hw), z = Math.min(r.u1, hw);
    if (z - a >= 8) return { u: (a + z) / 2, v: (b.d - 1 + r.v0 + 1) / 2, w: Math.min(z - a, 22), d: r.v0 - b.d + 2, noApron: true };
  }
  return null;
}

/** A surface car park: rows of stalls, lamp posts, a pay booth; the big one has planted islands and trees. */
function parkingLayout(b: Building, rnd: () => number): void {
  const big = b.w > 60;
  stallRows(b, -b.w / 2 + 1.5, b.w / 2 - 1.5, 1.5, b.d - 1.5);
  // (no scenery cars: the stalls are real spaces, and the cars that use them are the ones you see)
  b.blocks.push({ u: -b.w / 2 + 4, v: 3.2, w: 2.4, d: 2.4, h: 2.6, color: '#e8e2d4', roof: 'flat', plain: true }); // pay booth
  b.blocks.push({ u: -b.w / 2 + 4, v: 3.2, w: 2.8, d: 2.8, h: 0.3, y0: 2.6, color: '#1f5fbf', plain: true });
  for (let u = -b.w / 2 + 10; u < b.w / 2 - 4; u += big ? 22 : 18) for (const v of big ? [b.d * 0.33, b.d * 0.7] : [b.d / 2]) {
    b.blocks.push({ u, v, w: 0.35, d: 0.35, h: 8, color: '#9aa0a6', plain: true }, { u, v, w: 1.6, d: 0.5, h: 0.35, y0: 8, color: '#e8e8e2', plain: true });
  }
  b.sign = { text: big ? 'PARK & SHOP' : 'PUBLIC PARKING', bg: '#1f5fbf', fg: '#ffffff' };
}

/** A multi-storey garage: open decks on a dark core, a stair tower, cars on the roof, and its spaces inside. */
function garageLayout(b: Building, rnd: () => number): void {
  const levels = 4 + ((rnd() * 4) | 0), lh = 3.1, gw = b.w - 6, gd = b.d - 8, cu = 0, cv = b.d / 2 + 1;
  b.blocks.push({ u: cu, v: cv, w: gw - 1.2, d: gd - 1.2, h: levels * lh - 0.45, color: '#4b4f57', roof: 'flat', plain: true });
  for (let l = 0; l <= levels; l++) b.blocks.push({ u: cu, v: cv, w: gw, d: gd, h: 0.9, y0: l * lh - (l ? 0.9 : 0), color: ['#d2cdc2', '#cfd3d8', '#d9cfbd'][(rnd() * 3) | 0], plain: true });
  b.blocks.push({ u: cu + gw / 2 - 3, v: cv - gd / 2 + 3, w: 5, d: 5, h: levels * lh + 3, color: '#c7bfae', roof: 'flat', plain: true }); // stair tower
  b.blocks.push({ u: cu - gw / 2 + 6, v: cv - gd / 2 - 0.4, w: 8, d: 0.6, h: 2.2, y0: 2.6, color: '#d9b23a', plain: true }); // PARK band
  const n = b.spaces.length;
  for (let row = 0; row < 4; row++) for (let k = 0; k < Math.floor((gw - 6) / 3); k++) b.spaces.push(localSpace(b, cu - gw / 2 + 3 + k * 3, cv - gd / 2 + 4 + row * (gd - 8) / 3, row % 2 ? -1 : 1));
  parkCars(b, rnd, n, 0.75, levels * lh);
  b.spaces.length = n; // (roof cars are scenery; the decks below hold the real spaces)
  underground(b, levels * 48, cu - gw / 2 + 6, 3);
  b.paved.push({ u: cu - gw / 2 + 6, v: 2.5, w: 9, d: 5 });
  b.sign = { text: ['CITY PARKING', 'PARK HERE', 'GARAGE'][(rnd() * 3) | 0], bg: '#d9b23a', fg: '#20242c' };
}

const POWER_NAMES = ['SPRAWL POWER & LIGHT', 'TRI-COUNTY ELECTRIC', 'VALLEY GENERATING CO.'];
const WATER_NAMES = ['REGIONAL WATER', 'CLEARWATER WORKS', 'MUNICIPAL WATER DISTRICT'];
const LANDFILL_NAMES = ['COUNTY LANDFILL', 'MOUNT TRASHMORE', 'REGIONAL WASTE AUTHORITY'];

const OFFICE_NAMES: [string, string, string][] = [
  ['SYNERGY PARK', '#20303c', '#e8f2f8'], ['PARADIGM POINTE', '#2f4f8f', '#ffffff'], ['LEVERAGE CAMPUS', '#1f6a5a', '#eafff6'], ['CUBICLE COMMONS', '#4a4e5c', '#ffd23f'],
];

/** Office parks: twin mid-rise glass blocks, a low sprawling campus round a lawn, or one big glass box. */
function officeLayout(b: Building, rnd: () => number): void {
  const [name, bg, fg] = OFFICE_NAMES[(rnd() * OFFICE_NAMES.length) | 0];
  const style = (rnd() * 3) | 0;
  if (style === 0) {
    b.blocks.push({ u: -30, v: 92, w: 40, d: 34, h: 26, color: '#8fb4c9', roof: 'flat', windows: 'bands', glass: '#4f7fa8' });
    b.blocks.push({ u: 30, v: 92, w: 40, d: 34, h: 18, color: '#9fc3d6', roof: 'flat', windows: 'bands', glass: '#4f7fa8' });
  } else if (style === 1) {
    const c = ['#d9cdb5', '#c9b8a6', '#e3dccb'][(rnd() * 3) | 0];
    b.blocks.push({ u: 0, v: 104, w: 110, d: 16, h: 9, color: c, roof: 'flat' });
    b.blocks.push({ u: -47, v: 87, w: 16, d: 34, h: 9, color: c, roof: 'flat' });
    b.blocks.push({ u: 47, v: 87, w: 16, d: 34, h: 9, color: c, roof: 'flat' });
    b.blocks.push({ u: 0, v: 88, w: 70, d: 16, h: 0.06, color: '#5d9e3c', plain: true }); // courtyard lawn
    b.trees = [{ u: -20, v: 88, s: 1.1 }, { u: 0, v: 86, s: 1.2 }, { u: 20, v: 89, s: 1 }];
  } else {
    b.blocks.push({ u: 0, v: 92, w: 64, d: 40, h: 22, color: '#2e4a63', roof: 'flat', windows: 'curtain', glass: '#6fb3d9' });
    b.blocks.push({ u: 0, v: 92, w: 65, d: 41, h: 1.2, y0: 22, color: '#c8ccd2', plain: true });
  }
  stallRows(b, -62, 62, 8, 70);
  b.sign = { text: name, bg, fg };
}

const WAREHOUSE_WALLS = ['#cfd6dc', '#d9d4c7', '#c3cbd1', '#dcd8cf'], WAREHOUSE_TRIM = ['#2f6fb0', '#d9822b', '#3f8f6b', '#b8443a'];
const WAREHOUSE_NAMES: [string, string, string][] = [
  ['BOXWORKS LOGISTICS', '#2f4f8f', '#ffffff'], ['SAME-DAY DEPOT', '#d9822b', '#20242c'], ['FULFILLMENT HUB 7', '#20303c', '#ffd23f'], ['PALLET PALACE', '#3f8f6b', '#f4efe0'],
];
const FACTORY_NAMES: [string, string, string][] = [
  ['ACME WIDGETS', '#8e3a2f', '#f4efe0'], ['CONSOLIDATED SPROCKET', '#2e4a63', '#ffffff'], ['LONE STAR GASKET', '#20242c', '#ffd23f'], ['SPRAWLVILLE BOTTLING', '#1f6a5a', '#eafff6'],
];
const TRAILER = '#eef0f1';

/**
 * A distribution warehouse: one big shed with a row of loading docks facing a
 * truck yard, a small office on the corner and staff parking beside it.
 */
function warehouseLayout(b: Building, rnd: () => number): void {
  const wall = WAREHOUSE_WALLS[(rnd() * WAREHOUSE_WALLS.length) | 0], trim = WAREHOUSE_TRIM[(rnd() * WAREHOUSE_TRIM.length) | 0];
  const [name, bg, fg] = WAREHOUSE_NAMES[(rnd() * WAREHOUSE_NAMES.length) | 0];
  b.blocks.push({ u: 6, v: 64, w: 92, d: 58, h: 10.5, color: wall, roof: 'flat' });
  b.blocks.push({ u: 6, v: 34.9, w: 92, d: 0.3, h: 1.2, y0: 8.6, color: trim, plain: true }); // colour band over the dock doors
  b.blocks.push({ u: -41, v: 29, w: 18, d: 10, h: 4.6, color: '#ece7dc', roof: 'flat', windows: 'bands' }); // office
  b.paved.push({ u: 16, v: 17.5, w: 72, d: 35 }); // truck yard
  // Docks along the front of the shed: the building's own trucks, bays for visiting ones, and a few parked trailers.
  for (let k = 0; k < 10; k++) {
    const u = -14 + k * 5.6;
    if (k < 3) dock(b, u, 27, 2);
    else if (k < 6) dock(b, u, 27, 1);
    else if (rnd() < 0.7) b.blocks.push({ u, v: 28.5, w: 2.6, d: 12, h: 2.9, y0: 1.1, color: TRAILER, plain: true });
  }
  stallRows(b, -53, -22, 3, 22);
  b.trees = [];
  for (let u = -b.w / 2 + 6; u < b.w / 2 - 4; u += 14) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
  b.sign = { text: name, bg, fg };
}

/**
 * A factory: a production hall under a saw-tooth roof, a front office, two
 * tall stacks and a tank farm out the back, docks for the trucks.
 */
function factoryLayout(b: Building, rnd: () => number): void {
  const brick = ['#b86b4a', '#a8553f', '#c9a77c', '#9a6b52'][(rnd() * 4) | 0], roof = ['#8d9198', '#7a7f87', '#9aa0a6'][(rnd() * 3) | 0];
  const [name, bg, fg] = FACTORY_NAMES[(rnd() * FACTORY_NAMES.length) | 0];
  for (let k = 0; k < 4; k++) b.blocks.push({ u: 12, v: 42.5 + k * 13, w: 74, d: 13, h: 9, color: brick, roof: 'gable', rise: 3.2, roofColor: roof, windows: 'bands' });
  b.blocks.push({ u: -41, v: 36, w: 24, d: 14, h: 7.4, color: '#e3dccb', roof: 'flat' }); // offices
  for (const [u, h] of [[40, 30], [32, 25]]) {
    b.blocks.push({ u, v: 96, w: 3.2, d: 3.2, h, color: '#a8553f', plain: true });
    b.blocks.push({ u, v: 96, w: 3.5, d: 3.5, h: 2.2, y0: h - 4.5, color: '#efeae0', plain: true });
  }
  for (const [u, v, s, h] of [[-44, 62, 10, 12], [-44, 76, 10, 9], [-32, 69, 7, 14]]) b.blocks.push({ u, v, w: s, d: s, h, color: '#dfe3e6', plain: true }); // tanks
  b.blocks.push({ u: -40, v: 69, w: 26, d: 28, h: 0.07, color: '#b9b3a7', plain: true }); // tank farm pad
  b.paved.push({ u: 20, v: 18, w: 72, d: 36 });
  for (let k = 0; k < 7; k++) {
    const u = -8 + k * 5.6;
    if (k < 2) dock(b, u, 27.5, 2);
    else if (k < 5) dock(b, u, 27.5, 1);
    else if (rnd() < 0.7) b.blocks.push({ u, v: 29, w: 2.6, d: 12, h: 2.9, y0: 1.1, color: TRAILER, plain: true });
  }
  stallRows(b, -58, -22, 3, 24);
  b.trees = [];
  for (let u = -b.w / 2 + 6; u < b.w / 2 - 4; u += 14) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
  b.sign = { text: name, bg, fg };
}

/** A power station: turbine hall, two tall banded stacks, a switchyard out front. */
function powerLayout(b: Building, rnd: () => number): void {
  const hall = ['#b9bec4', '#c9bfae', '#a9b4bd'][(rnd() * 3) | 0], band = ['#c8443a', '#2f6fa8', '#d9822b'][(rnd() * 3) | 0], power = POWER_NAMES[(rnd() * POWER_NAMES.length) | 0];
  b.blocks.push({ u: 8, v: 62, w: 62, d: 34, h: 18, color: hall, roof: 'flat', windows: 'bands', glass: '#5b6b7d' });
  b.blocks.push({ u: -36, v: 58, w: 22, d: 22, h: 9, color: '#cfd3d8', roof: 'flat', plain: true });
  for (const u of [22, 36]) {
    b.blocks.push({ u, v: 88, w: 4.6, d: 4.6, h: 46, color: '#d9d5cc', plain: true });
    for (const y of [34, 40]) b.blocks.push({ u, v: 88, w: 4.9, d: 4.9, h: 3, y0: y, color: band, plain: true });
  }
  b.blocks.push({ u: 14, v: 24, w: 54, d: 20, h: 0.07, color: '#9a968c', plain: true }); // switchyard gravel
  for (let k = 0; k < 6; k++) {
    const u = -8 + k * 9;
    b.blocks.push({ u, v: 24, w: 2.4, d: 2.4, h: 3.2, color: '#8d9198', plain: true });
    b.blocks.push({ u, v: 24, w: 0.4, d: 15, h: 0.4, y0: 6.2, color: '#5b626b', plain: true });
    b.blocks.push({ u, v: 24, w: 0.5, d: 0.5, h: 6.2, color: '#5b626b', plain: true });
  }
  stallRows(b, -52, -26, 3, 24);
  b.trees = [];
  for (let u = -b.w / 2 + 6; u < b.w / 2 - 4; u += 16) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
  b.sign = { text: power, bg: '#20303c', fg: '#ffd23f' };
}

/** A water works: settling basins, a pump house and a tank on legs. */
function waterworksLayout(b: Building, rnd: () => number): void {
  for (const [u, v] of [[-22, 34], [4, 34], [-22, 60], [4, 60]]) {
    b.blocks.push({ u, v, w: 22, d: 22, h: 1.2, color: '#c9c3b6', plain: true });
    b.blocks.push({ u, v, w: 19.5, d: 19.5, h: 0.2, y0: 1.2, color: '#4fa9d6', plain: true });
  }
  const tile = ['#5b7f9a', '#8e4a3a', '#4f6f58'][(rnd() * 3) | 0], water = WATER_NAMES[(rnd() * WATER_NAMES.length) | 0];
  b.blocks.push({ u: 34, v: 36, w: 18, d: 14, h: 6.5, color: ['#e3dccb', '#d9c7a0', '#c9d3d8'][(rnd() * 3) | 0], roof: rnd() < 0.5 ? 'hip' : 'gable', rise: 2.2, roofColor: tile });
  for (const [du, dv] of [[-3, -3], [3, -3], [3, 3], [-3, 3]]) b.blocks.push({ u: 36 + du, v: 64 + dv, w: 0.7, d: 0.7, h: 16, color: '#9aa0a6', plain: true });
  b.blocks.push({ u: 36, v: 64, w: 11, d: 11, h: 6, y0: 16, color: '#dfe6ea', plain: true });
  b.blocks.push({ u: 36, v: 64, w: 11.3, d: 11.3, h: 1.2, y0: 18, color: '#4f93c4', plain: true });
  b.paved.push({ u: 34, v: 14, w: 20, d: 28 });
  for (const u of [28, 31, 34, 37, 40]) b.spaces.push(localSpace(b, u, 12, 1));
  b.trees = [];
  for (let u = -b.w / 2 + 6; u < b.w / 2 - 4; u += 14) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
  b.sign = { text: water, bg: '#2f6fa8', fg: '#ffffff' };
}

/** A landfill: terraces of capped rubbish, an open working face, a gatehouse and a weighbridge. */
function landfillLayout(b: Building, rnd: () => number): void {
  const tiers: [number, number, number, string][] = [[96, 70, 3.5, '#8f9a6a'], [74, 52, 3.5, '#84905f'], [50, 34, 3.2, '#7d745f'], [26, 18, 2.4, '#6f6656']];
  let y = 0;
  for (const [w, d, h, color] of tiers) { b.blocks.push({ u: 4, v: 62, w, d, h, y0: y, color, plain: true }); y += h; }
  for (let k = 0; k < 14; k++) b.blocks.push({ u: 4 + (rnd() - 0.5) * 20, v: 62 + (rnd() - 0.5) * 12, w: 1.5 + rnd() * 2, d: 1.5 + rnd() * 2, h: 0.6 + rnd(), y0: y, color: ['#c8443a', '#e9ebec', '#3b6cb8', '#eebf3f', '#34373d'][(rnd() * 5) | 0], plain: true });
  b.blocks.push({ u: -44, v: 12, w: 9, d: 7, h: 3.4, color: '#e3dccb', roof: 'flat' });
  b.blocks.push({ u: -30, v: 10, w: 4, d: 14, h: 0.12, color: '#8d9198', plain: true }); // weighbridge
  b.paved.push({ u: -30, v: 13, w: 34, d: 26 });
  for (const u of [-44, -41, -38]) b.spaces.push(localSpace(b, u, 22, 1));
  landfillDocks(b);
  b.sign = { text: LANDFILL_NAMES[(rnd() * LANDFILL_NAMES.length) | 0], bg: '#5a5248', fg: '#f4efe0' };
}

const SHOP_FRONTS = ['#d9c7a0', '#7a9c8e', '#c46d5e', '#e0b25a', '#6f7fa8', '#cdb9a0', '#8fa9c4', '#d98f6a'];
const UPPER_WINDOW = '#46597a', PATIO = '#d9cdb5', UMBRELLAS = ['#c0392b', '#1f6fb2', '#2e8b57', '#f2b134'];
const CORNER_NAMES: [string, string, string][] = [
  ['DAILY GRIND', '#5a3a26', '#f4e6cf'], ['CORNER GROCER', '#2e6b4f', '#f4efe0'], ['LUCKY NOODLE', '#b8322c', '#ffe9a8'], ['SCOOPS', '#f07ab0', '#ffffff'],
  ['THE HARDWARE STORE', '#c0392b', '#ffffff'], ['PAGE TURNER BOOKS', '#2f4f8f', '#f4efe0'], ['FRESH CUTS', '#20242c', '#ffd23f'],
];

/** Upper-floor windows on a block's street face (shops only get a shopfront band from the renderer). */
function upperWindows(b: Building, u: number, w: number, vFront: number, y: number): void {
  const n = Math.max(1, Math.floor(w / 3.2));
  for (let k = 0; k < n; k++) b.blocks.push({ u: u - w / 2 + (w / n) * (k + 0.5), v: vFront - 0.07, w: 1.4, d: 0.1, h: 1.5, y0: y, color: UPPER_WINDOW, plain: true });
}

/**
 * Small shops for a street, in one of five forms: a row of little shopfronts, shops with flats above,
 * a corner cafe with a patio, a neighbourhood market with its own few stalls, or a pair of standalone stores.
 */
function shopsLayout(b: Building, rnd: () => number): void {
  const pick = <T,>(a: T[]) => a[(rnd() * a.length) | 0];
  const awning = (u: number, w: number, v: number, y = 3) => b.blocks.push({ u, v: v - 0.9, w: w - 1, d: 1.8, h: 0.25, y0: y, color: pick(AWNINGS), plain: true });
  const rearParking = (v: number, us: number[]) => { b.paved.push({ u: 0, v, w: 36, d: 9, noApron: true }); for (const u of us) b.spaces.push(localSpace(b, u, v, 1)); };
  const style = (rnd() * 5) | 0;
  if (style === 0) { // the classic row
    for (let k = 0; k < 4; k++) b.blocks.push({ u: -15 + k * 10, v: 9, w: 9.6, d: 12, h: 6 + rnd() * 4, color: pick(SHOP_FRONTS), roof: 'flat' });
    rearParking(22, [-15, -9, -3, 3, 9, 15]);
  } else if (style === 1) { // shops with flats above: three taller fronts, cornices, windows upstairs
    for (let k = 0; k < 3; k++) {
      const u = -13 + k * 13, h = 9.5 + ((rnd() * 2) | 0) * 3.2, wall = pick(BRICK);
      b.blocks.push({ u, v: 9, w: 12.6, d: 12, h, color: wall, roof: 'flat' });
      b.blocks.push({ u, v: 9, w: 13, d: 12.4, h: 0.7, y0: h, color: pick(CORNICE), plain: true });
      for (let y = 4.6; y + 1.8 < h; y += 3.2) upperWindows(b, u, 12.6, 3, y);
      awning(u, 12.6, 3);
    }
    rearParking(22, [-15, -9, -3, 3, 9, 15]);
    b.jobs = 24;
  } else if (style === 2) { // corner cafe with a patio, and a neighbour
    const [name, bg, fg] = pick(CORNER_NAMES);
    b.blocks.push({ u: -10, v: 10, w: 17, d: 13, h: 5.2, color: pick(SHOP_FRONTS), roof: 'flat' });
    b.blocks.push({ u: -10, v: 10, w: 17.4, d: 13.4, h: 0.6, y0: 5.2, color: bg, plain: true });
    awning(-10, 17, 3.5);
    b.blocks.push({ u: 10, v: 9, w: 17, d: 11, h: 0.06, color: PATIO, plain: true }); // patio
    for (const [du, dv] of [[-5, -2.5], [0, -2.5], [5, -2.5], [-2.5, 2], [2.5, 2]]) {
      b.blocks.push({ u: 10 + du, v: 9 + dv, w: 1.1, d: 1.1, h: 0.8, color: '#6b4a2e', plain: true }); // table
      b.blocks.push({ u: 10 + du, v: 9 + dv, w: 0.14, d: 0.14, h: 1.6, y0: 0.8, color: '#c8c8c0', plain: true });
      b.blocks.push({ u: 10 + du, v: 9 + dv, w: 2.6, d: 2.6, h: 0.22, y0: 2.4, color: pick(UMBRELLAS), plain: true }); // umbrella
    }
    for (const dv of [-5.3, 5.3]) b.blocks.push({ u: 10, v: 9 + dv, w: 17, d: 0.5, h: 0.7, color: ISLAND, plain: true }); // hedges
    rearParking(22, [-15, -9, -3, 3, 9, 15]);
    b.jobs = 12;
    b.sign = { text: name, bg, fg };
  } else if (style === 3) { // neighbourhood market: one wide store set back behind a few stalls
    const [name, bg, fg] = pick(CORNER_NAMES);
    b.blocks.push({ u: 0, v: 19.5, w: 32, d: 13, h: 5.6, color: pick(['#f4f1ea', '#e8e2d0', '#d9c7a0']), roof: 'flat' });
    b.blocks.push({ u: 0, v: 19.5, w: 32.4, d: 13.4, h: 0.9, y0: 5.6, color: bg, plain: true });
    awning(0, 30, 13);
    for (const [u, c] of [[-11, '#e8842a'], [-8.5, '#c0392b'], [8.5, '#5b9a3a'], [11, '#f2c14e']] as const) b.blocks.push({ u, v: 11.8, w: 1.8, d: 1.1, h: 0.9, color: c, plain: true }); // produce bins
    b.paved.push({ u: 0, v: 5.5, w: 36, d: 11 });
    for (const u of [-13.5, -10.8, -8.1, -5.4, 5.4, 8.1, 10.8, 13.5]) b.spaces.push(localSpace(b, u, 5.6, 1));
    b.jobs = 16;
    b.sign = { text: name, bg, fg };
  } else { // two standalone stores with a shared lot between
    const [name, bg, fg] = pick(CORNER_NAMES);
    b.blocks.push({ u: -12.5, v: 10, w: 13, d: 14, h: 4.8, color: pick(SHOP_FRONTS), roof: 'hip', rise: 1.8, roofColor: pick(REAL_ROOFS) });
    b.blocks.push({ u: 12.5, v: 10, w: 13, d: 14, h: 5.4, color: pick(SHOP_FRONTS), roof: 'flat' });
    b.blocks.push({ u: 12.5, v: 10, w: 13.4, d: 14.4, h: 0.7, y0: 5.4, color: bg, plain: true });
    awning(12.5, 13, 3);
    b.paved.push({ u: 0, v: 13, w: 11, d: 26 });
    for (const v of [6, 11.4, 16.8, 22.2]) { b.spaces.push(localSpace(b, -2.8, v, 1)); b.spaces.push(localSpace(b, 2.8, v, 1)); }
    b.jobs = 14;
    b.sign = { text: name, bg, fg };
  }
}

const PRACTICE_NAMES: [string, string, string][] = [
  ['DEWEY & HOWE, ATTORNEYS', '#20303c', '#e8d9a8'], ['BRIGHT SMILE DENTAL', '#2f8fa8', '#ffffff'], ['LEDGER & SONS CPA', '#2e4a63', '#f4efe0'],
  ['SPRAWL TITLE CO.', '#5a3a26', '#f4e6cf'], ['OAKMONT INSURANCE', '#2e6b4f', '#f4efe0'], ['PIXEL PUSHERS DESIGN', '#7a4a9a', '#ffffff'],
];

/**
 * Shopfronts for whatever frontage there is, from 10 m to 40 m: the building
 * that fills the gap between two bigger ones in a built-up street. It is as
 * many narrow fronts as fit (about one per 9 m), each its own height and
 * colour, shops below and flats above; a short one may be a single storey
 * under a tall sign. A deep lot has a yard behind for deliveries; a shallow
 * one is all building.
 */
function storefrontLayout(b: Building, rnd: () => number): void {
  const pick = <T,>(a: T[]) => a[(rnd() * a.length) | 0];
  const n = Math.max(1, Math.round(b.w / 9.5)), fw = (b.w - 1.2) / n;
  const deep = b.d >= 22, bd = deep ? 12 : Math.max(8, b.d - 4), vc = 3 + bd / 2;
  const sign = n <= 2 && rnd() < 0.3;
  for (let k = 0; k < n; k++) {
    const u = -b.w / 2 + 0.6 + fw * (k + 0.5);
    const h = sign ? 4.8 : 6.4 + ((rnd() * 4) | 0) * 3.2;
    b.blocks.push({ u, v: vc, w: fw - 0.15, d: bd, h, color: pick(rnd() < 0.55 ? BRICK : SHOP_FRONTS), roof: 'flat' });
    if (!sign && rnd() < 0.6) b.blocks.push({ u, v: vc, w: fw + 0.3, d: bd + 0.4, h: 0.6, y0: h - 0.8, color: pick(CORNICE), plain: true });
    for (let y = 4.6; y + 1.8 < h; y += 3.2) upperWindows(b, u, fw - 0.15, 3, y);
    b.blocks.push({ u, v: 2.2, w: fw - 1, d: 1.7, h: 0.25, y0: 3, color: pick(AWNINGS), plain: true });
  }
  if (sign) {
    const [name, bg, fg] = pick(CORNER_NAMES);
    b.blocks.push({ u: 0, v: 3.3, w: b.w - 1.4, d: 0.6, h: 2.2, y0: 4.6, color: bg, plain: true });
    b.sign = { text: name, bg, fg };
  }
  b.jobs = Math.round(n * (sign ? 3 : 4.5));
  // On a lot deeper than a shopfront needs, the stores run back in a lower wing (stock rooms, a workshop), leaving the yard behind.
  const yard = deep && b.d > 34 ? b.d - 12 : 15;
  if (yard > 15) b.blocks.push({ u: 0, v: (15 + yard) / 2, w: b.w - 1.6, d: yard - 15.4, h: 3.6 + ((rnd() * 2) | 0) * 3.2, color: pick(BRICK), roof: 'flat', plain: true });
  if (deep) {
    b.paved.push({ u: 0, v: (yard + b.d) / 2, w: b.w - 2, d: b.d - yard - 1, noApron: true });
    for (let u = -b.w / 2 + 3; u <= b.w / 2 - 3; u += 3.2) b.spaces.push(localSpace(b, u, b.d - 4, 1));
  }
  underground(b, n * 2, 0, b.d - 2); // (and the lane behind takes the rest)
}

/**
 * A walk-up apartment house for whatever frontage there is, from 12 m to 40 m:
 * three to six floors of brick, the other thing that fills a gap in a city
 * street. Three forms: a plain front with a cornice and a stoop, one with
 * bays, one with fire escapes. Wide ones are two or three houses in a row.
 */
function walkupLayout(b: Building, rnd: () => number): void {
  const pick = <T,>(a: T[]) => a[(rnd() * a.length) | 0];
  const n = Math.max(1, Math.round(b.w / 14)), fw = (b.w - 1.2) / n;
  const bd = Math.min(14, Math.max(9, b.d - 9)), vc = 3.5 + bd / 2;
  let homes = 0;
  for (let k = 0; k < n; k++) {
    const u = -b.w / 2 + 0.6 + fw * (k + 0.5), floors = 3 + ((rnd() * 4) | 0), h = floors * 3.2, brick = pick(BRICK), form = (rnd() * 3) | 0;
    b.blocks.push({ u, v: vc, w: fw - 0.15, d: bd, h, color: brick, roof: 'flat' });
    b.blocks.push({ u, v: vc - bd / 2 - 0.3, w: fw + 0.2, d: 0.8, h: 1, y0: h - 0.7, color: pick(CORNICE), plain: true });
    if (form === 1) for (const du of fw > 9 ? [-fw / 4, fw / 4] : [0]) b.blocks.push({ u: u + du, v: vc - bd / 2 - 0.7, w: Math.min(3.4, fw * 0.3), d: 1.4, h: h - 3.2, y0: 3.2, color: '#e9e2d3', roof: 'flat' }); // bays
    if (form === 2) b.blocks.push({ u: u + fw * 0.2, v: vc - bd / 2 - 0.45, w: Math.min(3, fw * 0.3), d: 0.9, h: h - 6.4, y0: 3.4, color: '#33363b', plain: true }); // fire escape
    b.blocks.push({ u: u - fw * 0.2, v: vc - bd / 2 - 1.1, w: 2, d: 2.2, h: 1, color: '#b9b2a4', plain: true }); // the stoop
    if (rnd() < 0.4) b.blocks.push({ u: u - 1, v: vc + 1, w: 2.4, d: 2.4, h: 3.2, y0: h + 1, color: '#8a5a3c', plain: true }); // a roof tank
    homes += Math.max(2, Math.round((fw / 7) * floors * 0.7));
  }
  // On a deep lot the house runs back in a rear wing (more flats), leaving a yard behind.
  const back = vc + bd / 2, yard = b.d > 34 ? b.d - 12 : back;
  if (yard > back + 6) {
    const floors = 2 + ((rnd() * 2) | 0);
    b.blocks.push({ u: 0, v: (back + yard) / 2, w: b.w - 1.6, d: yard - back - 0.4, h: floors * 3.2, color: pick(BRICK), roof: 'flat' });
    homes += Math.max(1, Math.round(((b.w - 1.6) * (yard - back)) / 90 * floors * 0.5));
  }
  b.households = homes;
  if (b.d >= 24) {
    b.paved.push({ u: 0, v: (yard + b.d) / 2 + 0.5, w: b.w - 2, d: b.d - yard - 1, noApron: true });
    for (let u = -b.w / 2 + 3; u <= b.w / 2 - 3; u += 3.2) b.spaces.push(localSpace(b, u, b.d - 4, 1));
  }
  underground(b, Math.ceil(homes * 0.6), 0, b.d - 2);
}

/**
 * Small offices for a street or avenue, in one of four forms: a three-storey brick professional building,
 * a two-storey glass low-rise, a pair of houses turned into practices, or a walk-in clinic.
 */
function smallOfficeLayout(b: Building, rnd: () => number): void {
  const pick = <T,>(a: T[]) => a[(rnd() * a.length) | 0];
  const lotBehind = () => { stallRows(b, -18, 18, 18, 37.5); b.paved.push({ u: 16, v: 9, w: 5, d: 18 }); }; // parking behind, a drive down the side
  const style = (rnd() * 4) | 0;
  if (style === 0) { // brick professional building
    const [name, bg, fg] = pick(PRACTICE_NAMES);
    b.blocks.push({ u: -3, v: 10, w: 26, d: 13, h: 10.6, color: pick(BRICK), roof: 'flat' });
    b.blocks.push({ u: -3, v: 10, w: 26.4, d: 13.4, h: 0.8, y0: 10.6, color: pick(CORNICE), plain: true });
    b.blocks.push({ u: -3, v: 2.9, w: 5, d: 1.6, h: 0.3, y0: 3, color: bg, plain: true }); // entrance canopy
    lotBehind();
    b.jobs = 48;
    b.sign = { text: name, bg, fg };
  } else if (style === 1) { // glass low-rise
    const [name, bg, fg] = pick(OFFICE_NAMES);
    b.blocks.push({ u: -3, v: 10, w: 28, d: 13, h: 7.6, color: pick(['#9fc3d6', '#8fb4c9', '#b9d2de']), roof: 'flat', windows: 'bands', glass: '#4f7fa8' });
    b.blocks.push({ u: -3, v: 10, w: 28.5, d: 13.5, h: 0.5, y0: 7.6, color: '#c8ccd2', plain: true });
    b.blocks.push({ u: -3, v: 3.2, w: 6, d: 0.2, h: 3.1, color: '#34425c', plain: true }); // glazed entrance
    lotBehind();
    b.jobs = 40;
    b.sign = { text: name, bg, fg };
  } else if (style === 2) { // two houses turned into practices, each with a shingle out front
    for (const su of [-1, 1]) {
      const [, bg] = pick(PRACTICE_NAMES);
      b.blocks.push({ u: su * 10, v: 12, w: 13, d: 11, h: 6.2, color: pick(REAL_WALLS), roof: 'hip', rise: 2.4, roofColor: pick(REAL_ROOFS) });
      b.blocks.push({ u: su * 10, v: 6.44, w: 1.2, d: 0.12, h: 2.1, color: pick(FRONT_DOORS), plain: true });
      b.blocks.push({ u: su * 10, v: 3.2, w: 1.2, d: 6.4, h: 0.05, color: COPING, plain: true }); // front walk
      b.blocks.push({ u: su * 10 + 3, v: 2.2, w: 0.2, d: 0.2, h: 1.6, color: '#f4f0e6', plain: true }); // shingle post
      b.blocks.push({ u: su * 10 + 3, v: 2.2, w: 2, d: 0.14, h: 0.8, y0: 1.2, color: bg, plain: true });
    }
    b.paved.push({ u: 0, v: 12, w: 5, d: 24 });
    stallRows(b, -18, 18, 24, 37.5);
    b.trees = [{ u: -17, v: 3, s: 0.8 }, { u: 17, v: 3, s: 0.8 }];
    b.jobs = 14;
  } else { // walk-in clinic: one storey, a coloured band and a cross
    const band = pick(['#2f8fa8', '#c0392b', '#2e8b57']);
    b.blocks.push({ u: -2, v: 11, w: 30, d: 14, h: 4.8, color: '#f4f1ea', roof: 'flat' });
    b.blocks.push({ u: -2, v: 11, w: 30.4, d: 14.4, h: 0.8, y0: 3.9, color: band, plain: true });
    b.blocks.push({ u: -2, v: 2.6, w: 8, d: 3, h: 0.3, y0: 3.2, color: band, plain: true }); // drop-off canopy
    for (const du of [-3.5, 3.5]) b.blocks.push({ u: -2 + du, v: 1.4, w: 0.3, d: 0.3, h: 3.2, color: '#d8d8d2', plain: true });
    b.blocks.push({ u: 9, v: 3.9, w: 0.5, d: 0.12, h: 1.9, y0: 5.4, color: band, plain: true }); // a cross on the parapet
    b.blocks.push({ u: 9, v: 3.9, w: 1.9, d: 0.12, h: 0.5, y0: 6.1, color: band, plain: true });
    lotBehind();
    b.jobs = 30;
    b.sign = { text: pick(['URGENT-ISH CARE', 'WALK-IN CLINIC', 'FAMILY MEDICINE']), bg: band, fg: '#ffffff' };
  }
}

// ---- utilities beyond the first three, schools beyond the high school, and farms (see living.ts)

const pick = <T,>(a: readonly T[], rnd: () => number) => a[(rnd() * a.length) | 0];
const SEWAGE_NAMES = ['WASTEWATER TREATMENT', 'CLEARWATER RECLAMATION', 'BACKSIDE CREEK WORKS', 'MUNICIPAL SANITATION'];

/** A sewage works: settling tanks, aeration lanes, two digesters and an office. */
function sewageLayout(b: Building, rnd: () => number): void {
  for (const [u, v] of [[-26, 30], [-26, 60]]) {
    b.blocks.push({ u, v, w: 24, d: 24, h: 1.6, color: '#bdb6a8', plain: true });
    b.blocks.push({ u, v, w: 21.5, d: 21.5, h: 0.2, y0: 1.6, color: '#7d8a5c', plain: true });
    b.blocks.push({ u, v, w: 21.5, d: 0.5, h: 0.6, y0: 1.8, color: '#8d9198', plain: true }); // the scraper bridge
  }
  for (let k = 0; k < 3; k++) {
    b.blocks.push({ u: 8, v: 26 + k * 12, w: 30, d: 10, h: 1.2, color: '#c9c3b6', plain: true });
    b.blocks.push({ u: 8, v: 26 + k * 12, w: 28, d: 8, h: 0.2, y0: 1.2, color: '#8a7a52', plain: true });
  }
  for (const u of [32, 40]) {
    b.blocks.push({ u, v: 66, w: 7, d: 7, h: 9, color: '#c7ccd2', plain: true });
    b.blocks.push({ u, v: 66, w: 5, d: 5, h: 3, y0: 9, color: '#c7ccd2', plain: true });
  }
  b.blocks.push({ u: 30, v: 14, w: 16, d: 10, h: 4.2, color: pick(['#e3dccb', '#c9d3d8'], rnd), roof: 'flat' });
  b.paved.push({ u: 30, v: 5, w: 22, d: 8 });
  for (const u of [24, 27, 30, 33]) b.spaces.push(localSpace(b, u, 5, 1));
  b.trees = [];
  for (let u = -b.w / 2 + 6; u < b.w / 2 - 4; u += 12) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
  b.sign = { text: pick(SEWAGE_NAMES, rnd), bg: '#3d5a4a', fg: '#f4efe0' };
}

/** One wind turbine at lot position (u, v): a tower, a nacelle, and three tapering blades facing the road. */
function turbine(b: Building, u: number, v: number, turn: number): void {
  const hub = 58;
  b.blocks.push({ u, v, w: 7, d: 7, h: 0.08, color: '#a9a49a', plain: true }); // the gravel pad
  b.blocks.push({ u, v, w: 2.2, d: 2.2, h: hub, color: '#eef0f2', plain: true });
  b.blocks.push({ u, v: v + 1.5, w: 2.6, d: 7, h: 2.8, y0: hub - 1, color: '#e4e7ea', plain: true });
  for (let k = 0; k < 3; k++) {
    const a = Math.PI / 2 + turn + (k * 2 * Math.PI) / 3;
    for (let r = 2; r < 24; r += 2.2) {
      const t = 1.3 - r / 30;
      b.blocks.push({ u: u + Math.cos(a) * r, v: v - 2.3, w: t, d: 0.4, h: t, y0: hub + 0.4 + Math.sin(a) * r, color: '#f4f6f8', plain: true });
    }
  }
}

/** A wind farm: three turbines on a grass lot, a track to each, a small substation by the gate. */
function windLayout(b: Building, rnd: () => number): void {
  [[-28, 36], [10, 70], [32, 30]].forEach(([u, v], k) => {
    b.blocks.push({ u, v: v / 2, w: 3.2, d: v, h: 0.05, color: '#b9b2a4', plain: true });
    turbine(b, u, v, rnd() * 2 + k);
  });
  b.blocks.push({ u: -36, v: 10, w: 12, d: 9, h: 0.07, color: '#9a968c', plain: true });
  for (const du of [-3, 0, 3]) b.blocks.push({ u: -36 + du, v: 10, w: 1.6, d: 1.6, h: 2.6, color: '#8d9198', plain: true });
  b.spaces.push(localSpace(b, -22, 6, 1), localSpace(b, -19, 6, 1));
  b.sign = { text: pick(['BREEZY ACRES WIND', 'TALL GRASS WIND FARM', 'NORTHWIND ENERGY'], rnd), bg: '#2f6fa8', fg: '#ffffff' };
}

/** A solar farm: rows of dark panels on legs, an inverter shed, a fence. */
function solarLayout(b: Building, rnd: () => number): void {
  const rows = Math.floor((b.d - 22) / 7);
  for (let k = 0; k < rows; k++) {
    const v = 20 + k * 7;
    b.blocks.push({ u: 6, v, w: b.w - 26, d: 3.6, h: 0.18, y0: 1.5, color: '#1f3a5c', plain: true });
    b.blocks.push({ u: 6, v: v - 1.9, w: b.w - 26, d: 0.2, h: 0.2, y0: 1.5, color: '#c8ccd2', plain: true }); // the frame's edge
    for (let u = -b.w / 2 + 16; u < b.w / 2 - 6; u += 12) b.blocks.push({ u, v, w: 0.3, d: 0.3, h: 1.5, color: '#8d9198', plain: true });
  }
  b.blocks.push({ u: -b.w / 2 + 8, v: 10, w: 8, d: 6, h: 2.4, color: '#dcdcd4', roof: 'flat', plain: true }); // the inverter shed (low, so the picture in the menu shows the panels)
  for (const s of [-1, 1]) b.blocks.push({ u: s * (b.w / 2 - 1), v: b.d / 2, w: 0.15, d: b.d - 4, h: 2, color: '#9aa0a6', plain: true });
  b.spaces.push(localSpace(b, -b.w / 2 + 8, 3, 1));
  b.sign = { text: pick(['SUNNY SIDE SOLAR', 'BRIGHT ACRES SOLAR', 'HIGH NOON POWER'], rnd), bg: '#f2b134', fg: '#20242c' };
}

/** A hydro station: a concrete dam along the back of the lot, holding back the river, a powerhouse and a switchyard. */
function hydroLayout(b: Building, rnd: () => number): void {
  b.blocks.push({ u: 0, v: b.d - 6, w: b.w, d: 12, h: 16, color: '#c9c5bb', roof: 'flat', plain: true });
  for (let k = -2; k <= 2; k++) b.blocks.push({ u: k * 14, v: b.d - 12.2, w: 8, d: 0.3, h: 12, color: '#b4afa4', plain: true }); // the gates
  b.blocks.push({ u: 0, v: b.d - 17, w: 46, d: 10, h: 0.2, color: '#5fb1dc', plain: true }); // the tailrace
  b.blocks.push({ u: -24, v: 26, w: 26, d: 16, h: 9, color: pick(['#e3dccb', '#c9bfae'], rnd), roof: 'gable', rise: 2.4, roofColor: '#4a4f58' });
  b.blocks.push({ u: 18, v: 18, w: 28, d: 16, h: 0.07, color: '#9a968c', plain: true });
  for (let k = 0; k < 4; k++) {
    b.blocks.push({ u: 8 + k * 7, v: 18, w: 2.2, d: 2.2, h: 3, color: '#8d9198', plain: true });
    b.blocks.push({ u: 8 + k * 7, v: 18, w: 0.4, d: 12, h: 0.4, y0: 6, color: '#5b626b', plain: true });
    b.blocks.push({ u: 8 + k * 7, v: 18, w: 0.5, d: 0.5, h: 6, color: '#5b626b', plain: true });
  }
  b.paved.push({ u: -24, v: 8, w: 22, d: 14 });
  for (const u of [-32, -29, -26]) b.spaces.push(localSpace(b, u, 6, 1));
  b.sign = { text: pick(['FALLS HYDRO', 'RIVER BEND POWER', 'TAILWATER HYDRO'], rnd), bg: '#20303c', fg: '#7fd3ff' };
}

/** A recycling centre: a big shed, bales of paper, plastic and metal, and skips for each. */
function recyclingLayout(b: Building, rnd: () => number): void {
  b.blocks.push({ u: 10, v: 46, w: 54, d: 34, h: 11, color: pick(['#2e7d4f', '#3f6f9f', '#7a8b5a'], rnd), roof: 'gable', rise: 2.5, roofColor: '#c8ccd2', plain: true });
  const bales = ['#4f8fd0', '#e9ebec', '#c8443a', '#eebf3f', '#8d9198', '#b88a5a'];
  for (let k = 0; k < 18; k++) b.blocks.push({ u: -38 + (k % 6) * 3, v: 30 + Math.floor(k / 6) * 3, w: 2.4, d: 2.4, h: 1.6 + (k % 3) * 0.8, color: pick(bales, rnd), plain: true });
  for (let k = 0; k < 4; k++) b.blocks.push({ u: -36 + k * 6, v: 56, w: 5, d: 9, h: 2.2, color: ['#2e8b57', '#1f6fb2', '#f2b134', '#c0392b'][k], plain: true });
  b.paved.push({ u: 0, v: 14, w: b.w - 6, d: 24 });
  for (const u of [-30, -27, -24, -21]) b.spaces.push(localSpace(b, u, 8, 1));
  b.sign = { text: pick(['RE-CYCLE-O-RAMA', 'SECOND LIFE MATERIALS', 'ROUND AGAIN RECYCLING'], rnd), bg: '#2e8b57', fg: '#ffffff' };
}

/** A waste-to-energy plant: a tipping hall, a tall boiler house and one tall stack. Burns rubbish, makes a little power, and smoke. */
function incineratorLayout(b: Building, rnd: () => number): void {
  b.blocks.push({ u: -16, v: 40, w: 40, d: 30, h: 14, color: pick(['#b9bec4', '#c9bfae', '#9fb3c4'], rnd), roof: 'flat', windows: 'bands', glass: '#5b6b7d' });
  b.blocks.push({ u: 18, v: 50, w: 26, d: 26, h: 30, color: '#d9d5cc', roof: 'flat', plain: true });
  b.blocks.push({ u: 36, v: 74, w: 5, d: 5, h: 72, color: '#d9d5cc', plain: true });
  b.blocks.push({ u: 36, v: 74, w: 5.3, d: 5.3, h: 3, y0: 62, color: '#c8443a', plain: true });
  b.blocks.push({ u: -16, v: 24.9, w: 26, d: 0.4, h: 6, color: '#5b626b', plain: true }); // the tipping bays' doors
  b.paved.push({ u: -16, v: 12, w: 40, d: 22 });
  for (const u of [24, 27, 30]) b.spaces.push(localSpace(b, u, 8, 1));
  b.sign = { text: pick(['BURNMORE ENERGY', 'ASHGROVE POWER', 'FURNACE HILL'], rnd), bg: '#4a4e5c', fg: '#ffb347' };
}

/**
 * A data center: two long windowless halls with banks of chillers on the roof, a glass entrance block, cooling
 * towers out the back, a row of backup generators and a substation. It draws a great deal of power and water,
 * and the warm water it lets out turns nearby rivers and lakes murky (see render/murkMesh.ts).
 */
function datacenterLayout(b: Building, rnd: () => number): void {
  const shell = pick(['#e4e6e8', '#d9dcdf', '#e8e4dc'], rnd), trim = pick(['#2f6fa8', '#3a8f9a', '#5b6b7d'], rnd);
  const halls: [number, number][] = [[-24, 52], [30, 40]]; // (u, width) of each hall
  for (const [u, w] of halls) {
    b.blocks.push({ u, v: 56, w, d: 38, h: 11, color: shell, roof: 'flat', plain: true });
    b.blocks.push({ u, v: 36.8, w: w - 2, d: 0.4, h: 0.9, y0: 8.6, color: trim, plain: true }); // a coloured band along the front
    // Chillers on the roof, in rows, each a box with a dark fan on top.
    for (let cu = u - w / 2 + 4; cu <= u + w / 2 - 4; cu += 6) for (const cv of [44, 51, 58, 65]) {
      b.blocks.push({ u: cu, v: cv, w: 4.4, d: 4.4, h: 1.8, y0: 11, color: '#c9ccd0', plain: true });
      b.blocks.push({ u: cu, v: cv, w: 2.6, d: 2.6, h: 0.25, y0: 12.8, color: '#3d4048', plain: true });
    }
  }
  b.blocks.push({ u: -38, v: 25, w: 22, d: 12, h: 7, color: '#8fa7b8', roof: 'flat', windows: 'curtain', glass: '#3d5a73' }); // the entrance
  // Cooling towers out the back, steaming (see render/life.ts).
  for (const u of [-30, -12, 6]) {
    b.blocks.push({ u, v: 88, w: 12, d: 12, h: 13, color: '#cfd4d6', plain: true });
    b.blocks.push({ u, v: 88, w: 12.6, d: 12.6, h: 1.2, y0: 13, color: '#9aa0a6', plain: true });
    b.blocks.push({ u, v: 88, w: 7, d: 7, h: 0.3, y0: 14.2, color: '#3d4048', plain: true });
  }
  // Backup generators along the side, and a substation of transformers on gravel.
  for (let v = 42; v <= 72; v += 7.5) b.blocks.push({ u: 56, v, w: 4, d: 6, h: 3, color: '#5b626b', plain: true });
  b.blocks.push({ u: 38, v: 88, w: 30, d: 20, h: 0.07, color: '#9a968c', plain: true });
  for (const [u, v] of [[30, 84], [38, 84], [46, 84], [30, 92], [38, 92], [46, 92]]) b.blocks.push({ u, v, w: 3, d: 2.4, h: 2.8, color: '#8d9198', plain: true });
  const n = b.spaces.length;
  stallRows(b, -8, 50, 3, 22);
  parkCars(b, rnd, n, 0.35);
  b.trees = [];
  for (let u = -b.w / 2 + 5; u < -28; u += 11) b.trees.push({ u, v: 8, s: 0.9 + rnd() * 0.3 });
  b.sign = { text: pick(['NIMBUS CLOUD', 'DATAVAULT', 'CIRRUS COMPUTE', 'MEGAHASH'], rnd), bg: '#1e2a38', fg: '#7fd6ff' };
}

/** Shipping-container colours. */
const CONTAINERS = ['#c8443a', '#2f63b8', '#2f8a5b', '#e3a02c', '#8a5aa8', '#e9ebec', '#1fa3a3', '#b86b4a', '#5b626b'];

/**
 * A mine: an open pit stepping down in terraces, spoil heaps behind it, a headframe over the shaft, a crusher
 * shed and ore bins with a conveyor between them, and a truck yard out front. It digs ore for the factories.
 */
function mineLayout(b: Building, rnd: () => number): void {
  const pit: [number, number, string][] = [[78, 64, '#9a8a74'], [62, 50, '#86776a'], [46, 36, '#71655a'], [30, 22, '#5c534b'], [14, 10, '#463f39']];
  pit.forEach(([w, d, color], k) => b.blocks.push({ u: 22, v: 72, w, d, h: 0.1 + k * 0.03, color, plain: true }));
  for (const [u, v, s, h] of [[-46, 100, 18, 9], [-28, 108, 14, 6], [52, 108, 16, 7]]) b.blocks.push({ u, v, w: s, d: s * 0.8, h, color: pick(['#a8957a', '#9c8a70', '#b3a184'], rnd), roof: 'hip', rise: h * 0.6, roofColor: '#a8957a', plain: true });
  // The headframe: two legs, the cross head and its wheel, over the shaft.
  for (const du of [-2.5, 2.5]) b.blocks.push({ u: -40 + du, v: 66, w: 1, d: 1, h: 24, color: '#7a2f22', plain: true });
  b.blocks.push({ u: -40, v: 66, w: 7, d: 2, h: 2, y0: 24, color: '#7a2f22', plain: true });
  b.blocks.push({ u: -40, v: 66, w: 0.6, d: 5, h: 5, y0: 25, color: '#3d4048', plain: true });
  b.blocks.push({ u: -40, v: 72, w: 12, d: 8, h: 6, color: '#c9bfae', roof: 'gable', rise: 2, roofColor: '#5b5d63' }); // winding house
  b.blocks.push({ u: -36, v: 40, w: 30, d: 16, h: 10, color: pick(['#b9bec4', '#c9bfae'], rnd), roof: 'gable', rise: 3, roofColor: '#7a7f87', windows: 'bands' }); // crusher
  for (const u of [-8, 2]) b.blocks.push({ u, v: 42, w: 7, d: 7, h: 13, color: '#8d9198', plain: true }); // ore bins
  b.blocks.push({ u: -20, v: 42, w: 18, d: 1.4, h: 1, y0: 9, color: '#5b626b', plain: true }); // conveyor
  b.paved.push({ u: 12, v: 17, w: 64, d: 32 });
  for (let k = 0; k < 6; k++) dock(b, -4 + k * 5.6, 27, k < 2 ? 2 : 1);
  stallRows(b, -62, -24, 3, 22);
  b.sign = { text: pick(['DEEP SEAM MINING', 'IRONRIDGE', 'RED HILL ORE CO.', 'BEDROCK MINERALS'], rnd), bg: '#3d342c', fg: '#f2b134' };
}

/**
 * A logging camp and sawmill: log piles waiting to be cut, a long mill shed, stacks of sawn timber, a log loader,
 * and a stand of trees left behind it. It sends timber to the factories.
 */
function forestryLayout(b: Building, rnd: () => number): void {
  const bark = ['#7a4e2d', '#8a5a36', '#6b4428'], sawn = ['#d9b98a', '#e3c79a', '#cfae7c'];
  for (let k = 0; k < 4; k++) for (let j = 0; j < 3; j++) b.blocks.push({ u: -46 + k * 9, v: 44 + j * 5.5, w: 8, d: 4.6, h: 1.4 + rnd() * 1.4, color: pick(bark, rnd), plain: true }); // log piles
  b.blocks.push({ u: 22, v: 50, w: 52, d: 20, h: 8, color: pick(['#a8553f', '#8a6b4a', '#6f7a5a'], rnd), roof: 'gable', rise: 3, roofColor: '#5b5d63' }); // the mill
  b.blocks.push({ u: -6, v: 50, w: 4, d: 1.2, h: 1, y0: 4, color: '#5b626b', plain: true }); // log deck into the mill
  for (let k = 0; k < 5; k++) b.blocks.push({ u: 6 + k * 9, v: 72, w: 7.5, d: 6, h: 1.6 + (k % 3) * 0.7, color: pick(sawn, rnd), plain: true }); // sawn timber
  b.blocks.push({ u: -20, v: 64, w: 3, d: 3, h: 9, color: '#e3a02c', plain: true }); // the log loader
  b.blocks.push({ u: -20, v: 59, w: 1.2, d: 10, h: 1.2, y0: 8, color: '#e3a02c', plain: true });
  b.paved.push({ u: 10, v: 16, w: 70, d: 30, color: '#b9a98a' });
  for (let k = 0; k < 6; k++) dock(b, -2 + k * 5.6, 26, k < 2 ? 2 : 1);
  for (const u of [-52, -49, -46, -43]) b.spaces.push(localSpace(b, u, 8, 1));
  b.trees = [];
  for (let u = -b.w / 2 + 5; u < b.w / 2 - 4; u += 7) b.trees.push({ u, v: b.d - 4 - rnd() * 6, s: 1 + rnd() * 0.4 });
  b.sign = { text: pick(['TALL PINE LUMBER', 'NORTHWOODS TIMBER', 'SAWDUST & SONS'], rnd), bg: '#3f5a2e', fg: '#f4ead2' };
}

/**
 * A cargo port on the water: a quay along the back where the ships tie up, three gantry cranes reaching out over
 * the water, a yard of stacked containers, a transit shed, the ferry terminal for passengers with its car park,
 * and a truck gate out front. Ships come in from the open sea (see world/outside.ts).
 */
function seaportLayout(b: Building, rnd: () => number): void {
  b.blocks.push({ u: 0, v: b.d - 7, w: b.w, d: 14, h: 1.2, color: '#bdb8ad', plain: true }); // the quay
  for (let k = 0; k < 9; k++) b.blocks.push({ u: -b.w / 2 + 10 + k * 20, v: b.d - 0.6, w: 1.6, d: 1.2, h: 1.8, color: '#3d4048', plain: true }); // bollards
  for (const u of [-40, 10, 60]) { // gantry cranes: legs, a deck, and the boom out over the water
    for (const du of [-7, 7]) for (const dv of [-8, 2]) b.blocks.push({ u: u + du, v: b.d - 10 + dv, w: 1.4, d: 1.4, h: 30, color: '#c8443a', plain: true });
    b.blocks.push({ u, v: b.d - 13, w: 17, d: 14, h: 3, y0: 30, color: '#c8443a', plain: true });
    b.blocks.push({ u, v: b.d + 6, w: 4, d: 46, h: 2, y0: 33, color: '#c8443a', plain: true });
    b.blocks.push({ u, v: b.d - 16, w: 5, d: 5, h: 3, y0: 33, color: '#e9ebec', plain: true }); // the cab
  }
  // The container yard: rows of stacks, one to three high.
  for (let row = 0; row < 5; row++) for (let k = 0; k < 9; k++) {
    if (rnd() < 0.15) continue;
    const high = 1 + ((rnd() * 3) | 0);
    for (let h = 0; h < high; h++) b.blocks.push({ u: -50 + k * 13, v: 62 + row * 11, w: 12, d: 2.5, h: 2.5, y0: h * 2.6, color: pick(CONTAINERS, rnd), plain: true });
  }
  b.blocks.push({ u: 72, v: 70, w: 30, d: 40, h: 10, color: pick(['#9fb3c4', '#c9bfae', '#b9bec4'], rnd), roof: 'gable', rise: 2.5, roofColor: '#7a7f87', windows: 'bands' }); // transit shed
  b.blocks.push({ u: -74, v: 52, w: 26, d: 18, h: 7, color: '#8fa7b8', roof: 'flat', windows: 'curtain', glass: '#3d5a73' }); // ferry terminal
  b.blocks.push({ u: -74, v: 94, w: 4, d: 66, h: 4, y0: 3, color: '#d9d5cc', plain: true }); // its covered walkway to the quay
  b.paved.push({ u: 30, v: 18, w: 110, d: 36 });
  for (let k = 0; k < 10; k++) dock(b, -16 + k * 5.6, 28, k < 4 ? 2 : 1);
  stallRows(b, -88, -40, 3, 40);
  b.sign = { text: pick(['PORT AUTHORITY', 'HARBOR TERMINAL', 'BAYSIDE CONTAINER PORT'], rnd), bg: '#1f3a5f', fg: '#ffffff' };
}

/**
 * A freight rail yard: sidings full of wagons, a locomotive or two, a gantry crane over the container tracks, a
 * station building with a platform for passengers, and a truck gate. Freight comes and goes by the rail line
 * that passes it (a railway or subway line with a station near the yard: see sim/supply.ts).
 */
function railyardLayout(b: Building, rnd: () => number): void {
  const wagons = ['#7a3b2a', '#5b626b', '#2f5fa8', '#3f6f4a', '#8a5a36', '#c9bfae'];
  for (let k = 0; k < 5; k++) {
    const v = 52 + k * 11;
    b.blocks.push({ u: 0, v, w: b.w - 10, d: 3.6, h: 0.12, color: '#8f877a', plain: true }); // ballast
    for (const dv of [-0.72, 0.72]) b.blocks.push({ u: 0, v: v + dv, w: b.w - 10, d: 0.2, h: 0.24, color: '#55585f', plain: true });
    // A train standing on it: a locomotive and a string of wagons.
    let u = -b.w / 2 + 12 + rnd() * 30;
    const end = b.w / 2 - 12 - rnd() * 40;
    if (rnd() < 0.8) { b.blocks.push({ u: u + 9, v, w: 18, d: 3, h: 4.2, y0: 0.4, color: pick(['#c8443a', '#e3a02c', '#2f63b8'], rnd), roof: 'flat', plain: true }); u += 20; }
    for (; u < end; u += 15) b.blocks.push({ u: u + 7, v, w: 14, d: 2.9, h: 3.4, y0: 0.6, color: k === 4 ? pick(CONTAINERS, rnd) : pick(wagons, rnd), plain: true });
  }
  for (const du of [-6, 6]) for (const v of [46, 102]) b.blocks.push({ u: 40 + du, v, w: 1.4, d: 1.4, h: 18, color: '#e3a02c', plain: true }); // gantry
  b.blocks.push({ u: 40, v: 74, w: 14, d: 58, h: 2, y0: 18, color: '#e3a02c', plain: true });
  b.blocks.push({ u: -82, v: 30, w: 30, d: 14, h: 8, color: pick(['#b86b4a', '#c9a77c', '#a8553f'], rnd), roof: 'hip', rise: 3, roofColor: '#4a4f58' }); // the station
  b.blocks.push({ u: -60, v: 41, w: 60, d: 4, h: 0.9, color: '#c9c6bd', plain: true }); // platform
  b.blocks.push({ u: -60, v: 41, w: 52, d: 3, h: 0.3, y0: 3.6, color: '#3f6f9f', plain: true }); // its canopy
  for (let u = -84; u <= -36; u += 12) b.blocks.push({ u, v: 41, w: 0.3, d: 0.3, h: 3.6, color: '#3c4654', plain: true });
  b.paved.push({ u: 30, v: 16, w: 100, d: 30 });
  for (let k = 0; k < 8; k++) dock(b, -6 + k * 5.6, 25, k < 3 ? 2 : 1);
  stallRows(b, -106, -56, 3, 22);
  b.sign = { text: pick(['UNION FREIGHT YARD', 'CENTRAL RAIL TERMINAL', 'JUNCTION YARD'], rnd), bg: '#3a3f48', fg: '#f2b134' };
}

/**
 * An airport: a runway along the length of the lot with a taxiway beside it, an apron where airliners stand at
 * the terminal, a control tower, a cargo shed with docks for the trucks, and a long-stay car park. Planes come
 * in over the edge of the map (see render/freight.ts), and people drive here to fly away.
 */
function airportLayout(b: Building, rnd: () => number): void {
  const rv = b.d - 50;
  b.blocks.push({ u: 0, v: rv, w: b.w - 40, d: 45, h: 0.1, color: '#3d4048', plain: true }); // the runway
  for (let u = -b.w / 2 + 50; u < b.w / 2 - 50; u += 30) b.blocks.push({ u, v: rv, w: 15, d: 0.9, h: 0.13, color: '#f4f2ec', plain: true }); // centre line
  for (const s of [-1, 1]) for (let k = 0; k < 6; k++) b.blocks.push({ u: s * (b.w / 2 - 34), v: rv - 15 + k * 6, w: 18, d: 2.4, h: 0.13, color: '#f4f2ec', plain: true }); // thresholds
  b.blocks.push({ u: 0, v: rv - 52, w: b.w - 100, d: 20, h: 0.1, color: '#55585f', plain: true }); // taxiway
  for (const u of [-b.w / 2 + 60, 0, b.w / 2 - 60]) b.blocks.push({ u, v: rv - 34, w: 20, d: 18, h: 0.1, color: '#55585f', plain: true });
  b.blocks.push({ u: -20, v: 118, w: 260, d: 52, h: 0.09, color: '#8d9198', plain: true }); // the apron
  b.blocks.push({ u: -20, v: 74, w: 180, d: 34, h: 12, color: '#d9dcdf', roof: 'flat', windows: 'curtain', glass: '#3d5a73' }); // terminal
  b.blocks.push({ u: -20, v: 74, w: 186, d: 38, h: 1.2, y0: 12, color: '#f4f2ec', plain: true });
  for (let k = 0; k < 5; k++) b.blocks.push({ u: -100 + k * 40, v: 98, w: 3.5, d: 14, h: 4, y0: 3, color: '#c9ccd0', plain: true }); // jet bridges
  // Airliners at the gates, noses to the terminal: fuselage, wings, tailplane and fin in the airline's colour.
  for (let k = 0; k < 5; k++) {
    if (rnd() < 0.25) continue;
    const u = -100 + k * 40, tail = pick(['#c8443a', '#2f63b8', '#2f8a5b', '#e3a02c', '#1fa3a3'], rnd);
    b.blocks.push({ u, v: 124, w: 4, d: 38, h: 4, y0: 1.2, color: '#f4f2ec', roof: 'flat', plain: true });
    b.blocks.push({ u, v: 126, w: 36, d: 6, h: 0.6, y0: 2.6, color: '#e3e5e8', plain: true });
    b.blocks.push({ u, v: 140, w: 13, d: 3, h: 0.5, y0: 4.6, color: '#e3e5e8', plain: true });
    b.blocks.push({ u, v: 140, w: 0.6, d: 5, h: 6, y0: 5.2, color: tail, plain: true });
  }
  b.blocks.push({ u: 110, v: 70, w: 7, d: 7, h: 32, color: '#e3e5e8', plain: true }); // the control tower
  b.blocks.push({ u: 110, v: 70, w: 11, d: 11, h: 5, y0: 32, color: '#3d5a73', plain: true });
  b.blocks.push({ u: 110, v: 70, w: 12, d: 12, h: 0.8, y0: 37, color: '#e3e5e8', plain: true });
  b.blocks.push({ u: 190, v: 64, w: 76, d: 34, h: 11, color: pick(['#9fb3c4', '#b9bec4'], rnd), roof: 'flat', windows: 'bands' }); // cargo shed
  b.paved.push({ u: 190, v: 23, w: 80, d: 46 });
  for (let k = 0; k < 6; k++) dock(b, 172 + k * 5.6, 40, k < 2 ? 2 : 1);
  b.paved.push({ u: -20, v: 26, w: 200, d: 12 }); // the drop-off road
  stallRows(b, -255, -120, 3, 92);
  b.sign = { text: pick(['INTERNATIONAL AIRPORT', 'REGIONAL AIRPORT', 'SKYPORT'], rnd), bg: '#1e2a38', fg: '#ffffff' };
}

/** An elementary school: one storey of brick round a courtyard, a playground and a small field. */
function primaryLayout(b: Building, rnd: () => number): void {
  const brick = pick(['#b86b4a', '#c9a77c', '#a8553f', '#d4b896'], rnd);
  b.blocks.push({ u: -10, v: 30, w: 46, d: 12, h: 4.6, color: brick, roof: 'flat' });
  b.blocks.push({ u: -27, v: 48, w: 12, d: 24, h: 4.6, color: brick, roof: 'flat' });
  b.blocks.push({ u: 8, v: 44, w: 14, d: 14, h: 7, color: '#e3dccb', roof: 'flat', plain: true }); // the gym
  b.blocks.push({ u: -10, v: 23.4, w: 8, d: 1.6, h: 0.3, y0: 3, color: '#2c5aa0', plain: true });
  b.blocks.push({ u: -6, v: 68, w: 26, d: 16, h: 0.06, color: '#3f9c32', plain: true }); // the field
  b.blocks.push({ u: 26, v: 64, w: 16, d: 16, h: 0.06, color: '#c49a6c', plain: true }); // the playground
  for (const [u, v, c] of [[22, 60, '#c0392b'], [30, 67, '#f2b134'], [24, 69, '#2c5aa0']] as const) b.blocks.push({ u, v, w: 2.5, d: 2.5, h: 2.4, color: c, plain: true });
  const n = b.spaces.length;
  stallRows(b, -36, 36, 3, 20);
  parkCars(b, rnd, n, 0.5);
  b.trees = [];
  for (let u = -b.w / 2 + 5; u < b.w / 2 - 4; u += 12) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
  b.sign = { text: `${pick(['MAPLE', 'LINCOLN', 'WASHINGTON', 'PINE HILL', 'RIVERSIDE'], rnd)} ELEMENTARY`, bg: '#2c5aa0', fg: '#ffffff' };
}

/** A community college: three brick halls round a quad, a glass library, and a big car park. */
function collegeLayout(b: Building, rnd: () => number): void {
  const brick = pick(['#a8553f', '#9a6b52', '#c9a77c'], rnd);
  b.blocks.push({ u: 20, v: 74, w: 70, d: 18, h: 13, color: brick, roof: 'flat' });
  for (const s of [-1, 1]) b.blocks.push({ u: 20 + s * 30, v: 104, w: 16, d: 40, h: 10, color: brick, roof: 'flat' });
  b.blocks.push({ u: 20, v: 124, w: 34, d: 18, h: 9, color: '#8fb4c9', roof: 'flat', windows: 'curtain', glass: '#4f7fa8' });
  b.blocks.push({ u: 20, v: 102, w: 40, d: 24, h: 0.06, color: '#4fae3a', plain: true }); // the quad
  b.blocks.push({ u: 20, v: 102, w: 2, d: 24, h: 0.08, color: '#d9cdb5', plain: true });
  const n = b.spaces.length;
  stallRows(b, -72, 70, 3, 60);
  parkCars(b, rnd, n, 0.6);
  b.trees = [];
  for (let v = 74; v < b.d - 4; v += 12) b.trees.push({ u: -b.w / 2 + 4, v, s: 1 + rnd() * 0.3 });
  b.sign = { text: `${pick(['VALLEY', 'COUNTY', 'LAKESIDE', 'TRI-CITY'], rnd)} COMMUNITY COLLEGE`, bg: '#5a2a3a', fg: '#f4e6cf' };
}

/** A farm: strips of crops running back from the road, a farmhouse, a red barn and a silo. */
function farmLayout(b: Building, rnd: () => number): void {
  const crops = pick([['#7fae3a', '#6e9c30'], ['#d9b84a', '#c9a63a'], ['#5f8f3a', '#8fb84a'], ['#b8955a', '#a0804a']], rnd);
  const strips = Math.max(8, Math.round((b.w - 46) / 14)), sw = (b.w - 46) / strips; // (a bigger farm has more strips, not wider ones)
  for (let k = 0; k < strips; k++) b.blocks.push({ u: -b.w / 2 + 44 + sw * (k + 0.5), v: b.d / 2 + 2, w: sw - 0.6, d: b.d - 10, h: 0.25, color: crops[k % 2], plain: true });
  b.blocks.push({ u: -b.w / 2 + 14, v: 18, w: 12, d: 10, h: 6, color: pick(HOUSE_COLORS, rnd), roof: 'gable', rise: 2.6, roofColor: pick(ROOF_COLORS, rnd) });
  b.blocks.push({ u: -b.w / 2 + 16, v: 52, w: 16, d: 24, h: 8, color: '#b23a2c', roof: 'gable', rise: 4, roofColor: '#5b5d63' });
  b.blocks.push({ u: -b.w / 2 + 31, v: 44, w: 5, d: 5, h: 16, color: '#c8ccd2', plain: true });
  b.blocks.push({ u: -b.w / 2 + 31, v: 44, w: 5.2, d: 5.2, h: 1.5, y0: 16, color: '#9aa0a6', plain: true });
  b.paved.push({ u: -b.w / 2 + 28, v: 18, w: 6, d: 36, color: '#b9a98a' });
  b.spaces.push(localSpace(b, -b.w / 2 + 28, 10, 1), localSpace(b, -b.w / 2 + 28, 16, 1));
  // A farm truck takes the crops to market (see sim/supply.ts), from a gravel yard by the barn.
  b.paved.push({ u: -b.w / 2 + 37, v: 11, w: 10, d: 22, color: '#b9a98a' });
  dock(b, -b.w / 2 + 35, 12, 2);
  dock(b, -b.w / 2 + 39, 12, 1);
  b.trees = [{ u: -b.w / 2 + 4, v: 8, s: 1.1 }, { u: -b.w / 2 + 5, v: 32, s: 1 }];
}


export const KINDS: Record<BuildingKind, KindInfo> = {
  power: {
    name: 'Power station', w: 120, d: 104, jobs: 40, households: 0, cost: 450000,
    layout: powerLayout,
  },
  waterworks: {
    name: 'Water works', w: 104, d: 84, jobs: 25, households: 0, cost: 280000,
    layout: waterworksLayout,
  },
  landfill: {
    name: 'Landfill', w: 116, d: 104, jobs: 15, households: 0, cost: 160000,
    layout: landfillLayout,
  },
  sewage: { name: 'Sewage Works', w: 100, d: 84, jobs: 20, households: 0, cost: 220000, layout: sewageLayout },
  wind: { name: 'Wind Farm', w: 96, d: 100, jobs: 4, households: 0, cost: 260000, layout: windLayout },
  solar: { name: 'Solar Farm', w: 104, d: 90, jobs: 3, households: 0, cost: 200000, layout: solarLayout },
  hydro: { name: 'Hydro Dam', w: 96, d: 60, jobs: 15, households: 0, cost: 520000, layout: hydroLayout },
  recycling: { name: 'Recycling Centre', w: 96, d: 72, jobs: 35, households: 0, cost: 180000, layout: recyclingLayout },
  incinerator: { name: 'Waste-to-Energy Plant', w: 100, d: 90, jobs: 30, households: 0, cost: 380000, layout: incineratorLayout },
  primary: { name: 'Elementary School', w: 80, d: 80, jobs: 40, households: 0, cost: 0, layout: primaryLayout },
  college: { name: 'Community College', w: 150, d: 140, jobs: 180, households: 0, cost: 0, layout: collegeLayout },
  farm: { name: 'Farm', w: 140, d: 120, jobs: 8, households: 0, cost: 0, layout: farmLayout },
  police: { name: 'Police Station', w: 60, d: 56, jobs: 45, households: 0, cost: 30000, layout: policeLayout },
  fire: { name: 'Fire Station', w: 58, d: 56, jobs: 30, households: 0, cost: 30000, layout: fireLayout },
  hospital: { name: 'Hospital', w: 130, d: 120, jobs: 300, households: 0, cost: 80000, layout: hospitalLayout },
  cemetery: { name: 'Cemetery', w: 110, d: 112, jobs: 6, households: 0, cost: 15000, layout: cemeteryLayout },
  park: { name: 'Park', w: 80, d: 70, jobs: 2, households: 0, cost: 12000, layout: parkLayout },
  sportsfield: { name: 'Sports Fields', w: 112, d: 100, jobs: 8, households: 0, cost: 20000, layout: sportsLayout },
  stadium: { name: 'Stadium', w: 170, d: 170, jobs: 120, households: 0, cost: 120000, layout: stadiumLayout },
  cinema: { name: 'Cinema', w: 80, d: 84, jobs: 25, households: 0, cost: 25000, layout: cinemaLayout },
  amusement: { name: 'Amusement Park', w: 134, d: 122, jobs: 70, households: 0, cost: 70000, layout: amusementLayout },
  parking: { name: 'Parking Lot', w: 40, d: 40, jobs: 2, households: 0, cost: 8000, layout: parkingLayout },
  parkinglarge: { name: 'Big Parking Lot', w: 84, d: 64, jobs: 3, households: 0, cost: 16000, layout: parkingLayout },
  garage: { name: 'Parking Garage', w: 50, d: 48, jobs: 8, households: 0, cost: 40000, layout: garageLayout },
  warehouse: {
    name: 'Warehouse', w: 116, d: 98, jobs: 55, households: 0, cost: 30000,
    layout: warehouseLayout,
  },
  datacenter: { name: 'Data Center', w: 124, d: 100, jobs: 60, households: 0, cost: 90000, layout: datacenterLayout },
  mine: { name: 'Mine', w: 130, d: 120, jobs: 60, households: 0, cost: 45000, layout: mineLayout },
  forestry: { name: 'Logging Camp', w: 120, d: 100, jobs: 30, households: 0, cost: 25000, layout: forestryLayout },
  seaport: { name: 'Cargo Port', w: 180, d: 140, jobs: 160, households: 0, cost: 900000, layout: seaportLayout },
  railyard: { name: 'Freight Rail Yard', w: 220, d: 110, jobs: 90, households: 0, cost: 600000, layout: railyardLayout },
  airport: { name: 'Airport', w: 520, d: 300, jobs: 450, households: 0, cost: 2500000, layout: airportLayout },
  factory: {
    name: 'Factory', w: 124, d: 104, jobs: 140, households: 0, cost: 40000,
    layout: factoryLayout,
  },
  school: {
    name: 'High School', w: 112, d: 138, jobs: 110, households: 0, cost: 0,
    layout: schoolLayout,
  },
  house: {
    name: 'House', w: 18, d: 32, jobs: 0, households: 1, cost: 0,
    layout: houseLayout,
  },
  rowhouse: {
    name: 'Rowhouses', w: 30, d: 26, jobs: 0, households: 3, cost: 0,
    layout(b, rnd) {
      // Three narrow brick houses sharing walls, two cars squeezed in behind.
      const bricks = ['#a4553f', '#b86a4b', '#8e4a3a', '#c07a5a', '#9c5d4a'];
      const roofs = ['#4a4f58', '#5d4a42', '#3f4a52'], pitched = rnd() < 0.5; // a terrace is all flat roofs or all gables
      for (let k = 0; k < 3; k++) b.blocks.push({ u: -10 + k * 10, v: 8, w: 9.6, d: 11, h: 8 + rnd() * 3, color: bricks[(rnd() * bricks.length) | 0], roof: pitched ? 'gable' : 'flat', rise: 2.2, roofColor: roofs[(rnd() * roofs.length) | 0] });
      b.paved.push({ u: 0, v: 21, w: 26, d: 8, noApron: true });
      for (const u of [-9, -3, 3, 9]) b.spaces.push(localSpace(b, u, 21, 1));
    },
  },
  tower: {
    name: 'Downtown Tower', w: 54, d: 50, jobs: 220, households: 0, cost: 0,
    layout: towerLayout,
  },
  apartments: {
    name: 'Apartments', w: 46, d: 46, jobs: 0, households: 48, cost: 0,
    layout: apartmentLayout,
  },
  shops: {
    name: 'Main Street Shops', w: 40, d: 28, jobs: 20, households: 0, cost: 0,
    layout: shopsLayout,
  },
  storefront: {
    name: 'Storefronts', w: 20, d: 24, jobs: 8, households: 0, cost: 0,
    layout: storefrontLayout,
  },
  walkup: {
    name: 'Walk-up Apartments', w: 20, d: 26, jobs: 0, households: 6, cost: 0,
    layout: walkupLayout,
  },
  smalloffice: {
    name: 'Small Offices', w: 40, d: 38, jobs: 40, households: 0, cost: 12000,
    layout: smallOfficeLayout,
  },
  megamart: {
    name: 'Supercenter', w: 170, d: 150, jobs: 160, households: 0, cost: 60000,
    layout: supercenterLayout,
  },
  office: {
    name: 'Office Park', w: 130, d: 120, jobs: 380, households: 0, cost: 45000,
    layout: officeLayout,
  },
  strip: {
    name: 'Strip Mall', w: 120, d: 70, jobs: 60, households: 0, cost: 20000,
    layout: stripLayout,
  },
  burger: {
    name: 'Fast Food', w: 44, d: 46, jobs: 14, households: 0, cost: 9000,
    layout: fastFoodLayout,
  },
  gas: {
    name: 'Gas Station', w: 44, d: 40, jobs: 6, households: 0, cost: 8000,
    layout: gasLayout,
  },
};

let nextBuildingId = 1;

/** After loading a save: keep new ids clear of the loaded ones. */
export function setNextBuildingId(n: number): void {
  nextBuildingId = Math.max(nextBuildingId, n);
}

/** The lot frame planBuilding would give a w x d lot at t on this side of seg, with no layout: enough for blocked(). */
export function lotAt(net: RoadNetwork, kind: BuildingKind, seg: RSeg, t: number, side: 1 | -1, w: number, d: number): Building {
  const tg = tangent(net.cubic(seg), t), p = net.pointAt(seg, t), n = mul(right(tg), side);
  const o = add(p, mul(n, net.halfWidth(seg) + 2)), u = side === 1 ? { x: -tg.x, y: -tg.y } : tg;
  return { id: 0, kind, ox: o.x, oy: o.y, ux: u.x, uy: u.y, vx: n.x, vy: n.y, w, d, access: null, spaces: [], blocks: [], paved: [], households: 0, jobs: 0 };
}

/** Plan a building facing road segment `seg` at parameter t, on the given side. */
export function planBuilding(net: RoadNetwork, kind: BuildingKind, seg: RSeg, t: number, side: 1 | -1, seed: number, size?: { w: number; d: number }): Building {
  const info = size && (FLEXIBLE[kind] || DEEP[kind]) ? { ...KINDS[kind], ...size } : KINDS[kind]; // (only the flexible and deep kinds can be built to a size)
  const c = net.cubic(seg);
  const tg = tangent(c, t);
  const p = net.pointAt(seg, t);
  const n = mul(right(tg), side);
  const edge = net.halfWidth(seg) + 2;
  const o = add(p, mul(n, edge));
  const u = side === 1 ? { x: -tg.x, y: -tg.y } : tg; // u runs left-to-right when facing the lot
  const b: Building = {
    id: nextBuildingId++, kind, ox: o.x, oy: o.y, ux: u.x, uy: u.y, vx: n.x, vy: n.y, w: info.w, d: info.d,
    access: { seg: seg.id, t, side, x: p.x, y: p.y }, spaces: [], blocks: [], paved: [], households: info.households, jobs: info.jobs,
  };
  let s = mixSeed(seed);
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  info.layout(b, rnd, seed);
  fillLot(b, rnd); // (city kinds: build on the open ground the layout leaves)
  if ((kind === 'shops' || kind === 'storefront' || kind === 'walkup' || kind === 'apartments' || kind === 'tower') && (seg.type === 'street' || seg.type === 'avenue')) kerbside(b);
  return b;
}

/**
 * Plan a building whose front faces `out` from point `front` (used for pie
 * lots around a cul-de-sac bulb). `w` overrides the lot width.
 */
export function planBuildingFacing(kind: BuildingKind, front: V2, out: V2, access: Access | null, seed: number, w?: number): Building {
  const info = KINDS[kind];
  const u = { x: out.y, y: -out.x }; // u runs left-to-right when facing the lot
  const b: Building = {
    id: nextBuildingId++, kind, ox: front.x, oy: front.y, ux: u.x, uy: u.y, vx: out.x, vy: out.y, w: w ?? info.w, d: info.d,
    access, spaces: [], blocks: [], paved: [], households: info.households, jobs: info.jobs,
  };
  let s = mixSeed(seed);
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  info.layout(b, rnd, seed);
  return b;
}

/**
 * Buildings that need no road under the 'open' zoning rules (rules.ts): nobody drives to them and no
 * vehicle is based at them, so one may stand in open country. Placed away from roads they simply have no
 * access: the simulation leaves buildings without a road out of its trips, jobs and deliveries.
 */
export const ROADLESS: BuildingKind[] = ['wind', 'solar', 'park'];

/** The middle of a building's lot. */
export const centreOf = (b: { ox: number; oy: number; vx: number; vy: number; d: number }): V2 => ({ x: b.ox + b.vx * b.d / 2, y: b.oy + b.vy * b.d / 2 });

/** Lot corners in world space. */
export function lotCorners(b: Building): V2[] {
  return [localPoint(b, -b.w / 2, 0), localPoint(b, b.w / 2, 0), localPoint(b, b.w / 2, b.d), localPoint(b, -b.w / 2, b.d)];
}

export { localPoint };

/** Why a building can't stand where it is planned, other than being in the way (see blocked): a dam needs a river behind it. */
export function siteError(b: Building, rules: 'open' | 'classic' = 'classic'): string | null {
  if (b.kind !== 'hydro' && b.kind !== 'seaport') return null;
  // 'classic': water within 40 m behind two of three points along its back; 'open' (more forgiving): one, within 60 m.
  const reach = rules === 'open' ? [10, 25, 40, 60] : [10, 25, 40], need = rules === 'open' ? 1 : 2;
  let wet = 0;
  for (const u of [-b.w / 3, 0, b.w / 3]) if (reach.some((dv) => { const p = localPoint(b, u, b.d + dv); return waterDepth(p.x, p.y) > 0; })) wet++;
  if (b.kind === 'seaport') {
    if (wet < need) return 'A port has to back onto the water: put it on a road along the shore.';
    // (and the ships have to be able to get there from the open sea: not a lake)
    return portRoute(b) ? null : 'Ships can\'t reach that water from the sea. A port needs the coast, or a river that runs out to it.';
  }
  return wet >= need ? null : 'A hydro dam has to back onto a river or lake: put it on a road along the bank.';
}

/** Where a port's ships tie up (just behind its quay), and the way they come in from the sea; null if they can't. */
export function portBerth(b: Building): V2 {
  return localPoint(b, 0, b.d + 25);
}
export const portRoute = (b: Building) => seaRoute(portBerth(b));

/**
 * The nearest place within `within` metres of p where a dam can stand, its back to the water, turned to
 * suit the bank ('open' zoning rules: it needs no road). Searches outward in rings, cheapest tests first.
 */
export function damSiteNear(net: RoadNetwork, others: Iterable<Building>, p: V2, seed: number, within = 200): Building | null {
  const info = KINDS.hydro, dirs = 24, list = [...others];
  const dry = (x: number, y: number) => waterDepth(x, y) <= -3;
  for (let r = 0; r <= within; r += 10) {
    const n = r === 0 ? 1 : Math.max(8, Math.round((2 * Math.PI * r) / 15));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * 2 * Math.PI, q = { x: p.x + Math.cos(a) * r, y: p.y + Math.sin(a) * r };
      if (!dry(q.x, q.y)) continue; // (the back wall's middle stands on the bank)
      for (let j = 0; j < dirs; j++) {
        const da = (j / dirs) * 2 * Math.PI, out = { x: Math.cos(da), y: Math.sin(da) };
        if (!(waterDepth(q.x + out.x * 20, q.y + out.y * 20) > 0)) continue; // water just behind it
        const front = { x: q.x - out.x * info.d, y: q.y - out.y * info.d }, u = { x: out.y, y: -out.x };
        if (!dry(front.x + u.x * info.w / 2, front.y + u.y * info.w / 2) || !dry(front.x - u.x * info.w / 2, front.y - u.y * info.w / 2)) continue;
        const b = planBuildingFacing('hydro', front, out, null, seed);
        if (!siteError(b, 'open') && !blocked(net, b, list)) return b;
      }
    }
  }
  return null;
}

/** True if the building's lot overlaps a road or another lot. */
export function blocked(net: RoadNetwork, b: Building, others: Iterable<Building>): boolean {
  const corners = lotCorners(b);
  // No building in the water (or right on the bank). A dam's back wall stands in the water, and a port's quay on the
  // water's edge: only the front half of their lots must be dry.
  const dam = b.kind === 'hydro' || b.kind === 'seaport';
  for (let i = 0; i < 4; i++) {
    const p = corners[i], q = corners[(i + 1) % 4];
    if ((!dam || i < 2) && waterDepth(p.x, p.y) > -3) return true;
    if ((!dam || i !== 2) && waterDepth((p.x + q.x) / 2, (p.y + q.y) / 2) > -3) return true;
  }
  const mid = { x: (corners[0].x + corners[2].x) / 2, y: (corners[0].y + corners[2].y) / 2 };
  if (waterDepth(mid.x, mid.y) > -3) return true;
  // Nor on a hill.
  if (onHill(mid.x, mid.y) || corners.some((p) => onHill(p.x, p.y))) return true;
  // A big lot (a large farm) could straddle a stream or a hill between those points: look across it every 50 m.
  if (b.kind !== 'hydro' && (b.w > 150 || b.d > 150)) {
    const nu = Math.ceil(b.w / 50), nv = Math.ceil(b.d / 50);
    for (let i = 0; i <= nu; i++) for (let j = 0; j < (dam ? nv : nv + 1); j++) { // (a port's back row is its quay)
      const q = localPoint(b, -b.w / 2 + (b.w * i) / nu, (b.d * j) / nv);
      if (waterDepth(q.x, q.y) > -3 || onHill(q.x, q.y)) return true;
    }
  }
  const minX = Math.min(...corners.map((c) => c.x)), maxX = Math.max(...corners.map((c) => c.x));
  const minY = Math.min(...corners.map((c) => c.y)), maxY = Math.max(...corners.map((c) => c.y));
  // (only the roads near the lot: see RoadNetwork.segsIn)
  for (const s of net.segsIn(minX, minY, maxX, maxY)) {
    const c = net.cubic(s), hw = net.halfWidth(s);
    const xs = [c.p0.x, c.p1.x, c.p2.x, c.p3.x], ys = [c.p0.y, c.p1.y, c.p2.y, c.p3.y];
    if (Math.max(...xs) + hw < minX || Math.min(...xs) - hw > maxX || Math.max(...ys) + hw < minY || Math.min(...ys) - hw > maxY) continue;
    if (roadOverLot(corners, s.tunnel ? portalSamples(c) : curveSamples(c), hw)) return true;
  }
  for (const o of others) {
    if (dist({ x: o.ox + o.vx * o.d / 2, y: o.oy + o.vy * o.d / 2 }, { x: b.ox + b.vx * b.d / 2, y: b.oy + b.vy * b.d / 2 }) > (Math.hypot(o.w, o.d) + Math.hypot(b.w, b.d)) / 2) continue;
    if (rectsOverlap(corners, lotCorners(o))) return true;
  }
  return false;
}

/** For a tunnel: only the samples along its two portal cuttings (land above the bore stays usable). */
export function portalSamples(c: Cubic): V2[] {
  const pts = curveSamples(c);
  const step = cubicLength(c) / Math.max(1, pts.length - 1);
  const n = Math.min(Math.ceil(pts.length / 2), Math.ceil((TUNNEL_RAMP * 0.8) / Math.max(0.5, step)));
  return [...pts.slice(0, n), ...pts.slice(pts.length - n)];
}

/** Points every ~2 m along a curve. */
export function curveSamples(c: Cubic): V2[] {
  const n = Math.max(4, Math.ceil(dist(c.p0, c.p3) / 2) + Math.ceil((dist(c.p0, c.p1) + dist(c.p2, c.p3)) / 4));
  const out: V2[] = [];
  for (let i = 0; i <= n; i++) out.push(bez(c, i / n));
  return out;
}

/** Does a road (centreline samples, half width hw) cover part of a lot? A road just touching the lot front doesn't count. */
export function roadOverLot(corners: V2[], pts: V2[], hw: number): boolean {
  const reach = Math.max(0, hw - 1);
  const x0 = Math.min(corners[0].x, corners[1].x, corners[2].x, corners[3].x) - reach, x1 = Math.max(corners[0].x, corners[1].x, corners[2].x, corners[3].x) + reach;
  const y0 = Math.min(corners[0].y, corners[1].y, corners[2].y, corners[3].y) - reach, y1 = Math.max(corners[0].y, corners[1].y, corners[2].y, corners[3].y) + reach;
  for (const p of pts) {
    if (p.x < x0 || p.x > x1 || p.y < y0 || p.y > y1) continue; // (nowhere near the lot)
    if (insideQuad(p, corners)) return true;
    for (let i = 0; i < 4; i++) {
      const a = corners[i], e = corners[(i + 1) % 4];
      const dx = e.x - a.x, dy = e.y - a.y, l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
      if (Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y) < reach) return true;
    }
  }
  return false;
}

function insideQuad(p: V2, q: V2[]): boolean {
  let inside = false;
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
    if ((q[i].y > p.y) !== (q[j].y > p.y) && p.x < ((q[j].x - q[i].x) * (p.y - q[i].y)) / (q[j].y - q[i].y) + q[i].x) inside = !inside;
  }
  return inside;
}

/** Separating-axis test for two convex quads. */
function rectsOverlap(a: V2[], b: V2[]): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < 4; i++) {
      const p = poly[i], q = poly[(i + 1) % 4];
      const ax = { x: q.y - p.y, y: p.x - q.x };
      const proj = (pts: V2[]) => pts.map((v) => v.x * ax.x + v.y * ax.y);
      const pa = proj(a), pb = proj(b);
      if (Math.max(...pa) <= Math.min(...pb) + 0.01 || Math.max(...pb) <= Math.min(...pa) + 0.01) return false;
    }
  }
  return true;
}

/** Re-attach buildings to the road network after edits (segments may have been split or removed). */
export function reattach(net: RoadNetwork, buildings: Iterable<Building>): void {
  for (const b of buildings) {
    const a = b.access;
    if (a && net.segs.has(a.seg)) continue; // still attached to an unchanged road
    const probe = a ? { x: a.x, y: a.y } : localPoint(b, 0, -2);
    const hit = net.nearestSeg(probe, 3, (s) => ROAD_TYPES[s.type].access);
    if (!hit) { b.access = null; continue; }
    const c = net.cubic(hit.seg);
    const front = localPoint(b, 0, 5);
    const side: 1 | -1 = (right(tangent(c, hit.t)).x * (front.x - hit.pt.x) + right(tangent(c, hit.t)).y * (front.y - hit.pt.y)) >= 0 ? 1 : -1;
    b.access = { seg: hit.seg.id, t: hit.t, side, x: hit.pt.x, y: hit.pt.y };
  }
}

/** Scramble a seed so nearby seeds (consecutive lots) don't give near-identical first random numbers. */
function mixSeed(seed: number): number {
  let h = Math.imul((seed | 0) ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
