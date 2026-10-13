import { describe, expect, it } from 'vitest';
import { quadToCubic, straight, type V2 } from '../src/net/geometry';
import { checkMovements } from '../src/net/movements';
import { planConnection } from '../src/world/autoInterchange';
import { World } from '../src/world/world';

const P = (x: number, y: number): V2 => ({ x, y });

/** Plan and build a connection; returns what the movement check makes of it. */
function connect(w: World, picks: V2[], loops = false, centre = P(0, 0), radius = 600) {
  const c = planConnection(w.net, picks, loops);
  if (typeof c === 'string') throw new Error(c);
  w.buildInterchange(c.plan, false);
  // No ramp may have picked up a junction with something it was meant to pass over.
  for (const n of w.net.nodes.values()) {
    const types = w.net.segsAt(n.id).map((s) => s.type);
    if (types.includes('highway')) expect(types.filter((t) => t !== 'highway' && t !== 'ramp')).toHaveLength(0);
  }
  return { ...c, moves: checkMovements(w.net.snapshot(), centre, radius) };
}

describe('connections worked out from picked roads', () => {
  it('highway over a road, square on: a diamond', () => {
    const w = new World();
    w.addRoad(straight(P(-1000, 0), P(1000, 0)), 'highway', 1);
    w.addRoad(straight(P(0, -800), P(0, 800)), 'avenue', 0);
    const r = connect(w, [P(-300, -11), P(0, 300)]);
    expect(r.skipped).toEqual([]);
    expect(r.plan.ramps).toHaveLength(4);
    expect(r.moves.missing).toEqual([]);
  });

  it('a road crossing at a slant, and a highway on a bend', () => {
    const w = new World();
    w.addRoad(quadToCubic(P(-1000, -150), P(0, 150), P(1000, -150)), 'highway', 1);
    w.addRoad(straight(P(-500, -700), P(450, 700)), 'stroad', 0);
    const r = connect(w, [P(-400, -40), P(-230, -300)]);
    expect(r.skipped).toEqual([]);
    expect(r.moves.missing).toEqual([]);
  });

  for (const loops of [false, true]) {
    it(`two highways crossing at 60°, left turns by ${loops ? 'loop' : 'flyover'}`, () => {
      const w = new World();
      w.addRoad(straight(P(-1100, 0), P(1100, 0)), 'highway', 1);
      w.addRoad(straight(P(-550, -950), P(550, 950)), 'highway', 0);
      const r = connect(w, [P(-400, -11), P(-300, -520)], loops);
      expect(r.skipped).toEqual([]);
      expect(r.plan.ramps).toHaveLength(8);
      expect(r.moves.total).toBe(12);
      expect(r.moves.missing).toEqual([]);
    });
  }

  it('a highway ending at another: a T, with both left turns flown over', () => {
    const w = new World();
    w.addRoad(straight(P(-1100, 2000), P(1100, 2000)), 'highway', 1);
    w.addRoad(straight(P(0, 1000), P(0, 1740)), 'highway', 1);
    const r = connect(w, [P(-400, 1989), P(11, 1400)], false, P(0, 2000));
    expect(r.skipped).toEqual([]);
    expect(r.plan.ramps).toHaveLength(4);
    expect(r.moves.total).toBe(6);
    expect(r.moves.missing).toEqual([]);
  });

  it('a road that stops short is carried across the highway first', () => {
    const w = new World();
    w.addRoad(straight(P(-1000, 0), P(1000, 0)), 'highway', 0);
    w.addRoad(straight(P(0, -900), P(0, -260)), 'avenue', 0);
    const r = connect(w, [P(300, 11), P(0, -500)]);
    expect(r.skipped).toEqual([]);
    expect(r.plan.ramps.filter((x) => x.type === 'avenue')).toHaveLength(1);
    expect(r.moves.total).toBe(6);
    expect(r.moves.missing).toEqual([]);
  });

  it('three picks: a highway, a road across it and a second highway', () => {
    const w = new World();
    w.addRoad(straight(P(-1400, 0), P(1400, 0)), 'highway', 1);
    w.addRoad(straight(P(700, -900), P(700, 900)), 'avenue', 0);
    w.addRoad(straight(P(-500, -1000), P(-500, 1000)), 'highway', 2);
    const c = planConnection(w.net, [P(0, -11), P(700, 400), P(-489, 600)]);
    if (typeof c === 'string') throw new Error(c);
    expect(c.skipped).toEqual([]);
    expect(c.plan.ramps).toHaveLength(12);
  });

  it('says why when nothing can be built', () => {
    const w = new World();
    w.addRoad(straight(P(-800, 0), P(800, 0)), 'highway', 0);
    w.addRoad(straight(P(0, -800), P(0, 800)), 'avenue', 0); // (same height: a level crossing)
    w.addRoad(straight(P(-800, 300), P(800, 300)), 'street', 0);
    expect(planConnection(w.net, [P(-300, -11)])).toMatch(/other road/);
    expect(planConnection(w.net, [P(0, 500), P(300, 300)])).toMatch(/highway/);
    expect(planConnection(w.net, [P(-300, -11), P(0, 500)])).toMatch(/over or under/);
  });
});
