import { describe, expect, it } from 'vitest';
import { WheelSteps, wheelPixels, wheelZoomFactor } from '../src/input/wheelZoom';

const ev = (deltaY: number, o: { deltaMode?: number; ctrlKey?: boolean } = {}) => ({ deltaY, deltaMode: o.deltaMode ?? 0, ctrlKey: o.ctrlKey ?? false });

describe('wheel zoom', () => {
  it('a mouse notch is the old fixed step, both ways', () => {
    expect(wheelZoomFactor(ev(100), 1.15)).toBeCloseTo(1.15, 10);
    expect(wheelZoomFactor(ev(-100), 1.15)).toBeCloseTo(1 / 1.15, 10);
    expect(wheelZoomFactor(ev(100), Math.exp(0.12))).toBeCloseTo(Math.exp(0.12), 10); // (the globe's)
  });

  it('twenty small trackpad events add up to one notch, not twenty steps', () => {
    let f = 1;
    for (let i = 0; i < 20; i++) f *= wheelZoomFactor(ev(5), 1.15);
    expect(f).toBeCloseTo(1.15, 10);
    expect(f).toBeLessThan(1.15 ** 2); // (the old code gave 1.15^20 ≈ 16×)
  });

  it('handles lines (Firefox) and pages', () => {
    expect(wheelPixels(ev(3, { deltaMode: 1 }))).toBeCloseTo(100, 10);
    expect(wheelZoomFactor(ev(3, { deltaMode: 1 }), 1.15)).toBeCloseTo(1.15, 10);
    expect(wheelPixels(ev(1, { deltaMode: 2 }), 700)).toBe(700);
  });

  it('clamps one big event to a single notch', () => {
    expect(wheelZoomFactor(ev(1000), 1.15)).toBeCloseTo(1.15, 10);
    expect(wheelZoomFactor(ev(-250), 1.15)).toBeCloseTo(1 / 1.15, 10);
    expect(wheelZoomFactor(ev(3, { deltaMode: 2 }), 1.15)).toBeCloseTo(1.15, 10);
  });

  it('a pinch follows the fingers, gently per event, and stays bounded', () => {
    // Pinching out (spreading fingers) sends negative deltaY: zoom in.
    const one = wheelZoomFactor(ev(-2, { ctrlKey: true }), 1.15);
    expect(one).toBeLessThan(1);
    expect(one).toBeGreaterThan(0.97); // (the old code gave a whole 1/1.15 step for this)
    // A whole pinch that doubles the gap (deltaY sums to -100·ln 2) halves the view.
    let f = 1;
    const per = (-100 * Math.log(2)) / 35;
    for (let i = 0; i < 35; i++) f *= wheelZoomFactor(ev(per, { ctrlKey: true }), 1.15);
    expect(f).toBeCloseTo(0.5, 6);
    // Ctrl + a mouse wheel notch: a modest step, not e^1.
    expect(wheelZoomFactor(ev(100, { ctrlKey: true }), 1.15)).toBeCloseTo(Math.exp(0.3), 10);
  });

  it('whole steps (tilt): a notch at once, trackpad events add up, a pause starts afresh', () => {
    const s = new WheelSteps();
    expect(s.take(ev(100), 0)).toBe(1);
    expect(s.take(ev(-100), 10)).toBe(-1);
    const got = [];
    for (let i = 0; i < 10; i++) got.push(s.take(ev(20), 20 + i * 10));
    expect(got.reduce((a, b) => a + b, 0)).toBe(2);
    expect(s.take(ev(60), 1000)).toBe(0);
    expect(s.take(ev(60), 2000)).toBe(0); // (the 60 from a second ago doesn't count)
  });
});
