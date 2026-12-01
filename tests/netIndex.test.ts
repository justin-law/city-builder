import { describe, expect, it } from 'vitest';
import { bez, closest, straight } from '../src/net/geometry';
import { RoadNetwork, type RSeg } from '../src/net/network';

describe('the road network\'s index of where its segments are', () => {
  it('finds the same nearest road as looking at every segment, through edits of every kind', () => {
    const net = new RoadNetwork();
    let s = 7;
    const r = () => ((s = (s * 48271) % 2147483647) / 2147483647);
    const at = () => ({ x: (r() - 0.5) * 6000, y: (r() - 0.5) * 6000 });
    // Look at every segment, as nearestSeg did before it had the index.
    const slow = (p: { x: number; y: number }, rad: number) => {
      let best: { seg: RSeg; d: number; mid: number } | null = null;
      for (const sg of net.segs.values()) {
        const mid = closest(net.cubic(sg), p).d, d = Math.max(0, mid - net.halfWidth(sg));
        // (on two roads' surfaces at once: the one whose middle line is nearer, see nearestSeg)
        if (d <= rad && (!best || d < best.d || (d === best.d && mid < best.mid))) best = { seg: sg, d, mid };
      }
      return best?.seg.id ?? null;
    };
    for (let k = 0; k < 120; k++) {
      const a = at();
      net.addRoad(straight(a, { x: a.x + (r() - 0.5) * 1500, y: a.y + (r() - 0.5) * 1500 }), r() < 0.3 ? 'avenue' : 'street', 0);
      if (k % 7 === 3 && net.segs.size > 1) net.removeSeg([...net.segs.keys()][Math.floor(r() * net.segs.size)]);
      if (k % 5 === 1 && net.segs.size) { const id = [...net.segs.keys()][Math.floor(r() * net.segs.size)]; net.splitAt(id, 0.5); }
      if (k % 4 === 0 && net.segs.size) {
        for (let q = 0; q < 20; q++) {
          // a point on or near a road, and one anywhere
          const sg = [...net.segs.values()][Math.floor(r() * net.segs.size)], p = bez(net.cubic(sg), r());
          for (const pt of [{ x: p.x + (r() - 0.5) * 30, y: p.y + (r() - 0.5) * 30 }, at()]) {
            const rad = r() < 0.5 ? 6 : 40;
            expect(net.nearestSeg(pt, rad)?.seg.id ?? null).toBe(slow(pt, rad));
          }
        }
      }
    }
    // And a network built from a snapshot finds the same.
    const copy = RoadNetwork.fromSnapshot(net.snapshot());
    for (let q = 0; q < 50; q++) { const p = at(); expect(copy.nearestSeg(p, 300)?.seg.id ?? null).toBe(net.nearestSeg(p, 300)?.seg.id ?? null); }
  });
});
