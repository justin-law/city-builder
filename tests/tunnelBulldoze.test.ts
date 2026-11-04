import { describe, expect, it } from 'vitest';
import { straight, type V2 } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { snapToRoad } from '../src/input/squareUp';
import { tunnelRun, tunnelSpans } from '../src/net/tunnelCut';
import { mapPoints } from '../src/online/windowEdit';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

function run(w: World, player: string, cmd: Command) {
  w.plots!.as(player);
  w.plots!.actorGuest = w.plots!.isGuest(player);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}
const road = (type: 'street' | 'highway', x0: number, y0: number, x1: number, y1: number, level = 0, then?: V2[]): Command =>
  ({ t: 'road', c: straight({ x: x0, y: y0 }, { x: x1, y: y1 }), type, level, bridge: 'auto', ...(then ? { then: then.slice(1).map((q, k) => straight(then[k], q)) } : {}) });
function sharedWorld(): World {
  const w = new World();
  buildRegion(w);
  w.plots!.sharedWorld = true;
  w.plots!.isGuest = (id) => id.startsWith('guest-');
  return w;
}
const tunnels = (w: World) => [...w.net.segs.values()].filter((s) => s.tunnel);
const box = (x0: number, y0: number, x1: number, y1: number): V2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const under = (p: V2, area?: V2[]): Command => ({ t: 'bulldoze', p, under: true, ...(area ? { area } : {}) });
const Y = 900, X = -3400;
/** A two-way highway tunnel 800 m long, as a long stroke sends it, in pieces. */
const longTunnel = (who = 'ann') => {
  const w = sharedWorld();
  const pts = [0, 300, 600, 800].map((d) => ({ x: X + d, y: Y }));
  const r = run(w, who, road('highway', pts[0].x, Y, pts[1].x, Y, -1, pts.slice(1)));
  expect(r.ok, r.text).toBe(true);
  return w;
};

describe('the bulldozer on the surface and underground', () => {
  it('on the surface leaves a tunnel alone, and says where it is', () => {
    const w = longTunnel(), n = tunnels(w).length;
    const r = run(w, 'ann', { t: 'bulldoze', p: { x: X + 400, y: Y + 10 } });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/Lower/);
    expect(tunnels(w).length).toBe(n);
  });

  it('on the surface takes the street over a tunnel, not the tunnel', () => {
    const w = longTunnel(), n = tunnels(w).length;
    expect(run(w, 'ann', road('street', X + 400, Y - 60, X + 400, Y + 60)).ok).toBe(true);
    const r = run(w, 'ann', { t: 'bulldoze', p: { x: X + 400, y: Y + 10 } });
    expect(r.ok, r.text).toBe(true);
    expect(tunnels(w).length).toBe(n);
  });

  it('underground takes all of a tunnel with one tap, both carriageways, and one undo brings it back', () => {
    const w = longTunnel(), before = tunnels(w).length;
    const r = run(w, 'ann', under({ x: X + 400, y: Y + 10 }));
    expect(r.ok, r.text).toBe(true);
    expect(tunnels(w).length).toBe(0);
    expect((r as { undo: () => string | null }).undo()).toBe(null);
    w.commit();
    expect(tunnels(w).length).toBe(before);
  });

  it('underground ignores a building standing over the tunnel, and leaves it standing', () => {
    const w = longTunnel(), c = { x: X + 400, y: Y + 10 };
    const base = run(w, 'bob', road('street', X + 300, Y + 50, X + 500, Y + 50));
    expect(base.ok, base.text).toBe(true);
    const placed = run(w, 'bob', { t: 'place', kind: 'park', p: { x: X + 400, y: Y + 30 } });
    expect(placed.ok, placed.text).toBe(true);
    const onTop = [...w.buildings.values()].find((b) => b.owner === 'bob')!;
    const at = { x: onTop.ox + onTop.vx * onTop.d / 2, y: onTop.oy + onTop.vy * onTop.d / 2 };
    const r = run(w, 'ann', under(w.net.nearestSeg(at, 40, (s) => !!s.tunnel)?.pt ?? c));
    expect(r.ok, r.text).toBe(true);
    expect(w.buildings.has(onTop.id)).toBe(true);
    expect(tunnels(w).length).toBe(0);
  });

  it('leaves the road on the surface that it comes up from', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', road('highway', X - 300, Y, X, Y)).ok).toBe(true);
    const ground = [...w.net.segs.values()].filter((s) => s.owner === 'ann').length;
    expect(run(w, 'ann', road('highway', X, Y, X + 400, Y, -1)).ok).toBe(true);
    expect(tunnels(w).length).toBeGreaterThan(0);
    const r = run(w, 'ann', under({ x: X + 200, y: Y + 10 }));
    expect(r.ok, r.text).toBe(true);
    expect(tunnels(w).length).toBe(0);
    expect([...w.net.segs.values()].filter((s) => s.owner === 'ann').length).toBe(ground);
  });

  it('refuses someone else\'s tunnel, for a player who may not clear it', () => {
    const w = longTunnel(), n = tunnels(w).length;
    const r = run(w, 'bob', under({ x: X + 400, y: Y + 10 }));
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/Someone else/);
    expect(tunnels(w).length).toBe(n);
  });

  it('a box takes only the part inside it, cut at its edge, and one undo brings it back', () => {
    const w = longTunnel(), before = tunnels(w).length;
    const r = run(w, 'ann', under({ x: X + 400, y: Y }, box(X + 250, Y - 50, X + 550, Y + 50)));
    expect(r.ok, r.text).toBe(true);
    const xs = tunnels(w).flatMap((s) => [w.net.nodes.get(s.a)!.x, w.net.nodes.get(s.b)!.x]);
    expect(Math.min(...xs)).toBeCloseTo(X, 0);
    expect(Math.max(...xs)).toBeCloseTo(X + 800, 0);
    for (const s of tunnels(w)) {
      const m = w.net.pointAt(s, 0.5);
      expect(m.x < X + 250 || m.x > X + 550).toBe(true);
    }
    // Both ends still lead nowhere near the gap: its sides are open ends.
    const inner = xs.filter((x) => x > X + 100 && x < X + 700);
    expect(inner.some((x) => Math.abs(x - (X + 250)) < 8)).toBe(true);
    expect(inner.some((x) => Math.abs(x - (X + 550)) < 8)).toBe(true);
    expect((r as { undo: () => string | null }).undo()).toBe(null);
    w.commit();
    expect(tunnels(w).length).toBe(before);
  });

  it('a box with no tunnel of yours in it does nothing', () => {
    const w = longTunnel();
    const r = run(w, 'bob', under({ x: X + 400, y: Y }, box(X, Y - 50, X + 800, Y + 50)));
    expect(r.ok).toBe(false);
    expect(run(w, 'ann', under({ x: X - 500, y: Y }, box(X - 600, Y - 50, X - 400, Y + 50))).ok).toBe(false);
  });

  it('turns an outline with nonsense in it down', () => {
    const w = longTunnel();
    expect(run(w, 'ann', under({ x: X, y: Y }, [{ x: NaN, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }])).ok).toBe(false);
    expect(run(w, 'ann', under({ x: X, y: Y }, [{ x: 1, y: 1 }])).ok).toBe(false);
  });

  it('takes the outline along when a command is moved to another cell', () => {
    const c = mapPoints(under({ x: 1, y: 2 }, [{ x: 3, y: 4 }, { x: 5, y: 6 }, { x: 7, y: 8 }]), (p) => ({ x: p.x + 10, y: p.y })) as Extract<Command, { t: 'bulldoze' }>;
    expect(c.p.x).toBe(11);
    expect(c.area!.map((p) => p.x)).toEqual([13, 15, 17]);
  });
});

