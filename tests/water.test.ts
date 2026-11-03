import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { indexNet, sampleShape, segShape } from '../src/net/shape';
import { bridgeCost, roadCost, tunnelCost } from '../src/world/economy';
import { isWater, waterDepth, waterSpans } from '../src/world/water';
import { World } from '../src/world/world';

describe('water and bridges', () => {
  it('has a sea in the east, a river and lakes, and dry land in town', () => {
    expect(isWater(4900, 0)).toBe(true); // ocean
    expect(isWater(-1080, -960)).toBe(true); // west lake
    expect(isWater(0, 0)).toBe(false); // town centre
    expect(waterSpans(straight({ x: 0, y: 0 }, { x: 800, y: 0 })).length).toBe(1); // the river crosses the stroad
  });

  it('turns the stretch of road over water into a bridge with approaches', () => {
    const w = new World();
    w.addRoad(straight({ x: -1350, y: -960 }, { x: -800, y: -960 }), 'street', 0, 'truss');
    const bridges = [...w.net.segs.values()].filter((s) => s.bridge);
    expect(bridges.length).toBe(1);
    expect(bridges[0].bridge).toBe('truss');
    expect(w.net.segs.size).toBeGreaterThanOrEqual(2); // dry road on at least one side
    // The deck climbs over the water and comes back down at the ends.
    const idx = indexNet(w.net.snapshot());
    const pts = sampleShape(segShape(idx, bridges[0]), 4);
    const top = Math.max(...pts.map((p) => p.h));
    expect(top).toBeGreaterThan(6);
    expect(pts[0].h).toBeLessThan(1);
    expect(pts[pts.length - 1].h).toBeLessThan(1);
    for (const p of pts) if (waterDepth(p.x, p.y) > 5) expect(p.h).toBeGreaterThan(5);
  });

  it('charges more for grander bridges', () => {
    const c = straight({ x: -1350, y: -960 }, { x: -800, y: -960 });
    const beam = bridgeCost(c, 'avenue', undefined, 'beam'), susp = bridgeCost(c, 'avenue', undefined, 'suspension');
    expect(beam).toBeGreaterThan(0);
    expect(susp).toBeGreaterThan(beam * 3);
    expect(bridgeCost(straight({ x: -500, y: 300 }, { x: -300, y: 300 }), 'avenue')).toBe(0);
    expect(roadCost(c, 'avenue', 0)).toBeGreaterThan(0);
  });

  it('builds tunnels under rivers and roads without junctions, bridges or buyouts', () => {
    const w = new World();
    w.addRoad(straight({ x: -100, y: -300 }, { x: -100, y: 300 }), 'avenue', 0); // a road the tunnel passes under
    const nodesBefore = w.net.nodes.size;
    const c = straight({ x: -400, y: 0 }, { x: 650, y: 0 }); // also under the river at x ~ 400
    w.addRoad(c, 'avenue', -1);
    const t = [...w.net.segs.values()].filter((s) => s.tunnel);
    expect(t.length).toBe(1);
    expect([...w.net.segs.values()].some((s) => s.bridge)).toBe(false);
    expect(w.net.nodes.size).toBe(nodesBefore + 2); // just its two ends: no junction with the avenue
    const pts = sampleShape(segShape(indexNet(w.net.snapshot()), t[0]), 5);
    expect(Math.min(...pts.map((p) => p.h))).toBeLessThan(-8);
    expect(pts[0].h).toBeLessThan(-8); // (open ends stay down: nothing has come to meet them)
    expect(pts[pts.length - 1].h).toBeLessThan(-8);
    expect(tunnelCost(c, 'avenue')).toBeGreaterThan(roadCost(c, 'avenue', 0));
  });

  it('keeps a tunnel underground where it carries on as more tunnel, and brings it up where a road in daylight meets it', () => {
    const w = new World();
    const A = { x: -900, y: 900 }, B = { x: -500, y: 900 }, C = { x: -100, y: 1000 }, D = { x: 200, y: 1000 };
    w.addRoad(straight(A, B), 'avenue', -1);
    w.addRoad(straight(B, C), 'avenue', -1); // drawn on from the first tunnel's end
    const depth = (p: { x: number; y: number }) => {
      const idx = indexNet(w.net.snapshot());
      let best = { d: Infinity, h: 0 };
      for (const s of w.net.segs.values()) for (const q of sampleShape(segShape(idx, s), 4)) { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < best.d) best = { d, h: q.h }; }
      return best.h;
    };
    expect(depth(A)).toBeLessThan(-8); // an open end stays down, until a road on the surface comes to it
    expect(depth(B)).toBeLessThan(-8); // and still down there where the two tunnels meet (it used to come up for air)
    expect(depth(C)).toBeLessThan(-8); // and at the far end, where drawing stopped
    w.addRoad(straight(C, D), 'avenue', 0); // a road on the surface from its end: a portal there
    expect(depth(C)).toBeGreaterThan(-0.5);
    expect(depth(A)).toBeLessThan(-8);
    const at = w.net.nearestNode(B, 1)!, s = w.net.segsAt(at.id)[0];
    expect(w.net.levelAt(s, s.a === at.id ? 0 : 1)).toBeLessThan(-1); // the network agrees with the drawing
  });
});
