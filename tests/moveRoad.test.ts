import { describe, expect, it } from 'vitest';
import { straight, type V2 } from '../src/net/geometry';
import { applyCommand, type Command, type Result } from '../src/online/commands';
import { applyMove, grabAt, planMove, type MoveGrab } from '../src/world/moveRoad';
import { snapMove } from '../src/world/moveSnap';
import { buildRegion } from '../src/world/region';
import { setZone } from '../src/world/zoning';
import { World } from '../src/world/world';
import { drySite } from '../scripts/lab/scenarios';

/** The Move tool: grab a road (or a junction) and drag it; what joins it stays joined, what stands along it goes with it. */
describe('moving a road', () => {
  const o = drySite();
  const P = (x: number, y: number): V2 => ({ x: o.x + x, y: o.y + y });
  const nodeAt = (w: World, p: V2, r = 0.5) => w.net.nearestNode(p, r);
  const arms = (w: World, p: V2) => { const n = nodeAt(w, p); return n ? w.net.segsAt(n.id).length : 0; };
  const move = (w: World, grab: MoveGrab | null, d: V2) => {
    if (!grab) throw new Error('nothing to grab');
    const plan = planMove(w, grab, d);
    if (typeof plan === 'string') throw new Error(plan);
    const r = applyMove(w, plan);
    if (typeof r === 'string') throw new Error(r);
    w.commit();
    return r;
  };
  /** A street east-west through two north-south streets, at x = ±100. */
  const ladder = () => {
    const w = new World();
    w.addRoad(straight(P(-200, 0), P(200, 0)), 'street', 0);
    w.addRoad(straight(P(-100, -200), P(-100, 200)), 'street', 0);
    w.addRoad(straight(P(100, -200), P(100, 200)), 'street', 0);
    w.commit();
    return w;
  };

  it('takes the stretch between two junctions, and the junctions with it', () => {
    const w = ladder();
    move(w, grabAt(w, P(0, 0)), { x: 0, y: 30 });
    expect(nodeAt(w, P(-100, 0))).toBeNull();
    expect(nodeAt(w, P(100, 0))).toBeNull();
    expect(arms(w, P(-100, 30))).toBe(4);
    expect(arms(w, P(100, 30))).toBe(4);
    expect(w.net.nearestSeg(P(0, 30), 0.5)?.seg.type).toBe('street');
    expect(w.net.nearestSeg(P(0, 0), 3)).toBeNull();
    // (the cross streets still run from where they did, through the junction where it went)
    expect(arms(w, P(-100, -200))).toBe(1);
    expect(arms(w, P(-100, 200))).toBe(1);
  });

  it('slides a side street\'s junction along the straight road it joins', () => {
    const w = new World();
    w.addRoad(straight(P(-300, 0), P(300, 0)), 'avenue', 0);
    w.addRoad(straight(P(0, 0), P(0, 150)), 'street', 0);
    w.commit();
    move(w, grabAt(w, P(0, 80)), { x: 50, y: 20 });
    expect(arms(w, P(50, 0))).toBe(3);
    expect(nodeAt(w, P(50, 170))).not.toBeNull();
    // (the avenue is as straight as it was: no kink where the junction went)
    for (const s of w.net.segs.values()) if (s.type === 'avenue') for (const n of [s.a, s.b]) expect(Math.abs(w.net.nodes.get(n)!.y - o.y)).toBeLessThan(1e-6);
  });

  it('moves just the junction when the press is on it', () => {
    const w = ladder();
    move(w, grabAt(w, P(100, 2)), { x: 20, y: 10 });
    expect(arms(w, P(120, 10))).toBe(4);
    expect(nodeAt(w, P(-100, 0))).not.toBeNull(); // (the other junction stays)
  });

  it('keeps the zoning and takes the houses along it', () => {
    const w = new World();
    w.addRoad(straight(P(-200, 0), P(200, 0)), 'street', 0);
    w.commit();
    const seg = [...w.net.segs.values()][0];
    setZone(seg, 0, 'res-low');
    const n = w.subdivide(seg);
    w.commit();
    expect(n).toBeGreaterThan(0);
    const r = move(w, grabAt(w, P(0, 0)), { x: 0, y: 60 });
    expect(r.moved.length + r.cleared.length).toBe(n);
    expect(r.moved.length).toBeGreaterThan(n / 2);
    const road = w.net.nearestSeg(P(0, 60), 1)!.seg;
    expect(road.zones?.l ?? road.zones?.r).toBe('res-low');
    for (const [b] of r.moved) expect(w.net.segs.get(b.access!.seg)?.type).toBe('street');
  });

  it('takes the houses along a road bent to follow, and turns them with it', () => {
    const w = new World();
    for (let x = -300; x < 300; x += 200) w.addRoad(straight(P(x, 0), P(x + 200, 0)), 'street', 0);
    for (let x = -300; x <= 300; x += 200) w.addRoad(straight(P(x, -150), P(x, 150)), 'street', 0);
    w.commit();
    let n = 0;
    for (const x of [-200, 0, 200]) n += w.subdivide(w.net.nearestSeg(P(x, 0), 2)!.seg);
    w.commit();
    const r = move(w, grabAt(w, P(0, 0)), { x: 0, y: 40 });
    expect(r.moved.length + r.cleared.length).toBe(n);
    expect(r.cleared.length).toBeLessThan(n / 4);
    // (each still faces the road it is on, square to it: none left behind in a field)
    for (const b of w.buildings.values()) {
      const s = w.net.segs.get(b.access!.seg)!, hit = w.net.nearestSeg(b.access!, 1, (o) => o === s)!;
      expect(Math.hypot(hit.pt.x - b.access!.x, hit.pt.y - b.access!.y)).toBeLessThan(0.6);
      const c = w.net.cubic(s), dx = c.p3.x - c.p0.x, dy = c.p3.y - c.p0.y;
      expect(Math.abs(dx * b.vx + dy * b.vy) / Math.hypot(dx, dy)).toBeLessThan(0.02);
    }
    expect(r.undo()).toBeNull();
    w.commit();
    expect(w.buildings.size).toBe(n);
  });

  it('takes the bus stops on it along, and undo brings them back', () => {
    const w = ladder(), far = P(-100, 180), r = w.addRoute([P(0, 0), far], 1);
    const done = move(w, grabAt(w, P(0, 0)), { x: 0, y: 30 });
    expect(Math.hypot(r.stops[0].x - P(0, 30).x, r.stops[0].y - P(0, 30).y)).toBeLessThan(0.5);
    expect(w.net.nearestSeg(r.stops[1], 1)).not.toBeNull();
    expect(done.undo()).toBeNull();
    expect(r.stops).toEqual([P(0, 0), far]);
  });

  it('never clears a building placed by hand: it all stays as it was', () => {
    const w = ladder(), seg = w.net.nearestSeg(P(0, 0), 2)!.seg;
    w.subdivide(seg);
    w.commit();
    const b = [...w.buildings.values()][0];
    b.handPlaced = true;
    // (something hand-placed right where it goes)
    const wall = { ...b, id: 999999, oy: b.oy + 40, access: null };
    w.buildings.set(wall.id, wall);
    const state = () => JSON.stringify([[...w.net.nodes.values()].sort((p, q) => p.id - q.id), [...w.net.segs.values()].sort((p, q) => p.id - q.id), [...w.buildings.keys()].sort()]);
    const was = state();
    const plan = planMove(w, grabAt(w, P(0, 0))!, { x: 0, y: 40 });
    expect(typeof plan === 'string' ? plan : applyMove(w, plan)).toMatch(/placed/);
    expect(state()).toBe(was);
  });

  describe('snapping', () => {
    it('a dead end dropped near a road goes onto it and joins it', () => {
      const w = ladder(), end = grabAt(w, P(200, 0))!;
      w.addRoad(straight(P(230, -200), P(230, 200)), 'street', 0);
      w.commit();
      const s = snapMove(w, end, { x: 25, y: 3 }, 8);
      expect(s.d.x).toBeCloseTo(30);
      expect(s.d.y).toBeCloseTo(0);
      move(w, end, s.d);
      expect(arms(w, P(230, 0))).toBe(3);
    });
    it('a side street slides level with the one opposite, and they make one crossroads', () => {
      const w = new World();
      w.addRoad(straight(P(-300, 0), P(300, 0)), 'avenue', 0);
      w.addRoad(straight(P(0, 0), P(0, 150)), 'street', 0);
      w.addRoad(straight(P(60, 0), P(60, -150)), 'street', 0);
      w.commit();
      const g = grabAt(w, P(0, 80))!, s = snapMove(w, g, { x: 56, y: 2 }, 8);
      expect(s.d.x).toBeCloseTo(60);
      const r = move(w, g, s.d);
      expect(arms(w, P(60, 0))).toBe(4);
      expect(w.net.nearestSeg(P(0, 80), 5)).toBeNull();
      expect(w.net.nearestSeg(P(0, 0), 1)).not.toBeNull();
      expect(r.undo()).toBeNull();
      w.commit();
      expect(arms(w, P(0, 0))).toBe(3);
    });
    it('a bent junction goes back straight between its neighbours', () => {
      const w = ladder(), g = grabAt(w, P(100, 2))!;
      move(w, g, { x: 20, y: 12 });
      const s = snapMove(w, grabAt(w, P(120, 12))!, { x: -17, y: -10 }, 8);
      expect(s.d.x).toBeCloseTo(-20);
      expect(s.d.y).toBeCloseTo(-12);
    });
    it('a lone road far from anything moves freely', () => {
      const w = new World();
      w.addRoad(straight(P(0, 0), P(100, 0)), 'street', 0);
      w.commit();
      const d = { x: 60, y: 40 };
      expect(snapMove(w, grabAt(w, P(50, 0))!, d, 8)).toEqual({ d, note: '', guides: [] });
    });
  });

  it('leaves highways, and roads it would bend across others, where they are', () => {
    const w = new World();
    w.addRoad(straight(P(-300, 0), P(300, 0)), 'highway', 0);
    w.commit();
    const hw = grabAt(w, P(0, 8)) ?? grabAt(w, P(0, -8));
    expect(typeof planMove(w, hw!, { x: 0, y: 40 })).toBe('string');
    const v = ladder();
    v.addRoad(straight(P(40, -40), P(70, -40)), 'street', 0); // (a dead end just west of the east cross street)
    v.commit();
    expect(planMove(v, grabAt(v, P(100, 2))!, { x: -40, y: 0 })).toMatch(/across another road/);
  });
});

