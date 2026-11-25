import type { V2 } from '../net/geometry';
import type { Building, BuildingKind } from './buildings';
import type { LatLon } from './geo';
import { currentMap, MAPS } from './maps';
import { cell, cellToPlane } from './plane';
import { DOWNTOWN, RINGS } from './plots';

/**
 * Architecture regions (the "Regional architecture and looks plan", Part 1): where on Earth a world is, as one of a few areas whose
 * buildings look alike, so its buildings can be built in that area's styles.
 *
 * A world knows its region from its map record (maps.ts MapRecord.region): a cell of the plane is looked up when it is surveyed (the
 * country and the subdivision at its middle, from Overture's divisions: server/terrain/overture.ts lookupDivision), and the result
 * kept with its map, saved with the world and sent in `welcome`, so every player's city is the same. Where nothing was looked up,
 * the latitude and longitude say roughly (bandRegion); a made-up map (The Region, single player) is North America, as it always was.
 *
 * Ids are append-only: a saved world or building keeps its number for good, so a number is never reused or renumbered.
 */
export const REGIONS = [
  { id: 1, key: 'northAmerica', name: 'North America suburban' },
  { id: 2, key: 'usNortheast', name: 'US Northeast and Midwest cores' },
  { id: 3, key: 'latinAmerica', name: 'Latin America' },
  { id: 4, key: 'mediterranean', name: 'Iberia and Mediterranean' },
  { id: 5, key: 'westernEurope', name: 'Western Europe' },
  { id: 6, key: 'centralEurope', name: 'Low countries and Germany' },
  { id: 7, key: 'nordic', name: 'Nordic' },
  { id: 8, key: 'britishIsles', name: 'British Isles' },
  { id: 9, key: 'easternEurope', name: 'Central and Eastern Europe' },
  { id: 10, key: 'mena', name: 'Middle East and North Africa' },
  { id: 11, key: 'southAsia', name: 'South Asia' },
  { id: 12, key: 'china', name: 'China' },
  { id: 13, key: 'japanKorea', name: 'Japan and Korea' },
  { id: 14, key: 'southeastAsia', name: 'Southeast Asia' },
  { id: 15, key: 'subSaharan', name: 'Sub-Saharan Africa' },
  { id: 16, key: 'oceania', name: 'Oceania' },
  { id: 17, key: 'sunBelt', name: 'US Sun Belt' }, // (a part of North America: its own styles to come)
] as const;
export type RegionKey = (typeof REGIONS)[number]['key'];
export const regionById = (id: number) => REGIONS.find((r) => r.id === id);
export const regionByKey = (key: string) => REGIONS.find((r) => r.key === key);
export const regionIdOf = (key: RegionKey): number => regionByKey(key)!.id;

/** What a world knows of where it is: its region, and the country and subdivision (ISO 3166) it was looked up from, if it was. */
export interface RegionInfo {
  id: number;
  /** ISO 3166-1 alpha-2, as Overture gives it ("US"). */
  country?: string;
  /** ISO 3166-2 ("US-NY"). */
  division?: string;
  /** Looked up when the cell was surveyed, worked out from latitude and longitude, or the default for a made-up map. */
  from: 'survey' | 'band' | 'default';
  /** A cell of the plane: the regions just across its north, east, south and west edges, for blending at the borders (regionAt). */
  edges?: number[];
}

/** Is this a RegionInfo this build can use? (One can come from a save file or a server.) */
export const isRegionInfo = (v: unknown): v is RegionInfo => {
  const r = v as Partial<RegionInfo> | null;
  return !!r && typeof r === 'object' && typeof r.id === 'number' && Number.isInteger(r.id) && (r.from === 'survey' || r.from === 'band' || r.from === 'default')
    && (r.country === undefined || typeof r.country === 'string') && (r.division === undefined || typeof r.division === 'string')
    && (r.edges === undefined || (Array.isArray(r.edges) && r.edges.length === 4 && r.edges.every((e) => Number.isInteger(e))));
};

/** Countries (ISO 3166-1 alpha-2) by region. A country not listed falls back to its latitude and longitude. */
const BY_REGION: Record<RegionKey, string> = {
  northAmerica: 'US CA PM BM',
  usNortheast: '', // (US states only: see SUBDIVISIONS)
  sunBelt: '',
  latinAmerica: 'MX GT BZ SV HN NI CR PA CU DO HT JM PR BS TT BB AG DM GD KN LC VC CO VE GY SR GF EC PE BO BR PY UY AR CL AW CW SX BQ MF BL GP MQ KY TC VG VI AI MS FK',
  mediterranean: 'ES PT IT GR MT CY AD SM VA GI',
  westernEurope: 'FR BE CH LU MC LI',
  centralEurope: 'NL DE AT DK',
  nordic: 'NO SE FI IS FO AX GL SJ',
  britishIsles: 'GB IE IM JE GG',
  easternEurope: 'PL CZ SK HU SI HR BA RS ME MK AL XK BG RO MD UA BY LT LV EE RU GE AM AZ KZ UZ TM KG TJ MN',
  mena: 'MA DZ TN LY EG EH SD MR SA AE QA BH KW OM YE IQ SY JO LB IL PS TR IR AF',
  southAsia: 'IN PK BD LK NP BT MV',
  china: 'CN TW HK MO',
  japanKorea: 'JP KR KP',
  southeastAsia: 'TH VN LA KH MM MY SG ID PH BN TL',
  subSaharan: 'NG GH CI SN ML BF NE TD CM CF CG CD GA GQ ST AO ZM ZW MW MZ TZ KE UG RW BI ET ER DJ SO SS ZA NA BW LS SZ MG MU SC KM CV GM GW GN SL LR TG BJ RE YT SH',
  oceania: 'AU NZ PG FJ SB VU NC PF WS TO KI TV NR MH FM PW CK NU GU MP AS WF',
};
export const COUNTRY_REGION: Record<string, RegionKey> = Object.fromEntries(
  (Object.entries(BY_REGION) as [RegionKey, string][]).flatMap(([k, list]) => list.split(' ').filter(Boolean).map((c) => [c, k])));

