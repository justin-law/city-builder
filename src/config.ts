/**
 * World is measured in metres; the map spans ±MAP_HALF on both axes. It depends on which map is being
 * played (see world/maps.ts: the 10 km region, or the 40 km New York map), so it is set at run time:
 * read it where it is used, never copy it into a module-level constant.
 */
export let MAP_HALF = 5000;
const resized: (() => void)[] = [];
/** Call fn whenever the map changes size (grids sized by the map reallocate themselves). */
export function onMapResize(fn: () => void): void {
  resized.push(fn);
}
/** Change the size of the map (world/maps.ts does this when a map is chosen). */
export function setMapHalf(half: number): void {
  if (half === MAP_HALF) return;
  MAP_HALF = half;
  for (const fn of resized) fn();
}
/** Height of one elevation level (overpasses), in metres. */
export const LEVEL_H = 8;
/** The highest level a road can be drawn at (ground is 0). */
export const MAX_LEVEL = 4;
/** Names of the levels, for the road tool. */
export const LEVEL_NAMES = ['Ground', 'Elevated', 'High', 'Higher', 'Highest'];
export const LANE_W = 3.5;
/** Radius of a cul-de-sac bulb (houses fan out around it). */
export const BULB_R = 11;
/** Spacing of resampled lane polylines, in metres. */
export const STEP = 2;

// Simulation timing
export const SIM_DT = 0.1; // simulated seconds per step
export const TICK_MS = 100; // real ms between worker ticks at 1× speed
/** The day clock runs this many times faster than the cars drive. */
export const CLOCK_SCALE = 15;
/**
 * Online, zoned land fills in a pulse every this many game seconds (200: every 13 real seconds), and each pulse
 * builds ONLINE_GROWTH times its share of an hour's homes, offices and industry: a player who zones a street sees
 * it start to fill within seconds, and fill about three times faster than it did with a pulse every ten game minutes.
 */
export const GROWTH_PULSE = 200, ONLINE_GROWTH = 3;
export const DAY_START = 6 * 3600; // a new game starts at 06:00

// Vehicles
export const CAR_LEN = 4.5;
export const IDM = { a: 1.5, b: 2.5, s0: 2, T: 1.2 } as const;
export const LAT_ACC = 2.5; // comfortable lateral acceleration in curves, m/s²
