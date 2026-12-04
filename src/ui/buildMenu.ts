import type { ToolId } from '../input/tools';
import { ROAD_TYPES, type RoadTypeId } from '../net/roadTypes';
import type { SculptMode } from '../online/commands';
import type { FoliageKind } from '../world/foliage';
import { SCULPT_MODES, SHARED_CONNECT_COST, SHARED_LINE_COST, SHARED_PLACE, SHARED_PLACE_COST, SHARED_ROADS, SHARED_ROUNDABOUT_COST, SHARED_SUBDIVIDE_COST, SHARED_ZONES } from '../online/shared';
import { KINDS, type BuildingKind } from '../world/buildings';
import { ZONE_ORDER, ZONES, type ZoneGroup, type ZoneId } from '../world/zoning';
import { BUILD_SECTIONS } from './hudData';
import { buildingThumbs } from './thumbs';
import { makesText, UTILITY_SERVICES, utilityModels } from './utilityMenu';
import type { SizeId } from '../world/sizes';

/**
 * The shared world's Build menu (sharedShell.ts), laid out like a map app's: a grid of round category icons,
 * and under each a list of what it holds, a picture, a name and a line about it. Every kind of thing the
 * single-player game builds is listed; what the shared world's server doesn't take yet (SHARED_ROADS,
 * SHARED_PLACE and SHARED_TRANSIT) is shown greyed, so widening those lists is all it takes to offer it.
 */

/** The transit tools the shared world runs. */
export const SHARED_TRANSIT: ToolId[] = ['busRoute', 'tramRoute', 'metroLine', 'railLine'];

export interface BuildItem {
  id: string;
  label: string;
  /** The line under the name. */
  sub: string;
  /** What the bar at the bottom says while it is in hand. */
  hint: string;
  road?: RoadTypeId;
  zone?: ZoneId | 'none';
  tool?: ToolId;
  /** What the Plant tool puts down (or 'clear'). */
  foliage?: FoliageKind | 'clear';
  /** A building: its picture is drawn (thumbs.ts). */
  kind?: BuildingKind;
  /** The size it is placed at (a utility's entry is one model at one size: see utilityMenu.ts). */
  size?: SizeId;
  /** A row that opens another list (Utilities' Power, Water...): that category's id. */
  cat?: string;
  /** The energy it takes ('' when that depends on the length). */
  cost: string;
  /** The server takes it. */
  allowed: boolean;
  /** The bulldozer, underground already. */
  dig?: true;
  /** Not something a blueprint holds. */
  noDraft?: true;
  /** Its own picture (svg paths, 20 x 20), in place of its category's. */
  icon?: string;
  /** The heading it is listed under (zones: Homes, Shops, Jobs); 'Undo' draws a plain divider. */
  group?: ZoneGroup | 'Undo';
  /** Not one of the basics: listed under "More" at the foot of its list, out of a newcomer's way. */
  more?: true;
}

/** 'city': the three a whole city is built with (roads, zones, terrain); 'detail': the rest, for building it up by hand. */
export type BuildGroup = 'city' | 'detail';
export interface BuildCategory {
  id: string; name: string; color: string; icon: string; items: BuildItem[]; group: BuildGroup;
  /** A list opened from a row of another (its back arrow goes there), not from the front page. */
  parent?: string;
}

/** The menu's two groups, in order, with the heading over each. */
export const BUILD_GROUPS: { id: BuildGroup; name: string; blurb: string }[] = [
  { id: 'city', name: 'Build a city', blurb: 'Lay roads, zone along them and shape the land: the city builds itself' },
  { id: 'detail', name: 'Detailed builds', blurb: 'Transit, services and buildings, placed by hand' },
];

/** What placing one costs ('' for what the shared world doesn't place). */
const placeCost = (k: string) => String((SHARED_PLACE_COST as Record<string, number>)[k] ?? '');

