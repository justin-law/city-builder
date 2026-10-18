import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { RoadNetwork } from '../src/net/network';
import { STATION_CLEAR, stationSite } from '../src/world/trams';
import { World } from '../src/world/world';

/** How far p is from the edge of the nearest road (0 on the carriageway). */
const clearance = (net: RoadNetwork, p: { x: number; y: number }) => net.nearestSeg(p, 100)?.d ?? Infinity;

describe('subway stations stay off the road', () => {
  it('moves a station clicked on an avenue onto the land beside it, on the side clicked', () => {
    const net = new RoadNetwork();
    net.addRoad(straight({ x: 0, y: 0 }, { x: 600, y: 0 }), 'avenue', 0);
    const above = stationSite(net, { x: 300, y: 2 })!, below = stationSite(net, { x: 300, y: -2 })!;
    expect(clearance(net, above)).toBeGreaterThanOrEqual(STATION_CLEAR - 1);
    expect(above.y).toBeGreaterThan(0);
    expect(below.y).toBeLessThan(0);
    expect(Math.abs(above.x - 300)).toBeLessThanOrEqual(1);
    // (somewhere already clear stays where it was put)
    expect(stationSite(net, { x: 300, y: 60 })).toEqual({ x: 300, y: 60 });
  });

  it('finds clear ground between two close roads, or gives up when there is none', () => {
    const net = new RoadNetwork();
    net.addRoad(straight({ x: 0, y: 0 }, { x: 600, y: 0 }), 'street', 0);
    net.addRoad(straight({ x: 0, y: 14 }, { x: 600, y: 14 }), 'street', 0);
    const q = stationSite(net, { x: 300, y: 1 });
    if (q) expect(clearance(net, q)).toBeGreaterThanOrEqual(STATION_CLEAR - 1);
  });

  it('keeps stations added to a line off the road, offline and through editStop', () => {
    const w = new World();
    w.net.addRoad(straight({ x: -500, y: 400 }, { x: 1500, y: 400 }), 'avenue', 0);
    const r = w.addRoute([{ x: 0, y: 0 }, { x: 900, y: 0 }], 2, false, true);
    expect(w.editStop(r, { x: 450, y: 401 }, true)).toBeNull();
    const added = r.stops.find((s) => Math.abs(s.x - 450) < 2)!;
    expect(clearance(w.net, added)).toBeGreaterThanOrEqual(STATION_CLEAR - 1);
  });

  it('keeps stations opened online off the road too', async () => {
    const { applyCommand } = await import('../src/online/commands');
    const { buildRegion } = await import('../src/world/region');
    const w = new World();
    buildRegion(w);
    w.unlocks = {};
    const p = w.plots!.as('ann');
    w.plots!.claim(p.at({ x: -3750, y: 250 }));
    w.plots!.cash = 1e9;
    // (each station clicked right on a road, if there is one there)
    const onRoad = (q: { x: number; y: number }) => w.net.nearestSeg(q, 60)?.pt ?? q;
    const r = applyCommand(w, { t: 'route', stops: [onRoad({ x: -3750, y: 300 }), onRoad({ x: -3300, y: 0 })], metro: true });
    expect(r.ok).toBe(true);
    for (const s of w.routes.at(-1)!.stops) expect(clearance(w.net, s)).toBeGreaterThanOrEqual(STATION_CLEAR - 1);
  });
});
