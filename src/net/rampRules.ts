import { LEVEL_H } from '../config';

/**
 * How interchange ramps are laid out: one table, used by every tool that builds them (the Interchange templates,
 * the Connect planner, ramps drawn by hand), by the way they meet the highway (net/auxLanes, net/shape) and by the
 * lab's checks (scripts/lab/check.ts).
 *
 * The numbers follow the usual design rules for highway interchanges (the AASHTO "Green Book" in North America,
 * the DMRB in Britain), scaled where the game's map needs it: its highways are shorter and its interchanges closer
 * together than real ones, so lengths are at the short end of the real ranges.
 */
export const RAMP_RULES = {
  /**
   * Speed-change lanes (metres, taper included). An exit's deceleration lane runs this far before the gore; an
   * entry's acceleration lane runs this far after it. Real ones: 100–250 m and 200–400 m at highway speeds.
   */
  exitLane: 220,
  entryLane: 260,
  /** A speed-change lane shorter than this is not worth building (the ramp keeps its old form). */
  shortestLane: 60,
  /** Lanes added or dropped on a highway open or close over this many metres (a 35:1 taper for one lane). */
  laneTaper: 120,
  /** A ramp leaves or joins its speed-change lane at this angle (real ones diverge at 2–5 degrees; the map is tighter). */
  peel: 8,
  /** It stays level with the highway this far, until its deck is clear of the highway's. */
  flat: 85,
  /** Average grade of a ramp climbing or dropping (real: up to 5–7 %); its steepest point may be half as steep again. */
  grade: 0.07,
  /** Steepest point anywhere on a ramp (the lab flags steeper). */
  steepest: 0.115,
  /** Metres of ramp to climb or drop one level comfortably. */
  climb: LEVEL_H / 0.065,
  /** Tightest bend on a ramp (metres of radius), and the loops' radius in the templates (real loops: 45–75 m). */
  tightest: 20,
  loop: 38,
  /**
   * Least distance along a highway between one ramp's end and the next (gore to gore); the lab calls a closer
   * entry-then-exit a weave. Real: 300 m and more; the map is denser.
   */
  spacing: 70,
  weave: 60,
  /** A diamond's junctions sit this far out from the highway, so the queue at them doesn't reach the highway. */
  terminal: 75,
  /** Ramps meet ordinary roads at a junction no shallower than this (degrees; real practice: 60–90). */
  terminalAngle: 55,
  /** Lane balance: a ramp's speed-change lane has as many lanes as the ramp. */
} as const;
