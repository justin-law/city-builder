import { cubicLength } from '../net/geometry';
import { TUNNEL_RAMP, tunnelPortal } from '../net/bridges';
import { brushShare, TERRAIN, waterDepth, waterGuessed, type Stamp } from './water';
import { seaRoute } from './outside';
import { onHill } from './hills';
import { add, bez, dist, mul, right, tangent, type Cubic, type V2 } from '../net/geometry';
import type { RoadNetwork, RSeg } from '../net/network';
import { hasAccess } from '../net/roadTypes';
import { fillLot } from './lotfill';
import { cemeteryLayout, fireLayout, hospitalLayout, policeLayout } from './layouts/civic';
import { AWNINGS, BRICK, canopy, waterTank, COPING, ISLAND, CORNICE, dock, FENCE, FRONT_DOORS, GARAGE_DOOR, HOUSE_COLORS, laneSpot, localPoint, localSpace, parkCars, POOL, REAL_ROOFS, REAL_WALLS, ROOF_COLORS, stallRows, turn, underground } from './layoutParts';
import { amusementLayout, cinemaLayout, parkLayout, sportsLayout, stadiumLayout } from './layouts/leisure';
import { shopsLayout, smallOfficeLayout, storefrontLayout, walkupLayout } from './layouts/mainStreet';
import { airportLayout, collegeLayout, datacenterLayout, farmLayout, forestryLayout, hydroLayout, incineratorLayout, mineLayout, primaryLayout, railyardLayout, recyclingLayout, seaportLayout, sewageLayout, solarLayout, windLayout } from './layouts/outskirts';
import { nuclearLayout, sewageplantLayout, wasteparkLayout, watertreatmentLayout } from './layouts/bigUtilities';
import { factoryLayout, landfillLayout, officeLayout, powerLayout, warehouseLayout, waterworksLayout } from './layouts/workplaces';
import { applyCapacity, averageOf, capacityMeasure, floorArea, sizedLot, sizeOf, TOWER_CAP, type SizeId, type Standard } from './sizes';
import { clipToWedge, FLATIRON_KINDS, flatironLayout, type Taper, type Wedge } from './wedge';
import { keepsGlobal, pickStyle, regionById, styleKey, worldRegion } from './regions';
import { neCourt, neHouse } from './layouts/northeast';
import { seaCondo, seaCorridor, seaShopFlats, seaTower } from './layouts/seAsia';
import { regionalWork, workStyle } from './layouts/regionalWork';
import { regionalSign } from './layouts/regionalNames';
import { APARTMENT_STYLES } from './layouts/apartments';
import { apartmentSlab, britishSemi, britishTerrace, europeanBlock, germanHouse, japanHouse, medHouse, nordicHouse, africaHouse, AFRICA_WALLS, chinaHouse, chinaTowers, easternHouse, panelBlock, OZ_WEATHERBOARD, queenslander, redBungalow, SEA_PAINT, stiltHouse, linkHouse, concreteBlock, courtyardHouse, SOUTH_ASIA_PAINT, southAsiaHouse, gardenCourt, LATAM_FLATS, latinHouse, MENA_WALLS, puebloHouse, ranchHouse, regionalize, sunStrip, westernHouse, whiteCube } from './layouts/regional';
export { bayLength, landfillDocks } from './layouts/civic';
export { terminalDocks } from './layouts/outskirts';

export type BuildingKind = 'house' | 'rowhouse' | 'apartments' | 'megamart' | 'office' | 'tower' | 'strip' | 'shops' | 'burger' | 'gas' | 'school' | 'warehouse' | 'factory' | 'power' | 'waterworks' | 'landfill' | 'smalloffice' | 'storefront' | 'walkup' | 'police' | 'fire' | 'hospital' | 'cemetery' | 'park' | 'sportsfield' | 'stadium' | 'cinema' | 'amusement' | 'parking' | 'parkinglarge' | 'garage'
  | 'sewage' | 'wind' | 'solar' | 'hydro' | 'recycling' | 'incinerator' | 'primary' | 'college' | 'farm' | 'datacenter'
  | 'mine' | 'forestry' | 'seaport' | 'railyard' | 'airport'
  | 'nuclear' | 'watertreatment' | 'sewageplant' | 'wastepark';

/** Utilities: power (from coal, wind, sun or a river), water, sewage and waste works. Built by players, not by developers. */
const UTILITY_KINDS = new Set<BuildingKind>(['power', 'wind', 'solar', 'hydro', 'waterworks', 'sewage', 'landfill', 'recycling', 'incinerator', 'nuclear', 'watertreatment', 'sewageplant', 'wastepark']);
export const isUtility = (k: BuildingKind) => UTILITY_KINDS.has(k);
/** Schools of every level. */
export const isSchool = (k: BuildingKind) => k === 'primary' || k === 'school' || k === 'college';

/** Industry: where the trucks live. */
export const isIndustry = (k: BuildingKind) => k === 'warehouse' || k === 'factory';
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
  rowhouse: { minW: 18, maxW: 40, minD: 22, maxD: 40 }, // (as many houses of about 10 m as fit: see rowhouseLayout)
  farm: { minW: 140, maxW: 600, minD: 120, maxD: 520 }, // (from a smallholding to a big spread: see FARM_SIZES)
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

/**
 * The sizes a farm comes in (w x d, metres: w along the road, d into the land), ordered by area, biggest first, so
 * growth takes the largest lot that fits the land. Besides the near-square spreads there are long shallow ones for a
 * strip between a road and something close behind, and narrow deep ones for a short frontage onto a deep block.
 */
export const FARM_SIZES: { w: number; d: number }[] = [
  { w: 420, d: 360 }, { w: 600, d: 180 }, { w: 200, d: 520 }, { w: 320, d: 280 }, { w: 480, d: 150 },
  { w: 160, d: 400 }, { w: 230, d: 200 }, { w: 300, d: 140 }, { w: 140, d: 300 }, { w: 140, d: 120 },
];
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



/**
 * Entrance to an underground garage at (u, v), cars driving in towards +v: a
 * ramp darkening as it goes down, side walls, a concrete portal with a dark
 * opening and a striped header, and a blue P sign on top. Kept clear of trees.
 */
function garageRamp(b: Building, u: number, v: number): void {
  const shades = ['#55585f', '#44474e', '#33353b', '#232428'];
  shades.forEach((c, k) => b.blocks.push({ u, v: v - 1.8 + k * 1.6, w: 6.4, d: 1.6, h: 0.08, color: c, plain: true })); // (from the lot's front, not out on the pavement)
  for (const s of [-1, 1]) b.blocks.push({ u: u + s * 3.45, v: v + 0.5, w: 0.5, d: 7, h: 1.1, color: '#b9b3a7', plain: true });
  const pv = v + 5; // portal
  b.blocks.push({ u, v: pv - 0.05, w: 8.4, d: 3, h: 3.5, color: '#c9c3b6', roof: 'flat', plain: true }); // (5 cm proud: set into a building's front, its face in the wall's plane flickered; 3.5 m, clear of a first-floor balcony's 3.4)
  b.blocks.push({ u, v: pv - 1.55, w: 6, d: 0.1, h: 2.5, color: '#111216', plain: true }); // opening
  b.blocks.push({ u, v: pv - 1.6, w: 6.8, d: 0.12, h: 0.45, y0: 2.6, color: '#f2c14e', plain: true }); // header stripe
  b.blocks.push({ u, v: pv - 0.6, w: 2.2, d: 0.25, h: 2.2, y0: 3.5, color: '#1f5fbf', plain: true }); // P sign
  b.blocks.push({ u: u - 0.4, v: pv - 0.75, w: 0.35, d: 0.06, h: 1.5, y0: 3.85, color: '#ffffff', plain: true });
  b.blocks.push({ u: u + 0.05, v: pv - 0.75, w: 0.85, d: 0.06, h: 0.3, y0: 5.05, color: '#ffffff', plain: true });
  b.blocks.push({ u: u + 0.05, v: pv - 0.75, w: 0.85, d: 0.06, h: 0.3, y0: 4.45, color: '#ffffff', plain: true });
  b.blocks.push({ u: u + 0.45, v: pv - 0.75, w: 0.3, d: 0.06, h: 0.9, y0: 4.45, color: '#ffffff', plain: true });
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
  roof?: 'gable' | 'hip' | 'flat' | 'mansard';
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
  /** Narrower at the back than at the front, with slanted walls (on a wedge lot: see wedge.ts); u, w are its front's. */
  taper?: Taper;
  /** A pitched roof of clay tiles: courses drawn across it up close (see buildingMesh.ts tileCourses). */
  tiles?: true;
  /** Shutters of this colour beside each window (drawn up close, with the windows). */
  shutters?: string;
  /** A gable whose ridge runs back from the street ('v'), its gable end to the street; absent: along the street. */
  ridge?: 'v';
  /** The gable end to the street stepped, as in the Low countries (up close; a plain gable from further away). */
  stepped?: true;
  /** Half-timbering: beams of this colour at the floors and between the windows (up close, with the windows). */
  timber?: string;
  /** Only drawn up close (stoop steps, porch rails): left out of the plainer meshes from further away (see buildingMesh.ts plainOne). */
  detail?: true;
  /** A wooden water tank standing on legs this tall on the roof below y0: drawn round with a conical lid up close, a box from further away. */
  tank?: number;
  /** An iron fire escape, a landing at every floor from y0 up and ladders between: drawn up close only. */
  fireEscape?: true;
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
  /** (sp: a yard tree's species where it isn't a plain broadleaf: a conifer, a tall thin cypress, a white-trunked birch: see buildingMesh.ts) */
  trees?: { u: number; v: number; s: number; palm?: true; sp?: 'conifer' | 'cypress' | 'birch' }[];
  /** Paved areas (parking, driveways) in local coordinates. */
  /** Areas (lot coordinates) to keep free of trees and planters, e.g. garage entrances. */
  clear?: { u: number; v: number; w: number; d: number }[];
  paved: { u: number; v: number; w: number; d: number; stalls?: boolean; color?: string; noApron?: boolean }[];
  households: number;
  jobs: number;
  sign?: { text: string; bg: string; fg: string };
  /** The style it was built in, for kinds that come in several (regions.ts STYLES: append-only ids); absent: from before styles, or a kind with one. */
  style?: number;
  /** Placed by hand smaller or bigger than the standard one (see sizes.ts); absent: the standard size. */
  size?: SizeId;
  /** Placed at another size: how much it holds and supplies against the standard one, measured from its model (sizes.ts). */
  scale?: number;
  /** Homes only (see living.ts): income band (0 low, 1 middle, 2 high) and desirability 0-100 as last scored. */
  wealth?: 0 | 1 | 2;
  desire?: number;
  /** Farms only (see living.ts): this season's harvest, 0 to 1 (water, and clean soil). */
  harvest?: number;
  /** The shared world: the player who placed it by hand (theirs to bulldoze), and when (ms since 1970: see online/rollback.ts). */
  owner?: string;
  made?: number;
  /**
   * Placed by hand from the Build menu (not grown on zoned land, laid by a subdivision or the map): it stands until a
   * player bulldozes it. Developers don't buy it out, rezoning doesn't clear it, and no road is built through it.
   */
  handPlaced?: true;
  /** Grown on zoned land and cut off from the roads: game hours without one so far (growth.ts tearDownCutOff). */
  cutOff?: number;
  /** Its frontage was upzoned while it stood (zoned denser than it, in the same family): developers may buy it out to build denser (see Growth.densify). */
  upzoned?: boolean;
  /** The shared world: what its owner has named it (see online/shared.ts, rename); absent: its sign, or its kind's name. */
  name?: string;
  /** A wedge lot, narrower at the back (between roads that meet at a sharp angle: see wedge.ts); absent: a rectangle. */
  taper?: Taper;
}

