import { describe, expect, it } from 'vitest';
import { straight, type V2 } from '../src/net/geometry';
import { applyCommand, type Command } from '../src/online/commands';
import { buildRegion } from '../src/world/region';
import { World } from '../src/world/world';

/** An elevated highway across a city stays elevated: it joins only what it was drawn to join. */
function sharedWorld(): World {
  const w = new World();
  buildRegion(w);
  w.plots!.sharedWorld = true;
  w.plots!.isGuest = () => false;
  w.plots!.as('ann');
  return w;
}
const run = (w: World, cmd: Command) => { const r = applyCommand(w, cmd); if (r.ok) w.commit(); return r; };
const pt = (x: number, y: number): V2 => ({ x, y });
const X = -4400, Y = 2300;

/** A grid of streets, its blocks `step` metres across. */
function grid(w: World, step: number, n: number) {
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j < n; j++) {
      expect(run(w, { t: 'road', c: straight(pt(X + j * step, Y + i * step), pt(X + (j + 1) * step, Y + i * step)), type: 'street', level: 0, bridge: 'auto' }).ok).toBe(true);
      expect(run(w, { t: 'road', c: straight(pt(X + i * step, Y + j * step), pt(X + i * step, Y + (j + 1) * step)), type: 'street', level: 0, bridge: 'auto' }).ok).toBe(true);
    }
  }
}
/** How the pieces of highway made since `before` stand: the lowest any of them gets, and how many of their nodes meet another kind of road. */
function stands(w: World, before: Set<number>) {
  const net = w.net, mine = [...net.segs.values()].filter((s) => s.type === 'highway' && !before.has(s.id));
  let lowest = Infinity, joined = 0;
  for (const s of mine) {
    for (const t of [0, 0.25, 0.5, 0.75, 1]) lowest = Math.min(lowest, net.levelAt(s, t, false));
    for (const id of [s.a, s.b]) if (net.segsAt(id).some((o) => o.type !== 'highway')) joined++;
  }
  return { pieces: mine.length, lowest, joined };
}
const elevated = (a: V2, b: V2, then?: [V2, V2][], ramps?: 'ramps' | 'bridge'): Command => ({
  t: 'road', c: straight(a, b), type: 'highway', level: 1, bridge: 'auto',
  ...(then ? { then: then.map(([p, q]) => straight(p, q)) } : {}), ...(ramps ? { ramps } : {}),
});

describe('an elevated highway across a street grid', () => {
  // Every offset across a block, so that a carriageway's joints land by the corners on one side or the other, wherever they fall.
  for (const off of [0, 3, 6, 9, 12, 15, 18, 21, 24, 27, 30]) {
    it(`stays up, and joins nothing, on both sides: ${off} m off a street`, () => {
      const w = sharedWorld();
      grid(w, 120, 6);
      const before = new Set(w.net.segs.keys()), y = Y + 240 + off;
      const r = run(w, elevated(pt(X - 200, y), pt(X + 200, y)));
      expect(r.ok, r.text).toBe(true);
      const s = stands(w, before);
      expect(s.pieces).toBeGreaterThan(0);
      expect(s.lowest).toBeGreaterThanOrEqual(1);
      expect(s.joined).toBe(0);
    });
  }

  for (const off of [0, 7, 14, 21, 28]) {
    it(`stays up through the joints of a long stroke: ${off} m off a street`, () => {
      const w = sharedWorld();
      grid(w, 120, 6);
      const before = new Set(w.net.segs.keys()), y = Y + 240 + off;
      // (a joint of the stroke right at a corner of the grid)
      const r = run(w, elevated(pt(X - 120, y), pt(X + 240, y), [[pt(X + 240, y), pt(X + 600, y)], [pt(X + 600, y), pt(X + 960, y)]], 'bridge'));
      expect(r.ok, r.text).toBe(true);
      const s = stands(w, before);
      expect(s.lowest).toBeGreaterThanOrEqual(1);
      expect(s.joined).toBe(0);
    });
  }

  it('does at an angle too, across the corners', () => {
    const w = sharedWorld();
    grid(w, 120, 6);
    const before = new Set(w.net.segs.keys());
    const r = run(w, elevated(pt(X - 40, Y - 40), pt(X + 240, Y + 240), [[pt(X + 240, Y + 240), pt(X + 520, Y + 520)]], 'bridge'));
    expect(r.ok, r.text).toBe(true);
    const s = stands(w, before);
    expect(s.lowest).toBeGreaterThanOrEqual(1);
    expect(s.joined).toBe(0);
  });
});

describe('connecting a highway on purpose', () => {
  it('still joins a road it is drawn to end on', () => {
    const w = sharedWorld();
    expect(run(w, { t: 'road', c: straight(pt(X + 300, Y - 190), pt(X + 300, Y + 190)), type: 'avenue', level: 0, bridge: 'auto' }).ok).toBe(true);
    const before = new Set(w.net.segs.keys());
    const r = run(w, { t: 'road', c: straight(pt(X - 80, Y), pt(X + 300, Y)), type: 'highway', level: 0, bridge: 'auto' });
    expect(r.ok, r.text).toBe(true);
    expect(stands(w, before).joined).toBeGreaterThan(0);
  });

  it('still carries on from its own end, at its height', () => {
    const w = sharedWorld(), before = new Set(w.net.segs.keys());
    expect(run(w, elevated(pt(X, Y), pt(X + 300, Y))).ok).toBe(true);
    const n = w.net.segs.size;
    expect(run(w, elevated(pt(X + 300, Y), pt(X + 600, Y))).ok).toBe(true);
    expect(w.net.segs.size).toBeGreaterThan(n);
    const s = stands(w, before);
    expect(s.lowest).toBeGreaterThanOrEqual(1);
    // (one road: the two carriageways run on through the joint, with no ends left open there)
    const open = [...w.net.nodes.values()].filter((q) => Math.abs(q.x - (X + 300)) < 40 && Math.abs(q.y - Y) < 40 && w.net.segsAt(q.id).length === 1);
    expect(open.length).toBe(0);
  });

  it('still comes down onto a road it starts from, on purpose', () => {
    const w = sharedWorld();
    expect(run(w, { t: 'road', c: straight(pt(X - 190, Y), pt(X + 190, Y)), type: 'avenue', level: 0, bridge: 'auto' }).ok).toBe(true);
    const before = new Set(w.net.segs.keys());
    const r = run(w, elevated(pt(X, Y), pt(X, Y + 380)));
    expect(r.ok, r.text).toBe(true);
    const s = stands(w, before);
    expect(s.pieces).toBeGreaterThan(0);
    expect(s.joined).toBeGreaterThan(0);
  });
});