/**
 * Where a country splits (ISO 3166-2 subdivisions): the US Northeast and Midwest cores (brownstones, walk-ups, triple-deckers) and the
 * Sun Belt from the rest of the US; northern Italy's plain with Western Europe; southern China with Southeast Asia (shophouses, the
 * tropics); the south of France with the Mediterranean. (Both of ISO's forms for China and France, old numbers and new letters.)
 */
const SUB_BY_REGION: Partial<Record<RegionKey, string>> = {
  usNortheast: 'US-CT US-ME US-MA US-NH US-RI US-VT US-NY US-NJ US-PA US-DE US-MD US-DC US-IL US-IN US-MI US-OH US-WI US-MN US-MO',
  sunBelt: 'US-CA US-NV US-AZ US-NM US-TX US-OK US-AR US-LA US-MS US-AL US-GA US-FL US-SC US-NC US-TN US-HI',
  westernEurope: 'IT-21 IT-23 IT-25 IT-32 IT-34 IT-36 IT-45',
  southeastAsia: 'CN-GD CN-44 CN-GX CN-45 CN-HI CN-46 CN-FJ CN-35 CN-YN CN-53',
  mediterranean: 'FR-PAC FR-93 FR-OCC FR-76 FR-COR FR-20R FR-94',
};
export const SUBDIVISIONS: Record<string, RegionKey> = Object.fromEntries(
  (Object.entries(SUB_BY_REGION) as [RegionKey, string][]).flatMap(([k, list]) => list.split(' ').filter(Boolean).map((c) => [c, k])));

/**
 * Roughly where a place is, with no country to go on (the open sea, a lookup that failed): by latitude and longitude, a band to a
 * continent. Good enough for a building's look out at sea or until the lookup comes in.
 */
export function bandRegion(p: LatLon): RegionKey {
  const { lat, lon } = p;
  if (Math.abs(lat) > 66) return 'nordic';
  if (lon >= 150 || lon < -170) return 'oceania';
  if (lon < -30) return lat >= 25 ? 'northAmerica' : 'latinAmerica';
  if (lon < 60) return lat > 58 ? 'nordic' : lat > 45 ? 'westernEurope' : lat > 35 ? 'mediterranean' : lat > 15 ? 'mena' : 'subSaharan';
  if (lat >= 45) return 'easternEurope';
  if (lat >= 30) return lon < 75 ? 'mena' : lon < 125 ? 'china' : 'japanKorea';
  if (lat >= 5) return lon < 92 ? 'southAsia' : lon < 110 || lat < 20 ? 'southeastAsia' : 'china';
  return lon > 112 && lat < -10 ? 'oceania' : 'southeastAsia';
}

/** A place's region from its country and subdivision, where they are known, else from where it is. */
export function regionOf(country: string | undefined, division: string | undefined, at: LatLon): RegionInfo {
  const key = (division && SUBDIVISIONS[division]) || (country && COUNTRY_REGION[country]);
  if (key) return { id: regionIdOf(key), ...(country ? { country } : {}), ...(division ? { division } : {}), from: 'survey' };
  return { id: regionIdOf(bandRegion(at)), ...(country ? { country } : {}), ...(division ? { division } : {}), from: 'band' };
}

/** A made-up map's region (The Region, single player): North America, as the game always was. */
export const DEFAULT_REGION: RegionInfo = { id: 1, from: 'default' };

let forced: RegionInfo | null = null;
/** For a look at another region's buildings (?region=nordic, or game.setRegion in the console): new buildings are built in it. */
export function forceRegion(key: string | null): RegionInfo | null {
  const r = key ? regionByKey(key) : undefined;
  forced = r ? { id: r.id, from: 'default' } : null;
  return forced;
}

/** The region new buildings in this world are laid out for: the forced one, the map's, or worked out from where the map is. */
export function worldRegion(): RegionInfo {
  if (forced) return forced;
  const m = currentMap();
  // (a map saved before regions: a listed one's own, as New York's)
  const r = m.region ?? MAPS[m.id]?.region;
  if (r) return r;
  return m.onGlobe ? { id: regionIdOf(bandRegion(m.origin)), from: 'band' } : DEFAULT_REGION;
}

/**
 * Does this region paint its roads' centre lines yellow (the Americas), or white, as the rest of the world does? (Edge lines stay as they
 * are drawn; only the yellow paint turns white.)
 */
