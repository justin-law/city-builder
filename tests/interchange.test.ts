import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { buildLaneGraph, type LaneGraph } from '../src/net/lanes';
import { World } from '../src/world/world';
import type { InterchangeKind } from '../src/world/interchange';

/** Highway running east–west (elevated), an avenue north–south on the ground. */
function crossing(opts: { roadEnds?: boolean; secondHighway?: boolean } = {}) {
  const w = new World();
  w.addRoad(straight({ x: -1000, y: 0 }, { x: 1000, y: 0 }), 'highway', 1);
  if (opts.secondHighway) w.addRoad(straight({ x: 0, y: -1000 }, { x: 0, y: 1000 }), 'highway', 0);
  else if (opts.roadEnds) w.addRoad(straight({ x: 0, y: -800 }, { x: 0, y: -130 }), 'avenue', 0);
  else w.addRoad(straight({ x: 0, y: -800 }, { x: 0, y: 800 }), 'avenue', 0);
  return w;
}

/** Edges reachable from edge e. */
function reach(g: LaneGraph, e: number): Set<number> {
  const seen = new Set([e]), stack = [e];
  while (stack.length) for (const o of g.edges[stack.pop()!].out) if (!seen.has(o)) { seen.add(o); stack.push(o); }
  return seen;
}

/** Edge whose far end is near (x, y), travelling in direction (dx, dy). */
function edgeAt(g: LaneGraph, x: number, y: number, dx: number, dy: number) {
  let best = -1, bd = Infinity;
  for (const e of g.edges) {
    const p = g.pieces[e.lanes[0]], n = p.x.length - 1;
    const d = Math.hypot(p.x[n] - x, p.y[n] - y) + Math.hypot(p.x[0] - x, p.y[0] - y);
    const tx = p.x[n] - p.x[0], ty = p.y[n] - p.y[0];
    if ((tx * dx + ty * dy) / Math.hypot(tx, ty) < 0.8) continue;
    if (d < bd) { bd = d; best = e.id; }
  }
  return best;
}

describe('interchanges', () => {
  for (const kind of ['diamond', 'parclo', 'cloverleaf'] as InterchangeKind[]) {
    for (const flip of [false, true]) {
      it(`${kind}${flip ? ' (flipped)' : ''} connects every movement`, () => {
        const w = crossing();
        const plan = w.planInterchange(kind, { x: 5, y: 5 }, flip);
        if (typeof plan === 'string') throw new Error(plan);
        w.buildInterchange(plan);
        const g = buildLaneGraph(w.net.snapshot());
        // From far along each road, every far exit is reachable.
        const ins = [edgeAt(g, 0, -790, 0, 1), edgeAt(g, 0, 790, 0, -1), edgeAt(g, -990, 0, 1, 0), edgeAt(g, 990, 0, -1, 0)];
        const outs = [edgeAt(g, 0, -790, 0, -1), edgeAt(g, 0, 790, 0, 1), edgeAt(g, -990, 0, -1, 0), edgeAt(g, 990, 0, 1, 0)];
        expect(ins.every((e) => e >= 0) && outs.every((e) => e >= 0)).toBe(true);
        for (const i of ins) { const r = reach(g, i); for (const o of outs) expect(r.has(o), `${i}→${o}`).toBe(true); }
        // No accidental at-grade junction with the highway.
        for (const n of w.net.nodes.values()) {
          const types = w.net.segsAt(n.id).map((s) => s.type);
          if (types.includes('highway')) expect(types.filter((t) => t !== 'highway' && t !== 'ramp')).toHaveLength(0);
        }
      });
    }
  }

  it('trumpet connects a road that ends at the highway', () => {
    const w = crossing({ roadEnds: true });
    const plan = w.planInterchange('trumpet', { x: 0, y: -100 }, false);
    if (typeof plan === 'string') throw new Error(plan);
    w.buildInterchange(plan);
    const g = buildLaneGraph(w.net.snapshot());
    const ins = [edgeAt(g, 0, -790, 0, 1), edgeAt(g, -990, 0, 1, 0), edgeAt(g, 990, 0, -1, 0)];
    const outs = [edgeAt(g, 0, -790, 0, -1), edgeAt(g, -990, 0, -1, 0), edgeAt(g, 990, 0, 1, 0)];
    ins.forEach((i, a) => { const r = reach(g, i); outs.forEach((o, b) => { if (a !== b) expect(r.has(o), `${a}→${b}`).toBe(true); }); });
  });

  it('stack connects two highways without junctions between flyovers', () => {
    const w = crossing({ secondHighway: true });
    const plan = w.planInterchange('stack', { x: 5, y: 5 }, false);
    if (typeof plan === 'string') throw new Error(plan);
    w.buildInterchange(plan);
    const g = buildLaneGraph(w.net.snapshot());
    const ins = [edgeAt(g, 0, -990, 0, 1), edgeAt(g, 0, 990, 0, -1), edgeAt(g, -990, 0, 1, 0), edgeAt(g, 990, 0, -1, 0)];
    const outs = [edgeAt(g, 0, -990, 0, -1), edgeAt(g, 0, 990, 0, 1), edgeAt(g, -990, 0, -1, 0), edgeAt(g, 990, 0, 1, 0)];
    const missing: string[] = [];
    ins.forEach((i, a) => { const r = reach(g, i); outs.forEach((o, b) => { if (a !== b && !r.has(o)) missing.push(`${a}→${b}`); }); });
    expect(missing).toEqual([]);
    for (const n of w.net.nodes.values()) expect(w.net.segsAt(n.id).length).toBeLessThanOrEqual(3);
  });

  it('refuses a crossing at the same height', () => {
    const w = new World();
    w.addRoad(straight({ x: -500, y: 0 }, { x: 500, y: 0 }), 'highway', 0);
    w.addRoad(straight({ x: 0, y: -500 }, { x: 0, y: 500 }), 'avenue', 0);
    expect(typeof w.planInterchange('diamond', { x: 0, y: 0 }, false)).toBe('string');
  });
});

describe('movement check', () => {
  it('scores full interchanges and spots missing movements', async () => {
    const { checkMovements } = await import('../src/net/movements');
    const w = crossing();
    const plan = w.planInterchange('cloverleaf', { x: 5, y: 5 }, false);
    if (typeof plan === 'string') throw new Error(plan);
    w.buildInterchange(plan);
    const full = checkMovements(w.net.snapshot(), { x: 0, y: 0 }, 500);
    expect(full.total).toBe(12); // 4 legs, 3 ways out of each
    expect(full.possible).toBe(12);
    // Remove every ramp on one side of the highway: movements to and from it go missing and get named.
    for (const s of [...w.net.segs.values()]) if (s.type === 'ramp' && w.net.pointAt(s, 0.5).y > 15) w.net.removeSeg(s.id);
    const broken = checkMovements(w.net.snapshot(), { x: 0, y: 0 }, 500);
    expect(broken.possible).toBeLessThan(12);
    expect(broken.missing[0]).toMatch(/(Highway|Avenue) (north|south|east|west)bound → /);
  });

  it('builds bigger interchanges with the size factor', () => {
    const a = crossing().planInterchange('diamond', { x: 5, y: 5 }, false, 1);
    const b = crossing().planInterchange('diamond', { x: 5, y: 5 }, false, 1.5);
    if (typeof a === 'string' || typeof b === 'string') throw new Error('plan failed');
    expect(b.cost).toBeGreaterThan(a.cost * 1.2);
  });
});
