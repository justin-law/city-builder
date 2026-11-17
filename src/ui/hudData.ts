import type { BuildingKind } from '../world/buildings';
import { KINDS } from '../world/buildings';
import { FARM_NEEDS_WATER, SUPPLY, UTILITIES, type Utility } from '../world/living';
import { ROAD_TYPES, type RoadTypeId } from '../net/roadTypes';
import { ZONES, type ZoneId } from '../world/zoning';
import { INTERCHANGES, type InterchangeKind } from '../world/interchange';

// The HUD's fixed data and small formatters: the Build menu's catalogue, utility notes, the clock, and unlock names (see hud.ts).

/** The Build menu's sections, in the manner of a furniture catalogue sorted by function. */
export const BUILD_SECTIONS: { name: string; blurb: string; icon: string; kinds: (BuildingKind | 'subdivide')[] }[] = [
  { name: 'Services', blurb: 'Police, fire, health and schools: only a mayor builds these', icon: '<path d="M10 2 3.5 4.5v5c0 4 2.8 7 6.5 8.5 3.700-1.500 6.500-4.500 6.500-8.500v-5z"/><path d="M10 6.500v6M7 9.500h6"/>', kinds: ['police', 'fire', 'hospital', 'primary', 'school', 'college', 'cemetery'] },
  { name: 'Utilities', blurb: 'Power, water, sewage and waste: only a mayor builds these, and a town needs enough of each', icon: '<path d="M11.500 2 4.500 11h5l-1 7 7-9h-5z"/>', kinds: ['power', 'wind', 'solar', 'hydro', 'waterworks', 'sewage', 'landfill', 'recycling', 'incinerator', 'nuclear', 'watertreatment', 'sewageplant', 'wastepark'] },
  { name: 'Leisure', blurb: 'Parks, sport and entertainment: homes within reach of them are nicer to live in', icon: '<path d="M10 17v-5"/><path d="M10 12c-3.500 0-5.500-2-5.500-4.500 0-1.500 1-2.700 2.300-3C7.300 3 8.500 2 10 2s2.700 1 3.200 2.500c1.300.300 2.300 1.500 2.300 3C15.500 10 13.500 12 10 12z"/><path d="M6 17h8"/>', kinds: ['park', 'sportsfield', 'cinema', 'amusement', 'stadium'] },
  { name: 'Parking', blurb: 'Car parks the buildings next to them share: tarmac is laid across to the neighbours', icon: '<rect x="3" y="3" width="14" height="14" rx="3"/><path d="M8 14V6h3a2.500 2.500 0 0 1 0 5H8"/>', kinds: ['parking', 'parkinglarge', 'garage'] },
  { name: 'Homes', blurb: 'Houses and apartments', icon: '<path d="M3 9.500 10 3l7 6.500"/><path d="M5 8.500V17h10V8.500"/><path d="M8.500 17v-5h3v5"/>', kinds: ['subdivide', 'house', 'rowhouse', 'walkup', 'apartments'] },
  { name: 'Shops', blurb: 'Shops, food and fuel', icon: '<path d="M4 7h12l-1 10H5z"/><path d="M7 7V5.500a3 3 0 0 1 6 0V7"/>', kinds: ['storefront', 'shops', 'burger', 'gas', 'strip', 'megamart'] },
  { name: 'Offices', blurb: 'Offices and towers', icon: '<rect x="4.500" y="2.500" width="11" height="15" rx="1"/><path d="M7.500 6h1.500M11 6h1.500M7.500 9.500h1.500M11 9.500h1.500M7.500 13h1.500M11 13h1.500"/>', kinds: ['smalloffice', 'office', 'tower'] },
  { name: 'Industry', blurb: 'Mines and logging camps for raw materials, factories, warehouses and data centers', icon: '<path d="M2.500 17V9l5 3V9l5 3V4h4v13z"/>', kinds: ['mine', 'forestry', 'factory', 'warehouse', 'datacenter'] },
  { name: 'Terminals', blurb: 'Ports, freight rail yards and airports: freight and people in and out of the map', icon: '<path d="M10 2.500v12"/><path d="M4 11c0 3.500 2.700 5.500 6 5.500s6-2 6-5.500"/><path d="M7 6h6"/><circle cx="10" cy="3.500" r="1.200"/>', kinds: ['seaport', 'railyard', 'airport'] },
];

