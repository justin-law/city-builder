import { ENERGY, energyMax, energyStart } from '../src/online/shared';

/**
 * Each player's energy bar: points, as of when (real time). It fills by a point every ENERGY.refillMs, up to its size.
 * One bar per account, whichever city the player is building in, so it lives with the accounts.
 * Energy is off for now (Justin, 2026-10-30): nothing costs any, and the bar is hidden. ENERGY=on brings it back.
 */
export class Energy {
  private bars = new Map<string, { pts: number; at: number }>();

  constructor(readonly unlimited = process.env.ENERGY !== 'on') {}

  of(id: string, guest: boolean, now = Date.now()): { now: number; max: number; next: number } {
    if (this.unlimited) return { now: 1e9, max: 1e9, next: 0 };
    const max = energyMax(guest);
    const e = this.bars.get(id) ?? this.bars.set(id, { pts: energyStart(guest), at: now }).get(id)!;
    const gained = Math.floor((now - e.at) / ENERGY.refillMs);
    if (gained > 0) { e.pts = Math.min(max, e.pts + gained); e.at += gained * ENERGY.refillMs; }
    if (e.pts >= max) { e.pts = Math.min(e.pts, max); e.at = now; }
    return { now: Math.floor(e.pts), max, next: e.pts >= max ? 0 : ENERGY.refillMs - (now - e.at) };
  }

  /** Take points off a bar (or, with a negative number, give them back). */
  spend(id: string, n: number): void {
    if (this.unlimited) return;
    const e = this.bars.get(id);
    if (e) e.pts = Math.max(0, e.pts - n);
  }
}