const YELLOW_LINES = new Set<string>(['northAmerica', 'usNortheast', 'sunBelt', 'latinAmerica']);
export const yellowLines = (r: RegionInfo = worldRegion()): boolean => YELLOW_LINES.has(regionById(r.id)?.key ?? 'northAmerica');

// ---- building styles

/**
 * A style of a kind of building and where it is built (Part 1, "How a building picks its look"): its weight in each region (a style
 * with '*' is built anywhere, the shared global layer), and whether a lot suits it at all. The layout reads the style picked
 * (Building.style) and draws it. Ids are append-only, as region ids are: a saved building keeps the style it was built in.
 */
export interface StyleDef {
  id: number;
  kind: BuildingKind;
  key: string;
  regions: Partial<Record<RegionKey | '*', number>>;
  fits?: (b: Building) => boolean;
  /** Built now and then outside the regions it belongs to (OUT_OF_REGION_CHANCE): the apartment variety pass's styles. */
  roams?: boolean;
}
export const STYLES: StyleDef[] = [
  { id: 1, kind: 'rowhouse', key: 'terrace', regions: { '*': 1 } },
  { id: 2, kind: 'rowhouse', key: 'brownstone', regions: { usNortheast: 1 } },
  { id: 3, kind: 'walkup', key: 'walkup', regions: { '*': 1 } },
  { id: 4, kind: 'walkup', key: 'brickWalkup', regions: { usNortheast: 1 } },
  { id: 5, kind: 'walkup', key: 'tripleDecker', regions: { usNortheast: 0.6 }, fits: (b) => b.w <= 16 && b.d >= 22 && b.size !== 'large' },
  // The pilot regions (the plan's Phased rollout, step 2): Nordic and the Mediterranean, beside the global set.
  { id: 6, kind: 'house', key: 'suburban', regions: { '*': 1 } },
  { id: 7, kind: 'house', key: 'nordicHouse', regions: { nordic: 1 } },
  { id: 8, kind: 'house', key: 'medHouse', regions: { mediterranean: 1 } },
  { id: 9, kind: 'house', key: 'whiteCube', regions: { mediterranean: 0.4 } },
  { id: 10, kind: 'rowhouse', key: 'nordicRow', regions: { nordic: 1 } },
  { id: 11, kind: 'rowhouse', key: 'medRow', regions: { mediterranean: 1 } },
  { id: 12, kind: 'walkup', key: 'nordicWalkup', regions: { nordic: 1 } },
  { id: 13, kind: 'walkup', key: 'medWalkup', regions: { mediterranean: 1 } },
  { id: 14, kind: 'apartments', key: 'period', regions: { '*': 1 } },
  { id: 15, kind: 'apartments', key: 'nordicBlock', regions: { nordic: 1 }, fits: (b) => b.size !== 'tall' },
  { id: 16, kind: 'apartments', key: 'medBlock', regions: { mediterranean: 1 }, fits: (b) => b.size !== 'tall' },
  { id: 17, kind: 'storefront', key: 'mainStreet', regions: { '*': 1 } },
  { id: 18, kind: 'storefront', key: 'nordicFront', regions: { nordic: 1 } },
  { id: 19, kind: 'storefront', key: 'medFront', regions: { mediterranean: 1 } },
  // Europe (the Phased rollout, step 3): Western Europe, and the Low countries with Germany.
  { id: 20, kind: 'house', key: 'westernHouse', regions: { westernEurope: 1 } },
  { id: 21, kind: 'house', key: 'germanHouse', regions: { centralEurope: 1 } },
  { id: 22, kind: 'rowhouse', key: 'westernRow', regions: { westernEurope: 1 } },
  { id: 23, kind: 'rowhouse', key: 'dutchRow', regions: { centralEurope: 1 } },
  { id: 24, kind: 'walkup', key: 'westernWalkup', regions: { westernEurope: 1 } },
  { id: 25, kind: 'walkup', key: 'germanWalkup', regions: { centralEurope: 1 } },
  { id: 26, kind: 'apartments', key: 'haussmann', regions: { westernEurope: 1 }, fits: (b) => b.size !== 'tall' },
  { id: 27, kind: 'apartments', key: 'germanBlock', regions: { centralEurope: 1 }, fits: (b) => b.size !== 'tall' },
  { id: 28, kind: 'storefront', key: 'westernFront', regions: { westernEurope: 1 } },
  { id: 29, kind: 'storefront', key: 'dutchFront', regions: { centralEurope: 1 } },
  // The British Isles, and Japan and Korea.
  { id: 30, kind: 'house', key: 'britishSemi', regions: { britishIsles: 1 } },
  { id: 31, kind: 'house', key: 'japanHouse', regions: { japanKorea: 1 } },
  { id: 32, kind: 'rowhouse', key: 'britishRow', regions: { britishIsles: 1 } },
  { id: 33, kind: 'rowhouse', key: 'japanRow', regions: { japanKorea: 1 } },
  { id: 34, kind: 'walkup', key: 'britishWalkup', regions: { britishIsles: 1 } },
  { id: 35, kind: 'walkup', key: 'japanWalkup', regions: { japanKorea: 1 } },
  { id: 36, kind: 'apartments', key: 'mansionBlock', regions: { britishIsles: 1 }, fits: (b) => b.size !== 'tall' },
  { id: 37, kind: 'apartments', key: 'apartmentSlab', regions: { japanKorea: 1 }, fits: (b) => (b.size ?? 'medium') === 'medium' || b.size === 'large' },
  { id: 38, kind: 'storefront', key: 'britishFront', regions: { britishIsles: 1 } },
  { id: 39, kind: 'storefront', key: 'japanFront', regions: { japanKorea: 1 } },
  // Step 4: the US Sun Belt (stucco and clay tiles; Pueblo revival in the Southwest), and a strip mall's own styles.
  { id: 40, kind: 'house', key: 'ranch', regions: { sunBelt: 1, oceania: 0.35 } }, // (and Australia's brick-and-tile project homes: the variety check, 22 November)
  { id: 41, kind: 'house', key: 'pueblo', regions: { sunBelt: 0.6 }, fits: () => southwest() },
  { id: 42, kind: 'rowhouse', key: 'sunRow', regions: { sunBelt: 1 } },
  { id: 43, kind: 'walkup', key: 'sunWalkup', regions: { sunBelt: 1 } },
  { id: 44, kind: 'apartments', key: 'gardenCourt', regions: { sunBelt: 1 }, fits: (b) => (b.size ?? 'medium') === 'medium' },
  { id: 45, kind: 'storefront', key: 'sunFront', regions: { sunBelt: 1 } },
  { id: 46, kind: 'strip', key: 'stripMall', regions: { '*': 1 } },
  { id: 47, kind: 'strip', key: 'sunStrip', regions: { sunBelt: 1 } },
  // Latin America (painted block, flat roofs, water tanks and rebar) and the Middle East and North Africa (courtyard houses, sand render).
  { id: 48, kind: 'house', key: 'latinHouse', regions: { latinAmerica: 1 } },
  { id: 49, kind: 'rowhouse', key: 'latinRow', regions: { latinAmerica: 1 } },
  { id: 50, kind: 'walkup', key: 'latinWalkup', regions: { latinAmerica: 1 } },
  { id: 51, kind: 'apartments', key: 'latinBlock', regions: { latinAmerica: 1 }, fits: (b) => b.size !== 'tall' },
  { id: 52, kind: 'storefront', key: 'latinFront', regions: { latinAmerica: 1 } },
  { id: 53, kind: 'house', key: 'courtyardHouse', regions: { mena: 1 } },
  { id: 54, kind: 'rowhouse', key: 'menaRow', regions: { mena: 1 } },
  { id: 55, kind: 'walkup', key: 'menaWalkup', regions: { mena: 1 } },
  { id: 56, kind: 'apartments', key: 'menaBlock', regions: { mena: 1 }, fits: (b) => b.size !== 'tall' },
  { id: 57, kind: 'storefront', key: 'menaFront', regions: { mena: 1 } },
  // South Asia (painted concrete, balconies, tanks) and China (white tile and blue glass, grey-brick lanes, point towers).
  { id: 58, kind: 'house', key: 'southAsiaHouse', regions: { southAsia: 1 } },
  { id: 59, kind: 'rowhouse', key: 'southAsiaRow', regions: { southAsia: 1 } },
  { id: 60, kind: 'walkup', key: 'southAsiaWalkup', regions: { southAsia: 1 } },
  { id: 61, kind: 'apartments', key: 'southAsiaBlock', regions: { southAsia: 1 }, fits: (b) => b.size !== 'tall' },
  { id: 62, kind: 'storefront', key: 'southAsiaFront', regions: { southAsia: 1 } },
  { id: 63, kind: 'house', key: 'chinaHouse', regions: { china: 1 } },
  { id: 64, kind: 'rowhouse', key: 'chinaRow', regions: { china: 1 } },
  { id: 65, kind: 'walkup', key: 'chinaWalkup', regions: { china: 1 } },
  { id: 66, kind: 'apartments', key: 'chinaTowers', regions: { china: 1 }, fits: (b) => (b.size ?? 'medium') === 'medium' || b.size === 'large' },
  { id: 67, kind: 'storefront', key: 'chinaFront', regions: { china: 1 } },
  // Southeast Asia (houses on stilts, shophouses, tube houses) and Oceania (Queenslanders, red-brick bungalows, corrugated iron).
  { id: 68, kind: 'house', key: 'stiltHouse', regions: { southeastAsia: 1 }, fits: (b) => outskirts(b) }, // (a village's: see linkHouse)
  { id: 69, kind: 'rowhouse', key: 'shophouse', regions: { southeastAsia: 1 } },
  { id: 70, kind: 'walkup', key: 'tubeHouse', regions: { southeastAsia: 1 } },
  { id: 71, kind: 'apartments', key: 'seaBlock', regions: { southeastAsia: 1 }, fits: (b) => b.size !== 'tall' },
  { id: 72, kind: 'storefront', key: 'seaFront', regions: { southeastAsia: 1 } },
  { id: 73, kind: 'house', key: 'queenslander', regions: { oceania: 0.5 } },
  { id: 74, kind: 'house', key: 'redBungalow', regions: { oceania: 0.5 } },
  { id: 75, kind: 'rowhouse', key: 'ozRow', regions: { oceania: 1 } },
  { id: 76, kind: 'walkup', key: 'ozWalkup', regions: { oceania: 1 } },
  { id: 77, kind: 'apartments', key: 'ozBlock', regions: { oceania: 1 }, fits: (b) => b.size !== 'tall' },
  { id: 78, kind: 'storefront', key: 'ozFront', regions: { oceania: 1 } },
  // Sub-Saharan Africa (corrugated iron, compound walls, colonial bungalows) and Central and Eastern Europe (cube houses, baroque old
  // towns under tall roofs, panel blocks).
  { id: 79, kind: 'house', key: 'africaHouse', regions: { subSaharan: 1 } },
  { id: 80, kind: 'rowhouse', key: 'africaRow', regions: { subSaharan: 1 } },
  { id: 81, kind: 'walkup', key: 'africaWalkup', regions: { subSaharan: 1 } },
  { id: 82, kind: 'apartments', key: 'africaBlock', regions: { subSaharan: 1 }, fits: (b) => b.size !== 'tall' },
  { id: 83, kind: 'storefront', key: 'africaFront', regions: { subSaharan: 1 } },
  { id: 84, kind: 'house', key: 'easternHouse', regions: { easternEurope: 1 } },
  { id: 85, kind: 'rowhouse', key: 'easternRow', regions: { easternEurope: 1 } },
  { id: 86, kind: 'walkup', key: 'easternWalkup', regions: { easternEurope: 1 } },
  { id: 87, kind: 'apartments', key: 'panelBlock', regions: { easternEurope: 1 }, fits: (b) => b.size !== 'tall' },
  { id: 88, kind: 'storefront', key: 'easternFront', regions: { easternEurope: 1 } },
  // The US Northeast filled out (houses it had none of; Philadelphia's and Baltimore's rows, pre-war court apartments, a main street of
  // brick): never on Manhattan, whose buildings stay as they were designed (keptOut).
  { id: 89, kind: 'house', key: 'neHouse', regions: { usNortheast: 1 } },
  { id: 90, kind: 'rowhouse', key: 'neRow', regions: { usNortheast: 0.5 }, fits: (b) => !keptOut(b) },
  { id: 91, kind: 'apartments', key: 'neCourt', regions: { usNortheast: 1 }, fits: (b) => (b.size ?? 'medium') === 'medium' && !keptOut(b) },
  { id: 92, kind: 'storefront', key: 'neFront', regions: { usNortheast: 1 }, fits: (b) => !keptOut(b) },
  // Southeast Asia's suburbs (the real-places check): rows of two-storey link houses with a car porch, from Subang Jaya to Bangkok's edge.
  { id: 93, kind: 'house', key: 'linkHouse', regions: { southeastAsia: 3 } },
  // Southeast Asia's flats (the variety check, 20 November: every block was the one painted slab, the bigger sizes the American set): shop
  // flats over a five-foot way, condos on car-park podiums, corridor flats, and condo towers for the tower zones (layouts/seAsia.ts).
  { id: 94, kind: 'apartments', key: 'seaShopFlats', regions: { southeastAsia: 1 }, fits: (b) => (b.size ?? 'medium') === 'medium' || b.size === 'small' },
  { id: 95, kind: 'apartments', key: 'seaCondo', regions: { northAmerica: 0.35, usNortheast: 0.3, sunBelt: 0.4, southeastAsia: 1.2, china: 0.5, southAsia: 0.6, mena: 0.6, latinAmerica: 0.6, oceania: 0.5, subSaharan: 0.4 }, fits: (b) => (b.size === 'large' && (!keepsGlobal() || unit(Math.round(b.ox) * 7 + Math.round(b.oy), 0x7f4a7c15) < 0.4)) || ((b.size ?? 'medium') === 'medium' && !keepsGlobal()) }, // (in North America, on two large lots in five: its medium blocks keep their nine periods)
  { id: 96, kind: 'apartments', key: 'seaCorridor', regions: { southeastAsia: 1, southAsia: 0.5, china: 0.4 }, fits: (b) => b.size !== 'tall' },
  { id: 97, kind: 'apartments', key: 'seaTower', regions: { latinAmerica: 0.6, mediterranean: 0.6, westernEurope: 0.6, centralEurope: 0.6, nordic: 0.6, britishIsles: 0.6, easternEurope: 0.6, mena: 0.6, southAsia: 0.6, china: 0.6, japanKorea: 0.6, southeastAsia: 1, subSaharan: 0.6, oceania: 0.6 }, fits: (b) => b.size === 'tall' },
  // The modern blocks every city has (the variety check, 22 November: a zone can share models with others, and every region builds these
  // beside its own): the global small blocks, high-rises and residential towers (buildings.ts sizedApartments, residentialTower), at the
  // sizes no ordinary regional block comes in so often. Some of the condos and towers above are shared the same way.
  { id: 98, kind: 'apartments', key: 'modernFlats', regions: { latinAmerica: 1, mediterranean: 1, westernEurope: 1, centralEurope: 1, nordic: 1, britishIsles: 1, easternEurope: 1, mena: 1, southAsia: 1, china: 1, japanKorea: 1, southeastAsia: 1, subSaharan: 1, oceania: 1 }, fits: (b) => b.size === 'small' || b.size === 'large' || b.size === 'tall' },
  // China's town rows beside its grey-brick lanes (the variety check, 22 November: the lanes were its only terrace): three or four storeys
  // of white tile and blue glass under flat roofs, shops' signs, a roof room now and then.
  { id: 99, kind: 'rowhouse', key: 'chinaTileRow', regions: { china: 0.8 } },
];