/** Why a road, roundabout or interchange can't go through these lots: one of them was placed by hand (see Building.handPlaced). */
export function handPlacedInWay(victims: Iterable<Building>): string | null {
  for (const b of victims) if (b.handPlaced) return `That would go through the ${KINDS[b.kind].name.toLowerCase()} placed there by hand. Bulldoze it first, or build round it.`;
  return null;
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

const FLOWERS = ['#ff3b6b', '#ffd21a', '#ff8c1a', '#c84bff', '#ff5fd0', '#ffffff'];
const DRIVEWAY = '#c9c3b6';

/** Downtown grows taller as the city grows (set by the growth model; 1 = a small town). */
let towerScale = 1;
export function setTowerScale(s: number): void {
  towerScale = Math.max(0.7, Math.min(2.2, s));
}
/** How tall downtown has grown (see setTowerScale). */
export const towerScaleNow = () => towerScale;

const GLASS_TONES = ['#4f8fbf', '#3aa1a8', '#6fb3d9', '#2f6f9f', '#5a9e7c', '#2e4a63'];
const STONE = ['#d9c7a3', '#c7a77a', '#e8e4dc', '#b08968', '#cdbfae', '#9c8a78'];
const ACCENTS = ['#d9b23a', '#c0392b', '#2c3e50', '#e8e4dc', '#1f8a6a'];

/** Water tanks, plant rooms and antennas on a roof at height y over a w x d top. */
function rooftop(b: Building, rnd: () => number, u: number, v: number, w: number, d: number, y: number): void {
  if (rnd() < 0.7) b.blocks.push({ u: u + (rnd() - 0.5) * w * 0.4, v: v + (rnd() - 0.5) * d * 0.4, w: w * 0.35, d: d * 0.3, h: 3.1, y0: y, color: '#8d9096', plain: true }); // (lower than the plant rooms it may meet: at their height, the two roofs would fight)
  if (rnd() < 0.4) waterTank(b, u - w * 0.25, v + d * 0.25, y, 3.2);
  if (rnd() < 0.35) b.blocks.push({ u: u + w * 0.2, v: v - d * 0.2, w: 0.6, d: 0.6, h: 10 + rnd() * 12, y0: y, color: '#c8c8c0', plain: true }); // antenna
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
/** How far a standard tower's height follows the city: past this, its tallest looks (a storey of crown on top of H) would stand over TOWER_CAP. */
const TOWER_SCALE_CAP = TOWER_CAP / 1.13 / 115;

function towerLayout(b: Building, rnd: () => number): void {
  if (sizeOf(b) !== 'medium') { forced = null; sizedTower(b, rnd, sizeOf(b) !== 'small'); return; }
  const H = (45 + rnd() * 70) * Math.min(TOWER_SCALE_CAP, towerScale * (rnd() < 0.15 ? 1.5 : 1));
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
      waterTank(b, cu - 8, cv + 9, h, 3.6); // the water tank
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
 * A tower placed small or large (never a filler or a car park: a real building of that size). Small: a mid-rise
 * office of six to ten storeys built out over its lot, in brick, 1960s ribbon windows or glass. Large: a
 * skyscraper up to TOWER_CAP, a slender shaft on a podium of lobbies and shops. Tall: the same shaft on a smaller
 * lot, from TOWER_CAP up and taller as the city grows, for the CBD towers zone. All keep the drop-off lane, visitor
 * spaces and garage ramp down the right side.
 */
function sizedTower(b: Building, rnd: () => number, large: boolean): void {
  const one = <T,>(a: readonly T[]) => a[(rnd() * a.length) | 0];
  const glass = one(GLASS_TONES), stone = one(STONE), accent = one(ACCENTS), look = (rnd() * 3) | 0;
  const add = (k: Block) => b.blocks.push(k);
  const lu = b.w / 2 - 6, u0 = -b.w / 2 + 1.5, u1 = lu - 6.5, fw = u1 - u0, cu = (u0 + u1) / 2; // (the lane is 10 m wide, at lu)
  const fd = b.d - 5, cv = 3 + fd / 2;
  if (!large) {
    const H = (6 + ((rnd() * 5) | 0)) * 3.6;
    if (look === 0) { // brick over a stone base, a cornice and a water tank
      const brick = one(BRICK);
      add({ u: cu, v: cv, w: fw, d: fd, h: 4.5, color: stone, roof: 'flat' });
      add({ u: cu, v: cv, w: fw - 0.6, d: fd - 0.6, h: H - 4.5, y0: 4.5, color: brick, roof: 'flat', glass: '#3d4d6b' });
      add({ u: cu, v: cv, w: fw + 0.6, d: fd + 0.6, h: 1.2, y0: H - 1.4, color: one(CORNICE), plain: true });
      waterTank(b, cu - fw * 0.25, cv + fd * 0.2, H, 3.6);
    } else if (look === 1) { // 1960s: ribbon windows and a plant room set back on the roof
      add({ u: cu, v: cv, w: fw, d: fd, h: H, color: '#e8e4dc', roof: 'flat', windows: 'bands', glass });
      add({ u: cu, v: cv + 2, w: fw * 0.5, d: fd * 0.4, h: 3.5, y0: H, color: '#59626b', plain: true });
    } else { // glass over a recessed lobby, a band at the top
      add({ u: cu, v: cv + 1.5, w: fw - 4, d: fd - 3, h: 4.5, color: '#8fa9b8', roof: 'flat', plain: true });
      add({ u: cu, v: cv, w: fw, d: fd, h: H - 4.5, y0: 4.5, color: '#2e4a63', roof: 'flat', windows: 'curtain', glass });
      add({ u: cu, v: cv, w: fw + 0.4, d: fd + 0.4, h: 1.2, y0: H, color: accent, plain: true });
    }
    rooftop(b, rnd, cu, cv, fw, fd, H);
  } else {
    // The podium: four storeys of lobbies and shops, built out to the lot, with a canopy over the way in.
    // (a tall one starts where the rest stop, its roof at least TOWER_CAP: the stone look's top stage is 94% of H)
    const H = sizeOf(b) === 'tall' ? TOWER_CAP + 10 + rnd() * (220 * Math.max(1, towerScale) - TOWER_CAP - 10) : (TOWER_CAP - 40 + rnd() * 40) * Math.min(1, towerScale), ph = 14, tw = Math.min(26, fw - 2), td = Math.min(24, fd - 8), tv = cv + 4;
    add({ u: cu, v: cv, w: fw, d: fd, h: ph, color: stone, roof: 'flat', windows: 'bands', glass: '#3f4f5c' });
    add({ u: cu, v: 2.2, w: 12, d: 1.6, h: 0.4, y0: 4, color: accent, plain: true });
    // (three more looks, the variety check, 22 November: twins, a stack of offset boxes, a shaft with fins and a helipad)
    const more = rnd() < 0.5;
    if (more && look === 0) { // twin towers, one a little shorter, a skybridge between them
      const ttw = (tw - 4) / 2;
      for (const s of [-1, 1]) {
        const th = (s === 1 ? H : H * 0.92) - ph;
        add({ u: cu + s * (ttw / 2 + 2), v: tv, w: ttw, d: td, h: th, y0: ph, color: glass, roof: 'flat', windows: 'curtain', glass: '#a8dcf5' });
        add({ u: cu + s * (ttw / 2 + 2), v: tv, w: 1, d: 1, h: H * 0.1, y0: ph + th, color: '#e0e0e0', plain: true });
      }
      add({ u: cu, v: tv, w: 4.4, d: 6, h: 7, y0: H * 0.45, color: stone, roof: 'flat', windows: 'bands', glass: '#6b7f8c' }); // the skybridge
    } else if (more && look === 1) { // boxes stacked a little off one another, every tenth of its height or so
      const n = Math.max(4, Math.round((H - ph) / 38));
      for (let k = 0; k < n; k++) add({ u: cu + (k % 2 ? 1.6 : -1.6), v: tv + (k % 3 === 1 ? 1.2 : 0), w: tw - 3, d: td - 3, h: (H - ph) / n, y0: ph + (k * (H - ph)) / n, color: k % 2 ? glass : '#c9ccd1', roof: 'flat', windows: 'curtain', glass: '#9cc7dd' });
    } else if (more) { // a glass shaft between four fins of stone, a helipad on top
      add({ u: cu, v: tv, w: tw - 2, d: td - 2, h: H - ph, y0: ph, color: glass, roof: 'flat', windows: 'curtain', glass: '#7fa8c4' });
      for (const su of [-1, 1]) for (const sv of [-1, 1]) add({ u: cu + su * (tw / 2 - 1), v: tv + sv * (td / 2 - 1), w: 2, d: 2, h: H - ph + 3, y0: ph, color: stone, plain: true });
      add({ u: cu, v: tv, w: td * 0.6, d: td * 0.6, h: 0.4, y0: H, color: '#3d4148', plain: true }); // the helipad
      add({ u: cu, v: tv, w: td * 0.3, d: td * 0.3, h: 0.05, y0: H + 0.4, color: '#f2b134', plain: true });
    } else if (look === 0) { // glass that tapers in four stages to a spire
      for (let k = 0; k < 4; k++) add({ u: cu, v: tv, w: tw - k * 3, d: td - k * 2.6, h: (H - ph) / 4, y0: ph + (k * (H - ph)) / 4, color: glass, roof: 'flat', windows: 'curtain', glass: '#a8dcf5' });
      add({ u: cu, v: tv, w: 1.4, d: 1.4, h: H * 0.22, y0: H, color: '#e0e0e0', plain: true });
    } else if (look === 1) { // stone, stepping back near the top to a crown and a mast, as the Deco towers did
      add({ u: cu, v: tv, w: tw, d: td, h: H * 0.8 - ph, y0: ph, color: stone, roof: 'flat' });
      add({ u: cu, v: tv, w: tw - 6, d: td - 6, h: H * 0.14, y0: H * 0.8, color: stone, roof: 'flat' });
      add({ u: cu, v: tv, w: tw - 12, d: td - 12, h: H * 0.06, y0: H * 0.94, color: accent, plain: true });
      add({ u: cu, v: tv, w: 1.2, d: 1.2, h: H * 0.15, y0: H, color: '#d8d8d2', plain: true });
    } else { // a dark box, lit at the top
      add({ u: cu, v: tv, w: tw, d: td, h: H - ph, y0: ph, color: '#3a342e', roof: 'flat', windows: 'curtain', glass: '#6b7f8c' });
      add({ u: cu, v: tv, w: tw + 0.4, d: td + 0.4, h: 4, y0: H - 4.2, color: '#e9e6df', plain: true });
      add({ u: cu, v: tv, w: tw * 0.5, d: td * 0.4, h: 4, y0: H, color: '#59626b', plain: true });
    }
  }
  // Drop-off lane, a few visitor spaces, and an underground garage for most of the staff (as for the standard tower).
  const rv = b.d - 9;
  b.paved.push({ u: lu, v: b.d / 2, w: 10, d: b.d - 4 });
  for (let k = 0; k < (large ? 12 : 6) && 8 + Math.floor(k / 2) * 5.4 < rv - 6; k++) b.spaces.push(localSpace(b, lu - 2.5 + (k % 2) * 5, 8 + Math.floor(k / 2) * 5.4, 0));
  b.jobs = Math.round(floorArea(b) / 50);
  garageRamp(b, lu, rv);
  underground(b, Math.round(b.jobs * 0.6), lu, rv);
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
  // (Southeast Asia's flats, which come in every size: see layouts/seAsia.ts)
  const sea = forced ? undefined : styleKey(b);
  if (sea === 'seaTower') { seaTower(b, rnd, 55 + rnd() ** 1.5 * 165 * towerScale); return; }
  if (sea === 'seaCondo') { seaCondo(b, rnd); return; }
  if (sea === 'seaCorridor') { seaCorridor(b, rnd); return; }
  if (sea === 'seaShopFlats') { seaShopFlats(b, rnd); return; }
  // (the apartment variety pass, 24 November: Deco, glass, courtyard blocks, mid-century, stucco, Japan's and Korea's, slabs on pilotis,
  // Second Empire brick: see layouts/apartments.ts)
  const more = sea ? APARTMENT_STYLES[sea] : undefined;
  if (more) { more(b, rnd, towerScale); return; }
  // (in the pilot regions, a European city block: see layouts/regional.ts; not when a downtown asks for a period's. A regional block is
  // picked only at the sizes it fits (regions.ts): most come small and large too, since the variety check of 22 November)
  const regional = styleKey(b);
  const block = regional && ({ nordicBlock: 'nordic', medBlock: 'med', haussmann: 'haussmann', germanBlock: 'german', mansionBlock: 'british' } as const)[regional as 'nordicBlock'];
  if (!forced && block) { europeanBlock(b, rnd, block); return; }
  if (!forced && regional === 'apartmentSlab') { apartmentSlab(b, rnd); return; }
  if (!forced && regional === 'latinBlock') { concreteBlock(b, rnd, LATAM_FLATS, [6, 7], '#2b2d30'); return; }
  // (five to ten floors: Cairo's, the Levant's and Morocco's ordinary flats; Dhaka's taller than the rest of South Asia's)
  if (!forced && regional === 'menaBlock') { concreteBlock(b, rnd, MENA_WALLS, [6, 5], '#f2f0ea'); return; }
  if (!forced && regional === 'southAsiaBlock') { concreteBlock(b, rnd, SOUTH_ASIA_PAINT, worldRegion().country === 'BD' ? [7, 4] : [5, 6], '#2b2d30'); return; }
  if (!forced && regional === 'chinaTowers') { chinaTowers(b, rnd); return; }
  if (!forced && regional === 'seaBlock') { concreteBlock(b, rnd, SEA_PAINT, [8, 8], '#c9ccd1'); return; }
  if (!forced && regional === 'ozBlock') { concreteBlock(b, rnd, OZ_WEATHERBOARD, [4, 5], null); return; }
  if (!forced && regional === 'africaBlock') { concreteBlock(b, rnd, AFRICA_WALLS, [4, 5], '#2b2d30'); return; }
  if (!forced && regional === 'panelBlock') { panelBlock(b, rnd); return; }
  if (!forced && regional === 'neCourt') { neCourt(b, rnd); return; }
  if (sizeOf(b) === 'tall') { forced = null; residentialTower(b, rnd); return; }
  if (sizeOf(b) !== 'medium') { forced = null; sizedApartments(b, rnd, sizeOf(b) === 'large'); return; }
  const want = forced !== 'filler' ? forced : null;
  forced = null;
  let floors = 5 + ((rnd() * 7) | 0);
  const garden = regional === 'gardenCourt' && !want; // (the Sun Belt's: garden apartments of three or four storeys, a pool in the court)
  if (garden) floors = 3 + (floors & 1);
  // (asked for a low kind or a tall one: build it at a height that kind was built at)
  if (want) floors = [0, 2, 8].includes(want.style) ? Math.min(floors, 7) : [3, 4, 7].includes(want.style) ? Math.max(floors, 8) : floors;
  const h = floors * 3.2;
  const wall = ['#e8d9c0', '#d6e2e9', '#f1e7d0', '#c9b8a6', '#e3c9b8', '#cfd8c4'][(rnd() * 6) | 0];
  const trim = ['#c0392b', '#2c6fd0', '#1f8a6a', '#7a3fb0', '#d9b23a'][(rnd() * 5) | 0];
  const pick = <T,>(a: T[]) => a[(rnd() * a.length) | 0];
  const add = (k: Building['blocks'][number]) => b.blocks.push(k);
  const drawn = [floors <= 7 ? pick([0, 0, 2, 5, 6, 8, 8, 1]) : pick([1, 3, 3, 4, 4, 5, 6, 7, 7]), (rnd() * 3) | 0]; // most styles come in two or three forms
  const style = want ? want.style : garden ? 2 : drawn[0], form = want ? want.form : drawn[1];
  b.form = [style, form];
  switch (style) {
    case 0: { // tenement row
      const n = form === 1 ? 4 : 3, wk = 40.5 / n; // (form 1: four narrower houses, each with a stoop)
      for (let k = 0; k < n; k++) {
        const u = -20.25 + wk * (k + 0.5), hk = h + (k === 1 ? 3.2 : 0) - (k === n - 1 ? 3.2 : 0);
        add({ u, v: 12, w: wk - 0.1, d: 15, h: hk, color: pick(BRICK), roof: 'flat' });
        add({ u, v: 4.7, w: wk + 0.3, d: 0.9, h: 1.1, y0: hk - 0.6, color: pick(CORNICE), plain: true });
        add({ u: u + wk * 0.22, v: 4.1, w: Math.min(3.2, wk * 0.3), d: 0.9, h: hk - 6.5, y0: 3.4, color: '#33363b', plain: true }); // fire escape
        if (form === 1 && Math.abs(u - wk * 0.2 + 10) > 5.4) add({ u: u - wk * 0.2, v: 3.4, w: 2.2, d: 2.2, h: 1.1, color: '#b9b2a4', plain: true }); // the stoop (none in the garage's way: its ramp comes in at u -10)
        if (form === 2) add({ u, v: 3.9, w: wk - 1, d: 1.4, h: 0.25, y0: 3.3, color: pick(AWNINGS), plain: true }); // shops along the pavement
        if (rnd() < 0.7) add({ u: u - 3, v: 15, w: 2.6, d: 2.6, h: 3.4, y0: hk + 1.2, color: '#8a5a3c', plain: true, tank: 1.2 }); // (a water tank on its legs: without them it hung in the air)
      }
      break;
    }
    case 1: { // pre-war apartment house
      const brick = pick(BRICK), cornice = pick(CORNICE), base = '#e4dccb';
      const tank = (u: number, v: number, y: number) => waterTank(b, u, v, y, 3.4);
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
        if (rnd() < 0.5) add({ u: 12.8, v: 26, w: 13.6, d: 16, h: h * 0.9, color: brick, roof: 'flat' });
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
        add({ u: -4.75, v: 16.5, w: 30.5, d: 8, h, color: stucco, roof: 'hip', rise: 2.2, roofColor: tile }); // (up to the brick end's side wall: run into it, their eaves fought)
        add({ u: 15, v: 11, w: 9, d: 16, h, color: brick, roof: 'hip', rise: 2.2, roofColor: tile });
        b.trees = [{ u: -17, v: 7, s: 1 }, { u: 0, v: 8, s: 0.85 }]; // (clear of the garage's portal at u -10)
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
        add({ u: -2, v: 9.3, w: 5, d: 0.6, h: h - 0.05, color: '#d8d2c4', plain: true }); // the stair window strip (its top under the roof deck's: level, they fought)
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
          add({ u, v: 5.4, w: form === 2 ? 7 : 5, d: 1.6, h: h - 3.35, y0: 3.2, color: pale, roof: 'flat' }); // (their tops just under the roof they lean on: level, the two decks fought)
          add({ u, v: 12, w: form === 2 ? 11 : 8, d: 12, h: 2.4, y0: h, color: brick, plain: true }); // the stepped skyline
        }
        if (form === 2) add({ u: 0, v: 5.8, w: 6, d: 0.6, h: 6, color: pale, plain: true }); // a tall arched doorway, more or less
      }
      if (rnd() < 0.6) add({ u: 12.8, v: 26, w: 13.6, d: 16, h: h * 0.85, color: brick, roof: 'flat' });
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
        add({ u: 15, v: 12.5, w: 11.5, d: 16.5, h: 0.5, y0: h + 3.2, color: '#3d444d', plain: true }); // (on the corner's roof: 40 cm over it, it hung in the air)
        for (const u of [-14, -4]) add({ u, v: 5.7, w: 4, d: 0.8, h: h - 8, y0: 6, color: tones[2], plain: true });
      } else {
        for (let k = 0; k < 4; k++) add({ u: -15 + k * 10, v: 13 - (k % 2 ? 0.5 : 0), w: 10, d: 14 + (k % 2 ? 1 : 0), h: h - 4.6, y0: 4.6, color: tones[k % 3], roof: 'flat' });
      }
      if (rnd() < 0.6) add({ u: 12.8, v: 26, w: 13.6, d: 16, h: h - 0.6, color: tones[1], roof: 'flat' }); // (a little lower and narrower than the blocks it meets: level and flush, their parapets and end walls fought)
      break;
    }
    default: { // painted slab
      add({ u: 0, v: 13, w: 40, d: 14, h, color: wall, roof: 'flat' });
      if (rnd() < 0.6) add({ u: 12.8, v: 26, w: 13.6, d: 16, h: h * 0.85, color: wall, roof: 'flat' }); // L wing (20 cm in from the end wall: flush, the two walls' windows fought where they overlap)
      add({ u: 0, v: 13, w: 41, d: 15, h: 1.2, y0: h, color: trim, plain: true }); // parapet
    }
  }
  if (garden) gardenCourt(b, rnd, form);
  stallRows(b, -21, 4, 22, 44);
  // Six flats a storey (the other sizes are measured against this one: see applyCapacity). Homes are built to
  // the height their floors give, whatever the size of the city: as tall as it looks, as many homes as it shows.
  b.households = Math.round((h / 3.2) * 6);
  // (the Sun Belt's garden court: its ramp a metre further in, off the pavement it ran out onto, and on the side clear of its pool; elsewhere
  // as built, Manhattan's with it)
  const [ru, rv] = garden ? [12, 2] : [-10, 1];
  garageRamp(b, ru, rv);
  underground(b, b.households, ru, rv);
}

