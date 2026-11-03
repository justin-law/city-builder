import { describe, expect, it } from 'vitest';
import { closesLoop, STATION_GAP } from '../src/world/trams';

describe('closing a transit line on its first stop', () => {
  const stops = [{ x: 0, y: 0 }, { x: 500, y: 0 }, { x: 500, y: 500 }];

  it('needs two stops first', () => {
    expect(closesLoop(stops.slice(0, 1), { x: 0, y: 0 }, 30, true)).toBe(false);
    expect(closesLoop(stops.slice(0, 2), { x: 0, y: 0 }, 30, true)).toBe(true);
  });

  it('takes a fingertip, however far out the map is zoomed', () => {
    // (zoomed out, a fingertip covers 90 m: a tap 80 m off the first stop is on it)
    expect(closesLoop(stops, { x: 80, y: 0 }, 90, false)).toBe(true);
    expect(closesLoop(stops, { x: 80, y: 0 }, 5, false)).toBe(false);
    // (zoomed right in: still 20 m round a stop)
    expect(closesLoop(stops, { x: 15, y: 0 }, 2, false)).toBe(true);
  });

  it('closes a subway anywhere too close to its first station for another to go', () => {
    expect(closesLoop(stops, { x: 0, y: STATION_GAP - 5 }, 10, true)).toBe(true);
    expect(closesLoop(stops, { x: 0, y: STATION_GAP + 5 }, 10, true)).toBe(false);
    // (a bus stop may go that near: only a tap on the first stop closes a bus route)
    expect(closesLoop(stops, { x: 0, y: STATION_GAP - 5 }, 10, false)).toBe(false);
  });
});
