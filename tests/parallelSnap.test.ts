import { describe, expect, it } from 'vitest';
import { PARALLEL_TOL_DEG, snapToRef } from '../src/input/parallelSnap';

const deg = Math.PI / 180;
const at = (a: number, L = 100) => ({ x: Math.cos(a * deg) * L, y: Math.sin(a * deg) * L });
const angleOf = (p: { x: number; y: number }) => Math.atan2(p.y, p.x) / deg;
const O = { x: 0, y: 0 };
const ref = at(30, 1); // a road running at 30 degrees, off the grid

describe('snapping a road parallel to the one pointed at', () => {
  it('turns a road drawn within the tolerance onto the reference angle, keeping its length', () => {
    for (const a of [26, 30, 34.5]) {
      const s = snapToRef(O, at(a, 120), ref)!;
      expect(s.kind).toBe('parallel');
      expect(angleOf(s.pt)).toBeCloseTo(30, 6);
      expect(Math.hypot(s.pt.x, s.pt.y)).toBeCloseTo(120, 6);
    }
  });

  it('works drawn the other way along it, and square to it', () => {
    const back = snapToRef(O, at(213), ref)!;
    expect(back.kind).toBe('parallel');
    expect(angleOf(back.pt)).toBeCloseTo(-150, 6);
    const square = snapToRef(O, at(118), ref)!;
    expect(square.kind).toBe('perpendicular');
    expect(angleOf(square.pt)).toBeCloseTo(120, 6);
  });

  it('leaves a road alone outside the tolerance', () => {
    expect(snapToRef(O, at(30 + PARALLEL_TOL_DEG + 0.5), ref)).toBeNull();
    expect(snapToRef(O, at(60), ref)).toBeNull();
    expect(snapToRef(O, O, ref)).toBeNull();
  });

  it('starts from wherever the road begins', () => {
    const a = { x: 500, y: -200 }, e = at(32, 80);
    const s = snapToRef(a, { x: a.x + e.x, y: a.y + e.y }, ref)!;
    expect(angleOf({ x: s.pt.x - a.x, y: s.pt.y - a.y })).toBeCloseTo(30, 6);
  });
});
