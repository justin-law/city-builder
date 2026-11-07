import { bigRoad, type ZoningRules } from './rules';
import { FARM_NEEDS_WATER } from './living';
import { cubicLength } from '../net/geometry';
import type { RoadNetwork, RSeg } from '../net/network';
import { hasAccess } from '../net/roadTypes';
import type { Building, BuildingKind } from './buildings';
import { densityOf, heightOf, sizeOf, sizesOf, TOWER_CAP, type Density, type SizeId } from './sizes';

/**
 * Frontage zoning. Each side of a street, avenue or stroad can carry a zone;
 * the growth model only builds on zoned frontage and picks what to build from
 * the zone, the road and demand. Side 1 is the right of the segment (a→b),
 * side -1 the left, as for buildings.
 */
export type ZoneId = 'res-low' | 'res-med' | 'res-high' | 'res-tower' | 'com-low' | 'com-med' | 'com-high' | 'com-tower' | 'office' | 'industrial' | 'farm';

/** The commercial densities (low: corner shops; medium: shops and small offices; high: the CBD, towers; towers: skyscrapers alone). */
export const isCommercial = (z: ZoneId | undefined | null): z is 'com-low' | 'com-med' | 'com-high' | 'com-tower' => z === 'com-low' || z === 'com-med' || z === 'com-high' || z === 'com-tower';
/**
 * The zones that build the tallest towers and nothing else, and what each one builds. Homes and offices each have
 * their own: they bring different people and different traffic. High-density land stops at TOWER_CAP (sizes.ts), so a
 * skyscraper only goes up where a player asked for one.
 */
export const TOWER_ZONES: Partial<Record<ZoneId, BuildingKind>> = { 'res-tower': 'apartments', 'com-tower': 'tower' };
export const isTowerZone = (z: ZoneId | undefined | null) => !!z && z in TOWER_ZONES;

export const ZONES: Record<ZoneId, { name: string; short: string; color: string; blurb: string }> = {
  'res-low': { name: 'Residential: low', short: 'R1', color: '#d6e98f', blurb: 'Houses, and developers lay new subdivisions off it.' },
  'res-med': { name: 'Residential: medium', short: 'R2', color: '#6dbb5e', blurb: 'Rowhouses and townhomes.' },
  'res-high': { name: 'Residential: high', short: 'R3', color: '#2f8a4a', blurb: 'Apartment blocks.' },
  'res-tower': { name: 'Residential towers', short: 'R4', color: '#17603a', blurb: 'Residential skyscrapers and nothing else: slender towers of flats, the tallest homes there are.' },
  'com-low': { name: 'Commercial: low', short: 'C1', color: '#9fd0f2', blurb: 'Corner shops and small retail, kept low: shop rows, storefronts, fast food and gas.' },
  'com-med': { name: 'Commercial: medium', short: 'C2', color: '#5a9fd8', blurb: 'Shops and mid-rise offices: everything the old Commercial zone built (shop rows, strip malls, fast food and gas, big boxes by deal), and small offices.' },
  'com-high': { name: 'Commercial: high (CBD)', short: 'C3', color: '#2a5fa8', blurb: `The central business district: towers up to ${TOWER_CAP} m and big offices only.` },
  'com-tower': { name: 'CBD towers', short: 'C4', color: '#173a78', blurb: `Office skyscrapers and nothing else, from ${TOWER_CAP} m up, taller as the city grows.` },
  office: { name: 'Office', short: 'O', color: '#eab54f', blurb: 'Office parks; towers once there is a downtown.' },
  industrial: { name: 'Industrial', short: 'I', color: '#a58bc9', blurb: 'Warehouses and factories. Jobs, and trucks all day; nobody wants to live next door.' },
  farm: { name: 'Farmland', short: 'F', color: '#c9a94a', blurb: 'Farms out past the edge of town, on any road. Crops need ' + (FARM_NEEDS_WATER ? 'water and ' : '') + 'clean soil: keep factories and landfills away.' },
};
export const ZONE_ORDER: ZoneId[] = ['res-low', 'res-med', 'res-high', 'res-tower', 'com-low', 'com-med', 'com-high', 'com-tower', 'office', 'industrial', 'farm'];
/** The zones on keys 1 to 9 (the tower zones have none, so the rest keep the keys they always had). */
export const ZONE_KEYS: ZoneId[] = ZONE_ORDER.filter((z) => !isTowerZone(z));

/** Roads that can carry zoned frontage (they have driveways). */
export const zoneable = (s: RSeg) => hasAccess(s);

export function zoneOf(s: RSeg, side: 1 | -1): ZoneId | undefined {
  return (side === 1 ? s.zones?.r : s.zones?.l) as ZoneId | undefined;
}

/** How deep the zone colour reaches back from the sidewalk (m): about a lot's depth (a house lot is 32 m), so it reads as the land that will be built on. */
export const ZONE_DEPTH = 30;

/** About the most frontage one stroke of zoning covers (m): a longer road is zoned a stretch at a time. */
export const ZONE_MAX = 200;

/** The stretch of a segment that zoning at t covers, as [t0, t1]: all of a short one, one of its equal parts for a long one. */
export function zoneSpan(net: RoadNetwork, seg: RSeg, t: number): [number, number] {
  const n = Math.round(cubicLength(net.cubic(seg)) / ZONE_MAX);
  if (n < 2) return [0, 1];
  const k = Math.min(n - 1, Math.max(0, Math.floor(t * n)));
  return [k / n, (k + 1) / n];
}