describe('moving a road, in the shared world', () => {
  function run(w: World, player: string, cmd: Command): Result {
    w.plots!.as(player);
    const r = applyCommand(w, cmd);
    if (r.ok) w.commit();
    return r;
  }
  const road = (x0: number, y0: number, x1: number, y1: number): Command => ({ t: 'road', c: straight({ x: x0, y: y0 }, { x: x1, y: y1 }), type: 'street', level: 0, bridge: 'auto' });
  const sharedWorld = () => { const w = new World(); buildRegion(w); w.plots!.sharedWorld = true; return w; };
  const state = (w: World) => JSON.stringify({ n: [...w.net.nodes.values()].sort((a, b) => a.id - b.id), s: [...w.net.segs.values()].sort((a, b) => a.id - b.id), b: [...w.buildings.keys()].sort() });

  it('moves only your own roads, and one undo puts it all back', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', road(-3750, 0, -3750, 300)).ok).toBe(true);
    expect(run(w, 'ann', road(-3850, 150, -3650, 150)).ok).toBe(true);
    const was = state(w);
    const cmd: Command = { t: 'move', p: { x: -3750, y: 60 }, d: { x: 30, y: 0 } };
    const bob = run(w, 'bob', cmd);
    expect(bob.ok).toBe(false);
    expect(state(w)).toBe(was);
    const ann = run(w, 'ann', cmd);
    expect(ann.ok, ann.text).toBe(true);
    expect(w.net.nearestSeg({ x: -3720, y: 60 }, 1)?.seg.owner).toBe('ann');
    w.plots!.as('ann');
    expect(ann.ok && ann.undo!()).toBeNull();
    w.commit();
    expect(state(w)).toBe(was);
  });
});