describe('what counts as one tunnel', () => {
  it('stops where it comes up, and at someone else\'s piece', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', road('street', X, Y, X + 100, Y)).ok).toBe(true);
    expect(run(w, 'ann', road('street', X + 100, Y, X + 400, Y, -1)).ok).toBe(true);
    expect(run(w, 'bob', road('street', X + 400, Y, X + 700, Y, -1)).ok).toBe(true);
    const mine = tunnels(w).find((s) => s.owner === 'ann')!;
    expect(tunnelRun(w.net, mine).length).toBe(2);
    expect(tunnelRun(w.net, mine, (s) => s.owner === 'ann').length).toBe(1);
  });

  it('finds a box\'s spans only on tunnels', () => {
    const w = longTunnel();
    expect(run(w, 'ann', road('street', X, Y + 300, X + 400, Y + 300)).ok).toBe(true);
    expect(tunnelSpans(w.net, box(X - 10, Y + 250, X + 500, Y + 350)).length).toBe(0);
    expect(tunnelSpans(w.net, box(X - 10, Y - 50, X + 900, Y + 50)).every((s) => s.t0 === 0 && s.t1 === 1)).toBe(true);
  });
});

describe('where a tunnel starts and ends', () => {
  it('starts from a road on the ground, not the middle of a tunnel running under it', () => {
    const w = longTunnel(), p = { x: X + 400, y: Y + 10 };
    expect(snapToRoad(w.net, p, 'down')).toEqual(p);
    expect(run(w, 'ann', road('street', X + 400, Y - 100, X + 400, Y + 100)).ok).toBe(true);
    const q = snapToRoad(w.net, { x: X + 403, y: Y + 50 }, 'down');
    expect(q.x).toBeCloseTo(X + 400, 0);
  });

  it('a street tunnel makes no junction with a highway tunnel', () => {
    const w = longTunnel(), n = tunnels(w).filter((s) => s.type === 'highway').length;
    expect(run(w, 'ann', road('street', X + 400, Y + 200, X + 400, Y + 10, -1)).ok).toBe(true);
    expect(tunnels(w).filter((s) => s.type === 'highway').length).toBe(n);
  });

  it('says it is the cutting in the way, where a tunnel comes up into someone else\'s buildings', () => {
    const w = longTunnel();
    expect(run(w, 'bob', road('street', X + 800, Y + 60, X + 1100, Y + 60)).ok).toBe(true);
    expect(run(w, 'bob', { t: 'place', kind: 'park', p: { x: X + 850, y: Y + 30 } }).ok).toBe(true);
    const r = run(w, 'ann', road('highway', X + 800, Y, X + 1000, Y));
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/cutting/);
  });
});
