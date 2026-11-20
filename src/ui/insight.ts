import * as THREE from 'three';
import { MAP_HALF, onMapResize } from '../config';
import { bez } from '../net/geometry';
import { type Building, type BuildingKind, centreOf, isHome, KINDS } from '../world/buildings';
import { demandWhy } from '../world/growth';
import { DENSITY_BANDS, densityGrid, densityPeople, densityT, perHectare } from '../world/density';
import { AMENITIES, BAND_AT, BANDS, WEALTHY_KEEP, WEALTHY_NEEDS, type DesireParts, DESIRE_KEYS, nearOf, PERK_CAP, PERKS, perksAt, POLL_CELL, type PlantUtility, SHORT_KEYS, unpackShorts, UTILITIES, type Utility } from '../world/living';

/** A distance in words: 350 m, 1.8 km. */
export const metres = (m: number) => (m >= 1000 ? `${m / 1000} km` : `${m} m`);
import type { World } from '../world/world';

/**
 * Seeing why the city is the way it is: the map views that colour the ground by what a home there
 * would get (desirability, services, leisure, utilities), the town's happiness broken into its parts,
 * and what is behind the demand meters. All of it is worked out here from the same rules the
 * simulation uses (world/living.ts, world/growth.ts), so the explanations can't drift from the game.
 */

export type FieldView = 'desire' | 'income' | 'services' | 'leisure' | 'utilities' | 'density';
export const isFieldView = (v: string): v is FieldView => v === 'desire' || v === 'income' || v === 'services' || v === 'leisure' || v === 'utilities' || v === 'density';

/** From bad (red) through middling (amber) to good (green), for t from 0 to 1. */
const RAMP = ['#d64541', '#f0a830', '#4cae4f'].map((c) => new THREE.Color(c));
function ramp(t: number, out = new THREE.Color()): THREE.Color {
  t = Math.max(0, Math.min(1, t));
  return t < 0.5 ? out.copy(RAMP[0]).lerp(RAMP[1], t * 2) : out.copy(RAMP[1]).lerp(RAMP[2], (t - 0.5) * 2);
}
const hex = (t: number) => `#${ramp(t).getHexString()}`;
/**
 * The income scale, from all low to all high: orange through a pale middle to deep blue. Orange and blue
 * are told apart with any kind of colour blindness, and the pale middle makes which side of it a patch is on
 * the first thing you see. (Orange, sky blue and deep blue used to run together once laid over the map.)
 */
const INCOME_STOPS = ['#e8590c', '#f7b267', '#f6f1e3', '#5aa9e6', '#0b3d91'];
const INCOME_RGB = INCOME_STOPS.map((c) => new THREE.Color(c));
/** The income bands (low, middle, high): the two ends and the middle of the scale. */
export const BAND_COLORS = [INCOME_STOPS[0], INCOME_STOPS[2], INCOME_STOPS[4]] as const;
/** The colour for an average band from 0 (all low) to 2 (all high), blending between neighbouring stops. */
export function bandColor(t: number, out = new THREE.Color()): THREE.Color {
  t = Math.max(0, Math.min(2, t)) * 2;
  const k = Math.min(INCOME_RGB.length - 2, Math.floor(t));
  return out.copy(INCOME_RGB[k]).lerp(INCOME_RGB[k + 1], t - k);
}

/** Per 100 m cell: households in each income band (the Income view; cells with no homes are left out). */
export function incomeCells(world: World): Map<number, [number, number, number]> {
  const cells = new Map<number, [number, number, number]>();
  for (const b of world.buildings.values()) {
    if (!isHome(b.kind) || !b.households) continue;
    const c = centreOf(b), i = Math.floor((c.x + MAP_HALF) / POLL_CELL), j = Math.floor((c.y + MAP_HALF) / POLL_CELL);
    if (i < 0 || j < 0 || i >= GN || j >= GN) continue;
    const k = j * GN + i, n = cells.get(k) ?? cells.set(k, [0, 0, 0]).get(k)!;
    n[b.wealth ?? 1] += b.households;
  }
  return cells;
}

const UTILITY_COLOR: Record<Utility, string> = { power: '#f2c230', water: '#3d9be0', waste: '#9a7448', sewage: '#7a8f4e' };

/** Desirability 25 or under shows as the worst red, 80 or over as the best green. */
const desireT = (d: number) => (d - 25) / 55;

/** The homes that count as "your town": on your land in the shared region, every home anywhere else. */
export function townHomes(world: World): Building[] {
  const plots = world.plots, out: Building[] = [];
  for (const b of world.buildings.values()) if (isHome(b.kind) && (!plots || plots.ownerAt(centreOf(b)) === plots.me)) out.push(b);
  return out;
}

