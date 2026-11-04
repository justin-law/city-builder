import { describe, expect, it } from 'vitest';
import { BULB_R } from '../src/config';
import { closest, straight } from '../src/net/geometry';
import { stopPlace } from '../src/render/transitMesh';
import { World, type BusRoute } from '../src/world/world';

describe('editing a bus route', () => {
  const town = () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 800, y: 0 }), 'avenue', 0);
    const r = w.addRoute([{ x: 100, y: 0 }, { x: 700, y: 0 }], 2);
    return { w, r };
  };

  it('adds a stop between the two it lies between, and removes one', () => {
    const { w, r } = town();
    expect(w.editStop(r, { x: 400, y: 5 }, true)).toBeNull();
    expect(w.editStop(r, { x: 250, y: -4 }, true)).toBeNull();
    expect(r.stops.map((s) => Math.round(s.x))).toEqual([100, 250, 400, 700]);
    expect(w.editStop(r, { x: 405, y: 0 }, true)).toMatch(/already/);
    expect(w.editStop(r, { x: 400, y: 300 }, true)).toMatch(/streets/);
    expect(w.editStop(r, { x: 255, y: 3 }, false)).toBeNull();
    expect(r.stops).toHaveLength(3);
    expect(w.editStop(r, { x: 400, y: 0 }, false)).toBeNull();
    expect(w.editStop(r, { x: 100, y: 0 }, false)).toMatch(/two stops/);
  });

  it('puts each shelter on the kerb, on the side the bus pulls up to', () => {
    const { w, r } = town();
    const out = stopPlace(w.net, r, 0), back = stopPlace(w.net, r, 1);
    const half = w.net.halfWidth([...w.net.segs.values()][0]);
    expect(out.y).toBeLessThan(-half); // heading east: the kerb on the right is to the south
    expect(back.y).toBeGreaterThan(half); // heading back west: the other side
  });

  /** How far the shelter's middle stands from the edge of the nearest road. */
  const clearance = (w: World, at: { x: number; y: number }) => Math.min(...[...w.net.segs.values()].map((s) => closest(w.net.cubic(s), at).d - w.net.halfWidth(s)));
  const route = (w: World, stop: { x: number; y: number }, next: { x: number; y: number }) => ({ stops: [stop, next] }) as unknown as BusRoute;

  it('keeps a stop at a crossing off the cross street', () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 800, y: 0 }), 'street', 0);
    w.addRoad(straight({ x: 400, y: -400 }, { x: 400, y: 400 }), 'avenue', 0);
    for (const d of [0, 3, 6, 9]) {
      const at = stopPlace(w.net, route(w, { x: 400 - d, y: 0 }, { x: 700, y: 0 }), 0);
      expect(clearance(w, at)).toBeGreaterThanOrEqual(2);
      expect(Math.hypot(at.x - 400 + d, at.y)).toBeLessThan(30); // and still by the stop
    }
  });

  it('keeps a stop at a dead end out of the turning circle', () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 300, y: 0 }), 'street', 0);
    const at = stopPlace(w.net, route(w, { x: 298, y: 0 }, { x: 0, y: 0 }), 0);
    expect(Math.hypot(at.x - 300, at.y)).toBeGreaterThan(BULB_R + 1);
  });

  it('uses the far side of the road when the near side is another road', () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 300, y: 0 }), 'street', 0);
    w.addRoad(straight({ x: 0, y: -12 }, { x: 300, y: -12 }), 'street', 0); // heading east, the kerb on the right is this one's
    const at = stopPlace(w.net, route(w, { x: 150, y: 0 }, { x: 290, y: 0 }), 0);
    expect(at.y).toBeGreaterThan(0);
    expect(clearance(w, at)).toBeGreaterThanOrEqual(2);
  });

  it('stands beside a road that has since become a highway, not on it', () => {
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 800, y: 0 }), 'highway', 0);
    const at = stopPlace(w.net, route(w, { x: 400, y: 0 }, { x: 700, y: 0 }), 0);
    expect(clearance(w, at)).toBeGreaterThanOrEqual(2);
  });
});
