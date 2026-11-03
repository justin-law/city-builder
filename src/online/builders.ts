import type { RSeg } from '../net/network';
import type { World } from '../world/world';
import { creditOf, type PlayerStat } from './playerStats';

/**
 * The shared world's "Player builds" map view: everything on the map in the colour of the player who made it,
 * by the same credit rules as the player stats (playerStats.ts): a road to its builder, a zoned side of a street to
 * whoever zoned it, a building placed by hand to its placer, a grown one to whoever zoned its side of the street,
 * else the street's builder. A browser already has the owners of everything it holds (they come with the roads and
 * the buildings round the view), so nothing more is sent for it; the names come from the stats list.
 */

/** Your own builds: the blue the shared world marks you with everywhere. */
export const ME_COLOUR = '#1a73e8';
/** Nobody's (the roads the map started with), and everyone else's while one player is picked out. */
export const NOBODY_COLOUR = '#8b97a6';
/** Everyone else's colours: distinct from each other, from your blue and from the grey (no blues). */
export const BUILDER_PALETTE = ['#e15759', '#f28e2b', '#edc948', '#59a14f', '#00a39a', '#b07aa1', '#ff9da7', '#9c755f', '#6b3aa8', '#1b5e20'];

/** A small hash of a player's id (FNV-1a): where their colour is looked for first, so it stays theirs from one visit to the next. */
export function idHash(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/**
 * A colour for each player: you in ME_COLOUR, everyone else their hashed colour from the palette, or the next one
 * free if someone earlier in `ids` (the order that matters: the most populous first) already has it. Once the
 * palette is used up colours repeat, each player keeping their hashed one.
 */
export function builderColours(ids: Iterable<string>, me: string, palette = BUILDER_PALETTE): Map<string, string> {
  const out = new Map<string, string>(), used = new Set<number>();
  for (const id of ids) {
    if (!id || out.has(id)) continue;
    if (id === me) { out.set(id, ME_COLOUR); continue; }
    let k = idHash(id) % palette.length;
    if (used.size < palette.length) while (used.has(k)) k = (k + 1) % palette.length;
    used.add(k);
    out.set(id, palette[k]);
  }
  return out;
}

/** Who gets each side of a street's zoning: whoever zoned it (as long as it is still zoned). */
export const zonedBy = (s: Pick<RSeg, 'zones' | 'zoneBy'>, side: 'l' | 'r'): string | undefined => (s.zones?.[side] ? s.zoneBy?.[side]?.[0] : undefined);

/** How much of what this browser holds each player made: roads, zoned sides and buildings, one each. */
export function buildsOnMap(w: Pick<World, 'net' | 'buildings'>): Map<string, number> {
  const n = new Map<string, number>(), add = (id: string | undefined) => { if (id) n.set(id, (n.get(id) ?? 0) + 1); };
  for (const s of w.net.segs.values()) { add(s.owner); add(zonedBy(s, 'l')); add(zonedBy(s, 'r')); }
  for (const b of w.buildings.values()) add(creditOf(w, b));
  return n;
}

export interface BuilderKeyRow { id: string; name: string; colour: string; mine: boolean }
export interface BuilderKey {
  /** The players listed: you first, then the most populous. */
  rows: BuilderKeyRow[];
  /** Players on the map left out of the list (each still in their own colour). */
  others: number;
  /** Every player on the map, and you: their colours. */
  colours: Map<string, string>;
}

/**
 * The key to the view: the players whose builds are on the map, ranked by population as the stats list has them
 * (anyone not in it yet after, by how much of theirs is on the map), the first `n` listed and you always (first,
 * to find your colour at a glance), the rest counted as "others".
 */
export function builderKey(onMap: Map<string, number>, stats: PlayerStat[] | null, me: string, n = 6): BuilderKey {
  const rank = new Map((stats ?? []).map((r, k) => [r.id, k])), names = new Map((stats ?? []).map((r) => [r.id, r.name]));
  const ids = [...new Set([...onMap.keys(), ...(me ? [me] : [])])].sort((a, b) =>
    (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity) || (onMap.get(b) ?? 0) - (onMap.get(a) ?? 0) || (a < b ? -1 : a > b ? 1 : 0));
  const colours = builderColours(ids, me);
  const listed = ids.filter((id, k) => k < n || id === me).sort((a, b) => Number(b === me) - Number(a === me));
  return {
    rows: listed.map((id) => ({ id, name: names.get(id) ?? (id === me ? 'You' : 'A player'), colour: colours.get(id)!, mine: id === me })),
    others: ids.length - listed.length,
    colours,
  };
}

/** The colour something is drawn in: its maker's, grey for nobody's, and with one player picked out, grey for everyone else's. */
export function colourFor(owner: string | undefined, colours: Map<string, string>, focus: string | null): string {
  if (!owner || (focus && owner !== focus)) return NOBODY_COLOUR;
  return colours.get(owner) ?? NOBODY_COLOUR;
}
