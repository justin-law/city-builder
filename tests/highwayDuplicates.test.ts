import { describe, expect, it } from 'vitest';
import { straight, type V2 } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

/** The same highway drawn twice, when a slow connection hid the first (a Brooklyn highway came out like this, and half of it nobody could bulldoze). */
function sharedWorld(): World {
  const w = new World();
  buildRegion(w);
  w.plots!.sharedWorld = true;
  w.plots!.isGuest = () => false;
  return w;
}
function run(w: World, who: string, cmd: Command) {
  w.plots!.as(who);
  w.plots!.actorGuest = false;
  const r = applyCommand(w, cmd);
  if (r.ok) w.commit();
  return r;
}
const pt = (x: number, y: number): V2 => ({ x, y }), X = -4400, Y = 2300;
const highway = (a: V2, b: V2, level = 1, ramps?: 'ramps' | 'bridge'): Command => ({ t: 'road', c: straight(a, b), type: 'highway', level, bridge: 'auto', ...(ramps ? { ramps } : {}) });
const stroke = (dy: number, ramps?: 'ramps' | 'bridge'): Command => ({ ...highway(pt(X, Y + dy), pt(X + 310, Y + dy), 3, ramps), then: [straight(pt(X + 310, Y + dy), pt(X + 620, Y + dy)), straight(pt(X + 620, Y + dy), pt(X + 930, Y + dy))] } as Command);

describe('a highway drawn on top of a highway', () => {
  for (const [name, cmd] of [['plain', highway(pt(X, Y), pt(X + 380, Y))], ['with ramps', highway(pt(X, Y), pt(X + 380, Y), 1, 'ramps')], ['bridge only', highway(pt(X, Y), pt(X + 380, Y), 1, 'bridge')]] as const) {
    it(`is refused, and adds nothing: ${name}`, () => {
      const w = sharedWorld();
      expect(run(w, 'ann', cmd).ok).toBe(true);
      const n = w.net.segs.size, r = run(w, 'ann', cmd);
      expect(r.ok).toBe(false);
      expect(r.text).toMatch(/already a highway/);
      expect(w.net.segs.size).toBe(n);
    });
  }
  for (const dy of [0, 0.3, 2, 8]) for (const ramps of [undefined, 'bridge', 'ramps'] as const) {
    it(`is refused as one long stroke too, ${dy} m aside, and nothing of it stays (${ramps ?? 'plain'})`, () => {
      const w = sharedWorld();
      expect(run(w, 'ann', stroke(0, ramps)).ok).toBe(true);
      const n = [...w.net.segs.keys()].join();
      expect(run(w, 'ann', stroke(dy, ramps)).ok).toBe(false);
      expect([...w.net.segs.keys()].join()).toBe(n);
    });
  }
  it('is refused from someone else, drawn the other way too', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', highway(pt(X, Y), pt(X + 380, Y))).ok).toBe(true);
    expect(run(w, 'bob', highway(pt(X + 380, Y), pt(X, Y))).ok).toBe(false);
  });
  it('leaves other highways alone: at another height, beside it, across it, or carrying on', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', highway(pt(X, Y), pt(X + 380, Y), 1)).ok).toBe(true);
    expect(run(w, 'ann', highway(pt(X, Y), pt(X + 380, Y), 3)).ok, 'above').toBe(true);
    expect(run(w, 'ann', highway(pt(X, Y + 120), pt(X + 380, Y + 120), 1)).ok, 'beside').toBe(true);
    expect(run(w, 'ann', highway(pt(X + 380, Y), pt(X + 760, Y), 1)).ok, 'on').toBe(true);
    expect(run(w, 'ann', highway(pt(X + 190, Y - 190), pt(X + 190, Y + 190), 2)).ok, 'across').toBe(true);
  });
  it('leaves a single carriageway alone: the other way along a one-way pair is a road of its own', () => {
    const w = sharedWorld(), one = { ...highway(pt(X, Y), pt(X + 380, Y)), single: true } as Command;
    expect(run(w, 'ann', one).ok).toBe(true);
    expect(run(w, 'ann', { ...highway(pt(X + 380, Y + 24), pt(X, Y + 24)), single: true } as Command).ok).toBe(true);
  });
});

