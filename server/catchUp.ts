/**
 * Growth a city missed while it was asleep (shardPool.ts: a city with nobody in it saves and stops, and its clock with it).
 * When it wakes, the real time since it last saved is turned into growth pulses (config.ts GROWTH_PULSE), and those run a
 * few a second through Growth.pulse, so every usual rule applies. Only building: the clock, the traffic and the books
 * don't run forward.
 */
import { CLOCK_SCALE, GROWTH_PULSE, SIM_DT, TICK_MS } from '../src/config';

export const CATCH_UP = {
  /** At most this much real time asleep is made up (2 hours: about 540 pulses). */
  maxMs: 2 * 3600 * 1000,
  /** At most this many new households a wake. */
  homes: 600,
  /** At most this many extra pulses a second... */
  perSecond: 4,
  /** ...and none once that second's growth has taken this long (the regular pulse included), so the tick doesn't stall. */
  ms: 60,
  /** A city that has built nothing in this many pulses in a row is as full as it gets: the rest are let go. */
  idle: 20,
};

/** Real seconds between growth pulses at normal speed (200 game seconds: about 13). */
export const PULSE_REAL_S = GROWTH_PULSE / ((CLOCK_SCALE * SIM_DT * 1000) / TICK_MS);

/** How many pulses a city asleep for `asleepMs` of real time has missed, as far as it makes them up. */
export function missedPulses(asleepMs: number, pulseS = PULSE_REAL_S): number {
  if (!(asleepMs > 0) || !(pulseS > 0)) return 0; // (no time saved, or a clock that went backwards)
  return Math.floor(Math.min(asleepMs, CATCH_UP.maxMs) / (pulseS * 1000));
}
