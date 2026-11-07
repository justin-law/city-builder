import { describe, expect, it } from 'vitest';
import { altForHalfHeight, drawnUnder, FLAT_SPAN, flatFrame, flatness, fromSphere, groundUnder, onGlobe, screenOf, toSphere, type Vec3 } from '../src/globe/globeMath';
import { FLAT_GLSL } from '../src/globe/globeFlat';
import { EARTH_RADIUS, type LatLon } from '../src/world/geo';
import { merc, wrapX } from '../src/world/plane';

const FOV = 40, W = 1400, H = 800, RAD = Math.PI / 180;
/** The map's furthest zoom (main.ts PLANE_FURTHEST): the globe takes over at this half height. */
const HANDOVER = 75000;
const BELOW = altForHalfHeight(HANDOVER, FOV);
/** A place `east` and `north` km from another (a short way: as near as the test needs). */
const off = (p: LatLon, east: number, north: number): LatLon => ({ lat: p.lat + (north * 1000) / EARTH_RADIUS / RAD, lon: p.lon + (east * 1000) / (EARTH_RADIUS * Math.cos(p.lat * RAD)) / RAD });

/** Where the map draws a place, looking straight down at `mid` with this half height and yaw (as main.ts hands over: yaw = -heading). */
function onMap(p: LatLon, mid: LatLon, halfHeight: number, heading: number): { x: number; y: number } {
  // (the map's window scale k cancels against its zoom: zoom = halfHeight * k / cos(lat), so a plane metre is cos(lat) / halfHeight of half the screen)
  const a = merc(p), b = merc(mid), s = Math.cos(mid.lat * RAD) / halfHeight, e = wrapX(a.x - b.x) * s, n = (a.y - b.y) * s;
  // (screen-up is `heading` clockwise from north)
  const right = e * Math.cos(heading) - n * Math.sin(heading), up = e * Math.sin(heading) + n * Math.cos(heading);
  return { x: W / 2 + right * (H / 2), y: H / 2 - up * (H / 2) };
}

describe('the globe drawn as the map is, at the handover', () => {
  for (const [name, mid] of [['San Francisco', { lat: 37.8, lon: -122.42 }], ['London', { lat: 51.5, lon: -0.12 }], ['Tromso', { lat: 69.6, lon: 18.9 }], ['Quito', { lat: -0.2, lon: -78.5 }], ['Fiji, across the date line', { lat: -17.7, lon: 179.9 }]] as const) {
    for (const heading of [0, 0.7]) {
      it(`puts every place where the map has it, to a tenth of a pixel: ${name}, heading ${heading}`, () => {
        const dir = toSphere(mid), f = flatFrame(dir), flat = flatness(BELOW, BELOW);
        expect(flat).toBe(1);
        for (const [e, n] of [[0, 0], [0, 70], [0, -70], [130, 0], [-130, 0], [130, 75], [-130, -75], [60, -40]]) {
          const p = off(mid, e, n), s = screenOf(onGlobe(toSphere(p), f, flat), W, H, dir, BELOW, heading, FOV)!, m = onMap(p, mid, HANDOVER, heading);
          expect(Math.hypot(s.x - m.x, s.y - m.y)).toBeLessThan(0.1);
        }
      });
    }
  }

  it('was several pixels out at the corners when the globe was drawn round there', () => {
    const mid = { lat: 51.5, lon: -0.12 }, dir = toSphere(mid), p = off(mid, 130, 75);
    const s = screenOf(toSphere(p), W, H, dir, BELOW, 0, FOV)!, m = onMap(p, mid, HANDOVER, 0);
    expect(Math.hypot(s.x - m.x, s.y - m.y)).toBeGreaterThan(5);
  });
});

