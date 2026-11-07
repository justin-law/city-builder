import { describe, expect, it } from 'vitest';
import { bez, straight, type V2 } from '../src/net/geometry';
import { checkMovements } from '../src/net/movements';
import { ROAD_TYPES, roadWidth } from '../src/net/roadTypes';
import type { Plan } from '../src/world/interchange';
import { planConnection } from '../src/world/autoInterchange';
import { World } from '../src/world/world';
import { drySite, SCENARIOS } from '../scripts/lab/scenarios';

/** Highway running east–west (elevated), an avenue north–south on the ground. */
function crossing() {
  const w = new World();
  w.addRoad(straight({ x: -1500, y: 0 }, { x: 1500, y: 0 }), 'highway', 1);
  w.addRoad(straight({ x: 0, y: -1200 }, { x: 0, y: 1200 }), 'avenue', 0);
  return w;
}

/**
 * The narrowest strip of ground between the decks of any two ramps of a plan at the same height (negative: they
 * overlap). Two ramps that meet a road at the same point are joining it there: the first `junction` metres from that
 * point are the junction's, not theirs.
 */
function tightestGap(plan: Plan, junction = 25): { gap: number; at: V2 } {
  const ramps = plan.ramps.map((r) => {
    const pts: { x: number; y: number; h: number }[] = [];
    for (const pc of r.pieces) for (let i = 0; i <= 40; i++) pts.push({ ...bez(pc.c, i / 40), h: pc.l0 + ((pc.l1 - pc.l0) * i) / 40 });
    return { pts, half: roadWidth(ROAD_TYPES[r.type], r.lanes) / 2, ends: [pts[0], pts[pts.length - 1]] };
  });
  let gap = Infinity, at: V2 = { x: 0, y: 0 };
  for (let a = 0; a < ramps.length; a++) for (let b = a + 1; b < ramps.length; b++) {
    const A = ramps[a], B = ramps[b];
    const shared = A.ends.filter((e) => B.ends.some((f) => Math.hypot(e.x - f.x, e.y - f.y) < 1));
    for (const p of A.pts) {
      if (shared.some((e) => Math.hypot(p.x - e.x, p.y - e.y) < junction)) continue;
      for (const q of B.pts) {
        if (Math.abs(p.h - q.h) > 0.6) continue;
        const g = Math.hypot(p.x - q.x, p.y - q.y) - A.half - B.half;
        if (g < gap) { gap = g; at = { x: Math.round(p.x), y: Math.round(p.y) }; }
      }
    }
  }
  return { gap, at };
}

describe('cloverleaf ramps keep clear of each other', () => {
  for (const lanes of [1, 2]) for (const flip of [false, true]) for (const scale of [0.6, 1, 1.8]) {
    it(`${lanes}-lane ramps${flip ? ', flipped' : ''}, size ${scale}`, () => {
      const plan = crossing().planInterchange('cloverleaf', { x: 5, y: 5 }, flip, scale, lanes);
      if (typeof plan === 'string') throw new Error(plan);
      expect(plan.ramps.every((r) => r.lanes === lanes)).toBe(true);
      // (before: the two loops each side were tangent to the avenue at one point and the two outer ramps ran in
      // along it to one point, their decks overlapping by up to 7 m with two lanes)
      const { gap, at } = tightestGap(plan);
      expect(gap, `decks ${gap.toFixed(1)} m apart at (${at.x}, ${at.y})`).toBeGreaterThan(1.5);
    });
  }

  it('a 2-lane cloverleaf still connects every movement', () => {
    for (const flip of [false, true]) {
      const w = crossing();
      const fit = w.fitInterchange('cloverleaf', { x: 5, y: 5 }, flip, 1, 2);
      if (!('plan' in fit)) throw new Error(fit.error);
      w.buildInterchange(fit.plan);
      const mv = checkMovements(w.net.snapshot(), { x: 0, y: 0 }, 500);
      expect(mv.missing).toEqual([]);
      expect(mv.possible).toBe(12);
    }
  });

  it('leaves the partial cloverleaf as it was', () => {
    const plan = crossing().planInterchange('parclo', { x: 5, y: 5 }, false, 1, 2);
    if (typeof plan === 'string') throw new Error(plan);
    // (its one loop a side is tangent to the road, as before: nothing else meets the road there)
    const loop = plan.ramps.find((r) => r.pieces.length === 3)!;
    const end = loop.pieces[0].c;
    expect(Math.abs(end.p1.x - end.p0.x)).toBeLessThan(0.01 * Math.abs(end.p1.y - end.p0.y) + 1e-6);
  });
});

describe('other junctions with 2-lane ramps keep their ramps apart', () => {
  for (const lanes of [1, 2]) for (const scale of [0.6, 1, 1.8]) {
    it(`trumpet, ${lanes}-lane ramps, size ${scale}`, () => {
      // (before: the two ramps at the road's end ran in along the connector, on its deck and each other's, and the
      // loop and flyover at the connector's far end were tangent there)
      const w = new World();
      w.addRoad(straight({ x: -1500, y: 0 }, { x: 1500, y: 0 }), 'highway', 1);
      w.addRoad(straight({ x: 0, y: -900 }, { x: 0, y: -130 }), 'avenue', 0);
      const plan = w.planInterchange('trumpet', { x: 0, y: -100 }, false, scale, lanes);
      if (typeof plan === 'string') throw new Error(plan);
      const { gap, at } = tightestGap(plan);
      expect(gap, `decks ${gap.toFixed(1)} m apart at (${at.x}, ${at.y})`).toBeGreaterThan(1.5);
    });
  }

  for (const name of ['terminus', 'terminus-skew']) {
    it(`${name}: a highway's end comes down to the road on two 2-lane ramps that fan apart`, () => {
      const sc = SCENARIOS.find((s) => s.name === name)!, o = drySite(), w = new World();
      for (const r of sc.roads(o)) for (const id of w.addRoad(r.c, r.type, r.level)) if (r.lanes) w.net.setLanes(id, r.lanes);
      const c = planConnection(w.net, sc.picks(o), !!sc.loops, sc.scale ?? 1, 2);
      if (typeof c === 'string') throw new Error(c);
      expect(c.plan.ramps).toHaveLength(2);
      const { gap, at } = tightestGap(c.plan);
      expect(gap, `decks ${gap.toFixed(1)} m apart at (${at.x}, ${at.y})`).toBeGreaterThan(1.5);
    });
  }
});
