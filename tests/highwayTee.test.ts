import { describe, expect, it } from 'vitest';
import { straight, type V2 } from '../src/net/geometry';
import { checkMovements } from '../src/net/movements';
import type { Command } from '../src/online/commands';
import { findJunctions, junctionNear } from '../src/online/junctions';
import { applyShared } from '../src/online/shared';
import { World } from '../src/world/world';

/** A through highway east–west (elevated, in 400 m pieces), and a second highway from the south ending at it. */
const P = (x: number, y: number): V2 => ({ x, y });
const run = (w: World, cmd: Command, who = 'ann') => { const r = applyShared(w, cmd, who, 1000); if (r.ok) w.commit(); return r; };
const hwy = (pts: V2[], level = 1, ramps: 'ramps' | 'bridge' = 'ramps'): Command => ({ t: 'road', c: straight(pts[0], pts[1]), then: pts.slice(2).map((p, k) => straight(pts[k + 1], p)), type: 'highway', level, bridge: 'auto', ramps });
function through(): World {
  const w = new World();
  expect(run(w, hwy([P(-1200, 0), P(-800, 0), P(-400, 0), P(0, 0), P(400, 0), P(800, 0), P(1200, 0)])).ok).toBe(true);
  return w;
}
const ramps = (w: World) => [...w.net.segs.values()].filter((s) => s.type === 'ramp');
/** The ending highway's nodes nearest the through one (its carriageways run at x = ±10). */
const stemEnd = (w: World) => Math.max(...[...w.net.segs.values()].filter((s) => s.type === 'highway').flatMap((s) => [w.net.nodes.get(s.a)!, w.net.nodes.get(s.b)!]).filter((n) => Math.abs(Math.abs(n.x) - 10) < 1 && n.y < -20).map((n) => n.y));
/** Every way through the T can be driven (into the stem and out of it, both ways along the through highway). */
const allTurns = (w: World) => { const m = checkMovements(w.net.snapshot(), P(0, 0), 700); expect(m.total).toBeGreaterThanOrEqual(6); return m.missing; };

describe('a highway ending at another (a T) in the shared world', () => {
  it('drawn onto the other highway, it gets a T: the end comes back off it, and every turn is on a ramp', () => {
    const w = through();
    const r = run(w, hwy([P(0, -1100), P(0, -700), P(0, -400), P(0, -10)]));
    expect(r.ok, r.text).toBe(true);
    expect(r.text).toMatch(/Ramps at a T with a highway \(4\)/);
    expect(ramps(w).length).toBeGreaterThan(4);
    // (no flat join left on the through highway: its carriageways meet nothing but ramps)
    expect([...w.net.nodes.values()].some((n) => n.y > -20 && n.y < 20 && w.net.segsAt(n.id).filter((s) => s.type === 'highway').length > 2)).toBe(false);
    expect(stemEnd(w)).toBeLessThan(-200);
    expect(allTurns(w)).toEqual([]);
    // One undo takes the highway and its ramps away, and the through highway is as it was.
    expect(r.ok && r.undo!()).toBe(null);
    w.commit();
    expect(ramps(w).length).toBe(0);
    expect(findJunctions(w.net)).toEqual([]);
  });

  it('ended between the carriageways, or drawn on the ground, it is a T just the same', () => {
    for (const [end, lv] of [[0, 1], [-10, 0]]) {
      const w = through();
      const r = run(w, hwy([P(0, -1100), P(0, -700), P(0, -400), P(0, end)], lv));
      expect(r.text).toMatch(/Ramps at a T with a highway \(4\)/);
      expect(allTurns(w)).toEqual([]);
    }
  });

  it('does not climb over the highway it ends at', () => {
    const w = through();
    run(w, hwy([P(0, -1100), P(0, -700), P(0, -400), P(0, -10)], 1, 'bridge'));
    expect([...w.net.nodes.values()].filter((n) => Math.abs(n.x) === 10).every((n) => n.level === 1)).toBe(true);
  });

  it('has a pin, before and after: Flyovers or Trumpet, from the junction command (an older client\'s Loops is a trumpet)', () => {
    const w = through();
    // (stopped short with Bridge only: no ramps yet, but a T all the same)
    run(w, hwy([P(0, -1100), P(0, -700), P(0, -300)], 1, 'bridge'));
    const j = findJunctions(w.net).find((x) => x.kind === 'tee');
    expect(j).toBeTruthy();
    expect(junctionNear(w.net, j!.at)?.kind).toBe('tee');
    const r = run(w, { t: 'junction', p: j!.at, style: 'loops' });
    expect(r.ok, r.text).toBe(true);
    expect(r.text).toMatch(/Trumpet built: 4 ramps/);
    expect(allTurns(w)).toEqual([]);
    // Still a pin there, now with ramps; flyovers in place of the loops.
    const again = junctionNear(w.net, j!.at);
    expect(again?.kind).toBe('tee');
    const r2 = run(w, { t: 'junction', p: again!.at, style: 'flyovers' });
    expect(r2.ok, r2.text).toBe(true);
    expect(allTurns(w)).toEqual([]);
  });

  it('a highway crossing another, or two pieces of one highway end to end, is no T', () => {
    const w = through();
    run(w, hwy([P(0, -800), P(0, -400), P(0, 0), P(0, 400), P(0, 800)], 0, 'bridge'));
    expect(findJunctions(w.net).map((j) => j.kind)).toEqual(['highway']);
    const w2 = new World();
    run(w2, hwy([P(-800, 0), P(-400, 0), P(0, 0)], 1, 'bridge'));
    run(w2, hwy([P(0, 0), P(400, 0), P(800, 0)], 1, 'bridge'));
    expect(findJunctions(w2.net)).toEqual([]);
  });
});
