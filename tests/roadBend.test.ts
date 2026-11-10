import { describe, expect, it } from 'vitest';
import { bendRoad, carryOnAt } from '../src/input/roadBend';
import { Tools } from '../src/input/tools';
import { bez, straight, tangent, type Cubic, type V2 } from '../src/net/geometry';
import type { RoadTypeId } from '../src/net/roadTypes';
import type { Command } from '../src/online/commands';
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

/** The road tool without a screen (as in extendRoad.test.ts), with the Curve switch on. */
function curveTool(w: World, sent?: Command[]) {
  const said: string[] = [];
  const t = Object.create(Tools.prototype) as unknown as { click(p: V2): void; pts: V2[]; roadType: RoadTypeId };
  Object.assign(t, {
    world: w, tool: 'road', curve: false, level: 0, oneDeck: false, deckChoice: 1, bridge: 'auto', pts: [], roadTail: null, mouse: null, keys: new Set(), locked: null, remote: sent ? (c: Command) => sent.push(c) : null, oneSide: false, bendMode: 'curve', parallelRef: null,
    ev: { onMessage: (m: string) => said.push(m), onToolChange: () => {}, onInfo: () => {} },
    refresh: () => {},
  });
  t.roadType = 'street';
  return { t, said };
}
const offY = (c: Cubic) => Math.abs(bez(c, 0.5).y); // (how far the road's middle is off the line y = 0)

/** "When I select to build a curved road, the first road segment stays straight" (2026-11-10): from open ground there was nothing to bend out of. */
describe('the first Curve road, with nothing to bend out of', () => {
  it('takes the second click as where it bends, and builds it curved on the third', () => {
    const w = new World(), { t } = curveTool(w);
    t.click({ x: 0, y: 0 });
    t.click({ x: 100, y: 80 }); // (the bend: nothing built yet)
    expect(w.net.segs.size).toBe(0);
    t.click({ x: 200, y: 0 });
    const segs = [...w.net.segs.values()];
    expect(segs.length).toBeGreaterThan(0);
    expect(Math.max(...segs.map((s) => offY(w.net.cubic(s))))).toBeGreaterThan(20);
    // (and the next one carries on out of it, two clicks as before)
    t.click({ x: 300, y: 150 });
    expect(w.net.segs.size).toBeGreaterThan(segs.length);
  });

  it('online, the first road sent is curved, and the next bends out of it before the server has built it', () => {
    const sent: Command[] = [], w = new World(), { t } = curveTool(w, sent);
    t.click({ x: 0, y: 0 });
    t.click({ x: 100, y: 80 });
    t.click({ x: 200, y: 0 });
    expect(sent.length).toBe(1);
    const first = sent[0] as Extract<Command, { t: 'road' }>;
    expect(offY(first.c)).toBeGreaterThan(20);
    t.click({ x: 300, y: -100 }); // (two clicks: it carries on from the road just sent)
    expect(sent.length).toBe(2);
    const next = (sent[1] as Extract<Command, { t: 'road' }>).c, out = tangent(first.c, 1), along = tangent(next, 0);
    expect(along.x * out.x + along.y * out.y).toBeCloseTo(1, 3);
  });

  it('a Curve drag bends the way it was drawn', () => {
    const w = new World(), { t } = curveTool(w), d = t as unknown as { roadDrag: boolean; dragPath: V2[]; draftCurveRaw(end: V2): Cubic | null };
    t.pts = [{ x: 0, y: 0 }];
    d.roadDrag = true;
    d.dragPath = [{ x: 50, y: 30 }, { x: 100, y: 60 }, { x: 150, y: 30 }];
    const c = d.draftCurveRaw({ x: 200, y: 0 })!;
    expect(bez(c, 0.5).x).toBeCloseTo(100, 6);
    expect(bez(c, 0.5).y).toBeCloseTo(60, 6); // (through the point of the drag furthest off the line)
    d.dragPath = [{ x: 100, y: 1 }];
    expect(offY(d.draftCurveRaw({ x: 200, y: 0 })!)).toBeLessThan(1e-9); // (a wobble is still straight)
  });
});