describe('whose it is', () => {
  it('is the builder\'s, where it partly runs along a highway already there', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', highway(pt(X, Y), pt(X + 380, Y))).ok).toBe(true);
    // Half on top of it, half on past it: not refused, and every new piece is Bob's, the halves of Ann's still hers.
    const before = new Set(w.net.segs.keys()), r = run(w, 'bob', highway(pt(X + 190, Y), pt(X + 570, Y)));
    expect(r.ok, r.text).toBe(true);
    const fresh = [...w.net.segs.values()].filter((s) => !before.has(s.id) && s.type === 'highway');
    expect(fresh.length).toBeGreaterThan(0);
    expect(fresh.every((s) => !!s.owner)).toBe(true);
    expect(fresh.some((s) => s.owner === 'bob')).toBe(true);
  });
  it('is the builder\'s, where it ends on a road and runs on within two metres of it', () => {
    // Cut where the new one joins it, and a new piece lying within 2 m of the old line: this is what used to lose its owner.
    const w = sharedWorld();
    expect(run(w, 'ann', { ...highway(pt(X, Y), pt(X + 380, Y), 1), single: true } as Command).ok).toBe(true);
    const before = new Set(w.net.segs.keys());
    expect(run(w, 'bob', { ...highway(pt(X + 190, Y), pt(X + 380, Y + 1), 1), single: true } as Command).ok).toBe(true);
    const fresh = [...w.net.segs.values()].filter((s) => !before.has(s.id));
    expect(fresh.length).toBeGreaterThan(0);
    expect(fresh.filter((s) => !s.owner)).toEqual([]);
  });
  it('stays the first builder\'s, for the halves of a road cut where another joins it', () => {
    const w = sharedWorld();
    expect(run(w, 'ann', { t: 'road', c: straight(pt(X, Y), pt(X + 380, Y)), type: 'street', level: 0, bridge: 'auto' }).ok).toBe(true);
    expect(run(w, 'bob', { t: 'road', c: straight(pt(X + 190, Y), pt(X + 190, Y + 300)), type: 'street', level: 0, bridge: 'auto' }).ok).toBe(true);
    const along = [...w.net.segs.values()].filter((s) => s.type === 'street' && Math.abs(w.net.pointAt(s, 0.5).y - Y) < 1 && w.net.pointAt(s, 0.5).x > X && w.net.pointAt(s, 0.5).x < X + 380);
    expect(along.length).toBe(2);
    expect(along.every((s) => s.owner === 'ann')).toBe(true);
    expect([...w.net.segs.values()].find((s) => Math.abs(w.net.pointAt(s, 0.5).y - (Y + 150)) < 2 && Math.abs(w.net.pointAt(s, 0.5).x - (X + 190)) < 2)?.owner).toBe('bob');
  });
  it('leaves the map\'s own road to anyone signed in, as a guest\'s: a guest can\'t clear it', () => {
    const w = sharedWorld(), own = [...w.net.segs.values()].find((s) => s.type === 'highway' && !s.owner && !s.tunnel)!;
    expect(own).toBeTruthy();
    w.plots!.isGuest = (id) => id.startsWith('guest-');
    w.plots!.as('guest-gus');
    w.plots!.actorGuest = true;
    const g = applyCommand(w, { t: 'bulldoze', p: w.net.pointAt(own, 0.5) });
    expect(g.ok).toBe(false);
    expect(g.text).toMatch(/came with the map: sign in/);
    expect(w.net.segs.get(own.id)).toBe(own);
    expect(run(w, 'ann', { t: 'bulldoze', p: w.net.pointAt(own, 0.5) }).ok).toBe(true);
  });
});
