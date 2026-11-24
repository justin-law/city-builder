import { describe, expect, it } from 'vitest';
import { straight, type V2 } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { isWholeRoad } from '../src/online/shared';
import { mapPoints } from '../src/online/windowEdit';
import { boxBulldoze, boxCommands, type BoxBulldoze } from '../src/input/boxBulldoze';
import { centreOf } from '../src/world/buildings';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';
import { Groups } from '../server/groups';

/**
 * A box dragged with the bulldozer: what it lights (boxBulldoze, the preview) must be exactly what goes when it is let
 * go (its commands, run as the server runs them), and nothing it can't take may be lit.
 */
function sharedWorld(groups = new Groups()): World {
  const w = new World();
  buildRegion(w);
  w.plots!.sharedWorld = true;
  w.plots!.isGuest = (id) => id.startsWith('guest-');
  w.plots!.mates = (id) => groups.matesOf(id);
  return w;
}
function as(w: World, who: string): void {
  w.plots!.as(who);
  w.plots!.actorGuest = w.plots!.isGuest(who);
}
function run(w: World, who: string, cmd: Command) {
  as(w, who);
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}
const pt = (x: number, y: number): V2 => ({ x, y });
const street = (a: V2, b: V2): Command => ({ t: 'road', c: straight(a, b), type: 'street', level: 0, bridge: 'auto' });
const highway = (a: V2, b: V2, level = 1, ramps?: 'ramps' | 'bridge'): Command => ({ t: 'road', c: straight(a, b), type: 'highway', level, bridge: 'auto', ...(ramps ? { ramps } : {}) });
/** A box on the map (the browser asks of the screen; any test of a point does here). */
const rect = (x0: number, y0: number, x1: number, y1: number) => (p: V2) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;

/** Light the box as `who`, let it go (every command as the server runs it), and check that what was lit, and only that, went. */
function boxAndRelease(w: World, who: string, inside: (p: V2) => boolean): BoxBulldoze {
  as(w, who);
  const lit = boxBulldoze(w, inside, { shared: who });
  const segsBefore = new Set(w.net.segs.keys()), buildingsBefore = new Set(w.buildings.keys());
  const litSegs = new Set(lit.segs.map((s) => s.id)), litBuildings = new Set(lit.buildings.map((b) => b.id));
  for (const cmd of boxCommands(w, lit)) {
    const r = run(w, who, cmd);
    expect(r.ok, `${JSON.stringify(cmd)}: ${r.text}`).toBe(true);
  }
  for (const id of litSegs) expect(w.net.segs.has(id), `lit road ${id} still there`).toBe(false);
  for (const id of segsBefore) if (!litSegs.has(id)) expect(w.net.segs.has(id), `unlit road ${id} went`).toBe(true);
  for (const id of litBuildings) expect(w.buildings.has(id), `lit building ${id} still there`).toBe(false);
  for (const id of buildingsBefore) if (!litBuildings.has(id)) expect(w.buildings.has(id), `unlit building ${id} went`).toBe(true);
  return lit;
}

const X = -4400, Y = 2300;

