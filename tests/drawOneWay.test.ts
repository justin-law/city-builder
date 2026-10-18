import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { buildLaneGraph } from '../src/net/lanes';
import { World } from '../src/world/world';

describe('drawing a road one-way', () => {
  it('makes every new piece of it one-way the way it was drawn, and leaves the roads it crosses alone', () => {
    const w = new World();
    w.addRoad(straight({ x: 300, y: -300 }, { x: 300, y: 300 }), 'street', 0);
    // Drawn west to east, then a second one drawn east to west.
    w.addRoad(straight({ x: 0, y: 0 }, { x: 600, y: 0 }), 'avenue', 0, 'auto', true);
    w.addRoad(straight({ x: 600, y: 200 }, { x: 0, y: 200 }), 'stroad', 0, 'auto', true);
    const g = buildLaneGraph(w.net.snapshot());
    for (const s of w.net.segs.values()) {
      if (s.type === 'street') { expect(s.oneWay).toBeUndefined(); continue; }
      expect(s.oneWay).toBeDefined();
      const [f, b] = g.segEdges.get(s.id)!;
      const e = g.edges[f >= 0 ? f : b];
      expect([f, b].filter((x) => x >= 0)).toHaveLength(1); // (one direction only)
      const from = w.net.nodes.get(e.from)!, to = w.net.nodes.get(e.to)!;
      expect(Math.sign(to.x - from.x)).toBe(s.type === 'avenue' ? 1 : -1);
      expect(e.lanes.length).toBe(s.lanes * 2); // (all its lanes go the one way)
    }
  });
});
