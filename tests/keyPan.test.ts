import { describe, expect, it } from 'vitest';
import { KEY_PAN, KEY_TILT, keyPan, keyTilt, PAN_KEYS, typingIn } from '../src/input/keyPan';

const pan = (keys: string[], dt = 10) => keyPan(new Set(keys), dt);

describe('keyboard panning', () => {
  it('W A S D and the arrows move the map the same way', () => {
    const d = 10 * KEY_PAN.speed;
    expect(pan(['w'])).toEqual({ dx: 0, dy: d });
    expect(pan(['arrowup'])).toEqual({ dx: 0, dy: d });
    expect(pan(['s'])).toEqual({ dx: 0, dy: -d });
    expect(pan(['arrowdown'])).toEqual({ dx: 0, dy: -d });
    expect(pan(['a'])).toEqual({ dx: d, dy: 0 });
    expect(pan(['arrowleft'])).toEqual({ dx: d, dy: 0 });
    expect(pan(['d'])).toEqual({ dx: -d, dy: 0 });
    expect(pan(['arrowright'])).toEqual({ dx: -d, dy: 0 });
  });

  it('nothing held, or opposite keys, stays put', () => {
    expect(pan([])).toEqual({ dx: 0, dy: 0 });
    expect(pan(['q', 'shift'])).toEqual({ dx: 0, dy: 0 });
    expect(pan(['w', 's'])).toEqual({ dx: 0, dy: 0 });
    expect(pan(['a', 'arrowright'])).toEqual({ dx: 0, dy: 0 });
  });

  it('diagonals go as fast as straight lines', () => {
    const { dx, dy } = pan(['w', 'd']);
    expect(dx).toBeLessThan(0);
    expect(dy).toBeGreaterThan(0);
    expect(Math.hypot(dx, dy)).toBeCloseTo(10 * KEY_PAN.speed);
  });

  it('is frame-rate independent, Shift is faster, and a long stall is capped', () => {
    expect(pan(['w'], 32).dy).toBeCloseTo(2 * pan(['w'], 16).dy);
    expect(pan(['w', 'shift']).dy).toBeCloseTo(KEY_PAN.fast * pan(['w']).dy);
    expect(pan(['w'], 5000).dy).toBe(pan(['w'], 100).dy);
    expect(pan(['w'], -5).dy).toBe(0);
  });

  it('a key press outside the page is not typing', () => {
    expect(typingIn(null)).toBe(false);
  });
});

describe('keyboard tilting', () => {
  const tilt = (keys: string[], dt = 10) => keyTilt(new Set(keys), dt);

  it('F and J flatten the camera, R and K raise it, together they cancel', () => {
    const d = 10 * KEY_TILT.speed;
    expect(tilt(['f'])).toBeCloseTo(-d);
    expect(tilt(['j'])).toBeCloseTo(-d);
    expect(tilt(['r'])).toBeCloseTo(d);
    expect(tilt(['k'])).toBeCloseTo(d);
    expect(tilt(['f', 'r'])).toBe(0);
    expect(tilt(['w', 'q'])).toBe(0);
  });

  it('is frame-rate independent, Shift is faster, and a long stall is capped', () => {
    expect(tilt(['r'], 32)).toBeCloseTo(2 * tilt(['r'], 16));
    expect(tilt(['r', 'shift'])).toBeCloseTo(KEY_PAN.fast * tilt(['r']));
    expect(tilt(['f'], 5000)).toBe(tilt(['f'], 100));
  });

  it('F and R are held like the map keys, so Ctrl F and Ctrl R stay the browser\'s', () => {
    for (const k of ['f', 'r', 'j', 'k', 'w']) expect(PAN_KEYS.has(k)).toBe(true);
  });
});