/** The Highway row: the shared world's highways get their ramps as they are drawn (online/junctions.ts). */
const HIGHWAY_SUB = "Divided highway, no driveways. It goes over the roads it crosses, with ramps at each (or bridge only); tap a junction's pin to change it.";
const ROAD_ICON = '<path d="M6 2 3 18M14 2l3 16"/><path d="M10 3v2.5M10 8.5v3M10 14.5v3"/>';
const ZONE_ICON = '<rect x="2.5" y="2.5" width="6.5" height="6.5" rx="1.5"/><rect x="11" y="2.5" width="6.5" height="6.5" rx="1.5"/><rect x="2.5" y="11" width="6.5" height="6.5" rx="1.5"/><rect x="11" y="11" width="6.5" height="6.5" rx="1.5"/>';
const TERRAIN_ICON = '<path d="M1.5 17 7.5 6l4 7 2-3 5 7z"/>';
const TRANSIT_ICON = '<rect x="3" y="3" width="14" height="11.5" rx="2.5"/><path d="M3 9h14M6.5 14.5v2M13.5 14.5v2"/>';
/** Each section's colour, like the map app's category circles. */
const COLORS: Record<string, string> = {
  Roads: '#5f6b7d', Zones: '#2e9d4f', Transit: '#1a73e8', Services: '#d93f35', Utilities: '#e8a213', Leisure: '#1e8e5a',
  Parking: '#3c6fd6', Terrain: '#9a7442', Homes: '#e0703a', Shops: '#c2408f', Offices: '#7a5bd0', Industry: '#795c45', Terminals: '#12839b',
};

/** The roads a newcomer needs; the rest of the list (and every tool for changing roads) goes under "More". */
const BASIC_ROADS = new Set(['road:street', 'road:avenue', 'road:highway', 'roundabout']);
const basics = (items: BuildItem[], basic: (i: BuildItem) => boolean): BuildItem[] => items.map((i) => (basic(i) ? i : { ...i, more: true as const }));