// Shops and jobs in every region outside North America (the variety check, 22 November): the shared shop rows, practices, offices,
// towers, warehouses and factories made over as the region builds them (layouts/regionalWork.ts), ids 100 to 183 in this order, region by
// region; and three of their own, a hawker centre, a souk and a row of pencil offices (184 to 186).
const WORK_REGIONS: RegionKey[] = ['latinAmerica', 'mediterranean', 'westernEurope', 'centralEurope', 'nordic', 'britishIsles', 'easternEurope', 'mena', 'southAsia', 'china', 'japanKorea', 'southeastAsia', 'subSaharan', 'oceania'];
const WORK_ENDS: [BuildingKind, string][] = [['shops', 'Shops'], ['smalloffice', 'Practice'], ['office', 'Office'], ['tower', 'Tower'], ['warehouse', 'Shed'], ['factory', 'Works']];
WORK_REGIONS.forEach((r, i) => WORK_ENDS.forEach(([kind, end], j) => STYLES.push({ id: 100 + i * WORK_ENDS.length + j, kind, key: `${r}${end}`, regions: { [r]: 1 } })));
STYLES.push(
  { id: 184, kind: 'shops', key: 'hawkerCentre', regions: { southeastAsia: 0.5, china: 0.25, southAsia: 0.25 } },
  { id: 185, kind: 'shops', key: 'souk', regions: { mena: 0.6, southAsia: 0.3 } },
  { id: 186, kind: 'smalloffice', key: 'pencilOffices', regions: { japanKorea: 0.5, china: 0.3, southeastAsia: 0.25 } },
);
// Offices built to the street (the real-places audit, 23 November): beside the shared campus, in every region outside North America; most
// often where cities are densest (layouts/regionalWork.ts streetOffice).
STYLES.push({ id: 187, kind: 'office', key: 'streetOffice', regions: Object.fromEntries(WORK_REGIONS.map((r) => [r, ['japanKorea', 'china', 'westernEurope', 'centralEurope', 'mediterranean', 'easternEurope', 'southeastAsia', 'mena', 'southAsia'].includes(r) ? 1.5 : 1])) });
// More apartment buildings (the apartment variety pass, 24 November: layouts/apartments.ts). '*' is North America's share beside the
// nine periods (the global set: elsewhere only the region's own are built); a region's weight sits beside its own block's 1. None on
// Manhattan (keptOut: it keeps the buildings it was designed with).
const notTall = (b: Building) => b.size !== 'tall' && !keptOut(b), cityBlock = (b: Building) => ((b.size ?? 'medium') === 'medium' || b.size === 'large') && !keptOut(b);
const EVERY_REGION = (w: number) => Object.fromEntries(WORK_REGIONS.map((r) => [r, w]));
STYLES.push(
  { id: 188, kind: 'apartments', key: 'artDeco', regions: { '*': 0.2, latinAmerica: 0.5, mena: 0.35, southAsia: 0.45, oceania: 0.35, britishIsles: 0.25, mediterranean: 0.2 }, fits: notTall },
  { id: 189, kind: 'apartments', key: 'glassFlats', regions: { '*': 0.2, ...EVERY_REGION(0.45) }, fits: (b) => !keptOut(b) },
  { id: 190, kind: 'apartments', key: 'perimeterBlock', regions: { westernEurope: 0.7, centralEurope: 0.9, nordic: 0.8, easternEurope: 0.9, britishIsles: 0.3, mediterranean: 0.6, china: 0.2 }, fits: cityBlock },
  { id: 191, kind: 'apartments', key: 'midCentury', regions: { '*': 0.2, latinAmerica: 0.6, mediterranean: 0.4, easternEurope: 0.35, mena: 0.4, subSaharan: 0.6, oceania: 0.5, southAsia: 0.35, westernEurope: 0.3, nordic: 0.35, centralEurope: 0.3 }, fits: notTall },
  { id: 192, kind: 'apartments', key: 'stuccoBlock', regions: { sunBelt: 0.8, mediterranean: 0.8, latinAmerica: 0.5, mena: 0.4 }, fits: notTall },
  { id: 193, kind: 'apartments', key: 'japanMansion', regions: { japanKorea: 1.2, china: 0.3 }, fits: notTall },
  { id: 194, kind: 'apartments', key: 'pilotisSlab', regions: { '*': 0.08, westernEurope: 0.45, centralEurope: 0.35, easternEurope: 0.5, britishIsles: 0.45, nordic: 0.3, latinAmerica: 0.3, mena: 0.2 }, fits: cityBlock },
  { id: 195, kind: 'apartments', key: 'brickMansard', regions: { '*': 0.15, usNortheast: 0.5, britishIsles: 0.6, centralEurope: 0.25, easternEurope: 0.2 }, fits: (b) => (b.size === 'small' || (b.size ?? 'medium') === 'medium') && !keptOut(b) },
);
// ("Let the out of region styles appear at a low chance", 25 November: each of the eight is built now and then where it doesn't belong.)
for (const s of STYLES) if (s.id >= 188 && s.id <= 195) s.roams = true;

