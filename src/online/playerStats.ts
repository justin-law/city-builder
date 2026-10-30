import { cubicLength } from '../net/geometry';
import type { Building } from '../world/buildings';
import type { World } from '../world/world';

/**
 * The shared world's player stats (the side menu's "Player stats"): what each player has made, counted by the
 * server, which has the whole map (a browser has only the buildings round its view: interest.ts).
 *
 * Credit goes to whoever made a thing: a road to its builder (RSeg.owner), a line to whoever opened it, a
 * building placed by hand to whoever placed it, and a building the city grew on zoned land to whoever zoned that
 * side of the street (RSeg.zoneBy), else whoever built the street.
 */
export interface PlayerStat {
  id: string;
  name: string;
  online: boolean;
  guest?: boolean;
  /** People living in their buildings (households, as the city's own figures count them). */
  population: number;
  jobs: number;
  /** Buildings credited to them: placed by hand, and grown on their zoning or their streets. */
  buildings: number;
  /** Street frontage they have zoned (metres, each side counted on its own). */
  zoned: number;
  /** Road they have built (metres). */
  road: number;
  /** Bus, tram, subway and rail lines they run, and the stops and stations on them. */
  lines: number;
  stops: number;
  /** When they last made something still standing (ms since 1970; 0: nothing dated). */
  last: number;
}

export type StatKey = Exclude<keyof PlayerStat, 'id' | 'online' | 'guest'>;

/** Who made a building, for the stats: its placer, else whoever zoned its side of the street, else the street's builder. */
export function creditOf(w: Pick<World, 'net'>, b: Building): string | undefined {
  if (b.owner) return b.owner;
  const s = b.access ? w.net.segs.get(b.access.seg) : undefined;
  if (!s) return undefined;
  return s.zoneBy?.[b.access!.side === 1 ? 'r' : 'l']?.[0] ?? s.owner;
}

export interface StatsOptions {
  nameOf(id: string): string;
  online: Set<string>;
  isGuest?(id: string): boolean;
  /** Leave these out (banned accounts). */
  skip?(id: string): boolean;
}

/** Every player who has made something still standing, and everyone online, with their figures. */
export function playerStats(w: Pick<World, 'net' | 'buildings' | 'routes'>, o: StatsOptions): PlayerStat[] {
  const rows = new Map<string, PlayerStat>();
  const row = (id: string) => rows.get(id) ?? rows.set(id, { id, name: o.nameOf(id), online: o.online.has(id), ...(o.isGuest?.(id) ? { guest: true } : {}), population: 0, jobs: 0, buildings: 0, zoned: 0, road: 0, lines: 0, stops: 0, last: 0 }).get(id)!;
  const dated = (r: PlayerStat, t?: number) => { if (t && t > r.last) r.last = t; };
  for (const s of w.net.segs.values()) {
    if (!s.owner && !s.zoneBy) continue;
    const len = cubicLength(w.net.cubic(s));
    if (s.owner) { const r = row(s.owner); r.road += len; dated(r, s.made); }
    for (const side of ['l', 'r'] as const) {
      const by = s.zoneBy?.[side];
      if (!by || !s.zones?.[side]) continue; // (a side zoned once and cleared since keeps no credit)
      const r = row(by[0]);
      r.zoned += len;
      dated(r, by[1]);
    }
  }
  for (const b of w.buildings.values()) {
    const who = creditOf(w, b);
    if (!who) continue;
    const r = row(who);
    r.buildings++;
    r.population += b.households;
    r.jobs += b.jobs;
    if (b.owner) dated(r, b.made);
  }
  for (const route of w.routes) {
    if (!route.owner) continue;
    const r = row(route.owner);
    r.lines++;
    r.stops += route.stops.length;
  }
  for (const id of o.online) row(id);
  const out = [...rows.values()].filter((r) => r.id && !o.skip?.(r.id));
  for (const r of out) { r.road = Math.round(r.road); r.zoned = Math.round(r.zoned); }
  return sortStats(out, 'population', -1);
}

/** The first `n` rows (the list as playerStats sorts it), and after them anyone online and `me`, whatever their place. */
export function topStats(rows: PlayerStat[], n: number, me: string): PlayerStat[] {
  return rows.length <= n ? rows : [...rows.slice(0, n), ...rows.slice(n).filter((r) => r.online || r.id === me)];
}

/** Sorted by one column (dir 1: smallest first, -1: biggest first), ties by name. A new list. */
export function sortStats(rows: PlayerStat[], key: StatKey, dir: 1 | -1): PlayerStat[] {
  return [...rows].sort((a, b) => {
    const x = a[key], y = b[key];
    const c = typeof x === 'string' ? x.localeCompare(y as string, undefined, { sensitivity: 'base' }) : (x as number) - (y as number);
    return c * dir || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
}
