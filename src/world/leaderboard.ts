import type { PlaceBook } from './placeBook';
import type { Pin } from './settlements';

/**
 * The leaderboard: every named town in the shared world, ranked by people and by size. A town is a pin that isn't a
 * neighbourhood (merged into another), with what it has merged counted in. Its size is its built-up land: the square
 * kilometres of the hectares its survey found built on (world/places.ts), its neighbourhoods' too. A town with neither
 * people nor land yet isn't on it.
 */

export type BoardSort = 'people' | 'km2';

export interface BoardRow {
  id: string; name: string; by: string;
  /** This player's own. */
  mine: boolean;
  people: number; km2: number;
  /** Its place by people and by size, from 1. */
  rp: number; rk: number;
}

export interface Board {
  rows: BoardRow[];
  /** How many towns are ranked. */
  towns: number;
}

/** How many of each list are sent: the rest only if they are the player's own. */
export const BOARD_TOP = 50;

/** Biggest first; level ones in name order, so the ranks don't shuffle between two looks. */
const by = (k: BoardSort) => (a: BoardRow, b: BoardRow) => b[k] - a[k] || b[k === 'people' ? 'km2' : 'people'] - a[k === 'people' ? 'km2' : 'people'] || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

/** The rows a player is shown: the top `top` by each measure, and the player's own towns wherever they are. */
export function leaderboard(pins: Iterable<Pin>, book: PlaceBook, me: string, top = BOARD_TOP): Board {
  const all: BoardRow[] = [];
  for (const p of pins) {
    if (p.of) continue;
    const km2 = Math.round((book.towns.get(p.id)?.fig.km2 ?? 0) * 100) / 100;
    if (p.size <= 0 && km2 <= 0) continue;
    all.push({ id: p.id, name: p.name, by: p.by, mine: p.owner === me, people: p.size, km2, rp: 0, rk: 0 });
  }
  all.sort(by('km2')).forEach((r, i) => { r.rk = i + 1; });
  all.sort(by('people')).forEach((r, i) => { r.rp = i + 1; });
  return { rows: all.filter((r) => r.rp <= top || r.rk <= top || r.mine), towns: all.length };
}

/** The rows in one measure's order, top first: the top `top`, and after them the player's own further down. */
export function boardList(rows: readonly BoardRow[], sort: BoardSort, top = BOARD_TOP): { top: BoardRow[]; mine: BoardRow[] } {
  const rank = (r: BoardRow) => (sort === 'people' ? r.rp : r.rk), list = [...rows].sort((a, b) => rank(a) - rank(b));
  return { top: list.filter((r) => rank(r) <= top), mine: list.filter((r) => rank(r) > top && r.mine) };
}
