import { describe, expect, it } from 'vitest';
import { bez, quadToCubic, straight, type V2 } from '../src/net/geometry';
import { planConnection } from '../src/world/autoInterchange';
import { World } from '../src/world/world';

const R = (deg: number) => (deg * Math.PI) / 180;
/** A point `d` metres along a line through the origin at `deg` degrees, `side` metres to its right. */
const pt = (deg: number, d: number, side = 0): V2 => ({ x: Math.cos(R(deg)) * d + Math.sin(R(deg)) * side, y: Math.sin(R(deg)) * d - Math.cos(R(deg)) * side });
const line = (deg: number, from: number, to: number) => straight(pt(deg, from), pt(deg, to));
const plan = (w: World, picks: V2[], loops = false) => {
  const c = planConnection(w.net, picks, loops);
  if (typeof c === 'string') throw new Error(c);
  return c;
};

/** The Connect tool on roads meeting at awkward angles (scripts/angle-sweep.mts runs the whole range). */
describe('Connect at any angle', () => {
  it('joins a highway branching off another at 15 degrees both ways, not just the easy side', () => {
    for (const th of [15, 165]) {
      const w = new World(), e = 260 / Math.sin(R(th));
      w.addRoad(line(0, -2400, 2400), 'highway', 1);
      w.addRoad(straight(pt(th + 180, e + 1100), pt(th + 180, e)), 'highway', 1);
      const c = plan(w, [pt(0, e * Math.cos(R(th + 180))), pt(th + 180, e + 500)]);
      expect(c.skipped, `${th}°`).toEqual([]);
      expect(c.plan.ramps.length).toBe(2);
    }
  });

  it('lays an avenue\'s ramps where it has drawn clear of the highway, when it is picked by a shallow crossing', () => {
    const w = new World();
    w.addRoad(line(0, -2800, 2800), 'highway', 1);
    w.addRoad(line(20, -2100, 2100), 'avenue', 0);
    const c = plan(w, [pt(20, 150), pt(0, -150)]);
    expect(c.skipped).toEqual([]);
    expect(c.plan.ramps.length).toBe(4);
  });

  it('builds a whole stack between two curving highways picked well short of where they cross', () => {
    const a = quadToCubic(pt(0, -1800, 350), pt(0, 0, -350), pt(0, 1800, 350)), b = quadToCubic(pt(90, -1240, -300), pt(90, 260, 300), pt(90, 1760, -300));
    const w = new World();
    w.addRoad(a, 'highway', 1);
    w.addRoad(b, 'highway', 0);
    const c = plan(w, [bez(a, 0.5 - 600 / 3600), bez(b, 0.5 - 860 / 3000)]);
    expect(c.skipped).toEqual([]);
    expect(c.plan.ramps.length).toBe(8);
  });

  it('carries an avenue that stops short of a highway at 30 degrees across it, instead of taking it for one running alongside', () => {
    const w = new World(), e = 220 / Math.sin(R(30));
    w.addRoad(line(0, -2200, 2200), 'highway', 0);
    w.addRoad(straight(pt(210, e + 900), pt(210, e)), 'avenue', 0);
    const c = plan(w, [pt(0, e * Math.cos(R(210))), pt(210, e + 400)]);
    expect(c.skipped).toEqual([]);
    expect(c.plan.ramps.some((r) => r.type === 'avenue')).toBe(true); // (the road carried over the highway)
    expect(c.plan.ramps.filter((r) => r.type === 'ramp').length).toBe(4);
  });
});
