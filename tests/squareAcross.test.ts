import { describe, expect, it } from 'vitest';
import { bendRoad } from '../src/input/roadBend';
import { snapToRoad, squareUp } from '../src/input/squareUp';
import { straight, type Cubic, type V2 } from '../src/net/geometry';
import { World } from '../src/world/world';

/**
 * Joining two parallel avenues with a road across (2026-10-30): drawn in Straight, start on or at the end of one avenue
 * and end on the other, and it comes out perfectly straight, and square to them when drawn near enough to square.
 * The same steps as the road tool, with a mouse or a finger: snap the press and the pointer, square up, then build.
 */
describe('a road across two parallel avenues', () => {
  const deg = Math.PI / 180; // (to the centimetre: closest points on a road and node positions carry float error well under that)
  const offChord = (c: Cubic) => Math.max(...[c.p1, c.p2].map((p) => {
    const d = { x: c.p3.x - c.p0.x, y: c.p3.y - c.p0.y }, L = Math.hypot(d.x, d.y);
    return Math.abs((p.x - c.p0.x) * d.y - (p.y - c.p0.y) * d.x) / L;
  }));
  /** Two avenues running east-west, 200 m apart, with a side street joining the far one at x = 60 (a junction there). */
  const avenues = () => {
    const w = new World();
    w.addRoad(straight({ x: -400, y: 0 }, { x: 400, y: 0 }), 'avenue', 0);
    w.addRoad(straight({ x: -400, y: 200 }, { x: 400, y: 200 }), 'avenue', 0);
    w.addRoad(straight({ x: 60, y: 200 }, { x: 60, y: 400 }), 'street', 0);
    w.commit();
    return w;
  };
  /** Draw from the press to the pointer (both snapped like a click) and build it: the draft, and the roads made. */
  const draw = (w: World, press: V2, pointer: V2) => {
    const net = w.net, a = snapToRoad(net, press), end = snapToRoad(net, pointer);
    const draft = bendRoad('straight', a, end, null, (e) => squareUp(net, a, e, null).pt);
    const before = new Set(net.segs.keys());
    w.addRoad(draft, 'street', 0);
    w.commit();
    const made = [...net.segs.values()].filter((s) => !before.has(s.id) && s.type === 'street');
    return { a, draft, made: made.map((s) => net.cubic(s)) };
  };
  const across = (from: V2, angle: number) => ({ x: from.x + 200 / Math.tan(angle * deg), y: 200 + 1.5 }); // (pointer a little off the centre line)

  for (const angle of [84, 87, 90, 93, 96]) {
    it(`drawn at ${angle}° from the middle of one avenue, it lands square on the other`, () => {
      const w = avenues(), press = { x: -100.7, y: 2.2 };
      const { a, draft, made } = draw(w, press, across(press, angle));
      expect(a.y).toBeCloseTo(0, 6);
      expect(offChord(draft)).toBeLessThan(1e-6);
      expect(draft.p3.x).toBeCloseTo(a.x, 2);
      expect(draft.p3.y).toBeCloseTo(200, 2);
      expect(made.length).toBe(1); // (one road: no stub past the far avenue)
      expect(offChord(made[0])).toBeLessThan(1e-3);
      expect(made[0].p0.x).toBeCloseTo(a.x, 2);
      expect(made[0].p3.x).toBeCloseTo(a.x, 2);
      expect(Math.abs(made[0].p3.y - made[0].p0.y)).toBeCloseTo(200, 2);
    });
  }

  it('from the end of an avenue too', () => {
    const w = avenues();
    const { draft, made } = draw(w, { x: 396, y: 1 }, across({ x: 400, y: 0 }, 86));
    expect(draft.p0).toEqual({ x: 400, y: 0 });
    expect(offChord(draft)).toBeLessThan(1e-6);
    expect(draft.p3.x).toBeCloseTo(400, 2);
    expect(made.length).toBe(1);
    expect(made[0].p3.x).toBeCloseTo(400, 2);
  });

  it('pointing near a junction on the far avenue still lands square (not pulled onto the junction)', () => {
    const w = avenues(), press = { x: 50, y: 0 };
    const { draft, made } = draw(w, press, { x: 57, y: 199 }); // (snaps onto the junction at x = 60 first, 2.9° off square)
    expect(draft.p3.x).toBeCloseTo(50, 2);
    expect(draft.p3.y).toBeCloseTo(200, 2);
    expect(made.length).toBe(1);
    expect(offChord(made[0])).toBeLessThan(1e-3);
    expect(made[0].p3.x).toBeCloseTo(50, 2);
  });

  it('outside the snap range (80°) it is not squared, but still perfectly straight and ends on the avenue', () => {
    const w = avenues(), press = { x: -100, y: 0 };
    const { draft, made } = draw(w, press, across(press, 80));
    expect(offChord(draft)).toBeLessThan(1e-6);
    expect(draft.p3.x).not.toBeCloseTo(-100, 1);
    expect(made.length).toBe(1);
    expect(offChord(made[0])).toBeLessThan(1e-3);
    expect(Math.abs(made[0].p3.y - made[0].p0.y)).toBeCloseTo(200, 2);
  });
});