/** Out past the inner ring, where a town gives way to villages and fields. */
const outskirts = (b: Building): boolean => Math.hypot(b.ox + b.vx * b.d / 2 - DOWNTOWN.x, b.oy + b.vy * b.d / 2 - DOWNTOWN.y) > RINGS.inner;

/** Where newer styles keep out: set by world/manhattan.ts, so Manhattan's buildings stay as they were designed. */
let keepOut: ((p: V2) => boolean) | null = null;
export const setStyleKeepOut = (f: ((p: V2) => boolean) | null): void => { keepOut = f; };
const keptOut = (b: Building): boolean => !!keepOut && keepOut({ x: b.ox + b.vx * b.d / 2, y: b.oy + b.vy * b.d / 2 });

/** The Southwest, where houses are Pueblo revival as often as not (any Sun Belt map whose state isn't known: a forced region). */
const SOUTHWEST = new Set(['US-AZ', 'US-NM']);
export const southwest = (): boolean => { const d = worldRegion().division; return !d || SOUTHWEST.has(d); };

/**
 * A region's climate as it most often is (world/climate.ts's square of dryness and warmth): for the grass, the yards and the trees where
 * the Earth's own isn't known, as in single player with a region forced (?region=), or a made-up map.
 */
export const TYPICAL_CLIMATE: Partial<Record<RegionKey, { dryness: number; warmth: number }>> = {
  northAmerica: { dryness: 0.1, warmth: 0.55 }, usNortheast: { dryness: 0.05, warmth: 0.6 }, sunBelt: { dryness: 0.8, warmth: 0.85 },
  nordic: { dryness: 0.1, warmth: 0.35 }, mediterranean: { dryness: 0.5, warmth: 0.72 }, westernEurope: { dryness: 0.1, warmth: 0.55 },
  centralEurope: { dryness: 0.1, warmth: 0.52 }, britishIsles: { dryness: 0.08, warmth: 0.5 }, easternEurope: { dryness: 0.2, warmth: 0.45 },
  mena: { dryness: 0.9, warmth: 0.85 }, southAsia: { dryness: 0.5, warmth: 0.95 }, china: { dryness: 0.15, warmth: 0.7 }, japanKorea: { dryness: 0.05, warmth: 0.65 },
  southeastAsia: { dryness: 0.05, warmth: 1 }, subSaharan: { dryness: 0.55, warmth: 0.95 }, latinAmerica: { dryness: 0.3, warmth: 0.9 }, oceania: { dryness: 0.5, warmth: 0.8 },
};
/**
 * The regions that build the global set beside their own (localShare): North America's, whose suburbs it was drawn from. Everywhere else
 * builds only its own styles where it has them (the real-places check, 20 November: the American houses, their bright roofs and pools,
 * were what looked most out of place from Japan to Africa).
 */
