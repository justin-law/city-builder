import { N_FLEETS } from '../sim/fleets';

/**
 * What of the vehicles in a player's view goes in this tick's message: most of what a player costs in bytes.
 *
 * - In the **middle** of the view (the central half across and down) everything that moves is sent every tick.
 * - Further out, a vehicle driving at speed is sent **every second tick** (5 Hz, at ten ticks a second, half on the odd
 *   ticks and half on the even). The browser holds it in between and fills in the tick missed (see Fleet), so it moves as
 *   smoothly as the rest. The rate counts ticks and not milliseconds: a server running slow sends everything less often,
 *   and the browser moves them the same way.
 * - A vehicle **standing**, or out there and crawling (a queue: under walking pace), is the browser's to keep. It costs
 *   a record when it comes to rest or into view, and a crawler's position is refreshed when its turn comes round: at most
 *   STANDING_PER_TICK of those to a message, taking turns.
 *
 * One a player is watching drive never waits for a turn when it stops: the browser would forget it (see Fleet).
 */
export const FAR_EVERY = 2;
/** How many standing and crawling vehicles may wait their turn into one message. */
export const STANDING_PER_TICK = 40;
/** A backlog (a zoom out, a new arrival) clears in about this many ticks, whatever the limit above. */
const BACKLOG_TICKS = 10;
/** Moved less than this in a tick (metres): standing. */
export const STILL = 0.005;
/** Moved less than this in a tick (metres): crawling. One step of the position sent (see packVehicles). */
export const CRAWL = 0.125;

export interface StreamView { x0: number; x1: number; y0: number; y1: number }
export interface StreamPick { moving: number[][]; far: number[][]; standing: number[][]; gone: number[] }
type Rec = [id: number, kind: number, x: number, h: number, z: number, heading: number];

const lists = (): number[][] => Array.from({ length: N_FLEETS }, () => []);
const add = (to: number[][], r: Rec) => to[r[1]].push(r[0], r[2], r[3], r[4], r[5]);

export class VehicleStream {
  /** Vehicles the browser holds as moving: id -> the tick by which it must be listed again, or the browser forgets it. */
  private due = new Map<number, number>();
  /** Vehicles the browser holds as standing, whose position there is out of date. */
  private dirty = new Set<number>();
  /** The last id whose turn it was. */
  private turn = -1;
  private tick = 0;
  private cx = 0; private cy = 0; private hw = 0; private hh = 0;
  private drivingFar: Rec[] = [];
  private waiting: Rec[] = [];
  private moving = lists();
  private standingList = lists();
  private count = 0;
  private limit = Infinity;

  /** @param standing the vehicles the browser holds as standing: id -> the tick last seen standing in view. */
  constructor(private readonly standing: Map<number, number>) {}

  /** A new tick's message, for this view; `limit` = the most vehicles in motion it may carry. */
  begin(tick: number, v: StreamView, limit = Infinity): void {
    this.tick = tick;
    this.limit = limit;
    this.cx = (v.x0 + v.x1) / 2; this.cy = (v.y0 + v.y1) / 2;
    this.hw = (v.x1 - v.x0) / 4; this.hh = (v.y1 - v.y0) / 4;
    this.moving = lists(); this.standingList = lists();
    this.drivingFar.length = 0; this.waiting.length = 0;
    this.count = 0;
  }

  /** One vehicle in view: `moved` = how far it went this tick (metres; Infinity if that is not known). */
  look(id: number, kind: number, x: number, h: number, z: number, heading: number, moved: number): void {
    const middle = Math.abs(x - this.cx) <= this.hw && Math.abs(-z - this.cy) <= this.hh;
    const r: Rec = [id, kind, x, h, z, heading], still = moved < STILL;
    if (!still && (middle || moved >= CRAWL)) {
      this.standing.delete(id);
      this.dirty.delete(id);
      if (!middle) { this.drivingFar.push(r); return; }
      if (this.count++ < this.limit) { add(this.moving, r); this.due.set(id, this.tick + 1); }
      return;
    }
    if (this.standing.has(id)) {
      this.standing.set(id, this.tick);
      if (!still) this.dirty.add(id);
      if (this.dirty.has(id)) this.waiting.push(r);
    } else if (this.due.delete(id)) { // (being watched: straight away)
      this.standing.set(id, this.tick);
      add(this.standingList, r);
    } else this.waiting.push(r);
  }

  /** The message: what is due of the vehicles driving further out, and the turns of those waiting. */
  finish(): StreamPick {
    const t = this.tick, far = lists(), gone: number[] = [];
    for (const r of this.drivingFar) {
      const id = r[0];
      if (t < (this.due.get(id) ?? 0)) continue;
      if (this.count++ >= this.limit) continue;
      add(far, r);
      this.due.set(id, t + ((id + t) & 1 ? 1 : FAR_EVERY)); // (one off the beat goes once more to get on it: half on each tick)
    }
    // (due by now and not listed: it has left the view, and the browser has let it go or is about to)
    for (const [id, by] of this.due) if (by <= t) this.due.delete(id);
    const backlog = this.waiting, allowed = Math.max(STANDING_PER_TICK, Math.ceil(backlog.length / BACKLOG_TICKS));
    if (backlog.length > allowed) {
      // Turn by turn in order of id, going round from the last.
      backlog.sort((a, b) => a[0] - b[0]);
      let from = backlog.findIndex((r) => r[0] > this.turn);
      if (from < 0) from = 0;
      for (let k = 0; k < allowed; k++) this.send(backlog[(from + k) % backlog.length]);
      this.turn = backlog[(from + allowed - 1) % backlog.length][0];
    } else for (const r of backlog) this.send(r);
    // Standing vehicles this player holds that are no longer standing in view.
    for (const [id, seenAt] of this.standing) if (seenAt !== t) { this.standing.delete(id); this.dirty.delete(id); if (gone.length < 60000) gone.push(id); }
    return { moving: this.moving, far, standing: this.standingList, gone };
  }

  /** The browser is to forget them all. */
  clear(): void {
    this.standing.clear();
    this.due.clear();
    this.dirty.clear();
  }

  private send(r: Rec): void {
    this.standing.set(r[0], this.tick);
    this.dirty.delete(r[0]);
    add(this.standingList, r);
  }
}

const streams = new WeakMap<{ standing: Map<number, number> }, VehicleStream>();
/** A player's stream (a player being anything holding their `standing`). */
export function streamOf(c: { standing: Map<number, number> }): VehicleStream {
  let s = streams.get(c);
  if (!s) streams.set(c, (s = new VehicleStream(c.standing)));
  return s;
}