/**
 * Apartments placed small or large. Small: a low walk-up of three or four floors along the street (brick with
 * stoops and a cornice, stucco under a tiled roof, or painted panels over a grey base), its car park behind.
 * Large: a high-rise of fourteen to twenty floors (glass flats on a podium, a brick slab standing back on a lawn,
 * or concrete with a balcony along every floor), a garage ramp down the side and visitor parking at the back.
 */
function sizedApartments(b: Building, rnd: () => number, large: boolean): void {
  const one = <T,>(a: readonly T[]) => a[(rnd() * a.length) | 0];
  const add = (k: Block) => b.blocks.push(k);
  const look = (rnd() * 3) | 0;
  if (!large) {
    const floors = 3 + ((rnd() * 2) | 0), h = floors * 3.2, w = b.w - 4, d = 12, v = 4 + d / 2;
    if (look === 0 && !keepsGlobal()) { // (outside North America no fire escapes or wooden tanks: a rendered walk-up, balconies either side of its stair)
      add({ u: 0, v, w, d, h, color: one(['#efe6d4', '#e3dccb', '#e9e1cf', '#d9d6cf', '#f2ece0', '#e6d8c0']), roof: 'flat' });
      for (const su of [-1, 1]) for (let y = 3.2; y < h - 1; y += 3.2) add({ u: su * w * 0.28, v: 3.5, w: 3.4, d: 1, h: 0.9, y0: y, color: '#e9e6de', plain: true, detail: true });
      add({ u: 0, v: 3.7, w: 2.6, d: 0.6, h: h + 1.2, color: '#d9d4c8', plain: true }); // the stair's tower
    } else if (look === 0) { // a brick walk-up: stoops, a fire escape, a cornice and a tank on the roof
      const brick = one(BRICK);
      add({ u: 0, v, w, d, h, color: brick, roof: 'flat' });
      add({ u: 0, v: 4.2, w: w + 0.4, d: 0.9, h: 1, y0: h - 0.6, color: one(CORNICE), plain: true });
      for (const su of [-1, 1]) add({ u: su * w * 0.25, v: 3.1, w: 2.2, d: 1.8, h: 1, color: '#b9b2a4', plain: true }); // stoops
      add({ u: w * 0.4, v: 3.6, w: 3, d: 0.9, h: h - 4.4, y0: 3.4, color: '#33363b', plain: true, fireEscape: true }); // fire escape
      if (rnd() < 0.7) waterTank(b, -w * 0.3, v + 2, h, 2.8);
    } else if (look === 1) { // stucco under a tiled roof, a planted strip in front
      add({ u: 0, v, w, d, h, color: one(['#f1e7d0', '#efe2c4', '#e9dccb', '#f4ecd9']), roof: 'hip', rise: 2.2, roofColor: one(['#b5553c', '#a6492f', '#8f5a3e']) });
      b.trees = [{ u: -w * 0.3, v: 2, s: 0.8 }, { u: w * 0.3, v: 2, s: 0.8 }];
    } else { // painted panels over a grey ground floor
      const tones = [one(['#d97b4a', '#c9503c', '#e0a13a']), one(['#e9e4d8', '#d6dde2']), one(['#4d6f8f', '#5f7f6a', '#555d68'])];
      add({ u: 0, v, w, d, h: 3.6, color: '#8f9299', roof: 'flat', windows: 'bands', glass: '#34425c' });
      for (let k = 0; k < 3; k++) add({ u: -w / 3 + (k * w) / 3, v: v - (k % 2 ? 0.4 : 0), w: w / 3, d: d + (k % 2 ? 0.8 : 0), h: h - 3.6, y0: 3.6, color: tones[k], roof: 'flat' });
    }
    b.paved.push({ u: 0, v: 17.5, w: 3, d: 3, noApron: true }); // the path to the car park
    const n = b.spaces.length;
    stallRows(b, -b.w / 2 + 1.5, b.w / 2 - 1.5, 19, b.d - 1);
    b.households = Math.round(floorArea(b) / 86);
    underground(b, Math.max(0, b.households - (b.spaces.length - n)), 0, 17.5); // (the rest park tucked under the block, from the back)
    return;
  }
  const floors = 14 + ((rnd() * 7) | 0), h = floors * 3.2;
  const ru = b.w / 2 - 6, x0 = -b.w / 2 + 2, x1 = ru - 6, fw = x1 - x0, cu = (x0 + x1) / 2; // (the garage drive runs down the right side, at ru)
  if (look === 1) { // a brick slab standing back on a lawn, trees between it and the street
    const brick = one(['#a8553f', '#9a6b52', '#b86b4a', '#8e4a3a']);
    add({ u: cu, v: 30, w: fw - 4, d: 13, h, color: brick, roof: 'flat' });
    add({ u: cu, v: 23.2, w: 5, d: 0.6, h, color: '#d8d2c4', plain: true }); // the stair window strip
    add({ u: cu, v: 30, w: 8, d: 6, h: 3.6, y0: h, color: brick, plain: true }); // lift motor room
    b.paved.push({ u: cu, v: 11.5, w: 3, d: 17, noApron: true });
    b.trees = [{ u: cu - fw * 0.35, v: 8, s: 1.1 }, { u: cu - fw * 0.15, v: 14, s: 0.9 }, { u: cu + fw * 0.2, v: 9, s: 1 }, { u: cu + fw * 0.38, v: 15, s: 0.9 }];
  } else {
    const tone = look === 0 ? one(GLASS_TONES) : one(['#bdb6a8', '#aaa598', '#c7c0b2']);
    add({ u: cu, v: 12, w: fw, d: 18, h: 7, color: one(STONE), roof: 'flat', windows: 'bands', glass: '#3f4f5c' }); // the podium: lobby, shops, a gym
    if (look === 0) { // glass flats, balconies up the front
      add({ u: cu, v: 14, w: 28, d: 16, h: h - 7, y0: 7, color: tone, roof: 'flat', windows: 'curtain', glass: one(['#a8dcf5', '#b9e0ea', '#c7dff0']) });
      for (let f = 3; f * 3.2 < h - 1; f++) add({ u: cu, v: 5.4, w: 17, d: 1.3, h: 0.3, y0: f * 3.2, color: '#eef1f3', plain: true });
    } else { // concrete, a balcony along every floor and the stair core standing proud
      add({ u: cu, v: 14, w: 30, d: 15, h: h - 7, y0: 7, color: tone, roof: 'flat', windows: 'bands', glass: '#4d5a66' });
      for (let f = 3; f * 3.2 < h; f++) add({ u: cu, v: 6.1, w: 29, d: 1.7, h: 0.4, y0: f * 3.2 - 0.2, color: '#d2ccc0', plain: true });
      add({ u: cu - 17.5, v: 14, w: 5, d: 9, h: h + 4, color: '#9d978a', plain: true });
    }
    add({ u: cu, v: 14, w: 10, d: 6, h: 3, y0: h, color: '#59626b', plain: true });
    b.trees = [{ u: cu - fw * 0.3, v: 30, s: 1 }, { u: cu + fw * 0.3, v: 32, s: 0.9 }]; // the residents' garden, on the podium's lee
  }
  stallRows(b, x0, x1, b.d - 16, b.d - 1);
  b.paved.push({ u: ru, v: (b.d - 14) / 2, w: 7, d: b.d - 14 });
  b.households = Math.round(floorArea(b) / 86);
  garageRamp(b, ru, b.d - 13);
  underground(b, b.households, ru, b.d - 13);
}


/**
 * A residential skyscraper (apartments placed tall): a slender tower of flats from about 55 m (17 floors) up to as
 * high as the office skyscraper (see sizedTower), more of them mid-height than very tall, so a residential skyline
 * steps down from its tallest towers to the apartment blocks instead of dropping off a cliff; on a small lot it fills to the sidewalk, as the pencil towers of a downtown do. Punched
 * windows a flat at a time (lit one by one after dark), a balcony on every floor front and back, a two-storey
 * lobby base, and a crown of plant rooms. In one of three looks:
 *  0 glass: pale glass and white slab edges, stepping in near the top;
 *  1 stone: limestone with setbacks to a lantern, as the pre-war towers on the park were built;
 *  2 stacked: the shaft in offset blocks of eight floors, the balconies on the overhangs.
 * Residents park underground; the lot is paved (no lawn or plaza garden).
 */
