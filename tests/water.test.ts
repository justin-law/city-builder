import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { indexNet, sampleShape, segShape } from '../src/net/shape';
import { bridgeCost, roadCost } from '../src/world/economy';
import { isWater, waterDepth, waterSpans } from '../src/world/water';
import { World } from '../src/world/world';

describe('water and bridges', () => {
  it('has a sea in the east, a river and lakes, and dry land in town', () => {
    expect(isWater(1450, 0)).toBe(true); // ocean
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
});