describe('box bulldozing: what is lit is what goes', () => {
  it('takes a long road whole, not the 100 m stretch a click takes', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', street(pt(X, Y), pt(X + 390, Y))).ok).toBe(true);
    const lit = boxAndRelease(w, 'ann', rect(X - 20, Y - 20, X + 410, Y + 20));
    expect(lit.segs.length).toBe(1);
    expect(w.net.nearestSeg(pt(X + 195, Y), 4)).toBeFalsy();
    expect(w.net.nearestSeg(pt(X + 20, Y), 4)).toBeFalsy();
    expect(w.net.nearestSeg(pt(X + 370, Y), 4)).toBeFalsy();
  });

  it('(why: the click a box used to send for each road leaves most of a long one standing)', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', street(pt(X, Y), pt(X + 390, Y))).ok).toBe(true);
    expect(run(w, 'ann', { t: 'bulldoze', p: pt(X + 195, Y) }).ok).toBe(true);
    expect(w.net.nearestSeg(pt(X + 20, Y), 4)).toBeTruthy();
  });

  it('leaves a road only partly in the box, lit or gone', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', street(pt(X, Y), pt(X + 300, Y))).ok).toBe(true);
    expect(run(w, 'ann', street(pt(X + 300, Y), pt(X + 600, Y))).ok).toBe(true);
    const lit = boxAndRelease(w, 'ann', rect(X - 20, Y - 20, X + 400, Y + 20));
    expect(lit.segs.length).toBe(1);
    expect(w.net.nearestSeg(pt(X + 450, Y), 4)).toBeTruthy();
    expect(w.net.nearestSeg(pt(X + 150, Y), 4)).toBeFalsy();
  });

  it('takes every piece of a road in many segments, and the arms of a crossing', () => {
    const w = sharedWorld();
    for (let x = X; x < X + 600; x += 150) expect(run(w, 'ann', street(pt(x, Y), pt(x + 150, Y))).ok).toBe(true);
    expect(run(w, 'ann', street(pt(X + 300, Y - 200), pt(X + 300, Y + 200))).ok).toBe(true); // (across it: a junction)
    const mine = () => [...w.net.segs.values()].filter((s) => s.owner === 'ann');
    expect(mine().length).toBeGreaterThanOrEqual(6);
    // One arm, junction and all, but not the other arms:
    boxAndRelease(w, 'ann', rect(X + 290, Y - 5, X + 310, Y + 210));
    expect(w.net.nearestSeg(pt(X + 300, Y + 100), 4)).toBeFalsy();
    expect(w.net.nearestSeg(pt(X + 300, Y - 100), 4)).toBeTruthy();
    // Then the rest:
    const lit = boxAndRelease(w, 'ann', rect(X - 20, Y - 220, X + 620, Y + 220));
    expect(lit.segs.length).toBeGreaterThanOrEqual(5);
    expect(mine().length).toBe(0);
  });

  it('takes the street under a highway, not the highway over it (a point would find either)', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', highway(pt(X, Y), pt(X + 400, Y), 1)).ok).toBe(true);
    expect(run(w, 'ann', street(pt(X + 200, Y - 150), pt(X + 200, Y + 150))).ok).toBe(true);
    const hw = () => [...w.net.segs.values()].filter((s) => s.type === 'highway').map((s) => `${s.id}`).join();
    const before = hw();
    const lit = boxAndRelease(w, 'ann', rect(X + 190, Y - 160, X + 210, Y + 160));
    expect(lit.segs.every((s) => s.type === 'street')).toBe(true);
    expect(lit.segs.length).toBeGreaterThan(0);
    expect(hw()).toBe(before);
    expect([...w.net.segs.values()].some((s) => s.type === 'street' && s.owner === 'ann')).toBe(false);
  });

  it('takes a highway with its ramps and the road they join, all lit, all gone', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', street(pt(X + 200, Y - 190), pt(X + 200, Y + 190))).ok).toBe(true);
    expect(run(w, 'ann', highway(pt(X, Y), pt(X + 390, Y), 1, 'ramps')).ok).toBe(true);
    expect([...w.net.segs.values()].some((s) => s.type === 'ramp')).toBe(true);
    const lit = boxAndRelease(w, 'ann', rect(X - 400, Y - 500, X + 800, Y + 500));
    expect(lit.segs.some((s) => s.type === 'ramp')).toBe(true);
    expect([...w.net.segs.values()].some((s) => s.owner === 'ann')).toBe(false);
  });

  it('takes a big box whole: hundreds of roads, no cap', () => {
    const w = sharedWorld();
    const n = 8, step = 45, x0 = X, y0 = Y;
    for (let i = 0; i <= n; i++) {
      expect(run(w, 'ann', street(pt(x0 + i * step, y0), pt(x0 + i * step, y0 + n * step))).ok).toBe(true);
      expect(run(w, 'ann', street(pt(x0, y0 + i * step), pt(x0 + n * step, y0 + i * step))).ok).toBe(true);
    }
    const lit = boxAndRelease(w, 'ann', rect(x0 - 10, y0 - 10, x0 + n * step + 10, y0 + n * step + 10));
    expect(lit.segs.length).toBeGreaterThanOrEqual(2 * n * (n + 1));
    expect([...w.net.segs.values()].some((s) => s.owner === 'ann')).toBe(false);
  });
});