/** A home that isn't there: what one built at p would score (the street outside it is taken as quiet). */
const siteAt = (p: { x: number; y: number }) => ({ kind: 'house', ox: p.x, oy: p.y, vx: 0, vy: 0, d: 0 }) as unknown as Building;
const total = (q: DesireParts) => Math.max(0, Math.min(100, q.base + q.pollution + q.ground + q.noise + q.traffic + q.commute + q.amenities + q.services + q.leisure + q.utilities));

let GN = Math.ceil((MAP_HALF * 2) / POLL_CELL);
onMapResize(() => { GN = Math.ceil((MAP_HALF * 2) / POLL_CELL); });

/** The cells anything stands on or runs through, and their neighbours: the views colour only the built-up map. */
function builtUp(world: World): Uint8Array {
  const mark = new Uint8Array(GN * GN), at = (x: number, y: number) => {
    const i = Math.floor((x + MAP_HALF) / POLL_CELL), j = Math.floor((y + MAP_HALF) / POLL_CELL);
    if (i >= 0 && j >= 0 && i < GN && j < GN) mark[j * GN + i] = 1;
  };
  for (const b of world.buildings.values()) { const c = centreOf(b); at(c.x, c.y); }
  for (const s of world.net.segs.values()) {
    const c = world.net.cubic(s), n = Math.max(1, Math.ceil(Math.hypot(c.p3.x - c.p0.x, c.p3.y - c.p0.y) / 50));
    for (let k = 0; k <= n; k++) { const p = bez(c, k / n); at(p.x, p.y); }
  }
  const out = new Uint8Array(GN * GN);
  for (let j = 0; j < GN; j++) for (let i = 0; i < GN; i++) {
    if (!mark[j * GN + i]) continue;
    for (let b = Math.max(0, j - 1); b <= Math.min(GN - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(GN - 1, i + 1); a++) out[b * GN + a] = 1;
  }
  return out;
}

/**
 * One of the "what a home here would get" views, as a sheet of coloured cells over the built-up map.
 * (The pollution field should be fresh: survey it first.)
 */
export function buildFieldOverlay(world: World, view: FieldView, avgTrip: number): THREE.Mesh {
  if (view === 'density') return buildDensityOverlay(world);
  const L = world.living, near = nearOf(world.buildings.values()), inp = { segVolume: new Map<number, number>(), avgTrip };
  const col = new THREE.Color();
  // Utilities: the cells a plant stands on, in its utility's colour (supply goes round the region by grid, not by pipe;
  // each plant serves its owner's town first, so the rest of the ground is tinted by how well its own town is served).
  const plant = new Map<number, Utility>();
  if (view === 'utilities') for (const b of world.buildings.values()) {
    const u = (Object.keys(UTILITIES) as Utility[]).find((k) => UTILITIES[k].kind === b.kind);
    const c = centreOf(b), i = Math.floor((c.x + MAP_HALF) / POLL_CELL), j = Math.floor((c.y + MAP_HALF) / POLL_CELL);
    if (u && i >= 0 && j >= 0 && i < GN && j < GN) plant.set(j * GN + i, u);
  }
  // Income: only the cells where people live, each in the blend of its households' bands.
  const income = view === 'income' ? incomeCells(world) : null;
  const mask = builtUp(world), pos: number[] = [], rgba: number[] = [];
  for (let j = 0; j < GN; j++) for (let i = 0; i < GN; i++) {
    const k = j * GN + i;
    if (!mask[k] || (income && !income.has(k))) continue;
    const p = { x: -MAP_HALF + (i + 0.5) * POLL_CELL, y: -MAP_HALF + (j + 0.5) * POLL_CELL };
    let a = 0.42;
    if (income) { const [lo, mid, hi] = income.get(k)!; bandColor((mid + 2 * hi) / (lo + mid + hi), col); a = 0.8; }
    else if (view === 'desire') ramp(desireT(total(L.parts(siteAt(p), inp, near))), col);
    else if (view === 'services') ramp(perksAt(p, near).services / PERK_CAP.services, col);
    else if (view === 'leisure') ramp(perksAt(p, near).leisure / PERK_CAP.leisure, col);
    else if (plant.has(k)) { col.set(UTILITY_COLOR[plant.get(k)!]); a = 0.85; }
    else { const cov = L.coverageAt(p); ramp(cov === 1 ? 1 : cov * 0.6, col); a = 0.3; }
    const x0 = p.x - POLL_CELL / 2, y0 = p.y - POLL_CELL / 2, x1 = x0 + POLL_CELL, y1 = y0 + POLL_CELL, h = 0.7;
    pos.push(x0, h, -y0, x1, h, -y0, x1, h, -y1, x0, h, -y0, x1, h, -y1, x0, h, -y1);
    for (let n = 0; n < 6; n++) rgba.push(col.r, col.g, col.b, a);
  }
  return cellSheet(pos, rgba);
}

/** From pale (a few houses) through amber to deep plum (towers), for t from 0 to 1. */
const DENSE = ['#fff3c4', '#f59a3c', '#a3245a', '#4a1050'].map((c) => new THREE.Color(c));
function denseRamp(t: number, out = new THREE.Color()): THREE.Color {
  t = Math.max(0, Math.min(1, t)) * (DENSE.length - 1);
  const k = Math.min(DENSE.length - 2, Math.floor(t));
  return out.copy(DENSE[k]).lerp(DENSE[k + 1], t - k);
}

/** The density view: each hectare with anyone living or working on it, from pale to deep. Empty land stays clear. */
function buildDensityOverlay(world: World): THREE.Mesh {
  const g = densityGrid(world.buildings.values(), MAP_HALF), col = new THREE.Color(), pos: number[] = [], rgba: number[] = [];
  for (let j = 0; j < g.n; j++) for (let i = 0; i < g.n; i++) {
    const k = j * g.n + i;
    if (g.count[k] <= 0) continue;
    const t = densityT(perHectare(g, k));
    denseRamp(t, col);
    const x0 = -g.half + i * g.cell, y0 = -g.half + j * g.cell, x1 = x0 + g.cell, y1 = y0 + g.cell, h = 0.7, a = 0.4 + 0.35 * t;
    pos.push(x0, h, -y0, x1, h, -y0, x1, h, -y1, x0, h, -y0, x1, h, -y1, x0, h, -y1);
    for (let n = 0; n < 6; n++) rgba.push(col.r, col.g, col.b, a);
  }
  return cellSheet(pos, rgba);
}

/** The key to the density view: each band's colour, and what share of the town's homes and jobs is in it. */
function densityLegend(world: World): Legend {
  // (online, the region's as the server counts them: this browser only has the buildings near the view)
  const people = world.living.summary?.density ?? densityPeople(densityGrid(world.buildings.values(), MAP_HALF)), all = people.reduce((a, b) => a + b, 0);
  // Each band's swatch is the colour of a hectare in the middle of it (the top one: just over its floor).
  const mid = [300, 110, 30, 6];
  return {
    title: 'Homes and jobs per hectare',
    rows: DENSITY_BANDS.map((band, n) => ({ color: `#${denseRamp(densityT(mid[n])).getHexString()}`, label: band.label, figure: `${all ? Math.round((people[n] / all) * 100) : 0}%` })),
    note: `${Math.round(all).toLocaleString()} homes and jobs in all. A hectare is a 100 m square: a street of houses is about 10 to it, a block of flats or offices 100 or more. Land nobody lives or works on is left clear.`,
  };
}

/** A sheet of coloured cells just above the ground, drawn over the city. */
function cellSheet(pos: number[], rgba: number[]): THREE.Mesh {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(rgba, 4));
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  mesh.renderOrder = 2;
  mesh.frustumCulled = false;
  return mesh;
}

