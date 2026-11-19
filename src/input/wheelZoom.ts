/**
 * Wheel events to zoom amounts, the same for a mouse wheel and a trackpad.
 *
 * A mouse wheel sends one big event per notch (deltaY ≈ 100 px, or 3 lines in Firefox). A trackpad sends a
 * stream of small ones (a few px each, dozens per swipe), and a trackpad pinch arrives as wheel events with
 * ctrlKey held and tiny fractional deltas. Counting every event as a whole zoom step made trackpads fly; here
 * the zoom is exponential in the distance scrolled, so twenty 5 px events add up to exactly one 100 px notch.
 */

/** One classic mouse-wheel notch, in pixels: the distance that gives a view its usual one-notch step. */
export const NOTCH_PX = 100;
/** A line (deltaMode 1, Firefox's wheel) in pixels: 3 lines a notch, so one notch ≈ NOTCH_PX. */
export const LINE_PX = NOTCH_PX / 3;
/** A single event is never counted as more than one notch, so a fast wheel or a fling doesn't jump. */
export const MAX_EVENT_PX = NOTCH_PX;
/**
 * A pinch's deltaY is the browser's own -100·ln(scale), so exp(deltaY / 100) follows the fingers exactly
 * (the map grows as much as the gap between them).
 */
export const PINCH_PER_PX = 0.01;
/** Pinch events are small; a bigger one is a mouse wheel with Ctrl held, kept to a modest step. */
export const MAX_PINCH_PX = 30;

type WheelLike = Pick<WheelEvent, 'deltaY' | 'deltaMode' | 'ctrlKey'>;

/** deltaY in pixels, whatever unit the browser sent it in (not clamped). */
export function wheelPixels(e: Pick<WheelEvent, 'deltaY' | 'deltaMode'>, pageHeight = 800): number {
  if (e.deltaMode === 1) return e.deltaY * LINE_PX;
  if (e.deltaMode === 2) return e.deltaY * pageHeight;
  return e.deltaY;
}

const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v));

/**
 * How much to zoom for one wheel event: a factor above 1 for wheel down (out), below 1 for wheel up (in).
 * `notchFactor` is the view's step for one full mouse notch (e.g. 1.15); smaller scrolls give a fraction of
 * it, and a pinch follows the fingers whatever the view's step.
 */
export function wheelZoomFactor(e: WheelLike, notchFactor: number, pageHeight?: number): number {
  const px = wheelPixels(e, pageHeight);
  if (e.ctrlKey) return Math.exp(clamp(px, MAX_PINCH_PX) * PINCH_PER_PX);
  return Math.pow(notchFactor, clamp(px, MAX_EVENT_PX) / NOTCH_PX);
}

/**
 * Turns wheel events into whole steps (for things that only move a notch at a time, like tilting): a mouse
 * notch is one step at once; a trackpad's small events add up until they make one.
 */
export class WheelSteps {
  private acc = 0;
  private last = 0;
  /** Whole steps for this event: positive for wheel down. */
  take(e: Pick<WheelEvent, 'deltaY' | 'deltaMode'>, now = performance.now()): number {
    if (now - this.last > 300) this.acc = 0; // (a pause starts afresh: no leftover from a while ago)
    this.last = now;
    this.acc += clamp(wheelPixels(e), MAX_EVENT_PX) / NOTCH_PX;
    const n = Math.trunc(this.acc + Math.sign(this.acc) * 1e-9);
    this.acc -= n;
    return n;
  }
}
