import { describe, expect, it } from 'vitest';
import { straight, type V2 } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

/** Building and taking away tunnels where a city already stands. */
function sharedWorld(): World {
  const w = new World();
  buildRegion(w);
  w.plots!.sharedWorld = true;
  w.plots!.isGuest = (id) => id.startsWith('guest-');
  return w;
}
function run(w: World, player: string, cmd: Command) {
  w.plots!.as(player);
  w.plots!.actorGuest = w.plots!.isGuest(player);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}
const road = (type: 'street' | 'highway', a: V2, b: V2, level = 0): Command =>
  ({ t: 'road', c: straight(a, b), type, level, bridge: 'auto', ...(type === 'highway' ? { ramps: 'ramps' as const } : {}) });
const tunnels = (w: World) => [...w.net.segs.values()].filter((s) => s.tunnel);
const under = (p: V2): Command => ({ t: 'bulldoze', p, under: true });

/** Bob's street, with a park of his hard by it: a place with no room for Ann's tunnel to come up. */
function crowded(w: World) {
  const X = -3200, Y = 900;
  run(w, 'bob', road('street', { x: X - 200, y: Y }, { x: X + 200, y: Y }));
  expect(run(w, 'bob', { t: 'place', kind: 'park', p: { x: X, y: Y - 30 } }).ok).toBe(true);
  const park = [...w.buildings.values()].find((b) => b.owner === 'bob' && b.kind === 'park')!;
  return { from: { x: X, y: Y }, park };
}

describe('starting a tunnel under a downtown', () => {
  for (const type of ['street', 'highway'] as const) {
    it(`starts underground where there is no room to come up, rather than being refused: a ${type}`, () => {
      const w = sharedWorld(), { from, park } = crowded(w);
      const r = run(w, 'ann', road(type, from, { x: from.x, y: from.y - 380 }, -1));
      expect(r.ok, r.text).toBe(true);
      expect(r.text).toMatch(/starts underground/);
      expect(r.text).toMatch(/tunnel built/i);
      expect(w.buildings.has(park.id)).toBe(true);
      expect(tunnels(w).length).toBeGreaterThan(0);
      // (Bob's street is as it was: not cut in two to join it)
      const bob = [...w.net.segs.values()].filter((s) => s.owner === 'bob');
      expect(bob.length).toBe(1);
    });
  }

  it('still comes up from a road where there is room', () => {
    const w = sharedWorld(), a = { x: -3200, y: 900 };
    run(w, 'bob', road('street', { x: a.x - 200, y: a.y }, { x: a.x + 200, y: a.y }));
    const r = run(w, 'ann', road('street', a, { x: a.x, y: a.y - 380 }, -1));
    expect(r.ok, r.text).toBe(true);
    expect(r.text).not.toMatch(/starts underground/);
  });

  it('takes all of it back with one undo, and the city is as it was', () => {
    const w = sharedWorld(), { from, park } = crowded(w), n = w.net.segs.size;
    const r = run(w, 'ann', road('highway', from, { x: from.x, y: from.y - 380 }, -1));
    if (!r.ok) throw new Error(r.text);
    expect(r.undo!()).toBeNull();
    w.commit();
    expect(w.net.segs.size).toBe(n);
    expect(w.buildings.has(park.id)).toBe(true);
  });
});

describe('a tunnel on top of a tunnel', () => {
  const A = { x: -3600, y: 900 }, B = { x: -3250, y: 900 };
  it('is refused, along one already there', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', road('highway', A, B, -1)).ok).toBe(true);
    const r = run(w, 'bob', road('highway', A, B, -1));
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/already a tunnel/);
  });
  it('is fine across one, or carrying on from its end', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', road('highway', A, B, -1)).ok).toBe(true);
    const across = run(w, 'bob', road('highway', { x: -3425, y: 700 }, { x: -3425, y: 1100 - 20 }, -1));
    expect(across.ok, across.text).toBe(true);
    const on = run(w, 'ann', road('highway', B, { x: B.x + 350, y: B.y }, -1));
    expect(on.ok, on.text).toBe(true);
  });
});

describe('taking a tunnel away where others run close by', () => {
  it('takes your own, with someone else\'s beside it', () => {
    const w = sharedWorld(), Y = 900;
    expect(run(w, 'bob', road('street', { x: -3600, y: Y + 2 }, { x: -3250, y: Y + 2 }, -1)).ok).toBe(true);
    // (too far along to be refused as the same one: they run together for only part of the way)
    expect(run(w, 'ann', road('street', { x: -3400, y: Y }, { x: -3050, y: Y }, -1)).ok).toBe(true);
    const r = run(w, 'ann', under({ x: -3300, y: Y + 1 }));
    expect(r.ok, r.text).toBe(true);
    expect(tunnels(w).every((s) => s.owner === 'bob')).toBe(true);
    expect(tunnels(w).length).toBeGreaterThan(0);
  });
  it('says so, with only someone else\'s there', () => {
    const w = sharedWorld();
    run(w, 'bob', road('street', { x: -3600, y: 900 }, { x: -3250, y: 900 }, -1));
    const r = run(w, 'ann', under({ x: -3400, y: 900 }));
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/Someone else/);
  });
});