function residentialTower(b: Building, rnd: () => number): void {
  const one = <T,>(a: readonly T[]) => a[(rnd() * a.length) | 0];
  const add = (k: Block) => b.blocks.push(k);
  const look = (rnd() * 5) | 0, H = 55 + rnd() ** 1.5 * 165 * towerScale, F = 3.2, floors = Math.floor(H / F);
  if (look >= 3) { towerOfFlats(b, rnd, look, floors); return; }
  const fw = b.w - 3, fd = b.d - 6, cv = 3 + fd / 2, base = 2 * F + 1; // (footprint: a 3 m sidewalk strip in front, 1.5 m off the other lines)
  const wall = look === 1 ? one(STONE) : look === 0 ? one(['#e8eef2', '#dfe7ec', '#cfdde6']) : one(['#efe9de', '#d9d2c4', '#c9c1b2']);
  const glass = look === 0 ? one(['#a8dcf5', '#b9e0ea', '#9cc7dd']) : one(['#4a5f78', '#3f5466', '#56657a']);
  add({ u: 0, v: cv, w: fw, d: fd, h: base, color: look === 1 ? '#c9bba0' : one(STONE), roof: 'flat', windows: 'bands', glass: '#3f4f5c' }); // the lobby
  add({ u: 0, v: 2.4, w: 10, d: 1.6, h: 0.35, y0: 4, color: one(ACCENTS), plain: true }); // canopy over the door
  // The shaft, as [u offset, inset, from floor, to floor] pieces.
  const sw = fw - 2, sd = fd - 2, top = base + floors * F;
  const parts: [number, number, number, number][] = [];
  if (look === 2) for (let f = 0, k = 0; f < floors; f += 8, k++) parts.push([(k % 2 ? 1 : -1) * 1.2, 1.2, f, Math.min(floors, f + 8)]);
  else if (look === 1) { const a = Math.floor(floors * 0.8), c = Math.floor(floors * 0.92); parts.push([0, 0, 0, a], [0, 4, a, c], [0, 8, c, floors]); }
  else { const a = Math.floor(floors * 0.9); parts.push([0, 0, 0, a], [0, 3, a, floors]); }
  for (const [du, inset, f0, f1] of parts) {
    const w = sw - inset, d = sd - inset, y0 = base + f0 * F, h = (f1 - f0) * F;
    add({ u: du, v: cv, w, d, h, y0, color: wall, roof: 'flat', glass });
    // Balconies on every floor, front and back (flat slabs: not counted as floor area).
    for (let f = f0; f < f1 && f < 150; f++) for (const s of [-1, 1]) add({ u: du, v: cv + s * (d / 2 + 0.6), w: w * 0.62, d: 1.2, h: 0.22, y0: base + f * F + 0.05, color: '#f2f2ee', plain: true });
  }
  const cw = sw - parts[parts.length - 1][1];
  add({ u: 0, v: cv, w: cw * 0.6, d: cw * 0.5, h: 5, y0: top, color: look === 1 ? wall : '#59626b', roof: 'flat', plain: true }); // plant rooms
  if (look === 1) add({ u: 0, v: cv, w: cw * 0.3, d: cw * 0.3, h: 9, y0: top + 5, color: wall, roof: 'hip', rise: 5, roofColor: '#5f8a7a', plain: true }); // the lantern
  else add({ u: 0, v: cv, w: 0.8, d: 0.8, h: 14, y0: top + 5, color: '#d8d8d2', plain: true });
  b.paved.push({ u: 0, v: 1.5, w: b.w - 2, d: 3, noApron: true }); // (the sidewalk strip in front)
  b.households = Math.round(floorArea(b) / 86);
  underground(b, Math.round(b.households * 0.5), b.w / 2 - 2, 1); // (the garage, entered from the street)
}

/**
 * Two more looks of the residential skyscraper (the variety check, 22 November: three looks in every region of the world):
 *  3 twins: two slim shafts on the lobby, side by side, one shorter, joined by a bridge of flats near the top of the lower;
 *  4 fins: a white shaft with coloured fins up its front between the stacks of balconies, a frame round its roof.
 */
function towerOfFlats(b: Building, rnd: () => number, look: number, floors: number): void {
  const one = <T,>(a: readonly T[]) => a[(rnd() * a.length) | 0];
  const add = (k: Block) => b.blocks.push(k);
  const F = 3.2, fw = b.w - 3, fd = b.d - 6, cv = 3 + fd / 2, base = 2 * F + 1, sw = fw - 2, sd = fd - 2;
  const wall = look === 3 ? one(['#e9e4da', '#d9dde0', '#ece6d6', '#c9d2d8']) : one(['#f2f1ec', '#eceae4', '#e6e9ea']);
  const glass = one(['#4a5f78', '#5a7a8c', '#3f5466', '#a8dcf5']), accent = one(ACCENTS);
  add({ u: 0, v: cv, w: fw, d: fd, h: base, color: one(STONE), roof: 'flat', windows: 'bands', glass: '#3f4f5c' }); // the lobby
  add({ u: 0, v: 2.4, w: 10, d: 1.6, h: 0.35, y0: 4, color: accent, plain: true }); // canopy over the door
  const balconies = (u: number, w: number, d: number, f0: number, f1: number, sides: number[]) => {
    for (let f = f0; f < f1 && f < 150; f += 2) for (const s of sides) add({ u, v: cv + s * (d / 2 + 0.6), w: w * 0.62, d: 1.2, h: 0.22, y0: base + f * F + 0.05, color: '#f2f2ee', plain: true });
  };
  if (look === 3) {
    const tw = (sw - 3) / 2, low = Math.max(12, floors - 6 - ((rnd() * 10) | 0)), tall = rnd() < 0.5 ? -1 : 1;
    for (const s of [-1, 1]) {
      const n = s === tall ? floors : low, u = s * (tw / 2 + 1.5), top = base + n * F;
      add({ u, v: cv, w: tw, d: sd, h: n * F, y0: base, color: wall, roof: 'flat', glass, windows: 'bands' });
      balconies(u, tw, sd, 0, n, [-1, 1]);
      add({ u, v: cv, w: tw * 0.6, d: sd * 0.5, h: 4, y0: top, color: '#59626b', roof: 'flat', plain: true }); // its plant room
    }
    add({ u: 0, v: cv, w: 3.4, d: sd * 0.6, h: 2 * F, y0: base + (low - 4) * F, color: wall, roof: 'flat', glass }); // the bridge, into both shafts
  } else {
    const top = base + floors * F;
    add({ u: 0, v: cv, w: sw, d: sd, h: floors * F, y0: base, color: wall, roof: 'flat', glass, windows: 'bands' });
    for (const s of [-1, 0, 1]) add({ u: s * sw * 0.34, v: cv - sd / 2 - 0.45, w: 0.5, d: 0.9, h: floors * F + 1.5, y0: base, color: accent, plain: true }); // the fins
    for (const s of [-1, 1]) balconies(s * sw * 0.17, sw * 0.45, sd, 1, floors, [-1, 1]); // (two stacks, between the fins)
    for (const s of [-1, 1]) { // the frame round the roof
      add({ u: 0, v: cv + s * (sd / 2 - 0.3), w: sw, d: 0.6, h: 0.8, y0: top + 4, color: wall, plain: true });
      add({ u: s * (sw / 2 - 0.3), v: cv, w: 0.6, d: sd - 1.2, h: 0.8, y0: top + 4, color: wall, plain: true });
      add({ u: s * (sw / 2 - 0.3), v: cv + s * (sd / 2 - 0.3), w: 0.6, d: 0.6, h: 4, y0: top, color: wall, plain: true });
    }
    add({ u: 0, v: cv, w: sw * 0.5, d: sd * 0.4, h: 4.4, y0: top, color: '#59626b', roof: 'flat', plain: true }); // the plant room, holding the frame up
  }
  b.paved.push({ u: 0, v: 1.5, w: b.w - 2, d: 3, noApron: true }); // (the sidewalk strip in front)
  b.households = Math.round(floorArea(b) / 86);
  underground(b, Math.round(b.households * 0.5), b.w / 2 - 2, 1); // (the garage, entered from the street)
}

/**
 * A suburban house, modelled on satellite views of Sun Belt suburbs: a big
 * footprint filling most of an 18 m lot (2 m side yards), usually a hip roof in
 * shingle tones, an attached front-loading garage with a double driveway, a
 * fenced back yard (often with a pool) and a street tree out front. Narrow lots
 * around cul-de-sac bulbs get a smaller house.
 */
