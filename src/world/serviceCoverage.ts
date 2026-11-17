/*
 * Service reach: for one service (schools, a hospital, parks...), where its buildings are, how much of the map they
 * reach, and which homes they miss. The rules are the simulation's own (world/living.ts): a building's good reaches
 * `reachOf(kind, scale)` metres as the crow flies, all of it within FULL_SHARE of that and fading to nothing at the
 * edge (`fade`), and a home counts only the best one of a kind. So what the Service reach view shows is what the
 * homes are scored on.
 *
 * Pure: no three.js and no World, so it can be tested on its own. The view draws it (render/reachLayer.ts).
 */

import type { V2 } from '../net/geometry';
import { type Building, type BuildingKind, centreOf, isHome, KINDS } from './buildings';
import { AMENITIES, fade, PERKS, reachOf, SHOP_KINDS } from './living';

/** Does homes' desirability count this kind by how near it is (a school, police, a park, shops...)? */
export const isRanged = (kind: string): kind is BuildingKind => kind in KINDS && reachOf(kind as BuildingKind) !== null;

/** The kinds the simulation counts as one service with `kind`: any shop is "a shop"; everything else is its own. */
export function serviceKinds(kind: BuildingKind): BuildingKind[] {
  return SHOP_KINDS.includes(kind) ? SHOP_KINDS : [kind];
}

/** The service's name, as the view's key says it ("Hospitals", "Shops"). */
export function serviceName(kind: BuildingKind): string {
  if (SHOP_KINDS.includes(kind)) return 'Shops';
  const NAMES: Partial<Record<BuildingKind, string>> = {
    police: 'Police stations', fire: 'Fire stations', hospital: 'Hospitals', cemetery: 'Cemeteries', park: 'Parks',
    sportsfield: 'Sports fields', cinema: 'Cinemas', amusement: 'Amusement parks', stadium: 'Stadiums',
    school: 'High schools', primary: 'Elementary schools', college: 'Colleges',
  };
  return NAMES[kind] ?? KINDS[kind].name;
}

/** What one of the service gives a home in reach, in desirability points (before fading), and which part it counts in. */
export function servicePoints(kind: BuildingKind): { points: number; part: 'services' | 'leisure' | 'amenities' } {
  const perk = PERKS[kind];
  if (perk) return { points: perk.points, part: perk.group };
  if (SHOP_KINDS.includes(kind)) return { points: AMENITIES.shop.points, part: 'amenities' };
  return { points: AMENITIES[kind as 'school' | 'primary' | 'college'].points, part: 'amenities' };
}

/** The services the view can show, in the order its key offers them. */
export const REACH_KINDS: BuildingKind[] = ['school', 'primary', 'college', 'police', 'fire', 'hospital', 'park', 'sportsfield', 'cinema', 'amusement', 'stadium', 'cemetery', 'shops'];

/** One building of the service: where it is, and how far it reaches (metres). */
export interface Source extends V2 { r: number }

/** The buildings of `kind`'s service, each with its reach (a bigger one reaches further, as the simulation has it). */
export function sourcesOf(buildings: Iterable<Building>, kind: BuildingKind): Source[] {
  const kinds = serviceKinds(kind), out: Source[] = [];
  for (const b of buildings) {
    if (!kinds.includes(b.kind)) continue;
    const r = reachOf(b.kind, b.scale);
    if (r) out.push({ ...centreOf(b), r });
  }
  return out;
}

/** Each home's place and households. */
export interface Home extends V2 { n: number }
export function homesOf(buildings: Iterable<Building>): Home[] {
  const out: Home[] = [];
  for (const b of buildings) if (isHome(b.kind) && b.households > 0) out.push({ ...centreOf(b), n: b.households });
  return out;
}

/** One square of the map: how much of the service a home in its middle would get (0 to 1), and the households in it. */
export interface CoverCell { i: number; j: number; cover: number; homes: number }
export type CellState = 'full' | 'part' | 'desert';

export interface Coverage {
  /** The squares' side (metres); square (i, j) runs from (i, j) * cell to (i + 1, j + 1) * cell. */
  cell: number;
  /** The squares the service reaches, and the ones with homes in them, whether reached or not. Empty land out of reach isn't here. */
  cells: Map<number, CoverCell>;
  /** Households that get all of it, some of it, and none (the deserts), each home judged where it stands. */
  households: { full: number; part: number; none: number };
}

const key = (i: number, j: number) => (i + 32768) * 65536 + (j + 32768);

/** A square's state: fully reached, partly, or homes with none in reach (a desert). Null: empty land out of reach. */
export function cellState(c: CoverCell): CellState | null {
  if (c.cover >= 1) return 'full';
  if (c.cover > 0) return 'part';
  return c.homes > 0 ? 'desert' : null;
}

/** How much of the service a home at p gets: the best of the buildings, each faded by its distance (0 to 1). */
export function coverAt(p: V2, sources: readonly Source[]): number {
  let best = 0;
  for (const s of sources) {
    if (Math.abs(s.x - p.x) >= s.r || Math.abs(s.y - p.y) >= s.r) continue;
    best = Math.max(best, fade(Math.hypot(s.x - p.x, s.y - p.y), s.r));
    if (best >= 1) break;
  }
  return best;
}

/**
 * The service's reach over the map in squares `cell` metres wide, and its homes reached and missed. Each building
 * marks only the squares round it, and each home looks only at the buildings near it, so this is cheap enough to
 * work out whenever the buildings change (not every frame).
 */
export function coverage(sources: readonly Source[], homes: readonly Home[], cell = 100): Coverage {
  const cells = new Map<number, CoverCell>();
  const at = (i: number, j: number) => {
    const k = key(i, j);
    let c = cells.get(k);
    if (!c) cells.set(k, (c = { i, j, cover: 0, homes: 0 }));
    return c;
  };
  for (const s of sources) {
    const i0 = Math.floor((s.x - s.r) / cell), i1 = Math.floor((s.x + s.r) / cell), j0 = Math.floor((s.y - s.r) / cell), j1 = Math.floor((s.y + s.r) / cell);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const f = fade(Math.hypot((i + 0.5) * cell - s.x, (j + 0.5) * cell - s.y), s.r);
      if (f <= 0) continue;
      const c = at(i, j);
      if (f > c.cover) c.cover = f;
    }
  }
  // Homes: each judged where it stands (as the simulation scores it), against the buildings filed near it.
  const reach = sources.reduce((m, s) => Math.max(m, s.r), 1), filed = new Map<number, Source[]>();
  for (const s of sources) { const k = key(Math.floor(s.x / reach), Math.floor(s.y / reach)); (filed.get(k) ?? filed.set(k, []).get(k)!).push(s); }
  const households = { full: 0, part: 0, none: 0 }, near: Source[] = [];
  for (const h of homes) {
    const i = Math.floor(h.x / reach), j = Math.floor(h.y / reach);
    near.length = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) for (const s of filed.get(key(i + di, j + dj)) ?? []) near.push(s);
    const f = coverAt(h, near);
    if (f >= 1) households.full += h.n;
    else if (f > 0) households.part += h.n;
    else households.none += h.n;
    at(Math.floor(h.x / cell), Math.floor(h.y / cell)).homes += h.n;
  }
  return { cell, cells, households };
}
