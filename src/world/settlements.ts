/**
 * A settlement: a place on Earth a player has named. The names belong to the players and not to any cell, so a town can lie across
 * a border (server/pins.ts keeps them). `size` is its population, the people in its town (places.ts), and is what decides which
 * names show when there isn't room for them all.
 */
export interface Pin { id: string; name: string; lat: number; lon: number; size: number; /** whose it is, and their name */ owner: string; by: string; /** Merged into this town: a neighbourhood of it. */ of?: string }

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

/** For each point, how many people live in the buildings nearer it than any other point and within `reach` (a player's population is counted the same way: playerStats.ts). */
export function countPeople(buildings: Iterable<{ ox: number; oy: number; households: number }>, pts: { id: string; x: number; y: number }[], reach: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of pts) out[p.id] = 0;
  for (const b of buildings) {
    let best: string | null = null, d = reach * reach;
    for (const p of pts) {
      const dx = b.ox - p.x, dy = b.oy - p.y, e = dx * dx + dy * dy;
      if (e <= d) { d = e; best = p.id; }
    }
    if (best !== null) out[best] += b.households;
  }
  return out;
}

const inside = (lat: number, lon: number, ring: readonly (readonly [number, number])[]): boolean => {
  let on = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) on = !on;
  }
  return on;
};
/** The continents as rough outlines, [longitude, latitude], drawn through the sea and along the usual borders (Suez, Panama, the Urals, the Bosphorus). */
const NORTH_AMERICA = [[-180, 50], [-169, 64], [-169, 75], [-100, 84], [-12, 84], [-20, 72], [-30, 65], [-40, 40], [-55, 15], [-60, 11], [-68, 12.6], [-73, 13], [-76.5, 9.5], [-77.3, 8.5], [-79, 6.5], [-92, 6], [-125, 10], [-128, 40], [-140, 50]] as const;
const SOUTH_AMERICA = [[-60, 11], [-68, 12.6], [-73, 13], [-76.5, 9.5], [-77.3, 8.5], [-79, 6.5], [-93, 3], [-93, -5], [-85, -60], [-50, -60], [-25, -10], [-30, 5]] as const;
const AFRICA = [[-26, 10], [-18, 28], [-6, 35.95], [-5.3, 35.95], [-1.5, 35.9], [0, 36.6], [3, 37], [10, 37.6], [11.5, 37.2], [13, 33.5], [20, 33.5], [32.3, 31.5], [32.6, 30], [35, 25], [38, 18], [43.3, 12.5], [51.5, 12.5], [60, 8], [60, -40], [10, -40]] as const;
const EUROPE = [[-32, 33], [-32, 85], [69, 85], [66, 68], [60, 60], [59, 51], [51, 47], [48, 42], [40, 43.2], [36, 45], [29.1, 41.3], [29, 40.9], [27, 40.3], [26.2, 40], [26.6, 38.5], [27.5, 36.8], [28.5, 35.8], [25, 33]] as const;
const OCEANIA = [[110, -50], [112, -20], [125, -11.5], [130, -10.5], [140.9, -9.5], [141, 0], [130, 2], [130, 25], [180, 25], [180, -50]] as const;

/** The continent a place is on. Near enough to tell one Springfield from another, not a map of the borders. */
export function continentOf(lat: number, lon: number): string {
  if (lat < -60) return 'Antarctica';
  if (inside(lat, lon, NORTH_AMERICA)) return 'North America';
  if (inside(lat, lon, SOUTH_AMERICA)) return 'South America';
  if (inside(lat, lon, AFRICA)) return 'Africa';
  if (inside(lat, lon, EUROPE)) return 'Europe';
  if (inside(lat, lon, OCEANIA) || (lon < -128 && lat < 30)) return 'Oceania';
  return lon > 25 || lon < -128 ? 'Asia' : 'Africa';
}

/** Name search: the name itself first, then those starting with what is typed, then the rest, and in each the most people first. */
export function findPins<T extends { name: string; size?: number }>(pins: Iterable<T>, q: string, max = 6): T[] {
  const s = q.trim().toLowerCase();
  if (!s) return [];
  const hits: { p: T; rank: number }[] = [];
  for (const p of pins) { const low = p.name.toLowerCase(), at = low.indexOf(s); if (at >= 0) hits.push({ p, rank: low === s ? 0 : at === 0 ? 1 : 2 }); }
  return hits.sort((a, b) => a.rank - b.rank || biggestFirst(a.p, b.p)).slice(0, max).map((h) => h.p);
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
/** How big a name is drawn on the globe, step 0 to 3, by how many people the place has: the steps are a real place's village, town, city and big city. */
export const labelStep = (people: number): number => (people >= 100000 ? 3 : people >= 10000 ? 2 : people >= 1000 ? 1 : 0);
/** And how much room that takes, against step 0. (The sizes themselves are in globe.css.) */
export const labelScale = (step: number): number => [1, 1.15, 1.35, 1.6][step] ?? 1;

/**
 * Which names to show: down the list, biggest first, each that fits without touching one already chosen, up to `budget`.
 * `at`: where it is on screen, or null if it isn't. A pin's place in the list decides, so a small town shows only once
 * zooming in has made room for it, and the names that show from far out stay as you come in.
 */
export function pickLabels<T extends { name: string }>(list: readonly T[], at: (t: T) => { x: number; y: number } | null, budget: number, /** How much bigger than usual each name is drawn. */ scale?: (t: T) => number): { item: T; x: number; y: number }[] {
  const out: { item: T; x: number; y: number; w: number; k: number }[] = [];
  let tries = 0;
  for (const item of list) {
    if (out.length >= budget || tries >= MOST_TRIES) break;
    if (!item.name) continue;
    const s = at(item);
    if (!s) continue;
    tries++;
    const k = scale?.(item) ?? 1, w = labelWidth(item.name) * k;
    if (out.some((o) => s.x < o.x + o.w && o.x < s.x + w && Math.abs(s.y - o.y) < (HEIGHT * (k + o.k)) / 2)) continue;
    out.push({ item, x: s.x, y: s.y, w, k });
  }
  return out;
}