const roads = (): BuildItem[] => basics(roadList(), (i) => BASIC_ROADS.has(i.id));
const roadList = (): BuildItem[] => [
  ...Object.values(ROAD_TYPES).filter((t) => !t.hidden && t.id !== 'ramp').map((t) => ({
    id: `road:${t.id}`, label: t.name, sub: t.id === 'highway' ? HIGHWAY_SUB : t.blurb, road: t.id, cost: '1 per 100 m', allowed: SHARED_ROADS.includes(t.id),
    hint: t.id === 'highway' ? 'Drag along the map to draw a highway. Tap a pin to change a junction.' : `Drag along the map to draw ${t.id === 'avenue' ? 'an avenue' : `a ${t.name.toLowerCase()}`}.`,
  })),
  // A junction rebuilt as a one-way ring, in one tap (World.makeRoundabout): its roads yours (and, signed in, a guest's or the map's).
  { id: 'roundabout', label: 'Roundabout', sub: 'Turns a junction into a one-way ring. Entering traffic gives way, so it rarely jams.', tool: 'roundabout' as ToolId,
    cost: String(SHARED_ROUNDABOUT_COST.small), allowed: true, noDraft: true as const,
    hint: 'Tap a junction where three or more roads meet: it becomes a roundabout.', icon: '<circle cx="10" cy="10" r="4"/><path d="M10 2v4M10 14v4M2 10h4"/>' },
  { id: 'bigRoundabout', label: 'Large roundabout', sub: 'A wider two-lane ring for busy junctions. Needs more room.', tool: 'bigRoundabout' as ToolId,
    cost: String(SHARED_ROUNDABOUT_COST.large), allowed: true, noDraft: true as const,
    hint: 'Tap a junction where three or more roads meet: it becomes a two-lane roundabout.', icon: '<circle cx="10" cy="10" r="5"/><circle cx="10" cy="10" r="2"/><path d="M10 1v4M10 15v4M1 10h4"/>' },
  // Ramps between a highway and the roads beside or across it, worked out for you (world/autoInterchange.ts).
  { id: 'connect', label: 'Connect to a highway', sub: 'Ramps worked out for you: roads across a highway, or running beside it.', tool: 'connect' as ToolId, cost: String(SHARED_CONNECT_COST), allowed: true, noDraft: true as const,
    hint: 'Tap a highway, then each road to join to it. The ramps show in blue; Build ramps builds them.', icon: '<path d="M6 2v16"/><path d="M15 2C15 8 6 9 6 15"/>' },
  // (the bulldozer, underground already: the first thing to look for with a tunnel to take away, and here is where it is looked for)
  { id: 'digTunnel', label: 'Remove a tunnel', sub: 'Take away a tunnel you built. Whatever stands above it stays.', tool: 'bulldoze' as ToolId, dig: true, cost: 'free', allowed: true, noDraft: true,
    hint: 'Tap a tunnel to take all of it, or box part of it. What stands above stays.', icon: '<path d="M2 16a8 8 0 0 1 16 0"/><path d="M6 16a4 4 0 0 1 8 0"/><path d="m3 4 4 4M7 4 3 8"/>' },
  // Changing a road already there: yours (and, signed in, a guest's).
  { id: 'addLane', label: 'Widen a road', sub: 'One more lane on a road you built (or, signed in, a guest built).', tool: 'addLane' as ToolId, cost: '1', allowed: true, noDraft: true as const,
    hint: 'Tap a road you built (or, signed in, a guest built) to give it one more lane.', icon: '<path d="M5 2 2 18M15 2l3 16"/><path d="M10 6v8M6 10h8"/>' },
  { id: 'removeLane', label: 'Narrow a road', sub: 'One lane fewer on a road you built (or, signed in, a guest built).', tool: 'removeLane' as ToolId, cost: '1', allowed: true, noDraft: true as const,
    hint: 'Tap a road you built (or, signed in, a guest built) to take a lane away.', icon: '<path d="M5 2 2 18M15 2l3 16"/><path d="M6 10h8"/>' },
  { id: 'oneWay', label: 'One-way', sub: 'Every lane the same way; tap again to turn it round, again for two-way.', tool: 'oneWay' as ToolId, cost: '1', allowed: true, noDraft: true as const,
    hint: 'Tap a road you built (or, signed in, a guest built): one-way, then turned round, then two-way again.', icon: '<path d="M3 10h13"/><path d="m12 6 4 4-4 4"/>' },
  // Grab a road and drag it (world/moveRoad.ts): roads joined to it bend to follow, what stands along it goes with it.
  { id: 'move', label: 'Move a road', sub: 'Drag a road you built somewhere else. Roads joined to it follow; its zoning and buildings go with it.', tool: 'move' as ToolId, cost: '2', allowed: true, noDraft: true as const,
    hint: 'Press on a road you built and drag it where it should go. Press on a junction or a dead end to move just that point. It snaps to roads, right angles and straight lines (Shift: free).', icon: '<path d="M4 6h12M4 14h12" stroke-dasharray="2 2"/><path d="M10 2v16M7 5l3-3 3 3M7 15l3 3 3-3"/>' },
];

/** Every zone, none folded under More: they are few, and the group headings (Homes, Shops, Offices, Industry and farms) make each easy to find. */
const zones = (): BuildItem[] => [
  ...ZONE_ORDER.map((z) => ({ id: `zone:${z}`, label: ZONES[z].name, group: ZONES[z].group, sub: ZONES[z].blurb, zone: z, cost: '1', allowed: SHARED_ZONES.includes(z),
    hint: 'Paint along a street, either side, and the city builds there.' })),
  { id: 'zone:none', label: 'Clear zoning', group: 'Undo' as const, sub: 'Take away zoning you painted (or, signed in, a guest painted). What is built stays.', zone: 'none' as const, cost: 'free', allowed: true, hint: 'Paint along a street to clear zoning you painted (or, signed in, a guest painted).' },
];

