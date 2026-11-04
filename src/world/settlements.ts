/**
 * A settlement: a place on Earth a player has named. The names belong to the players and not to any cell, so a town can lie across
 * a border (server/pins.ts keeps them). `size` is how many buildings are nearer this pin than any other, and is what decides which
 * names show when there isn't room for them all.
 */
export interface Pin { id: string; name: string; lat: number; lon: number; size: number; /** whose it is, and their name */ owner: string; by: string }

/** Building with no name this near: the player is asked to name the place. */
export const ASK_WITHIN = 5000;
/** The closest two pins may be. */
export const PIN_GAP = 1500;
/** The same name twice is fine a long way apart (there is more than one Springfield), but not this near. */
export const SAME_NAME_GAP = 30000;
/** A building further than this from every pin belongs to none of them. */
export const PIN_REACH = 10000;
/** The most pins one player may have, and the most there can be. */
export const PINS_PER_GUEST = 3, PINS_PER_PLAYER = 10, PINS_MAX = 2000;

export const biggestFirst = <T extends { size?: number }>(a: T, b: T): number => (b.size ?? 0) - (a.size ?? 0);

/** For each point, how many buildings are nearer it than any other point and within `reach`. */
export function countBuildings(buildings: Iterable<{ ox: number; oy: number }>, pts: { id: string; x: number; y: number }[], reach: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of pts) out[p.id] = 0;
  for (const b of buildings) {
    let best: string | null = null, d = reach * reach;
    for (const p of pts) {
      const dx = b.ox - p.x, dy = b.oy - p.y, e = dx * dx + dy * dy;
      if (e <= d) { d = e; best = p.id; }
    }
    if (best !== null) out[best]++;
  }
  return out;
}

/** Name search: those starting with what is typed first, then the biggest. */
export function findPins<T extends { name: string; size?: number }>(pins: Iterable<T>, q: string, max = 6): T[] {
  const s = q.trim().toLowerCase();
  if (!s) return [];
  const hits: { p: T; at: number }[] = [];
  for (const p of pins) { const at = p.name.toLowerCase().indexOf(s); if (at >= 0) hits.push({ p, at }); }
  return hits.sort((a, b) => Number(a.at > 0) - Number(b.at > 0) || biggestFirst(a.p, b.p)).slice(0, max).map((h) => h.p);
}

/** How many names the map may show at this half height on screen (metres). A page element each: a phone gets fewer. */
export const mapLabelBudget = (halfHeight: number, phone: boolean): number => Math.min(phone ? 12 : 24, halfHeight > 40000 ? 8 : halfHeight > 10000 ? 14 : 24);
/** And the globe, at this height above the ground in Earth radii: only the biggest from far out, more as it comes in. */
export const globeLabelBudget = (alt: number, phone: boolean): number => Math.min(phone ? 12 : 24, alt > 1.5 ? 8 : alt > 0.6 ? 14 : 24);
/** The furthest down the list worth looking for names that fit, whatever the number of places. */
const MOST_TRIES = 300;

/** A name on screen, for making room: from its dot (x, y) out to the right. */
export const labelWidth = (name: string): number => [...name].length * 8 + 20;
const HEIGHT = 24;

/**
 * Which names to show: down the list, biggest first, each that fits without touching one already chosen, up to `budget`.
 * `at`: where it is on screen, or null if it isn't. A pin's place in the list decides, so a small town shows only once
 * zooming in has made room for it, and the names that show from far out stay as you come in.
 */
export function pickLabels<T extends { name: string }>(list: readonly T[], at: (t: T) => { x: number; y: number } | null, budget: number): { item: T; x: number; y: number }[] {
  const out: { item: T; x: number; y: number; w: number }[] = [];
  let tries = 0;
  for (const item of list) {
    if (out.length >= budget || tries >= MOST_TRIES) break;
    if (!item.name) continue;
    const s = at(item);
    if (!s) continue;
    tries++;
    const w = labelWidth(item.name);
    if (out.some((o) => s.x < o.x + o.w && o.x < s.x + w && Math.abs(s.y - o.y) < HEIGHT)) continue;
    out.push({ item, x: s.x, y: s.y, w });
  }
  return out;
}