/** What each utility is like to live near (the Build menu's tooltip). */
export const UTILITY_NOTE: Partial<Record<BuildingKind, string>> = {
  power: 'Pollutes: mind which way the wind blows.', wind: 'Clean, but the turbines hum.', solar: 'Clean and quiet.', hydro: 'Clean. It has to back onto a river or lake.',
  waterworks: FARM_NEEDS_WATER ? 'Clean. Farms need water too.' : 'Clean.', sewage: 'Smells a little and soils the ground nearby; without one, sewage soaks into the ground round the homes.',
  landfill: 'Pollutes the air and the ground.', recycling: 'Clean, a little noisy.', incinerator: 'Burns rubbish and makes some power. Smoky.',
  nuclear: 'Power for a city, clean air. Only the steam shows; it hums a little.', watertreatment: 'Water for a city. Clean.',
  sewageplant: 'Sewage for a city. Smells, and soils the ground nearby.', wastepark: 'Sorts, recycles and burns the rubbish of a city, and makes some power. Smoky.',
  datacenter: 'Few jobs, and a huge draw on power and water. Its warm outflow turns nearby rivers and lakes murky, and its fans hum.',
  mine: 'Digs ore, and its trucks take it to the factories. Dusty and loud: it fouls the ground round it.',
  forestry: 'Fells and saws timber, and its trucks take it to the factories. A little noisy.',
  farm: 'Grows crops, and its truck takes them to the factories.',
  factory: 'Makes goods from crops, ore and timber its trucks fetch (slowly, without them), and sends them to the warehouses.',
  warehouse: 'Stocks the shops: its trucks fetch goods from the factories and deliver them. Shops with empty shelves sell nothing.',
  seaport: 'It has to back onto water ships can reach from the sea: put it on a road along the coast. Where its yard would stand in the water, it fills that in first (and that costs extra). Ships call every few hours: they take away what trucks bring, and bring in what the town lacks. People drive here to take the ferry.',
  railyard: 'Freight goes by the rail line through it: put a station of a railway (or subway) line within 400 m. A line that reaches the edge of the map trades with the rest of the country; otherwise it carries freight between the yards along it.',
  airport: 'Planes bring in goods the town is short of, and fly out what it makes. People drive here to fly away. Huge, and loud.',
};
/** What a plant supplies, in words: "power for 1,600 households". */
export const supplies = (kind: BuildingKind) => (Object.entries(SUPPLY[kind] ?? {}) as [Utility, number][]).map(([u, n]) => `${UTILITIES[u].name.toLowerCase()} for ${n.toLocaleString()} households`).join(' and ');

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function clockLabel(t: number): string {
  const day = Math.floor(t / 86400);
  const s = t - day * 86400;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return `${DAYS[day % 7]} ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** A line's rides on its last whole day, or today's so far until it has run one: "1,204", "312 (today so far)". */
export function ridesPerDay(r: { day: number; today: number } | undefined): string {
  if (!r) return '0 (today so far)';
  return r.day >= 0 ? r.day.toLocaleString() : `${r.today.toLocaleString()} (today so far)`;
}

/** How long until a moment (ms since 1970), roughly: "5 h", "2 days". */
export function until(t: number): string {
  const h = Math.max(0, (t - Date.now()) / 3_600_000);
  return h >= 48 ? `${Math.round(h / 24)} days` : h >= 1 ? `${Math.round(h)} h` : `${Math.max(1, Math.round(h * 60))} min`;
}

/** What an unlock key (world/unlocks.ts) opens, in words for the goals card. */
export function unlockLabel(key: string): string {
  const [kind, id] = key.split(':') as [string, string | undefined];
  if (kind === 'road' && id) return `${ROAD_TYPES[id as RoadTypeId]?.name.toLowerCase() ?? id}s`;
  if (kind === 'zone' && id) {
    if (id === 'com-high') return 'the CBD (high-density commercial) zoning';
    if (id === 'com-tower') return 'CBD towers zoning';
    const n = ZONES[id as ZoneId]?.name ?? id, m = /^(Residential|Commercial): (\w+)/.exec(n);
    return m ? `${m[2]}-density ${m[1] === 'Residential' ? 'housing' : 'commercial zoning'}` : `${n.toLowerCase()} zoning`;
  }
  if (kind === 'ix' && id) return `${INTERCHANGES[id as InterchangeKind]?.name.toLowerCase() ?? id} interchanges`;
  if (kind === 'place' && id) return `${KINDS[id as BuildingKind]?.name.toLowerCase() ?? id}s`;
  return ({ 'junction:bigRoundabout': 'large roundabouts', 'transit:bus': 'bus routes', 'transit:metro': 'the subway', connect: 'Connect (ramps worked out for you)', terrain: 'terraforming' } as Record<string, string>)[key] ?? key;
}