const TRANSIT: { tool: ToolId; label: string; sub: string; hint: string }[] = [
  { tool: 'busRoute', label: 'Bus route', sub: 'Stops along the streets; the buses go round them.', hint: 'Tap stops along the streets, then the first one again (or Finish) to start the buses. Loop joins the last stop back to the first; Line runs end to end and back.' },
  { tool: 'tramRoute', label: 'Tram line', sub: 'Rails in the road. Carries three busloads.', hint: 'Tap stops along the streets, then the first one again (or Finish) to open it. Loop joins the last stop back to the first; Line runs end to end and back.' },
  { tool: 'metroLine', label: 'Subway', sub: 'Underground, out of the traffic.', hint: 'Tap stations, then the first one again (or Finish) to open it. Loop joins the last station back to the first; Line runs end to end and back.' },
  { tool: 'railLine', label: 'Railway', sub: 'People and freight on their own track.', hint: 'Tap stations, then the first one again to close the loop.' },
];

/** The terrain brushes: drag to paint (one finger on a phone; two move the map), in the size picked over the tool bar. */
const TERRAIN: { mode: SculptMode; label: string; sub: string; icon: string }[] = [
  { mode: 'raise', label: 'Raise', sub: 'Build the ground up into hills. Go over it again to go higher.', icon: '<path d="M2 17 8 9l3.5 4.5L13.5 11 18 17z"/><path d="M15 2v5.5M12.5 4.5 15 2l2.5 2.5"/>' },
  { mode: 'lower', label: 'Lower', sub: 'Take hills down, back to the plain.', icon: '<path d="M2 17 8 11l3.5 3 2-1.5L18 17z"/><path d="M15 2v5.5M12.5 5 15 7.5 17.5 5"/>' },
  { mode: 'flatten', label: 'Flatten', sub: 'Level the ground to the height where you start.', icon: '<path d="M2 14.5h16"/><path d="M2 10c2.5-3.5 4-3.5 6 0"/><path d="M12 10c2-3.5 3.5-3.5 6 0"/><path d="M10 3v4"/>' },
  { mode: 'smooth', label: 'Smooth', sub: 'Ease out bumps and steep slopes.', icon: '<path d="M2 13c3-6 5-6 8 0s5 6 8 0"/>' },
  { mode: 'fill', label: 'Fill in land', sub: 'Turn water into dry land.', icon: '<path d="M2 15.5c2-1.5 4-1.5 6 0s4 1.5 6 0 3-1 4-.5"/><path d="M10 2.5v8M7 7.5l3 3 3-3"/>' },
  { mode: 'dig', label: 'Dig water', sub: 'Dig out ponds, lakes and canals.', icon: '<path d="M2 15.5c2-1.5 4-1.5 6 0s4 1.5 6 0 3-1 4-.5"/><path d="M14.5 2 9 8.5"/><path d="M6 7l4.5 4.5"/>' },
];
/** The planting brushes: painted like the terrain brushes; what is planted keeps off roads, buildings and water by itself. */
const PLANTS: { id: FoliageKind | 'clear'; label: string; sub: string; icon: string }[] = [
  { id: 'woods', label: 'Woods', sub: 'Broadleaf trees, a few of them turning.', icon: '<path d="M10 18v-6"/><circle cx="10" cy="7.5" r="5"/>' },
  { id: 'pines', label: 'Pines', sub: 'A stand of conifers.', icon: '<path d="M10 18v-3"/><path d="M10 2 5 9h2.5L4 15h12l-3.5-6H15z"/>' },
  { id: 'bushes', label: 'Bushes', sub: 'Low shrubs and hedges.', icon: '<path d="M2 16c0-3 2-5 4.5-5 .7-2 2-3 3.5-3s2.8 1 3.5 3c2.5 0 4.5 2 4.5 5z"/>' },
  { id: 'flowers', label: 'Flowers', sub: 'Beds of wildflowers.', icon: '<path d="M10 18v-7"/><circle cx="10" cy="7" r="2"/><path d="M10 2.5V5M10 9v2M5.5 7H8M12 7h2.5M6.8 3.8l1.8 1.8M11.4 8.4l1.8 1.8M13.2 3.8l-1.8 1.8M8.6 8.4l-1.8 1.8"/>' },
  { id: 'clear', label: 'Clear trees', sub: 'Take trees and plants away, wild or your own. Roads and buildings stay.', icon: '<path d="M4 16 16 4"/><path d="M10 18v-4"/><path d="M5.5 9a4.5 4.5 0 0 1 7-3.5M15 8a4.5 4.5 0 0 1-3.5 5"/>' },
];
/** Is this tool one of the terrain brushes (which come in S, M and L)? */
export const isSculpt = (tool: ToolId | undefined): tool is SculptMode => !!tool && (SCULPT_MODES as readonly string[]).includes(tool);

