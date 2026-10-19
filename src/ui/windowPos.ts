/*
 * Where each window was left: dragged by its title bar (aqua.ts), remembered in this browser by the
 * window's id, and kept where its title bar can still be grabbed, whatever size the screen has become.
 */

export interface Pos { x: number; y: number }
export interface Size { w: number; h: number }

/** How much of a window's title bar stays on the screen sideways, at least (all of it, for a narrow window). */
export const KEEP_VISIBLE = 96;
const KEY = 'oml-windows';

/** Put a window at `p` (its top-left corner), or as near as keeps its title bar (`bar` high) reachable on a `view`-sized screen. */
export function clampPos(p: Pos, win: Size, view: Size, bar = 24): Pos {
  const keep = Math.min(win.w, KEEP_VISIBLE);
  const x = Math.min(Math.max(p.x, keep - win.w), view.w - keep);
  const y = Math.min(Math.max(p.y, 0), view.h - bar);
  return { x: Math.round(x), y: Math.round(Math.max(y, 0)) }; // (the top wins on a screen too short for the bar)
}

/** Somewhere to keep the positions (localStorage in the game; anything with the same two methods in the tests). */
export interface Store { getItem(k: string): string | null; setItem(k: string, v: string): void }

const local = (): Store | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };

/** Every remembered position, by window id (none if nothing is stored, the store is unreadable, or it holds rubbish). */
export function loadPositions(store: Store | null = local()): Record<string, Pos> {
  try {
    const raw = JSON.parse(store?.getItem(KEY) ?? '{}');
    const out: Record<string, Pos> = {};
    if (raw && typeof raw === 'object') for (const [id, p] of Object.entries(raw as Record<string, Pos>)) {
      if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) out[id] = { x: p.x, y: p.y };
    }
    return out;
  } catch { return {}; }
}

/** Remember where a window is (or, with null, forget it: it goes back to its usual place). */
export function savePosition(id: string, p: Pos | null, store: Store | null = local()): void {
  const all = loadPositions(store);
  if (p) all[id] = { x: Math.round(p.x), y: Math.round(p.y) }; else delete all[id];
  try { store?.setItem(KEY, JSON.stringify(all)); } catch { /* (private mode, or full: kept for this visit only) */ }
}
