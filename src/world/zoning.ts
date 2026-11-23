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

/**
 * The headings zones are listed under in the menus, by what gets built: homes, shops, offices, and industry and
 * farms. Within each, smallest to biggest (ZONE_ORDER).
 */
export type ZoneGroup = 'Homes' | 'Shops' | 'Offices' | 'Industry and farms';
export const ZONE_GROUPS: ZoneGroup[] = ['Homes', 'Shops', 'Offices', 'Industry and farms'];

export const ZONES: Record<ZoneId, { name: string; group: ZoneGroup; short: string; color: string; blurb: string }> = {
  'res-low': { name: 'Houses', group: 'Homes', short: 'R1', color: '#d6e98f', blurb: 'Family houses with gardens. Builders lay out new side streets off the road.' },
  'res-med': { name: 'Townhouses', group: 'Homes', short: 'R2', color: '#6dbb5e', blurb: 'Terraced townhouses and small walk-up flats, wall to wall.' },
  'res-high': { name: 'Apartments', group: 'Homes', short: 'R3', color: '#2f8a4a', blurb: 'Apartment blocks: lots of homes on little land.' },
  'res-tower': { name: 'Apartment towers', group: 'Homes', short: 'R4', color: '#17603a', blurb: 'Skyscrapers of flats and nothing else: the tallest homes there are.' },
  'com-low': { name: 'Corner shops', group: 'Shops', short: 'C1', color: '#9fd0f2', blurb: 'Small shops, fast food and gas stations, kept low. Good next to homes.' },
  'com-med': { name: 'Shops and malls', group: 'Shops', short: 'C2', color: '#5a9fd8', blurb: 'Shop rows, strip malls and big stores, with some offices mixed in.' },
  office: { name: 'Offices', group: 'Offices', short: 'O', color: '#eab54f', blurb: 'Office blocks and business parks with car parks, and office high-rises too. Lots of jobs, little noise.' },
  'com-high': { name: 'Downtown', group: 'Offices', short: 'C3', color: '#2a5fa8', blurb: `The dense city centre: office high-rises up to ${TOWER_CAP}\u00a0m, close together. No low buildings or car parks.` },
  'com-tower': { name: 'Office towers', group: 'Offices', short: 'C4', color: '#173a78', blurb: `Office skyscrapers and nothing else, from ${TOWER_CAP}\u00a0m up, taller as the city grows.` },
  industrial: { name: 'Industry', group: 'Industry and farms', short: 'I', color: '#a58bc9', blurb: 'Warehouses and factories. Plenty of jobs, but trucks and noise: keep homes away.' },
  farm: { name: 'Farms', group: 'Industry and farms', short: 'F', color: '#c9a94a', blurb: 'Farms out past the edge of town. Crops need ' + (FARM_NEEDS_WATER ? 'water and ' : '') + 'clean soil: keep factories and landfills away.' },
};
export const ZONE_ORDER: ZoneId[] = ['res-low', 'res-med', 'res-high', 'res-tower', 'com-low', 'com-med', 'office', 'com-high', 'com-tower', 'industrial', 'farm'];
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
    case 'com-low': return 'Zoned for corner shops. Small shops open when people nearby want somewhere to shop.';
    case 'com-med': return big
      ? 'Zoned for shops and malls. They open when people want somewhere to shop.'
      : 'Zoned for shops. On a street only small rows of shops open: malls, fast food and gas stations need an avenue or stroad.';
    case 'com-high': return 'Zoned downtown. Office high-rises go up when the city wants shops or jobs.';
    case 'com-tower': return 'Zoned for office towers. Office skyscrapers go up here, and nothing else.';
    case 'res-tower': return 'Zoned for apartment towers. Skyscrapers of flats go up here, and nothing else.';
    case 'industrial': return big
      ? 'Zoned for industry. Warehouses and factories come as the city grows.'
      : 'Zoned for industry, but nothing will be built on a street: warehouses and factories need an avenue or stroad.';
    case 'office': return big
      ? 'Zoned for offices. Employers come when there are workers to hire.'
      : 'Zoned for offices. Small offices open on a street; business parks need an avenue or stroad.';
    case 'res-high': return 'Zoned for apartments. They go up when people need homes.';
    case 'farm': return FARM_NEEDS_WATER
      ? 'Zoned for farms. Farmers come once your water works cover the town\'s demand and the soil here is clean.'
      : 'Zoned for farms. Farmers come when the town wants more farms and the soil here is clean.';
    default: return `Zoned for ${ZONES[zone].name.toLowerCase()}. Homes go up as people move in.`;
  }
}

/**
 * Downtown and the office towers build only high-rises: the office park's large model (a campus of low glass
 * blocks behind a car park) counts as high density by its size, but it is no city centre.
 */
const DENSE_ONLY: ReadonlySet<ZoneId> = new Set<ZoneId>(['com-high', 'com-tower']);
const DENSE_KINDS: ReadonlySet<BuildingKind> = new Set<BuildingKind>(['tower']);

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
 * downtown builds high-rise towers (and nothing low: see DENSE_ONLY), and the tower zones nothing but their tallest models.
 */
export function zoneAllows(zone: ZoneId | undefined, kind: BuildingKind, size?: SizeId): boolean {
  if (!zone) return kind === 'school'; // civic buildings can go on unzoned land
  if (!familyOf(zone).includes(kind)) return false;
  if (DENSE_ONLY.has(zone) && !DENSE_KINDS.has(kind)) return false;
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