export interface Legend {
  title: string;
  /** A continuous scale drawn above the rows: its CSS gradient, and the words spaced evenly beneath it. */
  scale?: { css: string; ticks: string[] };
  rows: { color: string; label: string; figure: string }[];
  note?: string;
  /** Buttons under the key to show the view for something else instead (the Service reach view's services). */
  picks?: { id: string; label: string; on: boolean }[];
}

const homes = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'household' : 'households'}`;

/** The key to a field view: what the colours mean, and how many of the town's households are in each. */
export function fieldLegend(world: World, view: FieldView): Legend {
  if (view === 'density') return densityLegend(world);
  const town = townHomes(world), near = nearOf(world.buildings.values());
  const count = (test: (b: Building) => boolean) => town.filter(test).reduce((n, b) => n + b.households, 0);
  if (view === 'desire') return {
    title: 'Desirability',
    rows: [
      { color: hex(desireT(80)), label: 'Sought after (68+)', figure: homes(count((b) => (b.desire ?? 60) >= 68)) },
      { color: hex(desireT(55)), label: 'Fine (42 to 67)', figure: homes(count((b) => (b.desire ?? 60) >= 42 && (b.desire ?? 60) < 68)) },
      { color: hex(desireT(30)), label: 'Poor (under 42)', figure: homes(count((b) => (b.desire ?? 60) < 42)) },
    ],
    note: `What a new home on each patch would score, out of 100. ${BANDS[2]} households need 68, ${BANDS[1].toLowerCase()} 42. ${world.plots ? 'Click a home or a town for what is behind it.' : 'Press H for what is behind it.'}`,
  };
  if (view === 'income') {
    // (your town's households; with none yet, the whole region's, which the map shows too)
    const mine = town.some((b) => b.households > 0);
    const n = mine ? [0, 1, 2].map((band) => town.filter((b) => (b.wealth ?? 1) === band).reduce((m, b) => m + b.households, 0)) : world.living.bands, all = n[0] + n[1] + n[2];
    const share = (k: number) => (all ? `${Math.round((n[k] / all) * 100)}% · ` : '') + n[k].toLocaleString();
    return {
      title: world.plots ? (mine ? 'Income: your town' : 'Income: the region') : 'Income',
      scale: { css: `linear-gradient(to right, ${INCOME_STOPS.join(', ')})`, ticks: ['Low', 'Middle', 'High'] },
      rows: [2, 1, 0].map((k) => ({ color: BAND_COLORS[k], label: BANDS[k], figure: share(k) })),
      note: `Orange: most households on that patch are low income. Blue: most are high. Pale: middle income, or a mix. The figures count households. A home moves up a band at desirability 42 (middle) or 68 (high), down if it falls below. High income also wants police, fire, a hospital, a school and a park well in reach. Click a home for its band and what it is missing.`,
    };
  }
  if (view === 'services' || view === 'leisure') {
    const cap = PERK_CAP[view], of = (b: Building) => perksAt(centreOf(b), near)[view];
    return {
      title: view === 'services' ? 'Police, fire and health' : 'Parks, sport and fun',
      rows: [
        { color: hex(1), label: `All ${cap} points`, figure: homes(count((b) => of(b) >= cap)) },
        { color: hex(0.5), label: 'Some', figure: homes(count((b) => of(b) > 0 && of(b) < cap)) },
        { color: hex(0), label: 'None in reach', figure: homes(count((b) => of(b) <= 0)) },
      ],
      note: (view === 'services' ? `Police and fire stations reach ${metres(PERKS.police!.within)}, a hospital ${metres(PERKS.hospital!.within)}.` : `A park reaches ${metres(PERKS.park!.within)}, sports fields ${metres(PERKS.sportsfield!.within)}, a cinema ${metres(PERKS.cinema!.within)}, an amusement park ${metres(PERKS.amusement!.within)} and a stadium ${metres(PERKS.stadium!.within)} (but nobody wants a stadium next door).`)
        + ' Homes in the nearer half of the reach get all the points, and fewer from there out. Green is fully covered.',
    };
  }
  return {
    title: 'Power, water, waste and sewage',
    rows: (Object.keys(UTILITIES) as Utility[]).map((u) => ({
      color: UTILITY_COLOR[u],
      label: UTILITIES[u].name,
      figure: legendFigure(world, u),
    })),
    note: world.plots
      ? 'In households. "You": what your town needs, what your own plants make, and what goes to or comes from the region. A plant serves the town whose land it stands on first; only what that town doesn\'t need goes to the rest of the region (plants on land nobody holds serve everyone alike). Where in a town it stands doesn\'t matter (except for the smoke). The ground is tinted by how well its town is served; a shortfall costs every home up to 35 desirability.'
      : 'Outside the shared region, power, water, waste and sewage are taken care of.',
  };
}

/** One utility's line in the Utilities key: your town's own figures (in the shared region), then the region's. */
function legendFigure(world: World, u: Utility): string {
  const L = world.living, n = (v: number) => Math.round(v).toLocaleString();
  const region = `${Math.round(L.coverage(u) * 100)}% · ${n(L.utilities[u].supply)} for ${n(L.utilities[u].demand)}`;
  if (!world.plots) return region;
  const me = world.plots.me, t = L.townUtilities.get(me)?.[u];
  const mine = t ? [`needs ${n(t.demand)}`, `makes ${n(t.supply)}`, t.supply - t.own >= 1 ? `${n(t.supply - t.own)} to region` : '', t.served - t.own >= 1 ? `${n(t.served - t.own)} from region` : ''].filter(Boolean).join(', ') : '';
  return `You ${Math.round(L.coverage(u, me) * 100)}%${mine ? ` <small>(${mine})</small>` : ''}<br>Region ${region}`;
}

/** The town's happiness: the average of each part of its homes' desirability, weighted by households. */
export function happiness(world: World, segVolume: Map<number, number>, avgTrip: number) {
  const L = world.living, town = townHomes(world), near = nearOf(world.buildings.values()), inp = { segVolume, avgTrip };
  const sum: DesireParts = { base: 0, pollution: 0, ground: 0, noise: 0, traffic: 0, commute: 0, amenities: 0, services: 0, leisure: 0, utilities: 0 };
  let n = 0, score = 0, poor = 0;
  const bands = [0, 0, 0];
  const short = Object.fromEntries(SHORT_KEYS.map((u) => [u, 0])) as Record<Utility, number>;
  for (const b of town) {
    const q = L.parts(b, inp, near), w = b.households;
    for (const u of SHORT_KEYS) short[u] += 100 * (1 - L.coverageAt(centreOf(b), u)) * w;
    for (const k of Object.keys(sum) as (keyof DesireParts)[]) sum[k] += q[k] * w;
    const d = total(q);
    score += d * w; n += w;
    if (d < 42) poor += w;
    bands[b.wealth ?? 1] += w;
  }
  const avg = Object.fromEntries(Object.entries(sum).map(([k, v]) => [k, n ? v / n : 0])) as unknown as DesireParts;
  for (const u of SHORT_KEYS) short[u] = n ? short[u] / n : 0;
  return { households: n, score: n ? score / n : 0, parts: avg, poor, bands, short };
}

/** What builds more of each utility, for the fix under "Power, water, waste". */
const UTILITY_BUILDS: Record<Utility, string> = {
  power: 'a power plant, wind turbines, solar panels, a dam, or for a city a nuclear plant',
  water: 'a waterworks, or for a city a water treatment plant',
  waste: 'a landfill, recycling centre or incinerator, or for a city a resource recovery park',
  sewage: 'a sewage works, or for a city a wastewater treatment plant',
};
/**
 * "Power, water, waste" broken into each utility: how much of what these homes' town needs reaches it (`short`:
 * percent that doesn't, by utility; see living.ts SHORT_KEYS), as one chip each, and what to build for the ones
 * running short (null when none is). Only the worst of power, water and waste costs points; sewage costs a few more.
 */
export function utilityBreakdown(short: Record<Utility, number>): { chips: string; fix: string | null; worst: Utility | null } {
  const served = (u: Utility) => Math.max(0, Math.min(100, Math.round(100 - short[u])));
  const shortOf = (u: Utility) => 100 - served(u);
  const chips = SHORT_KEYS.map((u) => {
    const s = shortOf(u);
    return `<span class="${s >= 10 ? 'bad' : s >= 1 ? 'mid' : 'ok'}" title="${UTILITIES[u].name}: ${served(u)}% of what these homes' town needs reaches it">${UTILITIES[u].name} ${s >= 1 ? `<b>${s}% short</b>` : 'OK'}</span>`;
  }).join('');
  const lacking = SHORT_KEYS.filter((u) => shortOf(u) >= 1).sort((a, b) => shortOf(b) - shortOf(a));
  const worst = lacking[0] ?? null;
  const fix = lacking.length
    ? lacking.map((u) => `<b>${UTILITIES[u].name}</b> is ${shortOf(u)}% short: build ${UTILITY_BUILDS[u]}.`).join(' ') + ' (Services, in the Build menu. Tap a plant to see what it makes against what the town needs.)'
    : null;
  return { chips, fix, worst };
}

/** Each part of desirability: how it is named, the best and worst it can be, and what to do about it. */
const PARTS: { k: Exclude<keyof DesireParts, 'base'>; name: string; best: number; worst: number; fix: string; drag: string; /** What to do, in plain words, for a newcomer: "To make people happier, ..." */ next: string }[] = [
  { k: 'pollution', name: 'Clean air', best: 0, worst: -55, fix: 'Homes downwind (east) of factories, power plants, landfills or a highway breathe their smoke. Zone homes upwind, or put the industry further off. <b>Views, Pollution</b> shows where.', drag: 'smog', next: 'move homes away from factories, power plants and highways, or put those further off.' },
  { k: 'ground', name: 'Clean ground', best: 0, worst: -20, fix: 'Landfills, industry and homes without a sewage works soil the ground nearby. Build a sewage works, and keep landfills away from homes. <b>Views, Ground</b> shows where.', drag: 'dirty ground', next: 'build a sewage works, and keep landfills away from homes.' },
  { k: 'noise', name: 'Quiet', best: 0, worst: -14, fix: 'Highways, busy stroads, industry and wind turbines are loud. Keep homes back from them, or calm the traffic in a district. <b>Views, Noise</b> shows where.', drag: 'noise', next: 'keep homes back from highways, busy roads and industry.' },
  { k: 'traffic', name: 'Quiet streets', best: 0, worst: -14, fix: 'Through traffic on residential streets. Give it a faster way round on an avenue or highway, so the homes\' own streets stay quiet.', drag: 'traffic in the streets', next: 'give through traffic a faster way round, so the streets with homes stay quiet.' },
  { k: 'commute', name: 'Commute', best: 10, worst: -15, fix: 'Long trips. Fix the jams (<b>Views, Traffic</b>), and zone jobs nearer to homes.', drag: 'the commute', next: 'zone jobs closer to the homes, and fix the worst traffic jams.' },
  { k: 'amenities', name: 'Shops and schools', best: 12, worst: 0, fix: `A shop within ${metres(AMENITIES.shop.within)} and a high school within ${metres(AMENITIES.school.within)} add up to ${AMENITIES.shop.points} each, a primary school within ${metres(AMENITIES.primary.within)} up to ${AMENITIES.primary.points}: the nearer, the more. Zone some commercial frontage near the homes, and build schools.`, drag: 'too few shops and schools nearby', next: 'zone some shops near the homes and build a school.' },
  { k: 'services', name: 'Police, fire, health', best: PERK_CAP.services, worst: 0, fix: `Build police and fire stations (they reach ${metres(PERKS.police!.within)}) and a hospital (${metres(PERKS.hospital!.within)}) near the homes: the nearer, the more they count. <b>Views, Services</b> shows the gaps.`, drag: 'too little police, fire and health care nearby', next: 'build a police station, a fire station and a hospital nearby.' },
  { k: 'leisure', name: 'Parks and fun', best: PERK_CAP.leisure, worst: -6, fix: `A park within ${metres(PERKS.park!.within)} does the most. Sports fields, a cinema and the bigger attractions reach further. <b>Views, Leisure</b> shows the gaps.`, drag: 'too few parks nearby', next: 'put a park near the homes.' },
  { k: 'utilities', name: 'Power, water, waste', best: 0, worst: -35, fix: 'Demand is running ahead of supply. Build another power plant, waterworks or landfill (Services, in the Build menu).', drag: 'power, water and waste running short', next: 'build more power, water or waste plants: the town is running short.' },
];

/** The part of desirability that costs a town's homes the most against its best, and how many points (on average). */
export function biggestDrag(parts: DesireParts): { k: keyof DesireParts; name: string; drag: string; fix: string; lost: number } {
  return PARTS.map((p) => ({ ...p, lost: p.best - parts[p.k] })).reduce((a, b) => (b.lost > a.lost ? b : a));
}

/**
 * A plant's capacity, for its card: for each utility it makes, how much of its output is in use and how much is
 * spare, then supply against need for the town it serves first and for the region (households' worth). `shared`:
 * the shared world's card markup; otherwise the inspector's rows.
 */
export function plantHtml(plant: PlantUtility[], shared: boolean): string {
  const n = (v: number) => Math.round(v).toLocaleString();
  const row = (label: string, v: string, tone = '') => (shared ? `<div class="sw-prow ${tone}"><span>${label}</span><b>${v}</b></div>` : `<div class="row"><span>${label}</span><b${tone === 'short' ? ' class="low"' : ''}>${v}</b></div>`);
  const body = plant.map((p) => {
    const name = UTILITIES[p.u].name, spare = p.makes - p.used, t = p.town;
    const lines = [
      row(`${name} capacity`, `${n(p.used)} of ${n(p.makes)} in use${spare >= 1 ? ` · ${n(spare)} spare` : ' · none spare'}`, spare >= 1 ? 'spare' : ''),
    ];
    if (t) {
      const short = t.demand - t.served;
      lines.push(row(p.serves === 'you' ? `${name} in your town` : `${name} in its town`, t.demand < 1 ? 'nothing needed yet'
        : `${n(t.served)} of ${n(t.demand)} needed${short >= 1 ? ` · <b>${n(short)} short</b> (${Math.round((short / t.demand) * 100)}%)` : ' · fully served'}`, short >= 1 ? 'short' : ''));
      if (t.supply >= 1) lines.push(row(p.serves === 'you' ? 'Your plants' : "That town's plants", `${n(t.supply)} made · ${n(t.own)} used at home${t.supply - t.own >= 1 ? ` · ${n(t.supply - t.own)} to the region` : ''}`));
    }
    const r = p.region, gap = r.supply - r.demand;
    lines.push(row(`${name} across the region`, `${n(r.supply)} made for ${n(r.demand)} needed${gap <= -1 ? ` · ${n(-gap)} short` : gap >= 1 ? ` · ${n(gap)} spare` : ''}`, gap <= -1 ? 'short' : ''));
    return (shared ? `<h4>${name}</h4>` : '') + lines.join('');
  }).join('');
  const whose = plant[0]?.serves, note = `In households' worth.${whose === undefined ? '' : whose === 'nobody' ? ' On land nobody holds, it serves the whole region alike.' : ` It serves ${whose === 'you' ? 'your' : 'its'} town first; what that town doesn't need goes to the region's pool, for towns still short.`}`;
  return shared ? `<div class="sw-plant">${body}<p>${note}</p></div>` : body;
}

