import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { fingerTarget } from '../src/input/fingerTap';
import { tapWords } from '../src/ui/touchWords';
import { World } from '../src/world/world';

/** Fixes from the mobile playtest, for the shared world: taps that land beside things, and hints that say tap. */
describe('a finger beside what it means', () => {
  const town = () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 300, y: 0 }), 'street', 0);
    w.addRoad(straight({ x: 150, y: 0 }, { x: 150, y: 200 }), 'street', 0);
    return w;
  };

  it('takes a tap just off a road to the road', () => {
    const w = town(), p = { x: 60, y: -14 };
    expect(w.net.nearestSeg(p, 4)).toBeNull(); // (what the bulldozer and the place card would have found)
    const q = fingerTarget(w, p, 15, 'road');
    expect(q.x).toBeCloseTo(60, 0);
    expect(q.y).toBeCloseTo(0, 0);
    expect(w.net.nearestSeg(q, 4)).not.toBeNull();
  });

  it('takes a tap just off a junction to the junction', () => {
    const w = town(), p = { x: 168, y: -14 };
    expect(w.junctionAt(p)).toBeNull();
    const q = fingerTarget(w, p, 30, 'junction');
    expect(w.junctionAt(q)).not.toBeNull();
    expect(Math.hypot(q.x - 150, q.y)).toBeLessThan(1);
  });

  it('leaves a tap alone when it is on something, or nothing is near', () => {
    const w = town();
    const on = { x: 60, y: 1 };
    expect(fingerTarget(w, on, 30, 'thing')).toBe(on);
    const far = { x: 60, y: -80 };
    expect(fingerTarget(w, far, 15, 'road')).toBe(far);
    expect(fingerTarget(w, far, 0, 'road')).toBe(far);
  });
});

describe('tap, not click, on a touchscreen', () => {
  it('rewords the hints', () => {
    expect(tapWords('Click a junction where three or more roads meet')).toBe('Tap a junction where three or more roads meet');
    expect(tapWords('Add more stops, then click the first stop again to close the loop.')).toBe('Add more stops, then tap the first stop again to close the loop.');
    expect(tapWords('Clicking twice clicks it; clicked')).toBe('Tapping twice taps it; tapped');
  });

  it('leaves what has no finger version', () => {
    expect(tapWords('Right-click to stop; Ctrl-click to turn')).toBe('Right-click to stop; Ctrl-click to turn');
  });
});
