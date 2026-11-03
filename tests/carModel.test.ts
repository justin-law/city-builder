import { describe, expect, it } from 'vitest';
import { closeUpLevel, FramePace, streetScale } from '../src/render/detail';
import { CAR_STYLES, carTris, fineCarTris, fineHearseTris, finePoliceCarTris, parkedCarTris, type VTri } from '../src/render/vehicle';

const STYLES = Array.from({ length: CAR_STYLES }, (_, k) => k);

/** The face normal of a triangle (not normalised), and its middle. */
function faceOf(t: VTri) {
  const [a, b, c] = t.p;
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return {
    n: [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]],
    mid: [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3],
  };
}

describe('the close-up car', () => {
  it('has the same triangles in the same order in every style (the shader switches between them)', () => {
    const lists = STYLES.map(fineCarTris);
    for (const l of lists) {
      expect(l.length).toBe(lists[0].length);
      l.forEach((t, i) => expect(t.color === null).toBe(lists[0][i].color === null));
    }
  });

  it('faces outwards: anything facing mostly sideways faces away from the middle, or it would be culled', () => {
    for (const tris of [...STYLES.map(fineCarTris), ...STYLES.map(parkedCarTris), finePoliceCarTris(), fineHearseTris()]) {
      for (const t of tris) {
        const { n, mid } = faceOf(t);
        if (Math.abs(mid[2]) > 0.6 && Math.abs(n[2]) > Math.abs(n[0]) && Math.abs(n[2]) > Math.abs(n[1])) expect(Math.sign(n[2])).toBe(Math.sign(mid[2]));
      }
    }
  });

  it('stands on the road, keeps to the map model\'s size and is not a box: the nose is lower than the waist', () => {
    for (const k of STYLES) {
      const fine = fineCarTris(k), pts = fine.flatMap((t) => t.p);
      const box = carTris(k).flatMap((t) => t.p);
      const span = (l: number[][], i: number) => [Math.min(...l.map((p) => p[i])), Math.max(...l.map((p) => p[i]))];
      expect(span(pts, 1)[0]).toBeCloseTo(0, 5);
      expect(span(pts, 1)[1]).toBeCloseTo(span(box, 1)[1], 5);
      expect(span(pts, 0)[1]).toBeCloseTo(span(box, 0)[1], 1);
      const topAt = (x: number) => Math.max(...pts.filter((p) => Math.abs(p[0] - x) < 0.01).map((p) => p[1]));
      expect(topAt(span(pts, 0)[1] - 0.02)).toBeLessThan(0.85); // (the nose, without the wheels: lower than any car's waist)
    }
  });

  it('keeps the lamps the shader lights up after dark', () => {
    const tints = fineCarTris(0).map((t) => t.color?.join());
    expect(tints).toContain([1, 0.96, 0.8].join());
    expect(tints).toContain([0.78, 0.13, 0.1].join());
  });

  it('parked, baked into every lot, costs the map no more than the old model did', () => {
    for (const k of STYLES) expect(parkedCarTris(k).length).toBeLessThanOrEqual(carTris(k).length);
  });
});

describe('Street View on a phone', () => {
  it('draws up to twice the screen\'s pixels each way, no more than the screen has, and a tablet fewer', () => {
    expect(streetScale(3, 390 * 844, 2)).toBe(2);
    expect(streetScale(1, 390 * 844, 2)).toBe(1);
    expect(streetScale(3, 390 * 844, 1.5)).toBe(1.5);
    expect(streetScale(2, 1024 * 1366, 2)).toBeCloseTo(1.196, 2);
  });

  it('is always close enough for the close-up cars (its zoom is 25, the slider divides by 0.25 to 2)', () => {
    expect(closeUpLevel(25 / 0.25)).toBe(0);
    expect(closeUpLevel(25 / 2)).toBe(0);
    expect(closeUpLevel(1000)).toBe(1);
  });

  /** The steps a pace calls for over `n` frames. */
  const steps = (p: FramePace, n: number, frame: (i: number) => number, draw = frame) => { const out: number[] = []; for (let i = 0; i < n; i++) { const s = p.add(frame(i), draw(i)); if (s) out.push(s); } return out; };

  it('steps down within 20 frames when they run below about 28 a second, not for a hitch or a steady 30', () => {
    expect(steps(new FramePace(), 20, () => 45)).toEqual([-1]);
    expect(steps(new FramePace(), 20, (i) => (i % 5 ? 16 : 400))).toEqual([]);
    expect(steps(new FramePace(), 200, () => 33.4)).toEqual([]);
  });

  it('steps up only after 180 frames drawn at 50 a second or better', () => {
    expect(steps(new FramePace(), 179, () => 16)).toEqual([]);
    expect(steps(new FramePace(), 180, () => 16)).toEqual([1]);
    expect(steps(new FramePace(), 400, () => 25)).toEqual([]);
  });

  it('takes frames with nothing to draw for no measure of speed', () => {
    expect(steps(new FramePace(), 400, () => 16, () => 300)).toEqual([]);
    expect(steps(new FramePace(), 180, () => 7, () => 21)).toEqual([1]); // (a 144 Hz screen, drawing about 60 pictures a second)
  });

  it('never steps back up after a step down', () => {
    const p = new FramePace();
    expect(steps(p, 20, () => 45)).toEqual([-1]);
    expect(steps(p, 2000, () => 16)).toEqual([]);
    expect(steps(p, 20, () => 45)).toEqual([-1]);
  });
});