/** The happiness card: the town's average desirability, each part of it, and the one to fix first. */
export function happinessHtml(h: Omit<ReturnType<typeof happiness>, 'short'> & { short?: Record<Utility, number> }, region: boolean): string {
  if (!h.households) return `<h3>Happiness</h3><p class="hint">No homes yet${region ? ' on your land' : ''}. Zone some residential frontage and people will move in.</p>`;
  // What each part costs against its best: the biggest one is what to fix first.
  const lost = PARTS.map((p) => ({ ...p, v: h.parts[p.k], lost: p.best - h.parts[p.k] }));
  const worst = lost.reduce((a, b) => (b.lost > a.lost ? b : a));
  const util = region && h.short ? utilityBreakdown(h.short) : null;
  const rows = lost.map((p) => {
    const share = (p.v - p.worst) / Math.max(1, p.best - p.worst), v = Math.round(p.v * 10) / 10;
    const u = p.k === 'utilities' ? util : null;
    return `<div class="part ${share < 0.4 ? 'bad' : share < 0.75 ? 'mid' : ''}">
      <div class="top"><span><b>${p.name}</b>${p === worst && p.lost >= 3 ? '<span class="drag">Biggest drag</span>' : ''}</span><small><b>${v > 0 ? '+' : ''}${v}</b> (best ${p.best > 0 ? '+' : ''}${p.best})</small></div>
      <div class="meter"><i style="width:${Math.round(Math.max(0, Math.min(1, share)) * 100)}%"></i></div>
      ${u ? `<p class="util-chips">${u.chips}</p>` : ''}
      ${p.lost >= 2 || u?.fix ? `<p class="fix">${u?.fix ?? p.fix}</p>` : ''}</div>`;
  }).join('');
  const pct = (n: number) => `${Math.round((n / h.households) * 100)}%`;
  return `<h3>Happiness</h3>
    <div class="row"><span class="big${h.score < 42 ? ' low' : ''}">${Math.round(h.score)}</span><span class="hint" style="max-width:66%;text-align:right">How much people want to live in ${region ? 'your town' : 'the city'}: the average desirability of its ${h.households.toLocaleString()} households, out of 100.</span></div>
    <div class="row"><span>High · middle · low income</span><b>${pct(h.bands[2])} · ${pct(h.bands[1])} · ${pct(h.bands[0])}</b></div>
    ${h.poor ? `<div class="row"><span>Households in poor homes (under 42)</span><b>${h.poor.toLocaleString()}</b></div>` : ''}
    ${rows}
    <p class="hint" style="margin-top:8px">Every home starts from about 60 and gains or loses points for each of these. Households drift up an income band at 42 and 68 (high income also wants police, fire, a hospital, a school and a park close by), and richer ones pay more tax. <button class="link" data-view="desire">Show desirability on the map</button></p>`;
}

