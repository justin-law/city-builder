import { describe, expect, it } from 'vitest';
import { baseReach, coneWidth, mapLayout, mapRotation, mapScale, mapToWorld, worldToMap, type MapFrame } from '../src/ui/streetMapMath';

const frame = (rot: number): MapFrame => ({ x: 100, y: -50, rot, scale: 2, w: 200, h: 100 });
const N = 0, E = Math.PI / 2, S = Math.PI, W = -Math.PI / 2;

describe("Street View's map", () => {
  it('puts the player in the middle, whichever way it is turned', () => {
    for (const rot of [N, E, 1.234]) {
      const m = worldToMap(frame(rot), { x: 100, y: -50 });
      expect(m.x).toBeCloseTo(100);
      expect(m.y).toBeCloseTo(50);
    }
  });

  it('north-up: north is up and east is right', () => {
    const f = frame(mapRotation(false, 1.1));
    expect(f.rot).toBe(0);
    const north = worldToMap(f, { x: 100, y: -40 }), east = worldToMap(f, { x: 110, y: -50 });
    expect(north.x).toBeCloseTo(100);
    expect(north.y).toBeCloseTo(30);
    expect(east.x).toBeCloseTo(120);
    expect(east.y).toBeCloseTo(50);
  });

  it('heading-up: the way you look is straight up the map, whichever way that is', () => {
    for (const h of [N, E, S, W, 0.7, 2.9]) {
      const f = frame(mapRotation(true, h));
      const ahead = worldToMap(f, { x: 100 + Math.sin(h) * 10, y: -50 + Math.cos(h) * 10 });
      expect(ahead.x).toBeCloseTo(100);
      expect(ahead.y).toBeCloseTo(30);
    }
  });

  it('heading-up: what is on your right is on the right of the map', () => {
    // Facing east, south is on the right and north on the left.
    const f = frame(mapRotation(true, E));
    const south = worldToMap(f, { x: 100, y: -60 }), north = worldToMap(f, { x: 100, y: -40 });
    expect(south.x).toBeCloseTo(120);
    expect(south.y).toBeCloseTo(50);
    expect(north.x).toBeCloseTo(80);
    expect(north.y).toBeCloseTo(50);
  });

  it('a tap on the map finds the same point on the ground, however the map is turned', () => {
    for (const rot of [N, E, S, 0.4, -2.2]) {
      const f = frame(rot), p = { x: 137.5, y: -12.25 };
      const back = mapToWorld(f, worldToMap(f, p));
      expect(back.x).toBeCloseTo(p.x);
      expect(back.y).toBeCloseTo(p.y);
    }
  });

  it('a tap at the top of a heading-up map is ahead of you', () => {
    const p = mapToWorld(frame(E), { x: 100, y: 30 });
    expect(p.x).toBeCloseTo(110); // (facing east: ten metres east)
    expect(p.y).toBeCloseTo(-50);
  });

  it('shows about 300 to 400 metres across, on a square corner and a phone strip alike', () => {
    expect(180 / mapScale(180, 180)).toBeCloseTo(350);
    const s = mapScale(390, 211), across = Math.sqrt((390 / s) * (211 / s));
    expect(across).toBeCloseTo(350);
  });

  it('the cone is as wide as the picture sees', () => {
    expect(coneWidth(90, 1)).toBeCloseTo(Math.PI / 2);
    expect(coneWidth(70, 2)).toBeGreaterThan(coneWidth(70, 1));
  });

  it('splits the screen only on a phone held upright, and not when put away', () => {
    expect(mapLayout(390, 844, false)).toBe('split');
    expect(mapLayout(844, 390, false)).toBe('inset');
    expect(mapLayout(1440, 900, false)).toBe('inset');
    expect(mapLayout(1000, 1400, false)).toBe('inset');
    expect(mapLayout(390, 844, true)).toBe('closed');
    expect(mapLayout(1440, 900, true)).toBe('closed');
  });

  it('the base picture covers the corners of the map wherever you walk within the margin', () => {
    const reach = baseReach(390, 211, 1, 100);
    expect(reach - 100).toBeCloseTo(Math.hypot(195, 105.5));
  });
});
