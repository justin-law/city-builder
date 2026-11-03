import type { V2 } from '../net/geometry';

/**
 * The sums behind Street View's little map (streetMap.ts): where a point on the ground falls on the map, where a tap
 * on the map falls on the ground, how the map shares the screen, how far it may be sized and dragged, and what tells a
 * tap from a drag. Pure: tests drive it without a screen.
 */

/** How the map lies: the point (x, y) on the ground at the middle of a w x h box (CSS pixels), `rot` radians clockwise from north at the top, `scale` pixels to the metre. */
export interface MapFrame { x: number; y: number; rot: number; scale: number; w: number; h: number }

/** About how many metres across the map shows at its first size. */
export const MAP_ACROSS = 350;
/** The widest an upright screen can be for the split: wider than this it has room for the map in a corner. */
const SPLIT_MAX_W = 768;

/** A press that strays less than this (CSS pixels) and lets go this soon (ms) is a tap; straying further makes it a drag for good. */
export const TAP_MOVE = 6;
export const TAP_MS = 500;
export const isDrag = (far: number): boolean => far >= TAP_MOVE;
export const isTap = (far: number, ms: number): boolean => !isDrag(far) && ms < TAP_MS;

/** The corner map: its first size (a screen that is small to the hand gets a share of its short side), and the least it may be. */
export const INSET_DESK = 180;
export const INSET_MIN = 104;
/** The upright phone's strip, as a share of the screen's height: its first size and its bounds (the picture keeps at least half), and the fewest pixels tall it may be, for its buttons. */
export const SPLIT_FIRST = 0.25;
export const SPLIT_MAX = 0.5;
const SPLIT_MIN = 0.15;
const SPLIT_MIN_PX = 110;
/** The furthest the map may be dragged from you (metres). */
export const PAN_MAX = 1000;
/** A phone: the most backing pixels for the map, so that a bigger map trades sharpness for frame rate. (A 430 px wide phone's first size is about 400 000 at 2x.) */
const TOUCH_PIXELS = 420_000;

export const insetFirst = (vw: number, vh: number, small: boolean): number => small ? Math.max(0.22 * Math.min(vw, vh), INSET_MIN) : INSET_DESK;

/** A corner map's size kept between the least and six tenths of the screen's short side (anything unreadable is the first size). */
export function clampInset(px: number, vw: number, vh: number, small: boolean): number {
  const first = insetFirst(vw, vh, small);
  if (!Number.isFinite(px)) return first;
  return Math.round(Math.min(Math.max(px, INSET_MIN), Math.max(first, 0.6 * Math.min(vw, vh))));
}

/** The size a drag of (dx, dy) on the corner map's grip gives. The grip is its top right corner: out to the right or up makes it bigger, whichever way the pointer went further. */
export const dragInset = (start: number, dx: number, dy: number, vw: number, vh: number, small: boolean): number =>
  clampInset(start + (Math.abs(dx) > Math.abs(dy) ? dx : -dy), vw, vh, small);

/** A strip's share of the screen's height kept within its bounds (anything unreadable is the first size). */
export function clampSplit(k: number, vh: number): number {
  if (!Number.isFinite(k)) return SPLIT_FIRST;
  return Math.min(Math.max(k, SPLIT_MIN, SPLIT_MIN_PX / Math.max(1, vh)), SPLIT_MAX);
}

/** The share a drag of dy on the strip's handle (along its top edge) gives: up makes it taller. */
export const dragSplit = (start: number, dy: number, vh: number): number => clampSplit(start - dy / Math.max(1, vh), vh);

/** Pixels to the metre for the map's first size here, kept as it is sized: a bigger map shows more ground, not the same ground larger. */
export function firstScale(layout: 'split' | 'inset' | 'closed', vw: number, vh: number, small: boolean): number {
  if (layout === 'split') return mapScale(vw, vh * SPLIT_FIRST);
  const s = insetFirst(vw, vh, small);
  return mapScale(s, s);
}

/** Backing pixels to each CSS pixel: at most 2, and on a phone at most what TOUCH_PIXELS allows. */
export function mapDpr(w: number, h: number, dpr: number, touch: boolean): number {
  const most = Math.min(2, dpr || 1);
  return touch ? Math.min(most, Math.sqrt(TOUCH_PIXELS / Math.max(1, w * h))) : most;
}

/** How far the map's middle is from you (metres on the ground). Changed in place: the map does this every frame it is moving. */
export interface MapPan { x: number; y: number }

/** Drag the map (dx, dy) CSS pixels: what was under the hand stays under it, however the map is turned, out to PAN_MAX from you. */
export function panBy(pan: MapPan, dx: number, dy: number, rot: number, scale: number): void {
  const right = -dx / scale, up = dy / scale, c = Math.cos(rot), s = Math.sin(rot);
  pan.x += right * c + up * s;
  pan.y += -right * s + up * c;
  const far = Math.hypot(pan.x, pan.y);
  if (far > PAN_MAX) { pan.x *= PAN_MAX / far; pan.y *= PAN_MAX / far; }
}

/** One step of the map easing back to you over about a quarter of a second; false once it is there. */
export function easePan(pan: MapPan, dt: number): boolean {
  const k = Math.exp(-dt / 0.08);
  pan.x *= k;
  pan.y *= k;
  if (Math.hypot(pan.x, pan.y) >= 1) return true;
  pan.x = pan.y = 0;
  return false;
}

/** Pixels to the metre for a map this size. (By its area, so that a wide short strip still sees some way ahead.) */
export function mapScale(w: number, h: number): number {
  return Math.sqrt(Math.max(1, w) * Math.max(1, h)) / MAP_ACROSS;
}

/** The way the map is turned: heading-up has the way you look at the top, north-up has north. */
export function mapRotation(headingUp: boolean, heading: number): number {
  return headingUp ? heading : 0;
}

/** A point on the ground to a point on the map. */
export function worldToMap(f: MapFrame, p: V2): { x: number; y: number } {
  const dx = p.x - f.x, dy = p.y - f.y, c = Math.cos(f.rot), s = Math.sin(f.rot);
  return { x: f.w / 2 + f.scale * (dx * c - dy * s), y: f.h / 2 - f.scale * (dx * s + dy * c) };
}

/** A point on the map to a point on the ground: the inverse of worldToMap, for a tap. */
export function mapToWorld(f: MapFrame, m: { x: number; y: number }): V2 {
  const right = (m.x - f.w / 2) / f.scale, up = (f.h / 2 - m.y) / f.scale, c = Math.cos(f.rot), s = Math.sin(f.rot);
  return { x: f.x + right * c + up * s, y: f.y - right * s + up * c };
}

/** How wide the eye sees from side to side (radians), for its field of view up and down (degrees) and the picture's shape. */
export function coneWidth(fovDeg: number, aspect: number): number {
  return 2 * Math.atan(Math.tan((fovDeg * Math.PI) / 360) * aspect);
}

/** How the map shares the screen: under the picture on a phone held upright, in a corner otherwise, or put away. */
export function mapLayout(w: number, h: number, collapsed: boolean): 'split' | 'inset' | 'closed' {
  if (collapsed) return 'closed';
  return h > w && w <= SPLIT_MAX_W ? 'split' : 'inset';
}

/** How far the base picture must reach from its centre (metres): the map's corners, whichever way it turns, and `margin` to walk before drawing it again. */
export function baseReach(w: number, h: number, scale: number, margin: number): number {
  return Math.hypot(w, h) / 2 / scale + margin;
}
