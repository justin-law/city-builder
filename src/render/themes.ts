import type { Building, BuildingKind } from '../world/buildings';

/**
 * Architecture themes: the same town, painted in another region's colours.
 * Homes, shops and small offices keep their shapes but take their walls and
 * roofs from the theme's palette (towers and big buildings keep their own
 * period designs). Purely a matter of how this screen draws the city: nothing
 * is saved, and online every player can choose their own.
 */
export interface Theme {
  id: string;
  name: string;
  /** Wall colours, and pitched-roof colours (empty: as built). */
  walls: string[];
  roofs: string[];
}

export const THEMES: Theme[] = [
  { id: 'classic', name: 'Classic American', walls: [], roofs: [] },
  { id: 'mediterranean', name: 'Mediterranean', walls: ['#f3eee2', '#efe3c8', '#e8cfa4', '#f2e6d0', '#d9a86c', '#f6f2ea', '#e4c18e'], roofs: ['#b8553a', '#c4643f', '#a94a33', '#cf7a4f'] },
  { id: 'nordic', name: 'Nordic', walls: ['#a8352c', '#c98b2e', '#2f4a5a', '#e9e2d0', '#3e5d47', '#8c2f2a', '#d8c9a3'], roofs: ['#2f3238', '#3d3a36', '#4a4f55', '#5b3a2e'] },
  { id: 'southwest', name: 'Southwest adobe', walls: ['#d8a878', '#c99366', '#e2bf94', '#b9805a', '#e8d2b0', '#cf9f7a'], roofs: ['#9a5a3c', '#b06b45', '#8a4a33'] },
  { id: 'seaside', name: 'Seaside pastel', walls: ['#f4c6c9', '#bfe3df', '#f6e3a6', '#c9d8f0', '#e9d2f0', '#f7f3ea', '#cfe8c4'], roofs: ['#e0dcd2', '#d39a7a', '#8fa9b8'] },
  { id: 'brownstone', name: 'Brownstone', walls: ['#7b4a36', '#8e5a43', '#6a3f2f', '#a4664a', '#9c8f80', '#5e4a3e'], roofs: ['#3f3d3c', '#5a524b', '#4b3b33'] },
];

/** The kinds a theme repaints. */
const THEMED = new Set<BuildingKind>(['house', 'rowhouse', 'walkup', 'storefront', 'shops', 'smalloffice']);

let current = THEMES[0];
try { current = THEMES.find((t) => t.id === localStorage.getItem('theme')) ?? current; } catch { /* (no storage) */ }

export const theme = (): Theme => current;

/** Switch to the next theme (remembered on this computer); returns it. */
export function nextTheme(): Theme {
  current = THEMES[(THEMES.indexOf(current) + 1) % THEMES.length];
  try { localStorage.setItem('theme', current.id); } catch { /* (no storage) */ }
  return current;
}

const hash = (a: number, s: string) => {
  let h = Math.imul(a ^ 0x9e3779b9, 2654435761);
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

/**
 * The building as the theme paints it (the same object when the theme leaves it alone). Each original colour on a
 * building maps to one theme colour, so parts that matched still match, and a row of shopfronts stays a mix.
 */
export function themed(b: Building): Building {
  const t = current;
  if (!t.walls.length || !THEMED.has(b.kind)) return b;
  const pick = (list: string[], c: string) => list[hash(b.id, c) % list.length];
  // Trim, doors and parked cars keep their colours; a garage painted like the house is repainted with it.
  const walls = new Set(b.blocks.filter((k) => !k.plain && k.h >= 0.05).map((k) => k.color));
  return {
    ...b,
    blocks: b.blocks.map((k) => ({
      ...k,
      color: k.plain && !walls.has(k.color) ? k.color
        : k.h < 0.05 && t.roofs.length ? pick(t.roofs, k.color) // (flat markers carry the roof colour)
          : pick(t.walls, k.color),
      roofColor: k.roofColor && t.roofs.length ? pick(t.roofs, k.roofColor) : k.roofColor,
    })),
  };
}