/** The piece of road to zone for a stroke at t: a long segment is cut so that only the stretch under the stroke is zoned. */
export function zoneStretch(net: RoadNetwork, seg: RSeg, t: number): RSeg {
  const [t0, t1] = zoneSpan(net, seg, t);
  let id = seg.id;
  if (t1 < 1) id = net.splitAt(id, t1)?.[0] ?? id;
  if (t0 > 0) id = net.splitAt(id, t0 / t1)?.[1] ?? id;
  return net.segs.get(id)!;
}

/** Set (or clear, with null) the zone on one side, or both sides (side 0). Replaces the object so snapshots aren't mutated. */
export function setZone(s: RSeg, side: 1 | -1 | 0, zone: ZoneId | null): void {
  const z = { ...(s.zones ?? {}) };
  for (const k of side === 0 ? (['l', 'r'] as const) : side === 1 ? (['r'] as const) : (['l'] as const)) {
    if (zone) z[k] = zone; else delete z[k];
  }
  if (z.l || z.r) s.zones = z; else delete s.zones;
}

/** What to tell a player who has just zoned frontage on this kind of road: what will build there (under 'classic' rules, or why little will). */
export function zoneNote(zone: ZoneId, road?: RSeg['type'], rules: ZoningRules = 'open'): string {
  const big = rules === 'open' || bigRoad(road);
  switch (zone) {
    case 'com-low': return 'Zoned for corner shops. Small shops open as the city needs them.';
    case 'com-med': return big
      ? 'Zoned commercial. Shops and small offices open as the city needs them.'
      : 'Zoned commercial. On a street only small shop rows open: strip malls, fast food and gas stations need an avenue or stroad.';
    case 'com-high': return 'Zoned CBD. Towers and big offices rise when the city wants shops or jobs.';
    case 'com-tower': return 'Zoned for CBD towers. Office skyscrapers rise here, and nothing else.';
    case 'res-tower': return 'Zoned for residential towers. Skyscrapers of flats rise here, and nothing else.';
    case 'industrial': return big
      ? 'Zoned industrial. Warehouses and factories come as the city grows.'
      : 'Zoned industrial, but nothing will build on a street: warehouses and factories need an avenue or stroad.';
    case 'office': return big
      ? 'Zoned office. Employers come when there are workers to hire.'
      : 'Zoned office. Small offices open on a street; office parks need an avenue or stroad.';
    case 'res-high': return 'Zoned for apartments. They go up when housing is short.';
    case 'farm': return FARM_NEEDS_WATER
      ? 'Zoned for farms. Farmers come once your water works cover the town\'s demand and the soil here is clean.'
      : 'Zoned for farms. Farmers come when the town wants more farms and the soil here is clean.';
    default: return `Zoned ${ZONES[zone].name.toLowerCase()}. Homes go up as people move in.`;
  }
}

/** The kinds of building each family of zones builds (which of them a zone builds is then down to density: see zoneAllows). */
const FAMILY: Record<'res' | 'com' | 'office' | 'industrial' | 'farm', BuildingKind[]> = {
  res: ['house', 'rowhouse', 'walkup', 'apartments'],
  com: ['storefront', 'shops', 'burger', 'gas', 'strip', 'megamart', 'smalloffice', 'office', 'tower'],
  office: ['office', 'tower', 'smalloffice'],
  industrial: ['warehouse', 'factory'],
  farm: ['farm'],
};
const familyOf = (zone: ZoneId) => (zone.startsWith('res-') ? FAMILY.res : isCommercial(zone) ? FAMILY.com : FAMILY[zone as 'office' | 'industrial' | 'farm']);
/** The densities of model a zone builds (null: any, where density means nothing, as in industry). Office land takes medium and high. */
export function zoneDensities(zone: ZoneId): Density[] | null {
  if (zone === 'office') return ['medium', 'high'];
  if (isTowerZone(zone)) return ['tower'];
  if (zone.endsWith('-low')) return ['low'];
  if (zone.endsWith('-med')) return ['medium'];
  return zone.endsWith('-high') ? ['high'] : null;
}

/**
 * Which buildings a zone allows (growth picks among them): the kinds of its family, in models of its density
 * (sizes.ts). With a size, whether that model is allowed; without, whether any model of the kind is: so
 * medium-density residential builds rowhouses, walk-ups and the low walk-up apartment block, and not houses,
 * the CBD builds downtown towers and the office campus, and the tower zones nothing but their tallest models.
 */
export function zoneAllows(zone: ZoneId | undefined, kind: BuildingKind, size?: SizeId): boolean {
  if (!zone) return kind === 'school'; // civic buildings can go on unzoned land
  if (!familyOf(zone).includes(kind)) return false;
  const want = zoneDensities(zone);
  if (!want) return true;
  return (size ? [size] : sizesOf(kind)).some((s) => { const d = densityOf(kind, s); return !d || want.includes(d); });
}

/**
 * The tower zone for land that a tower already stands on, if this zone would no longer grow it (for saves from
 * before there were tower zones): null where the zone would, or the tower has nothing to do with the zone.
 */
export function towerZoneFor(zone: ZoneId | undefined, b: Pick<Building, 'kind' | 'size' | 'blocks'>): ZoneId | null {
  if (zone === 'res-high' && b.kind === 'apartments' && (sizeOf(b) === 'tall' || heightOf(b) > TOWER_CAP)) return 'res-tower';
  if (zone === 'com-high' && b.kind === 'tower' && heightOf(b) > TOWER_CAP) return 'com-tower';
  return null;
}

/** Whether a building stands on land whose zone builds its kind of thing at all (houses on commercial frontage do not; a house on medium-density residential still does). */
export const zoneFits = (zone: ZoneId, kind: BuildingKind) => familyOf(zone).includes(kind);
