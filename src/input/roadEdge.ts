import { arcTable, cubicLength, subCurve, tAtLength, type Cubic, type V2 } from '../net/geometry';

/**
 * Drawing a road with a finger past the edge of a phone's screen. Lifting the finger ends a road, and a phone
 * shows a few hundred metres, so a long road needs the map to move while the finger is still down: held near
 * an edge of the map, the finger scrolls it that way and the road follows. In the shared world a road is built
 * in pieces of up to 400 m, so a long stroke builds a piece each time it gets that far, and carries on.
 */

/** The part of the screen the map shows, between the bars and buttons over it (in client pixels). */
export type Frame = { left: number; top: number; right: number; bottom: number };

/** How deep the band along each edge of the map is where a finger scrolls it. */
export const EDGE_PX = 48;
/** How fast the map scrolls with the finger at, or past, the edge (pixels a second). */
export const EDGE_SPEED = 620;
/** Seconds for the scrolling to reach full speed, so a road started near an edge doesn't run off. */
export const EDGE_RAMP = 0.3;

/**
 * The map the interface leaves showing: the canvas, less the bars across its top and bottom and the buttons
 * down its sides, found by looking out from the middle of the map along a few lines until something covers it.
 */
export function mapFrame(canvas: HTMLElement, at: (x: number, y: number) => Element | null = (x, y) => document.elementFromPoint(x, y)): Frame {
  const r = canvas.getBoundingClientRect();
  const f: Frame = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  const step = 4, cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const clear = (x: number, y: number) => at(x, y) === canvas;
  for (const k of [0.25, 0.5, 0.75]) {
    const x = r.left + r.width * k, y = r.top + r.height * k;
    // (each line runs out from the middle while the map is still under it, to the canvas's own edge at most)
    let t = cy; while (t > r.top && clear(x, Math.max(r.top, t - step))) t = Math.max(r.top, t - step);
    let b = cy; while (b < r.bottom && clear(x, Math.min(r.bottom - 1, b + step))) b = Math.min(r.bottom, b + step);
    let l = cx; while (l > r.left && clear(Math.max(r.left, l - step), y)) l = Math.max(r.left, l - step);
    let rr = cx; while (rr < r.right && clear(Math.min(r.right - 1, rr + step), y)) rr = Math.min(r.right, rr + step);
    f.top = Math.max(f.top, t); f.bottom = Math.min(f.bottom, b);
    f.left = Math.max(f.left, l); f.right = Math.min(f.right, rr);
  }
  // (a frame squeezed to nothing by a sheet left open, or a button in the middle: fall back to the whole canvas)
  return f.bottom - f.top < 3 * EDGE_PX || f.right - f.left < 3 * EDGE_PX ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : f;
}

/**
 * Which way, and how fast, to scroll the map for a finger at (x, y): toward the edge it is near, faster the
 * closer it gets (full speed at the edge and past it, over the bars). Screen pixels a second, in the direction
 * of the land to bring into view; zero away from the edges. `held` is how long it has been near an edge.
 */
export function edgeVelocity(x: number, y: number, f: Frame, held = EDGE_RAMP): { vx: number; vy: number } {
  const push = (d: number) => (d >= EDGE_PX ? 0 : Math.min(1, (EDGE_PX - d) / EDGE_PX));
  const ramp = Math.min(1, held / EDGE_RAMP);
  const speed = (k: number) => EDGE_SPEED * k * k * ramp;
  const vx = speed(push(f.right - x)) - speed(push(x - f.left));
  const vy = speed(push(f.bottom - y)) - speed(push(y - f.top));
  return { vx, vy };
}

/**
 * Where to end a piece of road drawn from `a` toward the finger at `b`, once the stroke nears `max` metres
 * (the longest road the shared world builds at a time): a little short of it along the way, or null while
 * the stroke is still short enough to be one road.
 */
export function pieceEnd(a: V2, b: V2, max: number): V2 | null {
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  if (d <= max * 0.95) return null;
  const k = (max * 0.9) / d;
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
}

/**
 * A road longer than the server builds at a time (`max` metres), as the pieces to send instead: equal lengths,
 * each comfortably under the limit, end to end along the same curve. A road short enough is one piece.
 */
export function roadPieces(c: Cubic, max: number): Cubic[] {
  const len = cubicLength(c), n = Math.ceil(len / (max * 0.9));
  if (n <= 1) return [c];
  const table = arcTable(c, 128);
  const ts = Array.from({ length: n + 1 }, (_, i) => (i === 0 ? 0 : i === n ? 1 : tAtLength(table, (len * i) / n)));
  return ts.slice(1).map((t, i) => subCurve(c, ts[i], t));
}