describe('box bulldozing in the shared world: nothing lit that would be refused', () => {
  it('lights only your own roads, not a neighbour\'s beside them', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', street(pt(X, Y), pt(X + 300, Y))).ok).toBe(true);
    expect(run(w, 'bob', street(pt(X, Y + 100), pt(X + 300, Y + 100))).ok).toBe(true);
    const lit = boxAndRelease(w, 'bob', rect(X - 20, Y - 20, X + 320, Y + 120));
    expect(lit.segs.every((s) => s.owner === 'bob')).toBe(true);
    expect(lit.refused.some((t) => /Someone else built that road/.test(t))).toBe(true);
    expect(w.net.nearestSeg(pt(X + 150, Y), 4)?.seg.owner).toBe('ann');
    expect(w.net.nearestSeg(pt(X + 150, Y + 100), 4)).toBeFalsy();
  });

  it('lights a groupmate\'s roads, as the server lets them go', () => {
    const g = new Groups(), w = sharedWorld(g);
    const made = g.create('ann', 'Builders');
    expect(g.join('bob', made.ok ? made.group!.code : '').ok).toBe(true);
    expect(run(w, 'ann', street(pt(X, Y), pt(X + 300, Y))).ok).toBe(true);
    const lit = boxAndRelease(w, 'bob', rect(X - 20, Y - 20, X + 320, Y + 20));
    expect(lit.segs.length).toBe(1);
    expect(w.net.nearestSeg(pt(X + 150, Y), 4)).toBeFalsy();
  });

  it('keeps a guest from lighting the map\'s roads or a signed-in player\'s, and lets them take their own', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', street(pt(X, Y), pt(X + 300, Y))).ok).toBe(true);
    expect(run(w, 'guest-gus', street(pt(X, Y + 100), pt(X + 300, Y + 100))).ok).toBe(true);
    const lit = boxAndRelease(w, 'guest-gus', rect(X - 20, Y - 20, X + 320, Y + 120));
    expect(lit.segs.map((s) => s.owner)).toEqual(['guest-gus']);
    // A map road, boxed by a guest: not lit (refused), and still there.
    const map = [...w.net.segs.values()].find((s) => !s.owner && !s.tunnel)!;
    const a = w.net.nodes.get(map.a)!, b = w.net.nodes.get(map.b)!;
    const box = rect(Math.min(a.x, b.x) - 1, Math.min(a.y, b.y) - 1, Math.max(a.x, b.x) + 1, Math.max(a.y, b.y) + 1);
    const lit2 = boxAndRelease(w, 'guest-gus', box);
    expect(lit2.segs.some((s) => s.id === map.id)).toBe(false);
    expect(w.net.segs.has(map.id)).toBe(true);
  });

  it('does not light your road while someone else\'s building stands along it', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', street(pt(X, Y), pt(X + 300, Y))).ok).toBe(true);
    const before = new Set(w.buildings.keys());
    expect(run(w, 'bob', { t: 'place', kind: 'park', p: pt(X + 150, Y + 25) }).ok).toBe(true);
    const park = [...w.buildings.values()].find((b) => !before.has(b.id))!;
    expect(park.access?.seg).toBeDefined();
    const lit = boxAndRelease(w, 'ann', rect(X - 20, Y - 20, X + 320, Y + 20));
    expect(lit.segs.length).toBe(0);
    expect(lit.refused.some((t) => /built along that road/.test(t))).toBe(true);
    expect(w.buildings.has(park.id)).toBe(true);
    // Bob boxes the park with it: his park is lit and goes; Ann's road is not lit for him.
    const lit2 = boxAndRelease(w, 'bob', rect(X - 20, Y - 60, X + 320, Y + 60));
    expect(lit2.buildings.map((b) => b.id)).toContain(park.id);
    expect(lit2.segs.length).toBe(0);
    expect(centreOf(park)).toBeDefined();
  });

  it('does not light what a metro keeps (as the browser knows the metros)', () => {
    const w = sharedWorld();
    expect(run(w, 'guest-gus', street(pt(X, Y), pt(X + 300, Y))).ok).toBe(true);
    as(w, 'bob');
    const lit = boxBulldoze(w, rect(X - 20, Y - 20, X + 320, Y + 20), { shared: 'bob', lockedAt: () => 'Carol\'s metro: only Carol builds here.' });
    expect(lit.segs.length).toBe(0);
    expect(lit.refused[0]).toMatch(/metro/);
    // (your own work stays yours to clear, metro or not)
    expect(run(w, 'bob', street(pt(X, Y + 100), pt(X + 300, Y + 100))).ok).toBe(true);
    as(w, 'bob');
    const own = boxBulldoze(w, rect(X - 20, Y + 80, X + 320, Y + 120), { shared: 'bob', lockedAt: () => 'metro' });
    expect(own.segs.length).toBe(1);
  });

  it('refuses a road named by ends that have changed, rather than taking whatever is nearest', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', street(pt(X, Y), pt(X + 300, Y))).ok).toBe(true);
    const r = run(w, 'ann', { t: 'bulldoze', p: pt(X + 150, Y), whole: { a: pt(X, Y), b: pt(X + 200, Y) } });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/changed since/);
    expect(w.net.nearestSeg(pt(X + 150, Y), 4)).toBeTruthy();
    // and a malformed one is refused outright
    expect(run(w, 'ann', { t: 'bulldoze', p: pt(X + 150, Y), whole: { a: pt(Number.NaN, 0), b: pt(X, Y) } }).ok).toBe(false);
  });

  it('carries the named ends through the plane\'s window, as every other point of the command', () => {
    const cmd: Command = { t: 'bulldoze', p: pt(10, 20), whole: { a: pt(0, 0), b: pt(30, 40), la: 0, lb: 1 } };
    const moved = mapPoints(cmd, (p) => ({ x: p.x + 1000, y: p.y - 5 }));
    expect(moved).toEqual({ t: 'bulldoze', p: pt(1010, 15), whole: { a: pt(1000, -5), b: pt(1030, 35), la: 0, lb: 1 } });
  });

  it('matches a road by its ends either way round, and on its own decks only', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', street(pt(X, Y), pt(X + 300, Y))).ok).toBe(true);
    const s = w.net.nearestSeg(pt(X + 150, Y), 4)!.seg;
    expect(isWholeRoad(w.net, s, { a: pt(X + 300.5, Y), b: pt(X, Y - 0.5) })).toBe(true);
    expect(isWholeRoad(w.net, s, { a: pt(X, Y), b: pt(X + 300, Y), la: 1, lb: 1 })).toBe(false);
    expect(isWholeRoad(w.net, s, { a: pt(X, Y), b: pt(X + 290, Y) })).toBe(false);
  });
});

describe('box bulldozing in single player', () => {
  it('lights only what the land rules let go, and takes all of it', () => {
    const w = new World();
    buildRegion(w);
    const plots = w.plots;
    const lit = boxBulldoze(w, rect(-1e5, -1e5, 1e5, 1e5), { shared: null });
    // (whatever was refused, by land or downtown's influence, is not among what is lit)
    if (plots) for (const s of lit.segs) expect(plots.landError(w.net.pointAt(s, 0.5)) === null || (s.owner === plots.me && (s.type === 'highway' || s.type === 'ramp'))).toBe(true);
    expect(lit.segs.length + lit.refused.length).toBeGreaterThan(0);
  });
});
