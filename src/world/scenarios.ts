import { CAREER } from './career';
import { TIERS } from './goals';

/**
 * Scenarios: an existing map with a deadline and goals, each goal rated one
 * to three stars. The scenario's stars are those of its weakest goal, so
 * three stars means doing everything well. The game goes on after the
 * deadline; the result is kept, and the best one in this browser is shown in
 * the menu. Scenarios are played alone (online has its own goals).
 */
/** The city in figures, as the scenario judges it (gathered by whoever runs the game: see main.ts). */
export interface CityFacts {
  households: number;
  jobs: number;
  /** Approval, 0 to 100. */
  approval: number;
  /** Average trip, minutes of driving. */
  tripMin: number;
  /** Average traffic speed, km/h. */
  speedKmh: number;
  cash: number;
  /** Average desirability of homes, 0 to 100. */
  desire: number;
  /** The player's town tier (The Region only). */
  tier: number;
  /** Master Builder only. */
  highwayKm: number;
  displaced: number;
}

export interface ScenarioGoal {
  label: string;
  /** The figure judged, from the city now and the city when the scenario began. */
  figure(f: CityFacts, start: CityFacts): number;
  /** The figure for one, two and three stars (falling when `lower` is better). */
  stars: [number, number, number];
  lower?: boolean;
  /** How to show the figure. */
  show(v: number): string;
}

export interface Scenario {
  id: string;
  /** The game mode (map) it is played on. */
  mode: 'sandbox' | 'blank' | 'region' | 'moses';
  name: string;
  blurb: string;
  /** Game days until it is judged. */
  days: number;
  goals: ScenarioGoal[];
}

const min = (v: number) => `${v.toFixed(1)} min`;
const pct = (v: number) => `${Math.round(v)}%`;
const n = (v: number) => Math.round(v).toLocaleString();
const money = (v: number) => `$${(v / 1e6).toFixed(1)}M`;

export const SCENARIOS: Scenario[] = [
  {
    id: 'sprawl-rush', mode: 'sandbox', name: 'Sprawlville: rush hour', days: 5,
    blurb: 'Five days to let Sprawlville grow without the commute falling apart.',
    goals: [
      { label: 'Households added', figure: (f, s) => (f.households / Math.max(1, s.households) - 1) * 100, stars: [10, 25, 50], show: (v) => `+${pct(v)}` },
      { label: 'Average trip', figure: (f) => f.tripMin, stars: [9, 7, 5.5], lower: true, show: min },
      { label: 'Approval', figure: (f) => f.approval, stars: [50, 60, 70], show: pct },
    ],
  },
  {
    id: 'blank-start', mode: 'blank', name: 'From nothing', days: 7,
    blurb: 'An empty map and a week: build a town people want to live in, without going broke.',
    goals: [
      { label: 'Households', figure: (f) => f.households, stars: [300, 800, 1500], show: n },
      // (a trip is only a fair test once there is a town to drive around: no score below 300 households)
      { label: 'Average trip', figure: (f) => (f.households >= 300 ? f.tripMin : 99), stars: [8, 6, 5], lower: true, show: (v) => (v >= 99 ? 'no town yet' : min(v)) },
      { label: 'Treasury', figure: (f) => f.cash, stars: [0, 1_500_000, 3_000_000], show: money },
    ],
  },
  {
    id: 'region-race', mode: 'region', name: 'The Region: race to Town', days: 7,
    blurb: 'Claim a plot beside the downtown and grow it up the tiers in a week, keeping it a nice place to live.',
    goals: [
      { label: 'Tier', figure: (f) => f.tier, stars: [3, 4, 5], show: (v) => TIERS[Math.max(0, Math.min(TIERS.length - 1, Math.round(v)))].name },
      { label: 'Desirability', figure: (f) => f.desire, stars: [55, 60, 65], show: n },
    ],
  },
  {
    id: 'moses', mode: 'moses', name: 'Master Builder', days: CAREER.days,
    blurb: 'The career, with stars: highways built, traffic moving, and as few homes in the way as possible.',
    goals: [
      { label: 'Highway built', figure: (f) => f.highwayKm, stars: [CAREER.goalKm * 0.5, CAREER.goalKm, CAREER.goalKm * 1.5], show: (v) => `${v.toFixed(1)} km` },
      { label: 'Traffic speed', figure: (f) => f.speedKmh, stars: [CAREER.goalSpeed * 0.8, CAREER.goalSpeed, CAREER.goalSpeed * 1.2], show: (v) => `${Math.round(v)} km/h` },
      { label: 'Households displaced', figure: (f) => f.displaced, stars: [3000, 1500, 500], lower: true, show: n },
    ],
  },
];
export const scenarioById = (id: string | null | undefined) => SCENARIOS.find((s) => s.id === id) ?? null;

/**
 * Can this mode (and scenario) be played on New York with all of Manhattan built, instead of The Region? Blank
 * map and The Region can, and the race to Town; Sprawlville, Model City, the career and the tutorial are towns
 * made for the region's map, and "From nothing" counts every household (Manhattan's would win it at once).
 */
export function playsOnNewYork(mode: string, scenario?: string | null): boolean {
  return (mode === 'blank' || mode === 'region') && scenario !== 'blank-start';
}

/** Stars, 0 to 3, for a figure against a goal's thresholds. */
export function rate(g: ScenarioGoal, v: number): number {
  let stars = 0;
  for (const t of g.stars) if (g.lower ? v <= t : v >= t) stars++; else break;
  return stars;
}

/** A scenario being played: what was measured at the start, and the result once judged. */
export interface ScenarioState {
  id: string;
  /** Game clock (seconds) when it began, and the city then. */
  start: number;
  base: CityFacts;
  result?: { stars: number; figures: number[] };
}

export interface ScenarioView {
  name: string;
  /** Game seconds left (0 once judged). */
  left: number;
  goals: { label: string; value: string; stars: number; next: string | null }[];
  /** Stars now (the weakest goal's), or the result once judged. */
  stars: number;
  done: boolean;
}

/** Where a scenario stands: each goal's figure and stars, and the next threshold to aim for. */
export function scenarioView(st: ScenarioState, f: CityFacts, clock: number): ScenarioView | null {
  const s = scenarioById(st.id);
  if (!s) return null;
  const figures = st.result?.figures ?? s.goals.map((g) => g.figure(f, st.base));
  const goals = s.goals.map((g, k) => {
    const v = figures[k], stars = rate(g, v);
    return { label: g.label, value: g.show(v), stars, next: stars < 3 ? g.show(g.stars[stars]) : null };
  });
  return { name: s.name, left: st.result ? 0 : Math.max(0, st.start + s.days * 86400 - clock), goals, stars: st.result?.stars ?? Math.min(...goals.map((g) => g.stars)), done: !!st.result };
}

/** Once the deadline has passed, judge the scenario (once). Returns the stars when it has just been judged. */
export function judge(st: ScenarioState, f: CityFacts, clock: number): number | null {
  const s = scenarioById(st.id);
  if (!s || st.result || clock < st.start + s.days * 86400) return null;
  const figures = s.goals.map((g) => g.figure(f, st.base));
  st.result = { stars: Math.min(...s.goals.map((g, k) => rate(g, figures[k]))), figures };
  return st.result.stars;
}
