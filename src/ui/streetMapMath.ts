import type { V2 } from '../net/geometry';

/**
 * The sums behind Street View's little map (streetMap.ts): where a point on the ground falls on the map, where a tap
 * on the map falls on the ground, and how the map shares the screen. Pure: tests drive it without a screen.
 */

/** How the map lies: the player at the middle of a w x h box (CSS pixels), `rot` radians clockwise from north at the top, `scale` pixels to the metre. */
export interface MapFrame { x: number; y: number; rot: number; scale: number; w: number; h: number }

/** About how many metres across the map shows. */
export const MAP_ACROSS = 350;
/** The widest an upright screen can be for the split: wider than this it has room for the map in a corner. */
const SPLIT_MAX_W = 768;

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
