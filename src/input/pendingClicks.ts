import type { RSeg } from '../net/network';

/**
 * What has been clicked online and not yet changed on the map. The server's next rebuild is what shows an edit, and a
 * click in the meantime would count as a new edit: on a road, the next stretch gone, or "Nothing to bulldoze there". So
 * clicking the same thing again sends nothing, until the map shows the change, the server refuses, or WAIT_MS has gone by.
 */
export type PendingClick =
  | { kind: 'building'; id: number }
  | { kind: 'road'; seg: number; span: [number, number]; was: string }
  | { kind: 'zone'; key: string; seg: number; was: string };

/** Longer than the server leaves between rebuilds (three seconds at most) and a rebuild itself. After this, a click is sent whatever the map shows. */
export const WAIT_MS = 10_000;

/** What of a road an edit changes: bulldozed or split, its ends; zoned, its zones. */
export const segState = (s: RSeg): string => `${s.a}:${s.b}:${JSON.stringify(s.zones ?? {})}`;

type Entry = PendingClick & { at: number };

export class PendingClicks {
  private all: Entry[] = [];
  constructor(private seg: (id: number) => RSeg | undefined, private hasBuilding: (id: number) => boolean, private now: () => number = Date.now) {}

  add(click: PendingClick): void { this.all.push({ ...click, at: this.now() }); }

  /** The server has refused something. Which, it doesn't say: anything may be asked again. */
  clear(): void { this.all = []; }

  /** Let go of what has come to pass, or been waited for long enough. */
  prune(): void {
    if (!this.all.length) return;
    const now = this.now();
    this.all = this.all.filter((c) => {
      if (now - c.at > WAIT_MS) return false;
      if (c.kind === 'building') return this.hasBuilding(c.id);
      const s = this.seg(c.seg);
      return !!s && segState(s) === c.was;
    });
  }

  buildingGoing(id: number): boolean { this.prune(); return this.all.some((c) => c.kind === 'building' && c.id === id); }
  roadGoing(seg: number, t: number): boolean { this.prune(); return this.all.some((c) => c.kind === 'road' && c.seg === seg && t >= c.span[0] && t <= c.span[1]); }
  zoning(key: string): boolean { this.prune(); return this.all.some((c) => c.kind === 'zone' && c.key === key); }
}

/** A press and release with the mouse that wandered less than this (px) is still a click, not a box. */
export const CLICK_WOBBLE = 14;
/** Did the bulldozer's press and release mean a click, rather than a box dragged over things? */
export const isClick = (dx: number, dy: number, wantsBox: boolean): boolean => !wantsBox && Math.hypot(dx, dy) < CLICK_WOBBLE;
