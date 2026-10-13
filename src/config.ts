/** World is measured in metres; the map spans ±MAP_HALF on both axes. */
export const MAP_HALF = 5000;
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
export const DAY_START = 6 * 3600; // a new game starts at 06:00

// Vehicles
export const CAR_LEN = 4.5;
export const IDM = { a: 1.5, b: 2.5, s0: 2, T: 1.2 } as const;
export const LAT_ACC = 2.5; // comfortable lateral acceleration in curves, m/s²