/** Every category, in the menu's order: the city group (roads, zones, terrain) first, then the detailed builds. */
export function buildCategories(): BuildCategory[] {
  // Utilities: Power, Water, Wastewater and Trash, and under each every plant at every size (utilityMenu.ts).
  const util = (c: BuildCategory): BuildCategory[] => c.id !== 'utilities' ? [c] : [
    { ...c, items: UTILITY_SERVICES.map((v): BuildItem => ({ id: `svc:${v.id}`, label: v.name, sub: v.blurb, icon: v.icon, cat: `util-${v.id}`, cost: '', allowed: v.kinds.some((k) => SHARED_PLACE.includes(k)), hint: '' })) },
    ...UTILITY_SERVICES.map((v): BuildCategory => ({
      id: `util-${v.id}`, name: v.name, color: c.color, icon: v.icon, group: 'detail', parent: c.id,
      items: utilityModels(v).map((m): BuildItem => ({
        id: m.key, label: m.name, sub: makesText(v, m), tool: m.kind, kind: m.kind, size: m.size, cost: placeCost(m.kind), allowed: SHARED_PLACE.includes(m.kind),
        hint: `Tap beside a street to place ${/^[aeiou]/i.test(m.name) ? 'an' : 'a'} ${m.name.toLowerCase()}.${m.kind === 'hydro' ? ' It has to back onto a river or lake.' : ''}`,
      })),
    })),
  ];
  const sections = BUILD_SECTIONS.map((s) => ({
    id: s.name.toLowerCase(), name: s.name, color: COLORS[s.name] ?? '#5f6b7d', icon: s.icon, group: 'detail' as const,
    items: s.kinds.map((k): BuildItem => k === 'subdivide'
      ? { id: 'subdivide', label: 'Subdivision', sub: 'Lines a street with houses, both sides.', tool: 'subdivide', cost: String(SHARED_SUBDIVIDE_COST), allowed: true, hint: 'Tap a street to line it with houses.' }
      : { id: k, label: KINDS[k].name, sub: KINDS[k].jobs ? `${KINDS[k].jobs} jobs` : KINDS[k].households ? `${KINDS[k].households} homes` : 'Makes the homes round it nicer', tool: k, kind: k, cost: placeCost(k), allowed: SHARED_PLACE.includes(k), hint: `Tap beside a street to place ${/^[aeiou]/i.test(KINDS[k].name) ? 'an' : 'a'} ${KINDS[k].name.toLowerCase()}.` }),
  }));
  return [
    { id: 'roads', name: 'Roads', color: COLORS.Roads, icon: ROAD_ICON, items: roads(), group: 'city' },
    { id: 'zones', name: 'Zones', color: COLORS.Zones, icon: ZONE_ICON, items: zones(), group: 'city' },
    { id: 'terrain', name: 'Terrain', color: COLORS.Terrain, icon: TERRAIN_ICON, group: 'city', items: TERRAIN.map((t) => ({ id: t.mode, label: t.label, sub: t.sub, tool: t.mode, icon: t.icon, cost: '1', allowed: true, noDraft: true as const,
      hint: `Drag to ${t.label.toLowerCase()}. Someone else's roads and buildings, and the ground under them, are left as they are.` } as BuildItem)).concat(PLANTS.map((f): BuildItem => ({ id: `plant-${f.id}`, label: f.label, sub: f.sub, tool: 'plant', foliage: f.id, icon: f.icon, cost: '1', allowed: true, noDraft: true,
      hint: f.id === 'clear' ? 'Drag to clear trees. Roads and buildings stay, and what someone else planted is left as it is.' : `Drag to plant ${f.label.toLowerCase()}. They only take on open ground: roads, buildings and water stay bare, and what someone else planted is left as it is.` }))) },
    { id: 'transit', name: 'Transit', color: COLORS.Transit, icon: TRANSIT_ICON, group: 'detail', items: TRANSIT.map((t) => ({ id: t.tool, label: t.label, sub: t.sub, hint: t.hint, tool: t.tool, cost: t.tool === 'busRoute' ? String(SHARED_LINE_COST.bus) : t.tool === 'tramRoute' ? String(SHARED_LINE_COST.tram) : `${SHARED_LINE_COST.perStation} a station`, allowed: SHARED_TRANSIT.includes(t.tool), noDraft: true as const })) },
    ...sections.flatMap(util),
  ];
}

