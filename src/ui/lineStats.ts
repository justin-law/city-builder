import { BUS_CAP, METRO, TRAM_CAP } from '../sim/tuning';
import { RATES } from '../world/economy';
import { modeOf, vehiclePerDay, type Mode } from '../world/trams';

/**
 * What the sim says about one transit line (by route id): rides on its last whole game day (-1: it hasn't run one
 * yet), today so far, and the whole day before the last (-1: none); then people on board and waiting at its stops now,
 * and on board in its busiest hour (the last day's, or today's so far: see TrafficSim.lineBusiest).
 * The last four are absent from a server that doesn't send them.
 */
export interface LineRides { day: number; today: number; prev?: number; onBoard?: number; waiting?: number; busy?: number }

/** One row of the Transit view's list of lines (see linePanel.ts). */
export interface LineRow {
  id: number;
  name: string;
  color: string;
  mode: Mode;
  /** Rides a day: the last whole day's, or today's so far while `partial`. */
  riders: number;
  partial: boolean;
  /** The last whole day against the one before, as a fraction (+0.12: 12% up); null without two whole days to go by. */
  trend: number | null;
  vehicles: number;
  stops: number;
  /** How full its vehicles are in its busiest hour (or now, from a server that doesn't say): 0 to 1, or more (crowded); null if not known. */
  load: number | null;
  /** People on board then, on average; and whether that is the busiest hour (else it is now). */
  aboard: number | null;
  busiest: boolean;
  /** People waiting at its stops now; null if not known (and never for a subway or railway: nobody queues on the road). */
  waiting: number | null;
  /** Playing alone: fares taken and running cost, a day. */
  fares?: number;
  upkeep?: number;
}

/** People one vehicle carries. */
export const vehicleCap = (m: Mode) => (m === 'metro' || m === 'rail' ? METRO.cap : m === 'tram' ? TRAM_CAP : BUS_CAP);

/** Every line's figures, busiest first. With `money`, each line's fares and running cost a day too. */
export function lineStats(
  routes: { id: number; name: string; color: string; stops: unknown[]; buses: number; tram?: boolean; metro?: boolean; rail?: boolean }[],
  rides: Map<number, LineRides>,
  money = false,
): LineRow[] {
  const rows = routes.map((r): LineRow => {
    const s = rides.get(r.id), mode = modeOf(r), vehicles = Math.max(1, r.buses);
    const partial = !s || s.day < 0, riders = s ? (s.day >= 0 ? s.day : s.today) : 0;
    const trend = s && s.day >= 0 && s.prev !== undefined && s.prev > 0 ? (s.day - s.prev) / s.prev : null;
    const aboard = s?.busy ?? s?.onBoard ?? null, load = aboard !== null ? aboard / (vehicles * vehicleCap(mode)) : null;
    const waiting = s?.waiting !== undefined && mode !== 'metro' && mode !== 'rail' ? s.waiting : null;
    const row: LineRow = { id: r.id, name: r.name, color: r.color, mode, riders, partial, trend, vehicles: r.buses, stops: r.stops.length, load, aboard: aboard === null ? null : Math.round(aboard), busiest: s?.busy !== undefined, waiting };
    if (money) { row.fares = riders * RATES.fare; row.upkeep = r.buses * vehiclePerDay(mode); }
    return row;
  });
  return rows.sort((a, b) => b.riders - a.riders || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** A trend in a few characters: "▲ 12%", "▼ 5%", or "steady" within 2% either way. */
export function trendLabel(t: number): string {
  if (Math.abs(t) < 0.02) return 'steady';
  return `${t > 0 ? '▲' : '▼'} ${Math.min(999, Math.round(Math.abs(t) * 100))}%`;
}

/** All the lines together: rides a day, and how full their vehicles are on average, each in its busiest hour (null if not known). */
export function lineTotals(rows: LineRow[]): { riders: number; load: number | null } {
  const known = rows.filter((r) => r.load !== null);
  const seats = known.reduce((m, r) => m + Math.max(1, r.vehicles) * vehicleCap(r.mode), 0);
  const aboard = known.reduce((m, r) => m + r.load! * Math.max(1, r.vehicles) * vehicleCap(r.mode), 0);
  return { riders: rows.reduce((m, r) => m + r.riders, 0), load: seats ? aboard / seats : null };
}
