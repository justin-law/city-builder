import { describe, expect, it } from 'vitest';
import { fingerPress, keepDot, tapDot } from '../src/input/fingerRoad';

describe('roads drawn with a finger', () => {
  it('a drag with no blue dot yet moves the map instead of drawing', () => {
    expect(fingerPress(false, false)).toBe('pan');
  });

  it('a drag from the dot draws; one elsewhere moves the map', () => {
    expect(fingerPress(true, true)).toBe('draw');
    expect(fingerPress(true, false)).toBe('pan');
  });

  it('a tap puts the dot down, moves it, or leaves it on itself', () => {
    const a = { x: 0, y: 0 }, b = { x: 50, y: 0 };
    expect(tapDot(null, false, b)).toBe(b);
    expect(tapDot(a, false, b)).toBe(b);
    expect(tapDot(a, true, b)).toBe(a);
  });

  it('the dot stays from one road type to another, and goes with any other tool', () => {
    expect(keepDot('road', 'road')).toBe(true);
    expect(keepDot('inspect', 'road')).toBe(false);
    expect(keepDot('road', 'zone')).toBe(false);
    expect(keepDot('road', 'inspect')).toBe(false);
  });
});