/** The tools that aren't in any category: at the foot of the menu. */
export const BULLDOZE: BuildItem = { id: 'bulldoze', label: 'Bulldoze', sub: 'Take away something you made. You can bulldoze only your own work and, signed in, a guest\'s.', tool: 'bulldoze', cost: 'free', allowed: true, noDraft: true, hint: 'Tap something you made to take it away (your own work and, signed in, a guest\'s). Lower reaches tunnels.' };

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const pics = new Map<string, string>();
/** The key a building's picture is kept under: its kind, or kind@size for a model at another size. */
const picKey = (i: BuildItem) => (i.kind && i.size && i.size !== 'medium' ? `${i.kind}@${i.size}` : i.kind);
let drawing = false;

/** The front page's first row: the five things a town starts with, one tap each to take up (the tour rings them too). */
export const START_HERE: { id: string; label: string; color: string; icon: string }[] = [
  { id: 'road:street', label: 'Street', color: COLORS.Roads, icon: ROAD_ICON },
  { id: 'zone:res-low', label: 'Houses', color: '#e0703a', icon: '<path d="M3 9.5 10 3.5l7 6V17H3z"/><path d="M8 17v-4.5h4V17"/>' },
  { id: 'zone:com-low', label: 'Shops', color: COLORS.Shops, icon: '<path d="M4 7h12l-1 10H5z"/><path d="M7.5 7V5.5a2.5 2.5 0 0 1 5 0V7"/>' },
  { id: 'zone:office', label: 'Jobs', color: COLORS.Offices, icon: '<rect x="4" y="2.5" width="12" height="15" rx="1.5"/><path d="M7.5 6h1.5M11 6h1.5M7.5 9.5h1.5M11 9.5h1.5M8.5 17.5V14h3v3.5"/>' },
  { id: 'park', label: 'Park', color: COLORS.Leisure, icon: '<path d="M10 18v-6"/><circle cx="10" cy="7.5" r="5"/>' },
];

/** The menu's front page: "Start here", then the category circles, in two groups (BUILD_GROUPS), each under its heading. */
export function categoryGrid(cats: BuildCategory[]): string {
  const all = cats.flatMap((c) => c.items), there = (id: string) => all.some((i) => i.id === id && i.allowed);
  const quick = START_HERE.filter((q) => there(q.id));
  const start = quick.length ? `<section class="sw-group sw-group-start"><h4>Start here<small>A street, homes beside it, then shops, jobs and a park</small></h4><div class="sw-cats sw-quick">${quick.map((q) => `<button type="button" data-t="${q.id}"><span class="sw-dot" style="background:${q.color}"><svg viewBox="0 0 20 20" class="line">${q.icon}</svg></span><b>${q.label}</b></button>`).join('')}</div></section>` : '';
  return start + categoryGroups(cats);
}

function categoryGroups(cats: BuildCategory[]): string {
  const dot = (c: BuildCategory) => {
    const n = c.items.filter((i) => i.allowed).length;
    return `<button type="button" data-cat="${c.id}"${n ? '' : ' class="soon"'}><span class="sw-dot" style="background:${c.color}"><svg viewBox="0 0 20 20" class="line">${c.icon}</svg></span><b>${c.name}</b></button>`;
  };
  return BUILD_GROUPS.map((g) => {
    const in_ = cats.filter((c) => c.group === g.id && !c.parent);
    return in_.length ? `<section class="sw-group sw-group-${g.id}"><h4>${g.name}<small>${g.blurb}</small></h4><div class="sw-cats">${in_.map(dot).join('')}</div></section>` : '';
  }).join('');
}

