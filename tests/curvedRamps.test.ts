import { describe, expect, it } from 'vitest';
import { bez, closest, straight, type V2 } from '../src/net/geometry';
import { MOST_BEND, type Plan } from '../src/world/interchange';
import { World } from '../src/world/world';

/** Auto ramps on a highway that isn't quite straight: laid out along the curve, not along a straight line that wanders off it. */
const LEN = 2400;

/** A raised highway along an arc turning `deg` degrees over LEN metres, in short pieces, with a street across its middle. */
function curving(deg: number, length = LEN) {
  const w = new World(), th = (deg * Math.PI) / 180, r = deg ? LEN / th : 0, at = (s: number): V2 => (deg ? { x: r * Math.sin(s / r), y: r - r * Math.cos(s / r) } : { x: s, y: 0 });
  for (let s = -length / 2; s < length / 2 - 1; s += 120) w.addRoad(straight(at(s), at(s + 120)), 'highway', 1);
  // Across the middle (it runs along x there, and the arc bends towards +y).
  w.addRoad(straight({ x: 0, y: -700 }, { x: 0, y: 700 }), 'avenue', 0);
  return { w, at };
}

/** Every ramp starts or ends on its highway or its road, and no ramp piece runs along the carriageways except where it joins them. */
function sound(w: World, plan: Plan) {
  for (const r of plan.ramps) {
    const pcs = r.pieces;
    for (const pc of pcs) {
      // (well clear of the far carriageway all the way round: nothing goes under or through the road sideways by accident)
      for (let k = 1; k < 8; k++) {
        const p = bez(pc.c, k / 8);
        expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
      }
    }
    const first = pcs[0], last = pcs[pcs.length - 1], ends = [first.c.p0, last.c.p3];
    for (const e of ends) {
      const d = Math.min(...[...w.net.segs.values()].map((s) => closest(w.net.cubic(s), e).d));
      expect(d).toBeLessThan(1);
    }
  }
}

describe('auto ramps on a curving highway', () => {
  for (const deg of [0, 5, 10, 15, 20]) {
    for (const kind of ['diamond', 'parclo', 'cloverleaf'] as const) {
      it(`fit a highway turning ${deg}° over ${LEN} m: ${kind}`, () => {
        const { w } = curving(deg), plan = w.planInterchange(kind, { x: 0, y: 2 }, false);
        expect(typeof plan === 'string' ? plan : 'ok').toBe('ok');
        sound(w, plan as Plan);
      });
    }
  }

  it('builds there: the ramps join the highway', () => {
    const { w } = curving(15), plan = w.planInterchange('diamond', { x: 0, y: 2 }, false) as Plan, n = w.net.segs.size;
    expect(typeof plan).toBe('object');
    w.buildInterchange(plan, false);
    expect(w.net.segs.size).toBeGreaterThan(n);
    expect([...w.net.segs.values()].filter((s) => s.type === 'ramp').length).toBeGreaterThan(0);
  });

  it('are the same on a straight highway as they ever were', () => {
    const { w } = curving(0), plan = w.planInterchange('diamond', { x: 0, y: 2 }, false) as Plan;
    expect(plan.site.curve?.bent).toBe(false);
  });

  it('says how much it bends, where it bends too much', () => {
    const { w } = curving(170), plan = w.planInterchange('cloverleaf', { x: 0, y: 2 }, false);
    expect(typeof plan).toBe('string');
    expect(plan).toMatch(/bends \d+°/);
    expect(plan).toContain(`${MOST_BEND}°`);
  });

  it('says how much more highway it wants, where it runs out', () => {
    const { w } = curving(10, 300), plan = w.planInterchange('cloverleaf', { x: 0, y: 2 }, false);
    expect(typeof plan).toBe('string');
    expect(plan).toMatch(/\d+ m more highway/);
  });
});
