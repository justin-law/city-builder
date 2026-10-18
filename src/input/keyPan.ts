/**
 * Keyboard panning: which way the held keys move the map, as a screen-space step in pixels
 * (View.pan turns that into metres on the ground, so it follows the camera's turn, tilt and zoom).
 * Keys are KeyboardEvent.key, lower-cased, as Tools keeps them.
 */

/** Screen pixels per millisecond, and how much faster with Shift held. */
export const KEY_PAN = { speed: 0.9, fast: 2.5 };
/** The longest frame counted (ms): after a stall or a hidden tab the map moves on a little, not a long way. */
const MAX_DT = 100;

/** The map's step this frame for the held keys: W A S D or the arrows, diagonals as fast as straight, opposite keys cancelling. */
export function keyPan(keys: ReadonlySet<string>, dtMs: number): { dx: number; dy: number } {
  let x = 0, y = 0;
  if (keys.has('a') || keys.has('arrowleft')) x += 1;
  if (keys.has('d') || keys.has('arrowright')) x -= 1;
  if (keys.has('w') || keys.has('arrowup')) y += 1;
  if (keys.has('s') || keys.has('arrowdown')) y -= 1;
  if (!x && !y) return { dx: 0, dy: 0 };
  const d = Math.min(Math.max(dtMs, 0), MAX_DT) * KEY_PAN.speed * (keys.has('shift') ? KEY_PAN.fast : 1) / Math.hypot(x, y);
  return { dx: x * d, dy: y * d };
}

/** The keys that move the map. */
export const PAN_KEYS = new Set(['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright']);

/** Is a key press meant for a text field (or other form control) rather than the map? */
export function typingIn(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || target.isContentEditable;
}