function houseLayout(b: Building, rnd: () => number): void {
  // (in the pilot regions, their own houses: see layouts/regional.ts)
  const regional = styleKey(b);
  if (regional === 'nordicHouse') { nordicHouse(b, rnd); return; }
  if (regional === 'medHouse') { medHouse(b, rnd); return; }
  if (regional === 'whiteCube') { whiteCube(b, rnd); return; }
  if (regional === 'westernHouse') { westernHouse(b, rnd); return; }
  if (regional === 'germanHouse') { germanHouse(b, rnd); return; }
  if (regional === 'britishSemi') { britishSemi(b, rnd); return; }
  if (regional === 'japanHouse') { japanHouse(b, rnd); return; }
  if (regional === 'ranch') { ranchHouse(b, rnd); return; }
  if (regional === 'pueblo') { puebloHouse(b, rnd); return; }
  if (regional === 'latinHouse') { latinHouse(b, rnd); return; }
  if (regional === 'courtyardHouse') { courtyardHouse(b, rnd); return; }
  if (regional === 'southAsiaHouse') { southAsiaHouse(b, rnd); return; }
  if (regional === 'chinaHouse') { chinaHouse(b, rnd); return; }
  if (regional === 'stiltHouse') { stiltHouse(b, rnd); return; }
  if (regional === 'linkHouse') { linkHouse(b, rnd); return; }
  if (regional === 'queenslander') { queenslander(b, rnd); return; }
  if (regional === 'redBungalow') { redBungalow(b, rnd); return; }
  if (regional === 'africaHouse') { africaHouse(b, rnd); return; }
  if (regional === 'easternHouse') { easternHouse(b, rnd); return; }
  if (regional === 'neHouse') { neHouse(b, rnd); return; }
  if (sizeOf(b) !== 'medium') { sizedHouse(b, rnd, sizeOf(b) === 'large'); return; }
  // (outside North America no bright roofs or pastel walls: the real ones, with the same draws)
  const usual = !keepsGlobal(), wall = rnd() < 0.6 || usual ? REAL_WALLS[(rnd() * REAL_WALLS.length) | 0] : HOUSE_COLORS[(rnd() * HOUSE_COLORS.length) | 0];
  const roof = rnd() < 0.65 || usual ? REAL_ROOFS[(rnd() * REAL_ROOFS.length) | 0] : ROOF_COLORS[(rnd() * ROOF_COLORS.length) | 0];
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

/**
 * A house placed small or large. Small: a one-storey cottage with a porch, set to one side of its lot, a drive
 * down the other side to a single garage in the back yard. Large: a big two-storey house with a double garage
 * wing, a portico, a wide drive and a pool more often than not.
 */
function sizedHouse(b: Building, rnd: () => number, large: boolean): void {
  // (outside North America no bright roofs or pastel walls: the real ones, with the same draws)
  const usual = !keepsGlobal(), wall = rnd() < 0.6 || usual ? REAL_WALLS[(rnd() * REAL_WALLS.length) | 0] : HOUSE_COLORS[(rnd() * HOUSE_COLORS.length) | 0];
  const roof = rnd() < 0.65 || usual ? REAL_ROOFS[(rnd() * REAL_ROOFS.length) | 0] : ROOF_COLORS[(rnd() * ROOF_COLORS.length) | 0];
  const door = FRONT_DOORS[(rnd() * FRONT_DOORS.length) | 0];
  const gs = rnd() < 0.5 ? -1 : 1; // drive or garage side
  const roofType: 'hip' | 'gable' = rnd() < (large ? 0.7 : 0.35) ? 'hip' : 'gable';
  b.blocks.push({ u: 0, v: 0, w: 0, d: 0, h: 0.01, color: roof }); // roof colour marker (no geometry)
  let back: number;
  if (!large) {
    const setback = 5 + rnd() * 1.5, hw = b.w - 5.5, md = 9 + rnd() * 1.5, hu = -gs * (b.w / 2 - 1.2 - hw / 2), du = gs * (b.w / 2 - 1.9);
    b.blocks.push({ u: hu, v: setback + md / 2, w: hw, d: md, h: 3.4, color: wall, roof: roofType, rise: 2.2 });
    b.blocks.push({ u: hu, v: setback - 1.1, w: hw * 0.6, d: 2.2, h: 0.35, color: COPING, plain: true }); // the porch, and its roof
    b.blocks.push({ u: hu, v: setback - 1.1, w: hw * 0.6, d: 2.2, h: 0.2, y0: 2.5, color: roof, plain: true });
    b.blocks.push({ u: hu, v: setback - 0.06, w: 1.1, d: 0.12, h: 2.1, color: door, plain: true });
    b.paved.push({ u: hu, v: (setback - 2.2) / 2, w: 1.2, d: setback - 2.2, color: COPING, noApron: true });
    back = setback + md;
    // The drive runs past the house to a single garage at the back.
    const gv = b.d - 6.6;
    b.paved.push({ u: du, v: gv / 2, w: 3, d: gv, color: DRIVEWAY });
    b.blocks.push({ u: gs * (b.w / 2 - 2.1), v: gv + 3, w: 3.6, d: 6, h: 2.8, color: wall, roof: 'gable', rise: 1.2, plain: true, roofColor: roof });
    b.spaces.push(localSpace(b, du, 2.8, 1), localSpace(b, du, setback + 1, 1));
  } else {
    const setback = 8 + rnd() * 2, md = 11 + rnd() * 1.5, gw = 7.2, gd = 7.4, W = b.w - 5;
    const mw = W - gw + 1, hu = -gs * (W / 2 - mw / 2), gu = gs * (W / 2 - gw / 2);
    b.blocks.push({ u: hu, v: setback + 2 + md / 2, w: mw, d: md, h: 6.4, color: wall, roof: roofType, rise: 2.8 });
    b.blocks.push({ u: gu, v: setback + gd / 2, w: gw, d: gd, h: 3.2, color: wall, roof: roofType, rise: 1.6, plain: true, roofColor: roof });
    for (const s of [-1, 1]) b.blocks.push({ u: gu + s * 1.75, v: setback - 0.06, w: 2.9, d: 0.12, h: 2.3, color: GARAGE_DOOR, plain: true }); // two doors
    const eu = hu + gs * mw * 0.12; // the portico over the front door
    b.blocks.push({ u: eu, v: setback + 2 - 0.06, w: 1.4, d: 0.12, h: 2.3, color: door, plain: true });
    b.blocks.push({ u: eu, v: setback + 1, w: 3.4, d: 2, h: 0.3, y0: 3, color: wall, plain: true });
    for (const s of [-1, 1]) b.blocks.push({ u: eu + s * 1.5, v: setback + 0.2, w: 0.3, d: 0.3, h: 3, color: '#f4f1ea', plain: true });
    b.paved.push({ u: gu, v: setback / 2, w: 6.6, d: setback, color: DRIVEWAY });
    for (const v of [2.8, setback - 2.4]) b.spaces.push(localSpace(b, gu - 1.6, v, 1), localSpace(b, gu + 1.6, v, 1));
    b.paved.push({ u: eu, v: (setback + 0.2) / 2, w: 1.4, d: setback + 0.2, color: COPING, noApron: true });
    const fl = FLOWERS[(rnd() * FLOWERS.length) | 0];
    b.blocks.push({ u: hu - gs * mw * 0.22, v: setback + 1.4, w: mw * 0.4, d: 1, h: 0.5, color: fl, plain: true });
    back = setback + 2 + md;
    b.blocks.push({ u: hu, v: back + 2, w: 6, d: 4, h: 0.15, color: COPING, plain: true }); // the patio
  }
  // Fenced back yard, as for the standard house.
  const yard = b.d - back - 0.3, fv = back + yard / 2;
  for (const su of [-1, 1]) b.blocks.push({ u: su * (b.w / 2 - 0.15), v: fv, w: 0.15, d: yard, h: 1.8, color: FENCE, plain: true });
  b.blocks.push({ u: 0, v: b.d - 0.3, w: b.w - 0.3, d: 0.15, h: 1.8, color: FENCE, plain: true });
  if (large && rnd() < 0.6) {
    const pu = (rnd() - 0.5) * (b.w - 14), pv = back + 4 + yard * 0.3;
    b.blocks.push({ u: pu, v: pv, w: 6.4, d: 10, h: 0.06, color: COPING, plain: true });
    b.blocks.push({ u: pu, v: pv, w: 5.2, d: 8.8, h: 0.08, color: POOL, plain: true });
  }
  b.trees = [{ u: (rnd() - 0.5) * (b.w - 6), v: b.d - 3.5, s: 0.85 + rnd() * 0.45 }];
  if (large) b.trees.push({ u: -gs * (b.w / 2 - 3), v: 1.2, s: 0.8 + rnd() * 0.3 }, { u: gs * (b.w / 2 - 3), v: b.d - 4, s: 0.9 + rnd() * 0.3 });
  else if (rnd() < 0.6) b.trees.push({ u: -gs * (b.w / 2 - 2.5), v: 1.2, s: 0.65 + rnd() * 0.25 }); // street tree
}

/**
 * Take a house's back garden back to depth d, fence and all: the house itself stays as it is (growth does this
 * once a street is built up, so a low-density block is gardens to its middle: see Growth.deepenGardens).
 */
export function deepenYard(b: Building, d: number): void {
  const grow = d - b.d;
  if (b.kind !== 'house' || grow <= 0) return;
  for (const k of b.blocks) {
    if (k.color !== FENCE || !k.plain) continue;
    if (k.d < 1 && Math.abs(k.v - (b.d - 0.3)) < 0.01) k.v += grow; // the back fence
    else if (Math.abs(Math.abs(k.u) - (b.w / 2 - 0.15)) < 0.01) { k.d += grow; k.v += grow / 2; } // the side fences
  }
  (b.trees ??= []).push({ u: ((b.id % 7) - 3) * (b.w / 9), v: b.d + grow / 2, s: 1 + (b.id % 3) * 0.15 }); // a tree at the bottom of the garden
  b.d = d;
}

const ROW_BRICKS = ['#a4553f', '#b86a4b', '#8e4a3a', '#c07a5a', '#9c5d4a'];
const BROWNSTONE = ['#6e4433', '#7b4c38', '#664032', '#835541', '#5f3d30'];
const ROW_ROOFS = ['#4a4f58', '#5d4a42', '#3f4a52'];

/**
 * Narrow brick houses sharing walls. Standard: three, two cars squeezed in behind. Small: a pair. Large: a longer
 * terrace of five, three storeys with stoops, back gardens and a parking lane behind.
 */
function rowhouseLayout(b: Building, rnd: () => number): void {
  const z = sizeOf(b);
  const style = styleKey(b), regional = !!style && style !== 'terrace' && style !== 'brownstone';
  if (z !== 'medium') { terrace(b, rnd, z === 'large'); if (regional) regionalize(b, rnd, style); return; }
  const brown = styleKey(b) === 'brownstone'; // (a terrace in the US Northeast's cores, often: see regions.ts)
  const pitched = rnd() < 0.5 && !brown; // a terrace is all flat roofs or all gables
  // (as many houses as fit at about 10 m each: three on the standard 30 m lot, more or fewer on a lot packed to its frontage)
  const n = Math.max(2, Math.round(b.w / 10)), wk = b.w / n;
  for (let k = 0; k < n; k++) b.blocks.push({ u: -b.w / 2 + wk * (k + 0.5), v: 8, w: wk - 0.4, d: 11, h: 8 + rnd() * 3, color: ROW_BRICKS[(rnd() * ROW_BRICKS.length) | 0], roof: pitched ? 'gable' : 'flat', rise: 2.2, roofColor: ROW_ROOFS[(rnd() * ROW_ROOFS.length) | 0] });
  b.households = n;
  // Brownstones: a raised stone base, a stoop up to the parlour floor, a cornice.
  if (brown) brownstones(b, rnd, wk);
  if (regional) regionalize(b, rnd, style);
  if (style === 'britishRow') britishTerrace(b, rnd);
  // Parking at the back of the lot (a garden between it and the houses on a deep one).
  const pv = b.d - 5, stalls = Math.max(2, Math.floor((b.w - 4) / 6));
  b.paved.push({ u: 0, v: pv, w: b.w - 4, d: 8, noApron: true });
  for (let k = 0; k < stalls; k++) b.spaces.push(localSpace(b, -(stalls - 1) * 3 + k * 6, pv, 1));
}

/**
 * A terrace of rowhouses made brownstones (see rowhouseLayout): each house in a brownstone's colour over a raised
 * base of rough stone, a stoop of steps from the sidewalk up to the parlour floor beside it, a cornice at the top.
 * The steps are only drawn up close.
 */
function brownstones(b: Building, rnd: () => number, wk: number): void {
  const houses = b.blocks.filter((k) => k.h >= 2.5 && (k.y0 ?? 0) === 0);
  for (const [i, k] of houses.entries()) {
    k.color = BROWNSTONE[(rnd() * BROWNSTONE.length) | 0];
    const front = k.v - k.d / 2, door = k.u + (i % 2 ? 1 : -1) * wk * 0.22;
    // (the base stops short of the back wall, and the stoop's top step stands a little proud of it: faces in one plane would fight)
    b.blocks.push({ u: k.u, v: k.v - 0.2, w: k.w + 0.1, d: k.d + 0.2, h: 1.6, color: '#8f7e6c', plain: true }); // the base
    for (let s = 0; s < 2; s++) b.blocks.push({ u: door, v: front - 0.6 - s * 1.1, w: 1.7, d: 1.1, h: s ? 0.8 : 1.65, color: '#7d5a46', plain: true, detail: true }); // the stoop
    b.blocks.push({ u: k.u, v: front + 0.25, w: k.w + 0.3, d: 1.3, h: 0.6, y0: k.h - 0.5, color: '#4f3a2f', plain: true }); // the cornice
  }
}

function terrace(b: Building, rnd: () => number, large: boolean): void {
  const n = large ? 5 : 2, wk = Math.min(10, (b.w - 1) / n), d = large ? 12 : 10, v = 2.5 + d / 2, pitched = rnd() < 0.5;
  for (let k = 0; k < n; k++) {
    const u = -(n * wk) / 2 + wk * (k + 0.5);
    b.blocks.push({ u, v, w: wk - 0.4, d, h: (large ? 9.5 : 7.5) + rnd() * 2.5, color: ROW_BRICKS[(rnd() * ROW_BRICKS.length) | 0], roof: pitched ? 'gable' : 'flat', rise: 2.2, roofColor: ROW_ROOFS[(rnd() * ROW_ROOFS.length) | 0] });
    b.blocks.push({ u: u + (k % 2 ? 1 : -1) * wk * 0.25, v: 1.5, w: 1.8, d: 2, h: large ? 1.1 : 0.6, color: '#b9b2a4', plain: true }); // the stoop
    if (large && k > 0) b.blocks.push({ u: u - wk / 2, v: (2.5 + d + b.d - 8) / 2, w: 0.15, d: b.d - 8 - 2.5 - d, h: 1.8, color: FENCE, plain: true }); // garden fences
  }
  const pv = b.d - 3.6; // the parking at the back
  b.paved.push({ u: 0, v: pv, w: b.w - 3, d: 6.5, noApron: true });
  for (let k = 0; k < (large ? 6 : 2); k++) b.spaces.push(localSpace(b, -(b.w - 6) / 2 + ((b.w - 6) * (k + 0.5)) / (large ? 6 : 2), pv, 1));
  if (large) b.trees = [{ u: -wk * 1.5, v: b.d - 11, s: 0.8 }, { u: wk, v: b.d - 12, s: 0.85 }];
}






/**
 * A suburban high school, as seen from above anywhere in Texas: a sprawling
 * one/two-storey brick building with a gym, a big parking lot, and a football
 * stadium ringed by a running track, plus a practice diamond.
 */
function schoolLayout(b: Building, rnd: () => number): void {
  if (sizeOf(b) === 'tall') { tallSchool(b, rnd); return; }
  if (sizeOf(b) !== 'medium') { sizedSchool(b, rnd, sizeOf(b) === 'large'); return; }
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

/**
 * A city high school (tall): five storeys of classrooms and a three-storey gym on a lot smaller than the small
 * school's, a drop-off and staff car park in front, a sports hall and two hard tennis courts behind (downtown: no
 * playing field, no lawn, no trees on the lot).
 */
function tallSchool(b: Building, rnd: () => number): void {
  const brick = ['#b86b4a', '#c9a77c', '#a8553f', '#d4b896'][(rnd() * 4) | 0], f = rnd() < 0.5 ? -1 : 1;
  b.blocks.push({ u: -f * 14, v: 33, w: 46, d: 26, h: 17.5, color: brick, roof: 'flat', windows: 'bands' });
  b.blocks.push({ u: -f * 14, v: 33, w: 46.4, d: 26.4, h: 0.8, y0: 17.5, color: '#e3dccb', plain: true });
  b.blocks.push({ u: f * 24, v: 35, w: 24, d: 26, h: 9, color: '#e3dccb', roof: 'flat', plain: true }); // the gym
  b.blocks.push({ u: -f * 14, v: 19, w: 14, d: 2.5, h: 4, color: '#2c5aa0', plain: true }); // entrance canopy
  b.blocks.push({ u: -f * 14, v: 70, w: 46, d: 30, h: 5, color: brick, roof: 'flat', windows: 'bands' }); // sports hall and auditorium (one tall storey)
  for (const dv of [-8, 8]) { // tennis courts, hard
    b.blocks.push({ u: f * 24, v: 70 + dv, w: 22, d: 14, h: 0.06, color: '#4a6a8a', plain: true });
    b.blocks.push({ u: f * 24, v: 70 + dv, w: 0.2, d: 12, h: 1, color: '#f4f4f0', plain: true });
  }
  const n = b.spaces.length;
  stallRows(b, -38, 38, 1, 18);
  parkCars(b, rnd, n, 0.55);
}

/** A football field ringed by a running track at (su, sv), with `rows` of bleachers on the sides in `sides` (and a press box). */
function trackField(b: Building, su: number, sv: number, rows: number, sides: number[]): void {
  b.blocks.push({ u: su, v: sv, w: 38, d: 74, h: 0.06, color: '#b5523b', plain: true });
  b.blocks.push({ u: su, v: sv, w: 24, d: 56, h: 0.09, color: '#3f9c32', plain: true });
  for (const e of [-1, 1]) b.blocks.push({ u: su, v: sv + e * 25, w: 24, d: 6, h: 0.1, color: '#c0392b', plain: true }); // end zones
  for (let k = -3; k <= 3; k++) b.blocks.push({ u: su, v: sv + k * 6, w: 24, d: 0.35, h: 0.11, color: '#f4f4f0', plain: true });
  for (const e of sides) for (let r = 0; r < rows; r++) b.blocks.push({ u: su + e * (21.5 + r * 1.4), v: sv, w: 1.4, d: 40, h: 1.2 + r * 1.2, color: r % 2 ? '#a7abb2' : '#8d9198', plain: true });
  b.blocks.push({ u: su + sides[0] * (22.3 + rows * 1.4), v: sv, w: 1.6, d: 14, h: 2.5 + rows * 1.3, color: '#2c5aa0', plain: true }); // press box
  for (const e of [-1, 1]) b.blocks.push({ u: su, v: sv + e * 34, w: 0.6, d: 0.6, h: 8, color: '#f2d64a', plain: true }); // goal posts
}

/** A baseball or softball diamond, `s` metres square, at (u, v). */
function diamond(b: Building, u: number, v: number, s: number): void {
  b.blocks.push({ u, v, w: s, d: s, h: 0.06, color: '#4fae3a', plain: true });
  b.blocks.push({ u, v: v + s * 0.13, w: s * 0.43, d: s * 0.43, h: 0.08, color: '#c49a6c', plain: true });
}

/**
 * A high school placed small or large. Small: a compact two-storey school with a gym, a car park out front, a
 * practice field with a track and one stand, and a diamond. Large: a three-storey campus with a long classroom
 * range, a cross wing, a big gym and an auditorium, a big car park, a stadium with stands both sides, two
 * diamonds and tennis courts.
 */
function sizedSchool(b: Building, rnd: () => number, large: boolean): void {
  const brick = ['#b86b4a', '#c9a77c', '#a8553f', '#d4b896'][(rnd() * 4) | 0];
  const f = rnd() < 0.5 ? -1 : 1, hw = b.w / 2; // f: the car park and stadium side
  const add = (k: Block) => b.blocks.push(k);
  b.trees = [];
  if (!large) {
    add({ u: -f * 21, v: 18, w: 38, d: 16, h: 8, color: brick, roof: 'flat' });
    add({ u: -f * 24, v: 39, w: 28, d: 22, h: 8.5, color: '#e3dccb', roof: 'flat', plain: true }); // the gym
    add({ u: -f * 21, v: 9, w: 10, d: 2, h: 3.6, color: '#2c5aa0', plain: true }); // entrance canopy
    b.paved.push({ u: -f * 21, v: 4.5, w: 12, d: 9, noApron: true });
    const n = b.spaces.length;
    stallRows(b, f > 0 ? 2 : -hw + 2, f > 0 ? hw - 2 : -2, 3, 26);
    parkCars(b, rnd, n, 0.55);
    b.paved.push({ u: f * 21, v: 1.5, w: 9, d: 3 });
    trackField(b, f * 21, b.d - 39, 2, [-f]);
    diamond(b, -f * 22, b.d - 19, 28);
    for (let v = 56; v < b.d - 36; v += 12) b.trees.push({ u: -f * (hw - 3), v, s: 0.9 + rnd() * 0.3 });
    return;
  }
  // The campus: a three-storey classroom range along the street, a cross wing, the gym and an auditorium behind.
  add({ u: -f * 22, v: 27, w: 96, d: 20, h: 11.5, color: brick, roof: 'flat' });
  add({ u: -f * 57, v: 55, w: 26, d: 36, h: 8, color: brick, roof: 'flat' });
  add({ u: -f * 22, v: 52, w: 34, d: 28, h: 12, color: '#e3dccb', roof: 'flat', plain: true });
  add({ u: f * 12, v: 52, w: 24, d: 26, h: 10, color: brick, roof: 'flat', plain: true });
  add({ u: f * 12, v: 38.6, w: 14, d: 1.2, h: 2, y0: 6, color: '#2c5aa0', plain: true }); // the auditorium's marquee
  add({ u: -f * 22, v: 15.5, w: 16, d: 3, h: 4, color: '#2c5aa0', plain: true }); // entrance canopy
  b.paved.push({ u: -f * 22, v: 7, w: 20, d: 14, noApron: true });
  const n = b.spaces.length;
  stallRows(b, f > 0 ? 30 : -hw + 2, f > 0 ? hw - 2 : -30, 3, 70);
  parkCars(b, rnd, n, 0.55);
  b.paved.push({ u: f * 52, v: 1.5, w: 9, d: 3 });
  trackField(b, f * 34, b.d - 46, 4, [f, -f]);
  diamond(b, -f * 50, b.d - 71, 30);
  diamond(b, -f * 50, b.d - 28, 26);
  // Four tennis courts, fenced, between the diamonds and the stadium.
  add({ u: -f * 14, v: b.d - 46, w: 26, d: 52, h: 0.06, color: '#4a7f5e', plain: true });
  for (const du of [-6.2, 6.2]) for (const dv of [-12.6, 12.6]) add({ u: -f * 14 + du, v: b.d - 46 + dv, w: 11, d: 24, h: 0.08, color: '#4f7fb0', plain: true });
  for (let v = 84; v < b.d - 4; v += 12) b.trees.push({ u: -f * (hw - 3), v, s: 0.9 + rnd() * 0.3 });
  for (let u = -hw + 8; u < hw - 4; u += 14) if (Math.abs(u - f * 34) > 24) b.trees.push({ u, v: b.d - 3, s: 0.9 + rnd() * 0.3 });
}

// ---- commercial variety

const STORE_FRONTS = ['#e05a47', '#f2b134', '#4a9b7f', '#8a63c9', '#e8e2d0', '#3f8fd0', '#d9c7a0', '#c46d5e', '#7a9c8e', '#f07ab0'];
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
  if (sizeOf(b) !== 'medium') { sizedStrip(b, rnd, sizeOf(b) === 'large'); return; }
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
  if (style === 1) clearUnder(b, b.blocks[0].u, 52, 39, 34); // (the last row of stalls ran into the grocery's front)
  if (style === 2) {
    // Pharmacy pad with its own drive-through window, out by the road.
    b.blocks.push({ u: 44, v: 14, w: 18, d: 14, h: 5.5, color: '#f4f1ea', roof: 'flat' });
    b.blocks.push({ u: 44, v: 14, w: 18.4, d: 14.4, h: 0.8, y0: 5.5, color: '#c0392b', plain: true });
    b.blocks.push({ u: 53.3, v: 14, w: 0.3, d: 3, h: 1.4, y0: 1, color: '#3d4d6b', plain: true });
    clearUnder(b, 44, 14, 21, 17); // (the stalls laid out above ran under it: parked cars and planted islands stood inside its walls)
  }
  b.sign = { text: name, bg, fg };
}

/** Take the parking stalls, the planted islands and the trees out of a rectangle of the lot (where something is built over them). */
function clearUnder(b: Building, u: number, v: number, w: number, d: number): void {
  const inside = (pu: number, pv: number) => Math.abs(pu - u) < w / 2 && Math.abs(pv - v) < d / 2;
  b.spaces = b.spaces.filter((s) => { const dx = s.x - b.ox, dy = s.y - b.oy; return !inside(dx * b.ux + dy * b.uy, dx * b.vx + dy * b.vy); });
  b.blocks = b.blocks.filter((k) => !(k.color === ISLAND && k.h === 0.25 && inside(k.u, k.v)));
  if (b.trees) b.trees = b.trees.filter((t) => !inside(t.u, t.v));
}

/** A pharmacy on a pad by the road at (u, v), with its drive-through window on the side facing `s`. */
function pharmacyPad(b: Building, u: number, v: number, s: number): void {
  b.blocks.push({ u, v, w: 18, d: 14, h: 5.5, color: '#f4f1ea', roof: 'flat' });
  b.blocks.push({ u, v, w: 18.4, d: 14.4, h: 0.8, y0: 5.5, color: '#c0392b', plain: true });
  b.blocks.push({ u: u + s * 9.3, v, w: 0.3, d: 3, h: 1.4, y0: 1, color: '#3d4d6b', plain: true });
}

/**
 * A strip mall placed small or large. Small: a short row of four to six shops with a car park in front. Large: a
 * power centre, a grocery anchor at one end and a discount store at the other with a long row of shops between,
 * a big car park, and two pads out by the road (a pharmacy and a bank or coffee shop).
 */
function sizedStrip(b: Building, rnd: () => number, large: boolean): void {
  const [name, bg, fg] = MALL_NAMES[(rnd() * MALL_NAMES.length) | 0], hw = b.w / 2;
  b.sign = { text: name, bg, fg };
  if (!large) {
    storefronts(b, rnd, -hw + 3, hw - 3, b.d - 8, 14, 5.5);
    stallRows(b, -hw + 3, hw - 3, 5, b.d - 17.5);
    return;
  }
  const side = rnd() < 0.5 ? -1 : 1, back = b.d - 1.5;
  b.blocks.push({ u: side * (hw - 24), v: back - 18, w: 44, d: 36, h: 9, color: ['#e8e2d0', '#d9c7a0', '#cfd8c4'][(rnd() * 3) | 0], roof: 'flat' }); // the grocery
  b.blocks.push({ u: side * (hw - 24), v: back - 36.6, w: 16, d: 1.2, h: 3, y0: 5.8, color: '#2e8b57', plain: true }); // FRESHCO band
  b.blocks.push({ u: -side * (hw - 20), v: back - 16, w: 36, d: 32, h: 8.5, color: ['#d6dde2', '#e9e4d8', '#c9c2b4'][(rnd() * 3) | 0], roof: 'flat' }); // the discount store
  b.blocks.push({ u: -side * (hw - 20), v: back - 32.6, w: 30, d: 1.2, h: 2, y0: 5.6, color: '#3f5fa8', plain: true });
  const a = side > 0 ? -hw + 38 : -hw + 46, z = side > 0 ? hw - 46 : hw - 38;
  storefronts(b, rnd, a, z, back - 10, 20, 6);
  stallRows(b, -hw + 22, hw - 22, 4, 24);
  stallRows(b, -hw + 2, hw - 2, 26, back - 40);
  pharmacyPad(b, side * (hw - 12), 13, -side);
  b.blocks.push({ u: -side * (hw - 12), v: 13, w: 14, d: 12, h: 5, color: ['#6b4a2e', '#e8e2d0', '#2f4f8f'][(rnd() * 3) | 0], roof: 'flat' }); // a bank, or a coffee shop
  b.paved.push({ u: side * (hw - 12), v: 13, w: 22, d: 22 }, { u: -side * (hw - 12), v: 13, w: 22, d: 22 });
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
  if (sizeOf(b) !== 'medium') { sizedFastFood(b, rnd, seed, sizeOf(b) === 'large'); return; }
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

/**
 * Fast food placed small or large: the same drive-through round a building at (bu, bv), its lanes R metres out
 * from the middle. Small: a walk-up box with a short lane and one row of spaces. Large: a flagship with a dining
 * room and a glass play place, a long lane, and parking in front and down the side.
 */
function sizedFastFood(b: Building, rnd: () => number, seed: number, large: boolean): void {
  const f = FAST_FOOD[turn(seed, FAST_FOOD.length)];
  const bu = large ? 9 : 3.5, bv = large ? 38 : 21, R = large ? 13 : 8.5, vs = bv - R + 1.5; // vs: where the lanes start
  const w = (large ? 17 : 9.5) + rnd() * 1.5, d = (large ? 12.5 : 7.5) + rnd();
  b.blocks.push({ u: bu, v: bv, w, d, h: f.type === 'flat' ? 4.4 : 4.8, color: f.wall, roof: f.type, rise: 2, roofColor: f.roof });
  if (f.type === 'flat') b.blocks.push({ u: bu, v: bv, w: w + 0.4, d: d + 0.4, h: 0.9, y0: 4.4, color: f.roof, plain: true });
  b.blocks.push({ u: bu, v: bv, w: w + 1.6, d: d + 1.6, h: 0.01, color: f.roof });
  if (large) b.blocks.push({ u: bu + w / 2 - 5, v: bv - d / 2 - 3, w: 8, d: 6, h: 4.2, color: '#9fd0ee', roof: 'flat', windows: 'curtain', glass: '#c8ecff' }); // the play place
  b.paved.push({ u: bu, v: (vs - 3 + bv + R + 3) / 2, w: 2 * R + 8, d: bv + R + 6 - vs });
  if (large) { stallRows(b, -b.w / 2 + 1, b.w / 2 - 1, 3, vs - 4); stallRows(b, -b.w / 2 + 1, bu - R - 4, vs - 2, b.d - 1); }
  else stallRows(b, -b.w / 2 + 0.5, b.w / 2 - 0.5, 1.5, vs - 3);
  // The lane, kerbed off from the building: up the right, across the back past the menu board, down the left past the window.
  const top = bv + R + 1.8, lane = (u: number, v: number, lw: number, ld: number) => b.blocks.push({ u, v, w: lw, d: ld, h: 0.07, color: LANE, plain: true });
  const kerb = (u: number, v: number, kw: number, kd: number) => b.blocks.push({ u, v, w: kw, d: kd, h: 0.2, color: CURB, plain: true });
  for (const s of [1, -1]) {
    lane(bu + s * R, (vs + top) / 2, 3.6, top - vs);
    kerb(bu + s * (R - 2.4), (vs + 1.5 + bv + R - 2.4) / 2, 0.5, bv + R - 3.9 - vs);
    for (const v of [vs + 3, bv + 2]) b.blocks.push({ u: bu + s * R, v, w: 0.5, d: 2, h: 0.09, color: '#ffffff', plain: true }); // arrows
  }
  lane(bu, bv + R, 2 * R + 3.6, 3.6);
  kerb(bu, bv + R - 2.4, 2 * R - 4.3, 0.5);
  b.blocks.push({ u: bu + R + 2.6, v: bv + R - 3.5, w: 0.4, d: 2.8, h: 2.3, color: '#2b2b2b', plain: true }); // menu board
  b.blocks.push({ u: bu + R + 2.6, v: bv + R - 3.5, w: 0.5, d: 2.9, h: 0.5, y0: 2.3, color: f.bg, plain: true });
  b.blocks.push({ u: bu - w / 2 - 0.1, v: bv - 1, w: 0.3, d: 2.6, h: 1.3, y0: 1, color: '#3d4d6b', plain: true }); // pickup window, and its awning
  b.blocks.push({ u: bu - w / 2 - 0.6, v: bv - 1, w: 1.3, d: 3.4, h: 0.2, y0: 2.6, color: f.fg === '#ffffff' ? f.bg : f.fg, plain: true });
  b.blocks.push({ u: bu + R, v: vs - 0.8, w: 0.3, d: 0.3, h: 2, color: '#c8c8c0', plain: true }); // DRIVE THRU sign
  b.blocks.push({ u: bu + R, v: vs - 0.8, w: 1.6, d: 0.3, h: 0.6, y0: 2, color: f.bg, plain: true });
  // The queue, window first (as for the standard one).
  b.queue = [];
  for (let v = vs + 5; v < bv + R - 2; v += 6.5) b.queue.push(laneSpot(b, bu + R, v, 0, -1));
  for (let u = bu + R - 4; u > bu - R + 2; u -= 6) b.queue.push(laneSpot(b, u, bv + R, 1, 0));
  for (let v = bv + R - 3.5; v > vs + 1; v -= 6) b.queue.push(laneSpot(b, bu - R, v, 0, 1));
  b.sign = { text: f.name, bg: f.bg, fg: f.fg };
}

// ---- chains: supercenters and gas stations come in brands, each with its own building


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


/**
 * Supercenters, by chain. All of them: a big box at the back of a big car
 * park, with a service drive and two loading docks round the side.
 */
function supercenterLayout(b: Building, _rnd: () => number, seed = 0): void {
  if (sizeOf(b) !== 'medium') { sizedSupercenter(b, seed, sizeOf(b) === 'large'); return; }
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

/** A garden centre: a fenced yard x0..x1 across, v0..v1 deep, a shade canopy at the back and rows of plants at the front. */
function gardenCentre(b: Building, x0: number, x1: number, v0: number, v1: number): void {
  const u = (x0 + x1) / 2, w = x1 - x0, d = v1 - v0;
  b.blocks.push({ u, v: (v0 + v1) / 2, w, d, h: 0.08, color: '#a9ad9c', plain: true });
  canopy(b, u, v1 - d * 0.3, w - 4, d * 0.5, 5.5, '#2f7d4f');
  for (const [fu, fv, fw, fd] of [[u, v0 + 0.15, w, 0.3], [x1 - 0.15, (v0 + v1) / 2, 0.3, d], [u, v1 - 0.15, w, 0.3]]) b.blocks.push({ u: fu, v: fv, w: fw, d: fd, h: 2.6, color: '#3f4a45', plain: true }); // fence
  const cols = Math.max(1, Math.floor((w - 6) / 6));
  for (let r = 0; r < Math.min(4, Math.floor(d * 0.4 / 6)); r++) for (let k = 0; k < cols; k++) b.blocks.push({ u: x0 + 6 + k * 6, v: v0 + 5 + r * 6, w: 4, d: 2.2, h: 0.9, color: ['#3f9c4a', '#5cab3e', '#c85a8a', '#e0b23a'][(r + k) % 4], plain: true }); // plants
}

/**
 * A supercenter placed small or large, still by chain and in its colours, the box at the back of its car park with
 * a service drive and loading docks down the left. Small: a neighbourhood store, a shallower box with the chain's
 * front and a single dock. Large: a deeper and wider box, a garden centre beside it (MegaMart, Hammer Depot), a
 * fuel station out by the road (the members' fuel court at Costlo), and three docks.
 */
function sizedSupercenter(b: Building, seed: number, large: boolean): void {
  const brand = turn(seed, SUPERCENTERS.length), hw = b.w / 2, add = (k: Block) => b.blocks.push(k);
  const D = large ? 90 : 46, v0 = b.d - 3 - D, su = -hw + 9; // v0: the box's front; su: the service drive
  const x0 = su + 8, x1 = hw - 3;
  const garden = brand === 3 || (large && brand === 0) ? Math.min(40, (x1 - x0) * 0.26) : 0;
  const W = x1 - x0 - garden, cu = x0 + W / 2, bv = v0 + D / 2;
  if (brand === 0) {
    add({ u: cu, v: bv, w: W, d: D, h: 11, color: '#2f63b8', roof: 'flat' });
    add({ u: cu, v: v0 - 1, w: 34, d: 4, h: 13, color: '#f4c430', roof: 'flat' }); // the yellow porch
    b.sign = { text: 'MEGAMART', bg: '#2f63b8', fg: '#f4c430' };
  } else if (brand === 1) {
    add({ u: cu, v: bv, w: W, d: D, h: 12, color: '#e4e1d8', roof: 'flat' });
    add({ u: cu, v: v0 - 0.2, w: W + 0.4, d: 0.5, h: 1.5, y0: 9.4, color: '#d2232a', plain: true });
    add({ u: cu, v: v0 - 0.2, w: W + 0.4, d: 0.5, h: 0.5, y0: 8.6, color: '#1f4f9c', plain: true });
    add({ u: cu + W / 2 - 17, v: v0 - 3, w: 26, d: 8, h: 8.5, color: '#c7c3b8', roof: 'flat' }); // entrance
    if (large) {
      add({ u: cu - W / 2 + 16, v: v0 - 2.5, w: 24, d: 5, h: 6, color: '#b9b5aa', roof: 'flat', plain: true }); // tyre centre
      for (const du of [-8, -2.7, 2.7, 8]) add({ u: cu - W / 2 + 16 + du, v: v0 - 5.1, w: 4, d: 0.2, h: 3.6, color: '#3d4350', plain: true });
    }
    b.sign = { text: 'COSTLO WHOLESALE', bg: '#ffffff', fg: '#d2232a' };
  } else if (brand === 2) {
    add({ u: cu, v: bv, w: W, d: D, h: 10, color: '#c8102e', roof: 'flat' });
    add({ u: cu - W * 0.22, v: v0 - 3, w: Math.min(42, W * 0.36), d: 6, h: 12.5, color: '#f4efe6', roof: 'flat' });
    add({ u: cu + W * 0.26, v: v0 - 0.4, w: W * 0.44, d: 0.5, h: 1.6, y0: 6.6, color: '#f4efe6', plain: true });
    for (let u = cu - W * 0.38; u <= cu - W * 0.07; u += 4) add({ u, v: v0 - 8.5, w: 1.2, d: 1.2, h: 1.2, color: '#c8102e', plain: true });
    b.trees = [];
    for (let u = cu + W * 0.1; u <= cu + W * 0.46; u += 14) b.trees.push({ u, v: v0 - 4, s: 0.9 });
    b.sign = { text: 'BULLSEYE', bg: '#c8102e', fg: '#ffffff' };
  } else {
    add({ u: cu, v: bv, w: W, d: D, h: 11.5, color: '#d8d0bd', roof: 'flat' });
    add({ u: cu, v: v0 - 0.2, w: W + 0.4, d: 0.5, h: 2.2, y0: 8.6, color: '#f96302', plain: true });
    canopy(b, x0 + 16, v0 - 4.5, 26, 8, 6, '#f96302'); // the lumber canopy
    for (let k = 0; k < 4; k++) add({ u: x0 + 8 + k * 5.4, v: v0 - 4, w: 4, d: 2.4, h: 1.6, color: k % 2 ? '#c9a66b' : '#b98f52', plain: true }); // stacked timber
    b.sign = { text: 'HAMMER DEPOT', bg: '#f96302', fg: '#ffffff' };
  }
  if (garden) gardenCentre(b, x1 - garden + 1, x1, v0, b.d - 2);
  // The car park; at a large store, a fuel station out by the road on the right.
  const fuel = large ? 46 : 0;
  stallRows(b, -hw + 2, hw - 2 - fuel, 6, v0 - 10);
  if (large) {
    const fu = hw - 25, color = ['#2f63b8', '#d2232a', '#c8102e', '#f96302'][brand];
    b.paved.push({ u: fu, v: 26, w: 42, d: 44 });
    canopy(b, fu, 22, 30, 24, 5, color);
    for (const du of [-9, 0, 9]) for (const dv of [-7, 3]) { add({ u: fu + du, v: 22 + dv, w: 0.9, d: 3, h: 1.5, color: '#eeeeea', plain: true }); b.spaces.push(localSpace(b, fu + du + 2.2, 22 + dv, 1)); }
    add({ u: fu + 14, v: 42, w: 8, d: 5, h: 3.2, color: '#e8e2d4', roof: 'flat', plain: true }); // the kiosk
    stallRows(b, hw - 2 - fuel, hw - 2, 50, v0 - 10);
  }
  // Goods come in round the side: a service drive and its loading docks.
  b.paved.push({ u: su, v: (v0 - 10 + b.d - 1) / 2, w: 12, d: b.d - 1 - v0 + 10 });
  for (let k = 0; k < (large ? 3 : 1); k++) dock(b, su - 3 + (k % 2) * 5.6, v0 + D * 0.45 + Math.floor(k / 2) * 18, 1);
}

/** Gas stations, by brand: a canopy over the pumps (raised on posts when drawn) and a shop, on a paved lot. */
function gasLayout(b: Building, _rnd: () => number, seed = 0): void {
  if (sizeOf(b) !== 'medium') { sizedGas(b, seed, sizeOf(b) === 'large'); return; }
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

/** Each gas brand's colours: canopy, shop wall, the fascia round the shop's roof (none: plain), and its sign. */
const GAS_LOOKS: { canopy: string; shop: string; fascia: string | null; sign: { text: string; bg: string; fg: string } }[] = [
  { canopy: '#1fa37a', shop: '#f2f2ee', fascia: null, sign: { text: 'GULP GAS', bg: '#1fa37a', fg: '#ffffff' } },
  { canopy: '#f7d117', shop: '#f6f0dc', fascia: '#d8232a', sign: { text: 'SHALE', bg: '#f7d117', fg: '#d8232a' } },
  { canopy: '#1f5fbf', shop: '#eef2f6', fascia: '#1f5fbf', sign: { text: "PETRO PETE'S", bg: '#1f5fbf', fg: '#ffffff' } },
  { canopy: '#d2232a', shop: '#f4f1ea', fascia: '#d2232a', sign: { text: 'QUIK-N-GO', bg: '#d2232a', fg: '#ffffff' } },
];

/**
 * A gas station placed small or large, in its brand's colours. Small: a corner station, four pumps under a short
 * canopy and a kiosk (at Quik-N-Go, still more shop than pumps). Large: a travel centre, eight pumps under a long
 * canopy, a big shop, and at Petro Pete's the car wash.
 */
function sizedGas(b: Building, seed: number, large: boolean): void {
  const brand = turn(seed, GAS_BRANDS.length), look = GAS_LOOKS[brand], hw = b.w / 2, add = (k: Block) => b.blocks.push(k);
  b.paved.push({ u: 0, v: b.d / 2, w: b.w - 2, d: b.d - 2 });
  const pumps = (us: number[], vs: number[], along: boolean) => {
    for (const u of us) for (const v of vs) {
      add({ u: u + (along ? 0 : 2.6), v: v + (along ? 3 : 0), w: along ? 2.4 : 0.8, d: along ? 0.8 : 2.4, h: 1.5, color: '#eeeeea', plain: true });
      b.spaces.push(localSpace(b, u, v, 1));
    }
  };
  const shop = (u: number, v: number, w: number, d: number, h: number) => {
    add({ u, v, w, d, h, color: look.shop, roof: 'flat' });
    if (look.fascia) add({ u, v, w: w + 0.4, d: d + 0.4, h: 1, y0: h, color: look.fascia, plain: true });
  };
  if (brand === 3) { // the canopy down one side, running away from the road, the store across the rest
    const cd = large ? 36 : 17, sw = large ? 26 : 14;
    add({ u: -hw + 9, v: 4 + cd / 2, w: large ? 16 : 11, d: cd, h: 0.6, color: look.canopy, roof: 'flat' });
    pumps(large ? [-hw + 5.5, -hw + 11.5] : [-hw + 6.5, -hw + 11], large ? [7, 16, 25, 34] : [6, 14], true);
    shop(hw - 1.5 - sw / 2, b.d / 2 + 1, sw, b.d - (large ? 22 : 16), 4.8);
    add({ u: hw - 1.7 - sw, v: b.d / 2 + 1, w: 0.3, d: large ? 12 : 6, h: 1.1, y0: 3, color: '#f2b134', plain: true }); // awning over the door
  } else {
    const cw = large ? 40 : 18, cv = large ? 16 : 10.5;
    add({ u: large ? -6 : -3, v: cv, w: cw, d: large ? 13 : 9, h: 0.6, color: look.canopy, roof: 'flat' });
    if (brand === 1) add({ u: large ? -6 : -3, v: cv - (large ? 6.6 : 4.6), w: cw, d: 0.3, h: 1, y0: 4.4, color: '#d8232a', plain: true }); // Shale's red edge
    pumps(large ? [-24, -14, -4, 6] : [-10, -2], large ? [11.5, 20.5] : [7.5, 13.5], false);
    if (large) shop(-6, b.d - 9, 28, 10, 4.4);
    else shop(3, b.d - 6.5, 12, 7, 4);
    if (large && brand === 2) { // the car wash
      add({ u: hw - 7, v: b.d - 14, w: 7, d: 18, h: 4.4, color: '#dfe6ee', roof: 'flat', plain: true });
      add({ u: hw - 7, v: b.d - 23.1, w: 4.4, d: 0.2, h: 3.2, color: '#2a3344', plain: true });
      add({ u: hw - 7, v: b.d - 23.2, w: 7.2, d: 0.3, h: 1, y0: 3.4, color: '#35b6e8', plain: true });
    }
  }
  b.sign = { ...look.sign };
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
function parkingLayout(b: Building, _rnd: () => number): void {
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

/**
 * A multi-storey garage: open decks on a dark core, a stair tower, cars on the roof, and its spaces inside. Placed
 * small it is a low deck of three or four levels, large a big one of six to nine, each holding what its decks hold.
 */
function garageLayout(b: Building, rnd: () => number): void {
  const z = sizeOf(b);
  const levels = z === 'small' ? 3 + ((rnd() * 2) | 0) : z === 'large' ? 6 + ((rnd() * 4) | 0) : 4 + ((rnd() * 4) | 0), lh = 3.1, gw = b.w - 6, gd = b.d - 8, cu = 0, cv = b.d / 2 + 1;
  b.blocks.push({ u: cu, v: cv, w: gw - 1.2, d: gd - 1.2, h: levels * lh - 0.45, color: '#4b4f57', roof: 'flat', plain: true });
  for (let l = 0; l <= levels; l++) b.blocks.push({ u: cu, v: cv, w: gw, d: gd, h: 0.9, y0: l * lh - (l ? 0.9 : 0), color: ['#d2cdc2', '#cfd3d8', '#d9cfbd'][(rnd() * 3) | 0], plain: true });
  b.blocks.push({ u: cu + gw / 2 - 3, v: cv - gd / 2 + 3, w: 5, d: 5, h: levels * lh + 3, color: '#c7bfae', roof: 'flat', plain: true }); // stair tower
  b.blocks.push({ u: cu - gw / 2 + 6, v: cv - gd / 2 - 0.4, w: 8, d: 0.6, h: 2.2, y0: 2.6, color: '#d9b23a', plain: true }); // PARK band
  const n = b.spaces.length;
  for (let row = 0; row < 4; row++) for (let k = 0; k < Math.floor((gw - 6) / 3); k++) b.spaces.push(localSpace(b, cu - gw / 2 + 3 + k * 3, cv - gd / 2 + 4 + row * (gd - 8) / 3, row % 2 ? -1 : 1));
  parkCars(b, rnd, n, 0.75, levels * lh);
  b.spaces.length = n; // (roof cars are scenery; the decks below hold the real spaces)
  underground(b, z === 'medium' ? levels * 48 : Math.round((levels * gw * gd) / 36.7), cu - gw / 2 + 6, 3); // (a standard deck, 44 x 40 m, holds 48)
  b.paved.push({ u: cu - gw / 2 + 6, v: 2.5, w: 9, d: 5 });
  b.sign = { text: ['CITY PARKING', 'PARK HERE', 'GARAGE'][(rnd() * 3) | 0], bg: '#d9b23a', fg: '#20242c' };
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
  nuclear: { name: 'Nuclear Plant', w: 180, d: 170, jobs: 400, households: 0, cost: 2600000, layout: nuclearLayout },
  watertreatment: { name: 'Water Treatment Plant', w: 170, d: 140, jobs: 90, households: 0, cost: 1500000, layout: watertreatmentLayout },
  sewageplant: { name: 'Wastewater Treatment Plant', w: 170, d: 140, jobs: 80, households: 0, cost: 1300000, layout: sewageplantLayout },
  wastepark: { name: 'Resource Recovery Park', w: 170, d: 150, jobs: 160, households: 0, cost: 1800000, layout: wasteparkLayout },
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
    layout: rowhouseLayout,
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
    layout: (b, rnd) => { stripLayout(b, rnd); if (styleKey(b) === 'sunStrip') sunStrip(b, rnd); },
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

/** A kind's standard lot, or its lot at a size (sizes.ts). */
function lotFor(info: { w: number; d: number }, variant?: SizeId): { w: number; d: number } {
  return variant ? sizedLot(info.w, info.d, variant) : info;
}

/**
 * Lay a building out from its seed. At a size other than medium the layout draws that size's own building
 * for the lot (it reads b.size), and what it holds is then measured against its kind's standard building on
 * average (see applyCapacity). Returns the random stream, to carry on with.
 */
function layOut(b: Building, kind: BuildingKind, seed: number, variant?: SizeId): () => number {
  let s = mixSeed(seed);
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  if (variant) b.size = variant;
  // (the style of the region it is built in, picked by its seed apart from the layout's own draws, and kept: see regions.ts)
  const style = pickStyle(b, kind, seed);
  if (style !== undefined) b.style = style;
  KINDS[kind].layout(b, rnd, seed);
  if (b.style !== undefined) { const sk = styleKey(b); if (workStyle(sk)) regionalWork(b, rnd, sk!); } // (a region's shops and jobs: layouts/regionalWork.ts)
  if (b.sign && !keepsGlobal()) regionalSign(b, regionById(worldRegion().id)?.key); // (its sign in the region's names: layouts/regionalNames.ts)
  if (variant) applyCapacity(b, standardFor(kind));
  return rnd;
}

/** Looks a kind's standard building is averaged over (see standardFor). */
const STANDARD_SEEDS = 24;
const standards = new Map<string, Standard>();
/**
 * A kind's standard building on average over many looks: what each size is measured against. (Downtown
 * buildings grow taller with the city, so theirs is worked out again as it does.)
 */
export function standardFor(kind: BuildingKind): Standard {
  const key = kind === 'tower' || kind === 'apartments' ? `${kind}:${towerScale.toFixed(2)}` : kind;
  let std = standards.get(key);
  if (!std) {
    const was = forced;
    forced = null; // (a forced style is for the next real building, not these)
    std = averageOf(Array.from({ length: STANDARD_SEEDS }, (_, k) => standardOf(kind, k * 7919 + 1)));
    forced = was;
    standards.set(key, std);
  }
  return std;
}

/** The standard building of a kind with this seed's look, on a lot at the origin facing +y (to measure against: see layOut). */
function standardOf(kind: BuildingKind, seed: number): Building {
  const info = KINDS[kind];
  const b: Building = { id: 0, kind, ox: 0, oy: 0, ux: 1, uy: 0, vx: 0, vy: 1, w: info.w, d: info.d, access: null, spaces: [], blocks: [], paved: [], households: info.households, jobs: info.jobs };
  let s = mixSeed(seed);
  info.layout(b, () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296), seed);
  return b;
}

/** What a kind is like at a size with this seed's look, laid out aside: its lot, what it holds, its scale (for the Build menu's drop-down). */
export function previewSize(kind: BuildingKind, variant: SizeId, seed: number): Building {
  if (variant === 'medium') return standardOf(kind, seed);
  const info = KINDS[kind], lot = lotFor(info, variant), was = forced;
  const b: Building = { id: 0, kind, ox: 0, oy: 0, ux: 1, uy: 0, vx: 0, vy: 1, w: lot.w, d: lot.d, access: null, spaces: [], blocks: [], paved: [], households: info.households, jobs: info.jobs };
  layOut(b, kind, seed, variant);
  forced = was;
  return b;
}

/**
 * Plan a building facing road segment `seg` at parameter t, on the given side; `variant`: placed by hand at another
 * size (sizes.ts); `wedge`: on a wedge lot of that taper and depth (see wedge.ts and wedgeFit in infill.ts).
 */
export function planBuilding(net: RoadNetwork, kind: BuildingKind, seg: RSeg, t: number, side: 1 | -1, seed: number, size?: { w: number; d: number }, variant?: SizeId, wedge?: Wedge): Building {
  if (wedge) return wedgeOf(planBuilding(net, kind, seg, t, side, seed, size, variant), wedge, seed);
  // (only the flexible and deep kinds can be built to a lot size; given with a variant, it is that size's lot exactly: a house's deep garden)
  const sized = !!size && !!(FLEXIBLE[kind] || DEEP[kind]), std = sized ? { ...KINDS[kind], ...size } : KINDS[kind];
  const info = { ...std, ...(sized ? {} : lotFor(std, variant)) };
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
  const rnd = layOut(b, kind, seed, variant);
  if (!variant) fillLot(b, rnd); // (city kinds: build on the open ground the layout leaves; a size is drawn for its whole lot)
  if ((kind === 'shops' || kind === 'storefront' || kind === 'walkup' || kind === 'apartments' || kind === 'tower') && (seg.type === 'street' || seg.type === 'avenue')) kerbside(b);
  return b;
}

/**
 * A building planned for a rectangular lot, made over for a wedge lot in its place (see wedge.ts): a city kind is
 * built anew to the lot lines, the rest are cut back to it. What it holds (homes, jobs) goes with what is left of
 * its floor space, or its land.
 */
function wedgeOf(b: Building, wedge: Wedge, seed: number): Building {
  const before = capacityMeasure(b);
  b.d = wedge.d;
  b.taper = { l: wedge.l, r: wedge.r };
  if (FLATIRON_KINDS.has(b.kind)) {
    let s = mixSeed(seed ^ 0x5bd1e995);
    flatironLayout(b, () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296), Math.min(towerScale, TOWER_CAP / 1.35 / 102)); // (the tallest a wedge tower draws at scale 1 is 102 m, and a crown of a third again)
  } else clipToWedge(b);
  const ratio = before > 0 ? Math.max(0.2, Math.min(1.5, capacityMeasure(b) / before)) : 1;
  if (b.households) b.households = Math.max(1, Math.round(b.households * ratio));
  if (b.jobs) b.jobs = Math.max(1, Math.round(b.jobs * ratio));
  return b;
}

/**
 * Plan a building whose front faces `out` from point `front` (used for pie
 * lots around a cul-de-sac bulb). `w` overrides the lot width; `variant` as for planBuilding.
 */
export function planBuildingFacing(kind: BuildingKind, front: V2, out: V2, access: Access | null, seed: number, w?: number, variant?: SizeId): Building {
  const info = KINDS[kind], lot = lotFor({ w: w ?? info.w, d: info.d }, variant);
  const u = { x: out.y, y: -out.x }; // u runs left-to-right when facing the lot
  const b: Building = {
    id: nextBuildingId++, kind, ox: front.x, oy: front.y, ux: u.x, uy: u.y, vx: out.x, vy: out.y, w: lot.w, d: lot.d,
    access, spaces: [], blocks: [], paved: [], households: info.households, jobs: info.jobs,
  };
  layOut(b, kind, seed, variant);
  return b;
}

/** The lot a kind takes at a size (what planBuilding gives it, before any growth widens it). */
export const lotOf = (kind: BuildingKind, variant: SizeId = 'medium') => sizedLot(KINDS[kind].w, KINDS[kind].d, variant);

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
  const l = b.taper?.l ?? 0, r = b.taper?.r ?? 0; // (a wedge lot: narrower at the back, see wedge.ts)
  return [localPoint(b, -b.w / 2, 0), localPoint(b, b.w / 2, 0), localPoint(b, b.w / 2 - r, b.d), localPoint(b, -b.w / 2 + l, b.d)];
}

export { localPoint };

/** A port on water the ships can't get to (siteError): no road further in would help. */
export const SHIPS_CANT_REACH = 'Ships can\'t reach that water from the sea. A port needs the coast, or a river that runs out to it.';

/** A port or a dam where the water is only a guess (water.ts waterGuessed): it waits for the survey, which knows where the water really is. */
export const WATER_UNSURVEYED = 'The water here is still being mapped: a port or a dam can go in once it is.';

/** Why a building can't stand where it is planned, other than being in the way (see blocked): a dam needs a river behind it. */
export function siteError(b: Building, rules: 'open' | 'classic' = 'classic'): string | null {
  if (b.kind !== 'hydro' && b.kind !== 'seaport') return null;
  if (waterGuessed()) return WATER_UNSURVEYED;
  // 'classic': water within 40 m behind two of three points along its back; 'open' (more forgiving): one, within 60 m.
  const reach = rules === 'open' ? [10, 25, 40, 60] : [10, 25, 40], need = rules === 'open' ? 1 : 2;
  let wet = 0;
  for (const u of [-b.w / 3, 0, b.w / 3]) if (reach.some((dv) => { const p = localPoint(b, u, b.d + dv); return waterDepth(p.x, p.y) > 0; })) wet++;
  if (b.kind === 'seaport') {
    // (the road along the shore is the natural place to try, but the yard needs dry land between it and the
    // water: say how far inland the road has to run, rather than only showing the lot red; see blocked)
    const far = `${Math.round((b.d * 0.8) / 10) * 10}-${Math.round((b.d + 45) / 10) * 10} m`;
    const yard = [-b.w / 2, 0, b.w / 2].some((u) => { const p = localPoint(b, u, b.d / 2); return waterDepth(p.x, p.y) > -3; }); // (the points blocked() looks at)
    if (yard) return `Too close to the water: a port's yard stands on dry land, its quay on the shore. Build it off a road about ${far} inland, running along the coast${sizeOf(b) === 'small' ? '' : ', or pick a smaller port'}.`;
    if (wet < need) return `A port has to back onto the water: put it on a road about ${far} in from the shore, running along it.`;
    // (and the ships have to be able to get there from the open sea: not a lake)
    return portRoute(b) ? null : SHIPS_CANT_REACH;
  }
  return wet >= need ? null : 'A hydro dam has to back onto a river or lake: put it on a road along the bank.';
}

/**
 * The ground a cargo port on a road right along the shore fills in, so its yard stands on dry land with its quay
 * on the water's edge (as real ports are built out over the water): discs over its lot, back to a little short of
 * the quay so the berth stays open water, only those that would change something. With what that costs.
 */
export function portFill(b: Building): { stamps: Stamp[]; cost: number } {
  const r = 45, back = b.d - r - 5, stamps: Stamp[] = [];
  let cost = 0;
  const nu = Math.max(1, Math.ceil(b.w / r));
  for (let v = back; v > -r / 2; v -= r) for (let i = 0; i <= nu; i++) {
    const p = localPoint(b, -b.w / 2 + (b.w * i) / nu, Math.max(0, v));
    if (brushShare(p.x, p.y, r, true) < 0.02) continue; // (dry land already)
    stamps.push({ x: Math.round(p.x), y: Math.round(p.y), r, fill: true });
  }
  // (paid for as the terrain brush is, by the water filled in: here the lot's, counted every 10 m, as the discs overlap)
  if (stamps.length) for (let u = -b.w / 2 + 5; u < b.w / 2; u += 10) for (let v = 5; v < b.d; v += 10) {
    const p = localPoint(b, u, v);
    if (waterDepth(p.x, p.y) > 0) cost += 100 * TERRAIN.fillCost;
  }
  return { stamps, cost: Math.round(cost / 1000) * 1000 };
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
export function damSiteNear(net: RoadNetwork, others: Iterable<Building>, p: V2, seed: number, within = 200, variant?: SizeId): Building | null {
  const info = lotOf('hydro', variant), dirs = 24, list = [...others];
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
        const b = planBuildingFacing('hydro', front, out, null, seed, undefined, variant);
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
  const minX = span(corners, 1, 0, false), maxX = span(corners, 1, 0, true);
  const minY = span(corners, 0, 1, false), maxY = span(corners, 0, 1, true);
  // (only the roads near the lot: see RoadNetwork.segsIn)
  for (const s of net.segsIn(minX, minY, maxX, maxY)) {
    const c = net.cubic(s), hw = net.halfWidth(s);
    const xs = [c.p0.x, c.p1.x, c.p2.x, c.p3.x], ys = [c.p0.y, c.p1.y, c.p2.y, c.p3.y];
    if (Math.max(...xs) + hw < minX || Math.min(...xs) - hw > maxX || Math.max(...ys) + hw < minY || Math.min(...ys) - hw > maxY) continue;
    if (roadOverLot(corners, s.tunnel ? portalSamples(c, tunnelPortal(net.segsAt(s.a)), tunnelPortal(net.segsAt(s.b))) : curveSamples(c), hw)) return true;
  }
  return lotsOverlap(b, others, corners);
}

/** Does the building's lot overlap one of these others' (and nothing else asked: not roads, water or hills)? */
export function lotsOverlap(b: Building, others: Iterable<Building>, corners = lotCorners(b)): boolean {
  for (const o of others) {
    if (dist({ x: o.ox + o.vx * o.d / 2, y: o.oy + o.vy * o.d / 2 }, { x: b.ox + b.vx * b.d / 2, y: b.oy + b.vy * b.d / 2 }) > (Math.hypot(o.w, o.d) + Math.hypot(b.w, b.d)) / 2) continue;
    if (rectsOverlap(corners, lotCorners(o))) return true;
  }
  return false;
}

/** For a tunnel: only the samples along its portal cuttings, at the ends that come up (land above the bore stays usable). */
export function portalSamples(c: Cubic, atStart = true, atEnd = true): V2[] {
  const pts = curveSamples(c);
  const step = cubicLength(c) / Math.max(1, pts.length - 1);
  const n = Math.min(Math.ceil(pts.length / 2), Math.ceil((TUNNEL_RAMP * 0.8) / Math.max(0.5, step)));
  return [...(atStart ? pts.slice(0, n) : []), ...(atEnd ? pts.slice(pts.length - n) : [])];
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

/** Separating-axis test for two convex quads (no allocation: growth's lot search runs it millions of times an hour). */
function rectsOverlap(a: V2[], b: V2[]): boolean {
  for (let k = 0; k < 2; k++) {
    const poly = k ? b : a;
    for (let i = 0; i < 4; i++) {
      const p = poly[i], q = poly[(i + 1) % 4], ax = q.y - p.y, ay = p.x - q.x;
      if (ax * ax + ay * ay < 1e-6) continue; // (the point of a triangular wedge lot: two corners in one place)
      if (span(a, ax, ay, true) <= span(b, ax, ay, false) + 0.01 || span(b, ax, ay, true) <= span(a, ax, ay, false) + 0.01) return false;
    }
  }
  return true;
}
/** The largest (or smallest) projection of a quad's corners on the axis (ax, ay). */
function span(pts: V2[], ax: number, ay: number, max: boolean): number {
  let m = max ? -Infinity : Infinity;
  for (let i = 0; i < 4; i++) { const v = pts[i].x * ax + pts[i].y * ay; if (max ? v > m : v < m) m = v; }
  return m;
}

/** Re-attach buildings to the road network after edits (segments may have been split or removed). */
export function reattach(net: RoadNetwork, buildings: Iterable<Building>): void {
  for (const b of buildings) {
    const a = b.access;
    if (a && net.segs.has(a.seg)) continue; // still attached to an unchanged road
    const probe = a ? { x: a.x, y: a.y } : localPoint(b, 0, -2);
    const hit = net.nearestSeg(probe, 3, (s) => hasAccess(s));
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