const GLOBAL_SET = new Set<string>(['northAmerica', 'usNortheast', 'sunBelt']);
export const keepsGlobal = (key: string | undefined = regionById(worldRegion().id)?.key): boolean => GLOBAL_SET.has(key ?? 'northAmerica');

/**
 * Attached housing: the regions where a house fills its plot, wall to wall with the next or nearly so, its yard paved or bare, and a
 * village is a tight cluster (the real-places check, 20 November, from satellite views of ordinary neighbourhoods: Kugenuma, Neza,
 * Al Malqa, Soweto, Jayanagar, Taichung, SS15 Subang Jaya). Houses there are packed along the street as terraces are (packing.ts), on
 * lots of these sizes (m: w along the street, d back from it); elsewhere a house keeps its side yards on the standard 18 x 32 m lot.
 */
export const HOUSE_LOTS: Partial<Record<RegionKey, { minW: number; maxW: number; minD: number; maxD: number }>> = {
  japanKorea: { minW: 9, maxW: 12, minD: 18, maxD: 22 },
  latinAmerica: { minW: 7, maxW: 10, minD: 18, maxD: 24 },
  mena: { minW: 12, maxW: 18, minD: 22, maxD: 28 },
  subSaharan: { minW: 10, maxW: 14, minD: 18, maxD: 24 },
  southAsia: { minW: 8, maxW: 12, minD: 16, maxD: 22 },
  china: { minW: 9, maxW: 12, minD: 18, maxD: 22 },
  southeastAsia: { minW: 6.5, maxW: 8, minD: 18, maxD: 22 }, // (two-storey link houses)
};
/** This world's attached-housing lots (undefined: detached houses on the standard lot). */
export const houseLots = (r: RegionInfo = worldRegion()) => HOUSE_LOTS[regionById(r.id)?.key as RegionKey];

