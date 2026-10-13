import { describe, expect, it } from 'vitest';
import { straight } from '../src/net/geometry';
import { stopPlace } from '../src/render/transitMesh';
import { World } from '../src/world/world';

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
});
