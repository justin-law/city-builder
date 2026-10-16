import { afterAll, describe, expect, it } from 'vitest';
import { MAP_HALF } from '../src/config';
import { straight } from '../src/net/geometry';
import { applyNetDelta, CHUNK, chunkOf, chunksIn, indexSnapshot, INTEREST, interest, netCheck, netDelta, VehicleGrid } from '../src/online/interest';
import { setMap } from '../src/world/maps';
import { World } from '../src/world/world';

describe('interest management (what each player is sent of a big world)', () => {
  afterAll(() => { setMap('region'); });

  it('sends the chunks round the view, keeps a wider margin, and never more than the cap', () => {
    setMap('nyc');
    const view = { x0: -1000, x1: 1000, y0: -600, y1: 600 };
    const { want, keep } = interest(view);
    const count = (r: typeof want) => (r.i1 - r.i0 + 1) * (r.j1 - r.j0 + 1);
    expect(count(want)).toBeGreaterThanOrEqual(9);
    expect(count(want)).toBeLessThan(40);
    expect(count(keep)).toBeGreaterThan(count(want));
    expect([...chunksIn(want)]).toContain(chunkOf(0, 0));
    // Zoomed right out over the whole 40 km map: still no more than the cap a side.
    const wide = interest({ x0: -MAP_HALF, x1: MAP_HALF, y0: -MAP_HALF, y1: MAP_HALF }).want;
    expect((wide.i1 - wide.i0 + 1) * CHUNK).toBeLessThanOrEqual(INTEREST.cap + 2 * CHUNK);
  });

  it('sends road edits as deltas that rebuild the same network, in the same order', () => {
    setMap('region');
    const w = new World();
    w.addRoad(straight({ x: 0, y: 0 }, { x: 400, y: 0 }), 'avenue', 0);
    w.addRoad(straight({ x: 200, y: -200 }, { x: 200, y: 200 }), 'street', 0);
    const s1 = w.net.snapshot(), i1 = indexSnapshot(s1);
    w.addRoad(straight({ x: 400, y: 0 }, { x: 400, y: 300 }), 'street', 0);
    w.net.setLanes([...w.net.segs.keys()][0], 3);
    w.net.removeSeg([...w.net.segs.keys()][1]);
    const s2 = w.net.snapshot(), i2 = indexSnapshot(s2), d = netDelta(i1, s2, i2);
    expect(d.segs.length + d.segsGone.length).toBeLessThan(s2.segs.length + s1.segs.length);
    const rebuilt = applyNetDelta(s1, [d]);
    expect(JSON.stringify(rebuilt)).toBe(JSON.stringify(s2));
    expect(netCheck(rebuilt)).toBe(netCheck(s2));
    expect(netDelta(i2, s2, i2)).toEqual({ nodes: [], segs: [], nodesGone: [], segsGone: [] });
  });

  it('finds the vehicles in a view from their cells, the same ones as looking at every vehicle', () => {
    setMap('nyc');
    const n = 20000, pos = new Float32Array(n * 4);
    let s = 1;
    const r = () => ((s = (s * 48271) % 2147483647) / 2147483647);
    for (let v = 0; v < n; v++) { pos[v * 4] = (r() * 2 - 1) * MAP_HALF; pos[v * 4 + 1] = v % 50 === 0 ? -1000 : 0; pos[v * 4 + 2] = -(r() * 2 - 1) * MAP_HALF; }
    const g = new VehicleGrid();
    g.build(pos, n);
    const box = { x0: 1200, x1: 3400, y0: -2500, y1: -1100 };
    const found: number[] = [];
    g.forEachIn(box, (v) => { const x = pos[v * 4], y = -pos[v * 4 + 2]; if (x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1) found.push(v); });
    const all: number[] = [];
    for (let v = 0; v < n; v++) { const x = pos[v * 4], y = -pos[v * 4 + 2]; if (pos[v * 4 + 1] > -100 && x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1) all.push(v); }
    expect(found.sort((a, b) => a - b)).toEqual(all);
    // ...and it only looked at the cells under the box (a small share of all the vehicles).
    let looked = 0;
    g.forEachIn(box, () => { looked++; });
    expect(looked).toBeLessThan(n / 50);
  });
});
