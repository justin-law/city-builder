/**
 * Zoning with a finger. One finger paints and two move the map, but two fingers never land at quite the same
 * moment: the first one down slid a little before the second arrived, and zoned a stretch of road nobody meant
 * to (online it went straight to the server). So a finger's first moments of painting are held back, GRACE_MS
 * of them: if a second finger lands in that time nothing was painted, the hand was moving the map; if not, the
 * held points are painted and it carries on as it goes. A finger that has been painting a while meant it, and
 * a second finger then only ends the stroke. (A mouse paints at once: it is never the first of two.)
 */

/** How long a finger's painting is held back in case a second finger is on its way (milliseconds). */
export const GRACE_MS = 140;

export class FingerGate<P> {
  private held: P[] = [];
  /** Has it begun painting (past the grace, still one finger)? */
  live = false;

  constructor(private readonly since: number) {}

  /** The finger is at p at time `now`: the points to paint now (none while it might still be the first of two). */
  move(p: P, now: number): P[] {
    if (this.live) return [p];
    this.held.push(p);
    return now - this.since >= GRACE_MS ? this.flush() : [];
  }

  /** Time has passed with the finger still: the held points, once the grace is over (see move). */
  tick(now: number): P[] {
    return !this.live && this.held.length && now - this.since >= GRACE_MS ? this.flush() : [];
  }

  /** The finger lifted, alone all along: whatever is held is painted. */
  lift(): P[] {
    return this.live ? [] : this.flush();
  }

  /** A second finger landed: nothing held is painted. True if the stroke had already begun (it stays, and ends). */
  second(): boolean {
    this.held = [];
    return this.live;
  }

  private flush(): P[] {
    const out = this.held;
    this.held = [];
    this.live = true;
    return out;
  }
}