/**
 * The shared world's happiness section, for a home's card or a town's: what is rated (`title`, e.g. "Household
 * happiness"), its score out of 100, and, when known, each part (`why`, DESIRE_KEYS order) as a small meter
 * against its best, with what to do about the one that costs the most. A <details>, open or shut by `open`.
 */
export function happyCardHtml(o: { title: string; of: string; score: number; why: number[] | null; open: boolean; wealthy?: { band: number; needs: { label: string; ok: boolean }[] } }): string {
  const v1 = (x: number) => { const v = Math.round(x * 10) / 10; return `${v > 0 ? '+' : ''}${v}`; };
  const parts = o.why ? (Object.fromEntries(DESIRE_KEYS.map((k, i) => [k, o.why![i] ?? 0])) as unknown as DesireParts) : null;
  const tone = (t: number) => (t < 0.4 ? 'bad' : t < 0.75 ? 'mid' : 'good');
  let rows = '<p class="sw-hnote">The breakdown comes once the hour has scored these homes.</p>';
  if (parts) {
    const lost = PARTS.map((p) => ({ ...p, v: parts[p.k], lost: p.best - parts[p.k] }));
    const worst = lost.reduce((a, b) => (b.lost > a.lost ? b : a));
    // (which of power, water and waste it is, when the server sent that: see living.ts SHORT_KEYS)
    const shorts = unpackShorts(o.why), util = shorts ? utilityBreakdown(shorts) : null;
    // (the shared world's map views are its Layers)
    const fix = (worst.k === 'utilities' && util?.fix ? util.fix : worst.fix).replace(/<b>Views, (\w+)<\/b> shows/g, 'The <b>$1</b> layer shows');
    rows = `<ul class="sw-hparts">${lost.map((p) => {
      const t = Math.max(0, Math.min(1, (p.v - p.worst) / Math.max(1, p.best - p.worst)));
      const chips = p.k === 'utilities' && util ? `<p class="sw-hutil">${util.chips}</p>` : '';
      return `<li class="${tone(t)}"><span>${p.name}${p === worst && p.lost >= 3 ? ' <em>Biggest drag</em>' : ''}</span><small>${v1(p.v)} <span>best ${v1(p.best)}</span></small><i><b style="width:${Math.round(t * 100)}%"></b></i>${chips}</li>`;
    }).join('')}</ul>
      ${worst.lost >= 3 ? `<p class="sw-hfix">${fix}</p>` : ''}
      <p class="sw-hnote">Every home starts from ${Math.round(parts.base)} and gains or loses points for each of these. Households move up an income band at 42 and 68; high income also wants its services close by.</p>`;
  }
  const score = Math.round(o.score);
  // (outside the <details>, so it shows with the breakdown shut: one plain next step, then what better-off families want)
  const next = parts ? PARTS.map((p) => ({ ...p, lost: p.best - parts[p.k] })).reduce((a, b) => (b.lost > a.lost ? b : a)) : null;
  return `<details class="sw-happy"${o.open ? ' open' : ''}>
    <summary><span class="sw-hscore ${score >= 68 ? 'good' : score >= 42 ? 'mid' : 'bad'}">${score}</span><span><b>${o.title}</b><small>${o.of}</small></span><svg viewBox="0 0 24 24" class="line"><path d="M6 9l6 6 6-6"/></svg></summary>
    ${rows}</details>${next && next.lost >= 3 ? `<p class="sw-hnext"><b>To make people happier,</b> ${next.next}</p>` : ''}${o.wealthy ? wealthyHtml({ ...o.wealthy, desire: o.score }) : ''}`;
}

