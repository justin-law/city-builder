/*
 * How big the map of the region is drawn (the Map window, aqua.ts): any size from the small one up to
 * six tenths of the screen, set by dragging the window's grip; M (or the green light) flips between the
 * small map and the last bigger size it had. Both are remembered in this browser.
 */

import type { Size, Store } from './windowPos';

/** The small map, in screen pixels: the least it can be. */
export const MAP_MIN = 176;
/** The bigger map before one has ever been chosen. */
export const MAP_BIG = 420;
/** At this size and up the camera's buttons go in a row under the map, rather than down beside it. */
export const MAP_ROW = 240;

/** The biggest the map may be on a screen this size. */
export const mapMax = (view: Size): number => Math.max(MAP_MIN, Math.floor(Math.min(view.w, view.h) * 0.6));

/** A size kept between the small map and the biggest this screen allows (anything unreadable is the small map). */
export const clampMap = (px: number, view: Size): number => Number.isFinite(px) ? Math.round(Math.min(Math.max(px, MAP_MIN), mapMax(view))) : MAP_MIN;

/**
 * The size a grip drag of (dx, dy) gives a map that was `start` across. The grip is in the window's
 * bottom-left corner: out to the left or down makes it bigger, whichever way the pointer went further.
 */
export const dragMap = (start: number, dx: number, dy: number, view: Size): number => clampMap(start + (Math.abs(dx) > Math.abs(dy) ? -dx : dy), view);

export interface MapSizes { size: number; big: number }

/** M, or the green light: small to the bigger size, anything bigger back to small (and that size kept as the bigger one). */
export function toggleMap(s: MapSizes, view: Size): MapSizes {
  if (s.size > MAP_MIN) return { size: MAP_MIN, big: s.size };
  return { size: clampMap(s.big, view), big: s.big };
}

/** The size just set: bigger than small, it is the one M goes back to. */
export const setMap = (s: MapSizes, px: number): MapSizes => ({ size: px, big: px > MAP_MIN ? px : s.big });

const local = (): Store | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };

export function loadMap(store: Store | null = local()): MapSizes {
  const num = (k: string, d: number) => { try { const v = Number(store?.getItem(k) ?? NaN); return Number.isFinite(v) && v > 0 ? v : d; } catch { return d; } };
  return { size: num('mapSize', MAP_MIN), big: Math.max(MAP_MIN + 1, num('mapBig', MAP_BIG)) };
}

export function saveMap(s: MapSizes, store: Store | null = local()): void {
  try { store?.setItem('mapSize', String(s.size)); store?.setItem('mapBig', String(s.big)); } catch { /* (no storage: this visit only) */ }
}
