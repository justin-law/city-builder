/** A patch of ground (2D, y north), as the server is told it (see session.ts `look`). */
export interface Bounds { x0: number; x1: number; y0: number; y1: number }

/** Below this much movement of any edge (metres, or this share of the view's span if more) the view is the same one. */
const STILL_M = 25, STILL_SHARE = 0.05;

/** Has the ground in view moved or grown enough since `was` to be worth telling the server? */
export function viewMoved(was: Bounds | null, now: Bounds): boolean {
  if (!was || !Number.isFinite(was.x0)) return true; // (from looking at nothing: the tab was in the background)
  const tol = Math.max(STILL_M, STILL_SHARE * Math.min(now.x1 - now.x0, now.y1 - now.y0));
  return Math.abs(now.x0 - was.x0) > tol || Math.abs(now.x1 - was.x1) > tol || Math.abs(now.y0 - was.y0) > tol || Math.abs(now.y1 - was.y1) > tol;
}

/**
 * Tells the server what the camera looks at as soon as that changes, not only on the 400 ms heartbeat: zooming into a
 * city, its buildings are asked for while the camera is still on its way. `moved` is called often (every 100 ms) and
 * sends at most once per `gapMs`, and only when the view has moved materially; a call during the gap is caught by the
 * next one, so where the camera stops is always sent. `send` always sends (the heartbeat, a jump, the tab hidden).
 */
export class ViewSender {
  private last: Bounds | null = null;
  private at = -Infinity;
  constructor(private readonly out: (b: Bounds) => void, private readonly gapMs = 100) {}

  send(b: Bounds, t = performance.now()): void {
    this.last = b;
    this.at = t;
    this.out(b);
  }

  /** Send `b` if it is materially new and the last send was long enough ago; true if it went. */
  moved(b: Bounds, t = performance.now()): boolean {
    if (t - this.at < this.gapMs || !viewMoved(this.last, b)) return false;
    this.send(b, t);
    return true;
  }
}
