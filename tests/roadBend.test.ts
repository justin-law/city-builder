import { describe, expect, it } from 'vitest';
import { bendRoad, carryOnAt } from '../src/input/roadBend';
import { straight, tangent, type V2 } from '../src/net/geometry';
import { World } from '../src/world/world';

/** "When I'm drawing roads, it's unpredictable when the road will be straight vs curved" (2026-10-30): a switch now says. */
describe('the Straight / Curve switch for new roads', () => {
  const deg = Math.PI / 180;
  // A street heading east that ends at (0, 0), and a road carried on from that end at 20 degrees, 200 m long.
  const w = new World(), a = { x: 0, y: 0 };
  w.addRoad(straight({ x: -300, y: 0 }, a), 'street', 0);
  w.commit();
  const end = { x: Math.cos(20 * deg) * 200, y: Math.sin(20 * deg) * 200 };
  const noSnap = (e: V2) => e;
  const offLine = (p: V2, q: V2) => Math.abs(p.x * q.y - p.y * q.x) / Math.hypot(q.x, q.y); // distance of p from the line 0 -> q

  it('finds the open road end and the way that road was heading', () => {
    const dir = carryOnAt(w.net, a)!;
    expect(dir.x).toBeCloseTo(1, 6);
    expect(dir.y).toBeCloseTo(0, 6);
    expect(carryOnAt(w.net, { x: -150, y: 0 })).toBeNull(); // (the middle of a road)
    expect(carryOnAt(w.net, { x: 500, y: 500 })).toBeNull(); // (open ground)
  });

  it('Straight: carried on at 20 degrees from the end, the road is straight', () => {
    const c = bendRoad('straight', a, end, carryOnAt(w.net, a), noSnap);
    for (const p of [c.p1, c.p2]) expect(offLine(p, end)).toBeLessThan(1e-9);
    expect(c.p3).toEqual(end);
  });

  it('Straight still squares the road up (the snap is used)', () => {
    const c = bendRoad('straight', a, end, carryOnAt(w.net, a), () => ({ x: 200, y: 0 }));
    expect(c.p3).toEqual({ x: 200, y: 0 });
  });

  it('Curve: it leaves along the old road and ends under the pointer, unsnapped', () => {
    const snap = () => { throw new Error('a curve is not squared up'); };
    const c = bendRoad('curve', a, end, carryOnAt(w.net, a), snap);
    const t = tangent(c, 0);
    expect(t.x).toBeCloseTo(1, 6);
    expect(t.y).toBeCloseTo(0, 6);
    expect(c.p0).toEqual(a);
    expect(c.p3).toEqual(end);
    expect(offLine(c.p1, end)).toBeGreaterThan(5); // (a real bend, not a straight line)
  });

  it('Curve bends out of any type of road (an avenue carried on as a street)', () => {
    const w2 = new World();
    w2.addRoad(straight({ x: 0, y: -300 }, a), 'avenue', 0);
    w2.commit();
    const c = bendRoad('curve', a, end, carryOnAt(w2.net, a), noSnap);
    const t = tangent(c, 0);
    expect(t.x).toBeCloseTo(0, 6);
    expect(t.y).toBeCloseTo(1, 6);
  });

  it('Curve from open ground, or heading back the way the road came, is straight', () => {
    const open = bendRoad('curve', { x: 500, y: 500 }, { x: 700, y: 560 }, carryOnAt(w.net, { x: 500, y: 500 }), noSnap);
    expect(offLine({ x: open.p1.x - 500, y: open.p1.y - 500 }, { x: 200, y: 60 })).toBeLessThan(1e-9);
    const back = { x: -100, y: 150 };
    const c = bendRoad('curve', a, back, carryOnAt(w.net, a), noSnap);
    expect(offLine(c.p1, back)).toBeLessThan(1e-9);
  });

  it('Curve reaches further out of the old road for a sharp turn than a gentle one', () => {
    const dir = carryOnAt(w.net, a)!;
    const gentle = bendRoad('curve', a, end, dir, noSnap), sharp = bendRoad('curve', a, { x: 0, y: 200 }, dir, noSnap);
    // (p1 = a + 2/3 of the control point: k = 0.45 at a gentle angle, 0.6 at a right angle)
    expect(gentle.p1.x / 200).toBeCloseTo((2 / 3) * (0.45 + 0.15 * (1 - Math.cos(20 * deg))), 6);
    expect(sharp.p1.x / 200).toBeCloseTo((2 / 3) * 0.6, 6);
  });
});