describe('coming round to the sphere', () => {
  it('is flat as far up as the map goes, round from FLAT_SPAN times that, and smooth between', () => {
    expect(flatness(BELOW * 0.5, BELOW)).toBe(1);
    expect(flatness(BELOW * FLAT_SPAN, BELOW)).toBe(0);
    expect(flatness(2, BELOW)).toBe(0);
    let was = 1;
    for (let k = 1; k <= 60; k++) {
      const f = flatness(BELOW * FLAT_SPAN ** (k / 60), BELOW);
      expect(f).toBeLessThanOrEqual(was);
      // (no step anywhere: a wheel notch changes the shape by very little)
      expect(was - f).toBeLessThan(0.05);
      was = f;
    }
  });
  it('is never flat for a globe that has no map under it', () => {
    expect(flatness(0.01, 0)).toBe(0);
    const p = toSphere({ lat: 10, lon: 20 });
    expect(onGlobe(p, flatFrame(toSphere({ lat: 12, lon: 21 })), 0)).toEqual(p);
  });
  it('leaves the far side of the Earth on the sphere, so nothing is spread across the view', () => {
    const f = flatFrame(toSphere({ lat: 37.8, lon: -122.42 }));
    for (const at of [{ lat: -37.8, lon: 57.58 }, { lat: 10, lon: 60 }, { lat: 80, lon: 100 }]) {
      const p = toSphere(at), q = onGlobe(p, f, 1);
      q.forEach((c, i) => expect(c).toBeCloseTo(p[i], 12));
    }
  });
  it('keeps the middle of the view where it is at every height', () => {
    const mid = { lat: 51.5, lon: -0.12 }, dir = toSphere(mid);
    for (const flat of [1, 0.6, 0.2]) {
      const s = screenOf(onGlobe(toSphere(mid), flatFrame(dir), flat), W, H, dir, BELOW * 2, 0.3, FOV)!;
      expect(s.x).toBeCloseTo(W / 2, 6); expect(s.y).toBeCloseTo(H / 2, 6);
    }
  });
});

describe('what is under a finger', () => {
  it('is the place drawn there, however flat the picture', () => {
    const mid = { lat: 51.5, lon: -0.12 }, dir = toSphere(mid);
    for (const [alt, flat] of [[BELOW, 1], [BELOW * 2.5, flatness(BELOW * 2.5, BELOW)], [BELOW * 4, 0.3]]) {
      for (const [sx, sy] of [[10, 10], [700, 400], [1390, 790], [1000, 120]]) {
        const p = drawnUnder(sx, sy, W, H, dir, alt, 0.4, FOV, flat)!, s = screenOf(onGlobe(p, flatFrame(dir), flat), W, H, dir, alt, 0.4, FOV)!;
        expect(Math.hypot(s.x - sx, s.y - sy)).toBeLessThan(0.01);
      }
    }
  });
  it('is the sphere\'s own point when the picture is round', () => {
    const dir = toSphere({ lat: 20, lon: 30 });
    expect(drawnUnder(300, 200, W, H, dir, 0.5, 0, FOV, 0)).toEqual(groundUnder(300, 200, W, H, dir, 0.5, 0, FOV));
  });
  it('agrees with screenOf, the camera groundUnder uses', () => {
    const dir = toSphere({ lat: -33.9, lon: 151.2 });
    for (const [sx, sy] of [[100, 700], [650, 380], [1200, 90]]) {
      const p = groundUnder(sx, sy, W, H, dir, 0.3, 1.1, FOV) as Vec3, s = screenOf(p, W, H, dir, 0.3, 1.1, FOV)!;
      expect(s.x).toBeCloseTo(sx, 6); expect(s.y).toBeCloseTo(sy, 6);
      expect(Math.abs(fromSphere(p).lat)).toBeLessThan(90);
    }
  });
});

describe('the flat picture\'s shader', () => {
  it('declares its uniforms once, and the same reach as the sums', () => {
    const names = [...FLAT_GLSL.matchAll(/uniform\s+\w+\s+([^;]+);/g)].flatMap((m) => m[1].split(',').map((s) => s.trim()));
    expect(new Set(names).size).toBe(names.length);
    expect(names.sort()).toEqual(['uFlat', 'uFlatAt', 'uFlatC', 'uFlatE', 'uFlatN']);
    expect(FLAT_GLSL).toContain('smoothstep(0.400, 0.800,');
  });
});