/** One category's list. */
export function itemList(c: BuildCategory, active: string | null): string {
  const pic = (i: BuildItem) => i.kind
    ? `<span class="sw-pic">${pics.has(picKey(i)!) ? `<img alt="" src="${pics.get(picKey(i)!)}">` : ''}</span>`
    : i.zone ? `<span class="sw-pic"><i class="sw-swatch" style="background:${i.zone === 'none' ? '#fff' : ZONES[i.zone].color}"></i></span>`
    : `<span class="sw-pic"><span class="sw-dot" style="background:${c.color}"><svg viewBox="0 0 20 20" class="line">${i.icon ?? c.icon}</svg></span></span>`;
  // (what the server takes first; a list under headings keeps its order, so each item stays under its heading)
  const all = c.items.some((i) => i.group) ? [...c.items] : [...c.items].sort((a, b) => Number(b.allowed) - Number(a.allowed));
  const rows = all.filter((i) => !i.more), extra = all.filter((i) => i.more);
  // (buildings carry no price tag: only roads, zones and transit show what they take)
  const tag = (i: BuildItem) => i.allowed && i.cost && !i.kind && i.id !== 'subdivide';
  // a heading wherever the group changes (zones: Homes, Shops, Offices, Industry and farms; 'Undo' is a bare divider)
  const head = (i: BuildItem, k: number) => (i.group && i.group !== rows[k - 1]?.group ? `<h5 class="sw-group${i.group === 'Undo' ? ' sw-group-rule' : ''}">${i.group === 'Undo' ? '' : esc(i.group)}</h5>` : '');
  const row = (i: BuildItem) => (i.cat
    ? `<button type="button" data-cat="${i.cat}" class="sw-sub${i.allowed ? '' : ' soon'}">${pic(i)}<span class="sw-itext"><b>${esc(i.label)}</b><small>${esc(i.sub)}</small></span><svg viewBox="0 0 24 24" class="line sw-go"><path d="M9 6l6 6-6 6"/></svg></button>`
    : `<button type="button" data-t="${i.id}" class="${i.allowed ? '' : 'soon'}${i.id === active ? ' on' : ''}"${i.noDraft ? ' data-nodraft' : ''}${i.kind ? ` data-pic="${picKey(i)}"` : ''}${i.allowed ? '' : ' aria-disabled="true"'}>
    ${pic(i)}<span class="sw-itext"><b>${esc(i.label)}</b><small>${i.allowed ? esc(i.sub) : 'Not in the shared world yet'}</small></span>${tag(i) ? `<span class="sw-cost">${i.cost === 'free' ? 'Free' : `<svg viewBox="0 0 24 24"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>${esc(i.cost)}`}</span>` : ''}</button>`);
  // (the rest, folded away under the basics: open while one of them is in hand)
  const more = extra.length ? `<details class="sw-more"${extra.some((i) => i.id === active) ? ' open' : ''}><summary>More ${esc(c.name.toLowerCase())} <small>${extra.length}</small></summary>${extra.map((i) => row(i)).join('')}</details>` : '';
  return `<div class="sw-items">${rows.map((i, k) => head(i, k) + row(i)).join('')}${more}</div>`;
}

/** Draw the buildings' pictures into a list (once each: they are kept). */
export function fillPictures(root: HTMLElement, c: BuildCategory): void {
  const want = c.items.flatMap((i) => (i.kind && !pics.has(picKey(i)!) ? [picKey(i)!] : []));
  if (!want.length || drawing) return;
  drawing = true;
  let left = want.length;
  buildingThumbs(want, (kind, url) => {
    pics.set(kind, url);
    root.querySelectorAll<HTMLElement>(`[data-pic="${kind}"] .sw-pic`).forEach((p) => { p.innerHTML = `<img alt="" src="${url}">`; });
    if (--left === 0) drawing = false;
  });
  // (no WebGL for the pictures, or one failed: let a later opening try again)
  setTimeout(() => { drawing = false; }, 400 + 60 * want.length + 2000);
}
