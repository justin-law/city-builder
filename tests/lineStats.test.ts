import { describe, expect, it } from 'vitest';
import { lineStats, lineTotals, trendLabel, vehicleCap, type LineRides } from '../src/ui/lineStats';
import { BUS_CAP, METRO, TRAM_CAP } from '../src/sim/tuning';
import { RATES } from '../src/world/economy';
import { vehiclePerDay } from '../src/world/trams';

const stop = { x: 0, y: 0 };
const routes = [
  { id: 1, name: 'Route 1', color: '#e33', stops: [stop, stop, stop], buses: 2 },
  { id: 2, name: 'Tram 2', color: '#3a3', stops: [stop, stop], buses: 3, tram: true },
  { id: 3, name: 'Subway 3', color: '#33e', stops: [stop, stop, stop, stop], buses: 4, metro: true },
  { id: 4, name: 'Railway 4', color: '#999', stops: [stop, stop], buses: 1, metro: true, rail: true },
];

describe('the Transit view\'s list of lines', () => {
  it('puts the busiest line first, counting today so far for a line with no whole day yet', () => {
    const rides = new Map<number, LineRides>([
      [1, { day: 500, today: 40 }],
      [2, { day: -1, today: 900 }],
      [3, { day: 2000, today: 10 }],
    ]);
    const rows = lineStats(routes, rides);
    expect(rows.map((r) => r.id)).toEqual([3, 2, 1, 4]);
    expect(rows[1]).toMatchObject({ riders: 900, partial: true, mode: 'tram' });
    expect(rows[0]).toMatchObject({ riders: 2000, partial: false, mode: 'metro', vehicles: 4, stops: 4 });
    // (a line the sim has said nothing of yet: no rides, today so far)
    expect(rows[3]).toMatchObject({ riders: 0, partial: true, mode: 'rail', trend: null, load: null, waiting: null });
  });

  it('breaks a tie by name, numbers in order', () => {
    const r = [{ ...routes[0], id: 10, name: 'Route 10' }, { ...routes[0], id: 9, name: 'Route 9' }];
    expect(lineStats(r, new Map()).map((x) => x.name)).toEqual(['Route 9', 'Route 10']);
  });

  it('trends the last whole day against the one before, only when there were two', () => {
    const rides = new Map<number, LineRides>([
      [1, { day: 560, today: 0, prev: 500 }],
      [2, { day: 400, today: 0, prev: 500 }],
      [3, { day: 300, today: 0, prev: -1 }],
      [4, { day: -1, today: 50, prev: 80 }],
    ]);
    const by = new Map(lineStats(routes, rides).map((r) => [r.id, r]));
    expect(by.get(1)!.trend).toBeCloseTo(0.12);
    expect(by.get(2)!.trend).toBeCloseTo(-0.2);
    expect(by.get(3)!.trend).toBeNull();
    expect(by.get(4)!.trend).toBeNull(); // (no whole day of its own to compare)
    expect(trendLabel(0.12)).toBe('▲ 12%');
    expect(trendLabel(-0.2)).toBe('▼ 20%');
    expect(trendLabel(0.01)).toBe('steady');
  });

  it('says how full the vehicles are against what they carry, and who waits at the stops of road lines', () => {
    const rides = new Map<number, LineRides>([
      [1, { day: 0, today: 0, onBoard: 60, waiting: 7 }],
      [2, { day: 0, today: 0, onBoard: 3 * TRAM_CAP * 1.2, waiting: 0 }],
      [3, { day: 0, today: 0, onBoard: 900, waiting: 5 }],
    ]);
    const by = new Map(lineStats(routes, rides).map((r) => [r.id, r]));
    expect(by.get(1)!.load).toBeCloseTo(60 / (2 * BUS_CAP));
    expect(by.get(1)!.waiting).toBe(7);
    expect(by.get(2)!.load).toBeCloseTo(1.2); // (crowded: more than it carries)
    expect(by.get(3)!.load).toBeCloseTo(900 / (4 * METRO.cap));
    expect(by.get(3)!.waiting).toBeNull(); // (nobody queues on the road for a subway)
    expect(vehicleCap('rail')).toBe(METRO.cap);
  });

  it('adds fares and running cost a day only when asked (playing alone)', () => {
    const rides = new Map<number, LineRides>([[1, { day: 500, today: 0 }]]);
    expect(lineStats(routes, rides)[0].fares).toBeUndefined();
    const r = lineStats(routes, rides, true).find((x) => x.id === 1)!;
    expect(r.fares).toBe(500 * RATES.fare);
    expect(r.upkeep).toBe(2 * vehiclePerDay('bus'));
  });

  it('totals the rides, and the load weighted by what each line carries', () => {
    const rides = new Map<number, LineRides>([
      [1, { day: 100, today: 0, onBoard: 2 * BUS_CAP }], // full
      [2, { day: 50, today: 0, onBoard: 0 }], // empty
    ]);
    const t = lineTotals(lineStats(routes.slice(0, 2), rides));
    expect(t.riders).toBe(150);
    expect(t.load).toBeCloseTo((2 * BUS_CAP) / (2 * BUS_CAP + 3 * TRAM_CAP));
    expect(lineTotals([]).load).toBeNull();
  });
});