export const styleById = (id: number | undefined) => (id === undefined ? undefined : STYLES.find((s) => s.id === id));
export const styleKey = (b: Building): string | undefined => styleById(b.style)?.key;

/**
 * How much of what is built here is in the region's own styles rather than the global ones: downtown leans global (30% local in the
 * core), the outskirts local (70% past the inner ring), in between by distance.
 */
export function localShare(p: V2): number {
  const d = Math.hypot(p.x - DOWNTOWN.x, p.y - DOWNTOWN.y), core = RINGS.core, inner = Math.max(core + 1, RINGS.inner);
  return 0.3 + 0.4 * Math.max(0, Math.min(1, (d - core) / (inner - core)));
}

/** A number from a seed, 0 to 1, apart from the layout's own (so picking a style leaves every layout's draws as they were). */
const unit = (seed: number, salt: number) => { let h = Math.imul((seed ^ salt) >>> 0, 2654435761); h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13; return (h >>> 0) / 4294967296; };

/** How far into a cell the region across its border reaches (m), and how big the patches the two regions' buildings come in. */
export const BLEND = 5000, PATCH = 900;

/** Smooth value noise, 0 to 1, over the plane (so a patch carries on across a cell's border as the plane does). */
function valueNoise(x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const h = (i: number, j: number) => unit((Math.imul(i, 73856093) ^ Math.imul(j, 19349663)) >>> 0, 0x6a09e667);
  const a = h(xi, yi), b = h(xi + 1, yi), c = h(xi, yi + 1), d = h(xi + 1, yi + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/**
 * The region a building at p (the map's metres) takes its local styles from: its cell's, or within BLEND of an edge whose neighbour is
 * another region, sometimes the neighbour's, as likely as not at the border itself and less so further in, in patches (value noise)
 * so the two read as overlapping, not a stripe. By the building's seed: the same on every reload and on every player's screen.
 */
export function regionAt(p: V2, seed: number, region: RegionInfo = worldRegion()): number {
  const m = currentMap();
  if (!region.edges || !m.cell || forced) return region.id;
  const c = cell(m.cell.row, m.cell.col), half = m.half, at = cellToPlane(c, p);
  const n = valueNoise(at.x / PATCH, at.y / PATCH);
  const dist = [half - p.y, half - p.x, p.y + half, p.x + half];
  let best = region.id, most = 0;
  for (let i = 0; i < 4; i++) {
    const across = region.edges[i];
    if (across === region.id) continue;
    // (half and half at the border on average, none BLEND in; the noise takes it from none to all in patches, so it doesn't read as a stripe)
    const w = Math.max(0, 1 - dist[i] / BLEND) * Math.max(0, Math.min(1, 0.5 + (n - 0.5) * 1.6));
    if (w > most) { most = w; best = across; }
  }
  return most > 0 && unit(seed, 0x3c6ef372) < most ? best : region.id;
}

/**
 * How often a new building whose kind has roaming styles (StyleDef.roams: the apartment variety pass's eight) takes one from outside its
 * region: a Deco block in Osaka, a courtyard block in Phoenix, about one apartment building in twenty. Its looks that go by the region (the
 * courtyard block's walls and roof, the Deco block's water tank) are still the region's: layouts/apartments.ts.
 */
export const OUT_OF_REGION_CHANCE = 0.05;

/**
 * The style a new building of this kind takes (undefined: the kind has no styles yet): with the building's seed, by the weights of
 * the region's own styles (`local` of the time; near a border, sometimes the neighbour's: regionAt) and of the global ones, among those
 * its lot suits.
 */
export function pickStyle(b: Building, kind: BuildingKind, seed: number, region: RegionInfo = worldRegion()): number | undefined {
  const all = STYLES.filter((s) => s.kind === kind && (!s.fits || s.fits(b)));
  if (!all.length) return undefined;
  const key = regionById(regionAt({ x: b.ox + b.vx * b.d / 2, y: b.oy + b.vy * b.d / 2 }, seed, region))?.key;
  const own = key ? all.filter((s) => (s.regions[key] ?? 0) > 0) : [], global = all.filter((s) => (s.regions['*'] ?? 0) > 0);
  // (outside North America only the region's own, where it has any: the global set is an American suburb, and looks it)
  // Now and then, a roaming style from somewhere else (one the region builds neither as its own nor from the global set), any of those the
  // lot suits alike. By the seed, as the rest: the same on every reload and every screen; where none suits (Manhattan's keep-out), no draw.
  const native = (s: StyleDef) => (key !== undefined && (s.regions[key] ?? 0) > 0) || ((s.regions['*'] ?? 0) > 0 && (keepsGlobal(key) || !own.length));
  const foreign = all.filter((s) => s.roams && !native(s));
  if (foreign.length && unit(seed, 0x1b873593) < OUT_OF_REGION_CHANCE) return foreign[Math.min(foreign.length - 1, (unit(seed, 0x68e31da4) * foreign.length) | 0)].id;
  const lean = own.length && global.length ? (keepsGlobal(key) ? localShare({ x: b.ox + b.vx * b.d / 2, y: b.oy + b.vy * b.d / 2 }) : 1) : own.length ? 1 : 0;
  const pool = unit(seed, 0x51ed270b) < lean ? own : global, weight = (s: StyleDef) => (pool === own ? s.regions[key!]! : s.regions['*']!);
  let r = unit(seed, 0x2c1b3c6d) * pool.reduce((n, s) => n + weight(s), 0);
  for (const s of pool) { r -= weight(s); if (r < 0) return s.id; }
  return pool[pool.length - 1]?.id;
}