/**
 * For a home's card: the services high-income households want close by (living.ts WEALTHY_NEEDS), each ticked or
 * crossed, and what that means for this home: whether they would move in, or whether those already here will stay.
 */
/** The services as a newcomer would say them ("Fire" is a fire station). */
const NEED_WORDS: Record<string, string> = { Police: 'a police station', Fire: 'a fire station', Hospital: 'a hospital', School: 'a school', Park: 'a park' };

export function wealthyHtml(o: { band: number; desire?: number; needs: { label: string; ok: boolean }[] }): string {
  const missing = o.needs.filter((n) => !n.ok).length, all = WEALTHY_NEEDS.length;
  const short = (o.desire ?? 100) < BAND_AT[1];
  const say = o.band === 2
    ? missing === 0 ? 'They have everything they want here.'
      : missing <= all - WEALTHY_KEEP ? 'One is missing: they put up with that, but lose another and they start moving out.'
      : `${missing} are missing, so high-income households are slowly moving out. Build what has a cross to keep them.`
    : missing === 0 && !short ? 'Everything is in reach: better-off families will move in here.'
      : `Better-off families move in once all ${all} are close by${short ? ` and this is a nicer place to live (happiness ${BAND_AT[1]} or more)` : ''}. ${missing ? `Still needed: ${o.needs.filter((n) => !n.ok).map((n) => NEED_WORDS[n.label] ?? n.label.toLowerCase()).join(', ')}.` : ''}`;
  return `<div class="wealthy"><p class="wealthy-h"><b>Better-off families want</b></p><p class="wealthy-needs" role="list">${o.needs.map((n) => `<span role="listitem" class="${n.ok ? 'ok' : 'miss'}" aria-label="${n.label}: ${n.ok ? 'in reach' : 'missing'}">${n.ok ? '✓' : '✗'} ${n.label}</span>`).join('')}</p><p class="wealthy-say">${say.trim()}</p></div>`;
}

