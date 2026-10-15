import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { buildLaneGraph } from '../src/net/lanes';
import { highwayUturns } from '../src/net/uturns';
import { World } from '../src/world/world';

/** Edges reachable from edge e in the lane graph. */
function reach(g: ReturnType<typeof buildLaneGraph>, e: number): Set<number> {
  const seen = new Set([e]), todo = [e];
  while (todo.length) for (const n of g.edges[todo.pop()!].out) if (!seen.has(n)) { seen.add(n); todo.push(n); }
  return seen;
}

describe('U-turns at highway ends', () => {
  it('turns traffic round at both open ends of a highway, without adding any road', () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 1200, y: 0 }), 'highway', 1);
    const segs = w.net.segs.size;
    expect(highwayUturns(w.net.snapshot())).toHaveLength(2);
    expect([...w.net.segs.values()].every((s) => s.type === 'highway')).toBe(true);
    expect(w.net.segs.size).toBe(segs);
    // From any highway lane you can get to every other one: round the loop at either end.
    const g = buildLaneGraph(w.net.snapshot());
    for (const e of g.edges) { const r = reach(g, e.id); for (const o of g.edges) expect(r.has(o.id)).toBe(true); }
    // Every lane at the end has a way round, slow but not stopped.
    const heading = (p: (typeof g.pieces)[number], k: number) => Math.atan2(p.y[k + 1] - p.y[k], p.x[k + 1] - p.x[k]);
    const turns = g.pieces.filter((p) => p.kind === 1 && Math.cos(heading(p, 0) - heading(p, p.x.length - 2)) < -0.5);
    expect(turns.length).toBe(2 * 3);
    for (const t of turns) expect(t.speed).toBeGreaterThan(3);
  });

  it('has no U-turn where the highway is carried on, or joins something', () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 1200, y: 0 }), 'highway', 1);
    w.addRoad(straight({ x: 1200, y: 0 }, { x: 2400, y: 0 }), 'highway', 1);
    const us = highwayUturns(w.net.snapshot());
    expect(us).toHaveLength(2);
    expect(us.every((u) => u.a.x < 50 || u.a.x > 2350)).toBe(true);
  });
});
