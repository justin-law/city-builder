import { describe, expect, it } from 'vitest';
import { EARTH_RADIUS, fromLocal, greatCircle, toLocal, type LatLon } from '../src/world/geo';

/** Origins from the equator to the far north and south, and either side of the date line. */
const ORIGINS: LatLon[] = [
  { lat: 40.7, lon: -73.97 }, { lat: 0, lon: 0 }, { lat: 60, lon: 10.75 }, { lat: -33.87, lon: 151.21 },
  { lat: 75, lon: -40 }, { lat: -75, lon: 120 }, { lat: 1.5, lon: 179.9 }, { lat: -17, lon: -179.9 },
];
/** Points in a disc out to 50 km, as metres east and north. */
const DISC = Array.from({ length: 12 }, (_, i) => [1, 100, 1000, 20000, 28285, 50000].map((r) => ({ x: r * Math.cos(i * Math.PI / 6 + 0.1), y: r * Math.sin(i * Math.PI / 6 + 0.1) }))).flat();
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe('the flat metres round a place on Earth', () => {
  it('comes back to within a centimetre, out to 50 km', () => {
    for (const o of ORIGINS) for (const p of DISC) expect(dist(toLocal(o, fromLocal(o, p)), p)).toBeLessThan(0.01);
    for (const o of ORIGINS) for (const p of DISC) {
      const ll = fromLocal(o, p);
      // (and from a latitude and longitude round to the same place: a centimetre is about 1e-7 of a degree of latitude)
      expect(greatCircle(fromLocal(o, toLocal(o, ll)), ll)).toBeLessThan(0.01);
    }
  });

  it('keeps the true distance and bearing from the origin', () => {
    for (const o of ORIGINS) for (const p of DISC) {
      const ll = fromLocal(o, p);
      expect(Math.abs(greatCircle(o, ll) - Math.hypot(p.x, p.y))).toBeLessThan(0.001);
    }
    // A kilometre north is north; along a parallel the sphere's own figure.
    const north = toLocal({ lat: 40, lon: 5 }, { lat: 40 + (1000 / EARTH_RADIUS) * (180 / Math.PI), lon: 5 });
    expect(north.x).toBeCloseTo(0, 6);
    expect(north.y).toBeCloseTo(1000, 6);
    const east = toLocal({ lat: 40, lon: 5 }, { lat: 40, lon: 5.01 });
    expect(east.x).toBeGreaterThan(0);
    expect(east.x).toBeCloseTo(0.01 * (Math.PI / 180) * EARTH_RADIUS * Math.cos(40 * Math.PI / 180), 1);
  });

  it('matches great-circle distances between any two points to 0.1%, out to 50 km', () => {
    for (const o of ORIGINS) for (let i = 0; i < DISC.length; i += 3) for (let j = i + 1; j < DISC.length; j += 5) {
      const a = DISC[i], b = DISC[j], flat = dist(a, b), real = greatCircle(fromLocal(o, a), fromLocal(o, b));
      if (real < 1) continue; // (nothing to take a share of)
      expect(Math.abs(flat - real) / real).toBeLessThan(0.001);
    }
  });

  it('crosses the date line without noticing', () => {
    const o = { lat: 10, lon: 179.99 }, p = fromLocal(o, { x: 5000, y: 0 });
    expect(p.lon).toBeLessThan(0); // (gone round to the western side)
    expect(toLocal(o, p).x).toBeCloseTo(5000, 3);
    expect(greatCircle(o, p)).toBeCloseTo(5000, 3);
  });

  it('shrinks everything by the map scale', () => {
    const o = { lat: 40.7, lon: -73.97 }, p = { lat: 40.8, lon: -73.9 };
    const one = toLocal(o, p), small = toLocal(o, p, 0.8);
    expect(small.x).toBeCloseTo(one.x * 0.8, 6);
    expect(small.y).toBeCloseTo(one.y * 0.8, 6);
    expect(greatCircle(fromLocal(o, small, 0.8), p)).toBeLessThan(0.01);
  });

  it('puts the origin at the middle of the map', () => {
    for (const o of ORIGINS) {
      expect(toLocal(o, o)).toEqual({ x: 0, y: 0 });
      expect(fromLocal(o, { x: 0, y: 0 })).toEqual(o);
    }
  });
});