const CODE = { r: 'Residential', c: 'Commercial', o: 'Office', i: 'Industrial' } as const;

/** The demand card: each meter, and in plain words what is pushing it up or holding it down. */
export function demandHtml(world: World, drivers: number, shown: { r: number; c: number; o: number; i: number }): string {
  const w = demandWhy(world.living.summary?.census ?? world.buildings.values(), drivers, !!world.plots);
  const pc = (v: number) => `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%`;
  // (the three furthest behind: "gas station, 28 more (one per 90 households)")
  const list = (l: { kind: BuildingKind; short: number; each: number }[]) => [...l].sort((a, b) => b.short - a.short).slice(0, 3)
    .map((x) => `${KINDS[x.kind].name.toLowerCase()}, ${x.short} more (one per ${x.each} households)`).join('; ');
  const jobsGap = Math.round(w.jobs - w.workers);
  const why = {
    r: jobsGap > 0
      ? `There are ${jobsGap.toLocaleString()} more jobs than workers, so people want to move in.${world.plots ? ' The region also draws a steady stream of newcomers.' : ''}`
      : world.plots ? 'The region draws a steady stream of newcomers, whatever the jobs.' : 'Jobs and workers are about even: only a trickle of people want to move in. Zone offices, shops or industry to draw more.',
    c: w.retail.length ? `${w.houses.toLocaleString()} households could keep more shops in business: ${list(w.retail)}.` : 'The town has the shops its households can keep busy. More homes bring more demand.',
    o: w.workers > w.jobs ? `${Math.round(w.workers - w.jobs).toLocaleString()} workers have no job in town, so employers are looking for office space.` : 'Every worker already has a job: offices wait until there are more residents.',
    i: w.industry.length ? `The shops need stocking, and there is work for more: ${list(w.industry)}.` : 'Industry keeps pace with the households. It grows as the town does.',
  };
  const rows = (Object.keys(CODE) as (keyof typeof CODE)[]).map((k) =>
    `<div class="part"><div class="top"><span><b>${CODE[k]}</b></span><small><b>${pc(shown[k])}</b></small></div><div class="meter"><i style="width:${pc(shown[k])}"></i></div><p class="hint">${why[k]}</p></div>`).join('');
  return `<h3>Demand</h3><p class="hint">How much the ${world.plots ? 'region' : 'city'} wants more of each kind of building. Zone frontage for what is high and it gets built; zoning for what is low just waits.</p>
    ${rows}
    <div class="row"><span>Households · jobs · workers</span><b>${w.houses.toLocaleString()} · ${w.jobs.toLocaleString()} · ${Math.round(w.workers).toLocaleString()}</b></div>`;
}
