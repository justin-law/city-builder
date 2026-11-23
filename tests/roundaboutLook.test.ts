import { describe, expect, it } from 'vitest';
import { straight, type V2 } from '../src/net/geometry';
import { buildLaneGraph } from '../src/net/lanes';
import { ringNode } from '../src/net/ringShape';
import { indexNet } from '../src/net/shape';
import { buildRoadGeometry } from '../src/render/roadMesh';
import { World } from '../src/world/world';

/**
 * How roundabouts are drawn (net/ringShape, render/roadMesh ringPiece): every node of the ring draws its piece, each
 * road coming in gets kerbs curving into it and (two-way) a splitter island, and none of it lies where cars drive.
 */
function junction(w: World, at: V2, roads: [string, number, number][], lanes: 1 | 2) {
  for (const [type, a0, a1] of roads) {
    const p = (deg: number) => ({ x: at.x + Math.cos((deg * Math.PI) / 180) * 170, y: at.y + Math.sin((deg * Math.PI) / 180) * 170 });
    w.net.addRoad(straight(a1 === a0 ? at : p(a0), p(a1)), type as 'street', 0);
  }
  const n = [...w.net.nodes.values()].find((q) => Math.hypot(q.x - at.x, q.y - at.y) < 1 && w.net.segsAt(q.id).length >= 3)!;
  expect(n).toBeTruthy();
  expect(w.makeRoundabout(n.id, lanes)).toBeNull();
}

function scene(): World {
  const w = new World();
  junction(w, { x: 0, y: 0 }, [['street', 180, 0], ['street', 270, 90]], 1); // four streets
  junction(w, { x: 600, y: 0 }, [['avenue', 180, 0], ['street', 90, 90]], 1); // an avenue and a street off it
  junction(w, { x: 1200, y: 0 }, [['avenue', 180, 0], ['avenue', 270, 90]], 2); // a large one between avenues
  junction(w, { x: 0, y: 600 }, [['avenue', 180, 0], ['street', 230, 50]], 1); // a skewed crossing
  return w;
}

/** Distance from p to polygon (0 inside). */
function polyDist(p: V2, poly: V2[]): number {
  let inside = false, d = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    const ex = b.x - a.x, ey = b.y - a.y, t = Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / (ex * ex + ey * ey || 1)));
    d = Math.min(d, Math.hypot(p.x - a.x - ex * t, p.y - a.y - ey * t));
  }
  return inside ? 0 : d;
}

describe('roundabouts as drawn', () => {
  it('draws every ring node, with kerbs and a splitter for each road coming in', () => {
    const w = scene(), snap = w.net.snapshot(), idx = indexNet(snap);
    const ringNodes = new Set(snap.segs.filter((s) => s.type === 'ring').flatMap((s) => [s.a, s.b]));
    expect(ringNodes.size).toBeGreaterThan(12);
    let mouths = 0;
    for (const n of ringNodes) {
      const r = ringNode(idx, n);
      expect(r, `node ${n}`).toBeTruthy();
      expect(r!.from).toBeLessThan(r!.ang);
      expect(r!.to).toBeGreaterThan(r!.ang);
      for (const m of r!.mouths) {
        mouths++;
        expect(m.splitter, 'two-way roads get a splitter').toBeTruthy();
        for (const k of m.sides) {
          // (at the skewed crossing, the roads come in too close together for the kerbs between them to curve)
          if (r!.O.y < 300) expect(k.rf, 'a curved kerb').toBeGreaterThan(2);
          expect(k.angTr).toBeGreaterThan(r!.from);
          expect(k.angTr).toBeLessThan(r!.to);
        }
      }
    }
    expect(mouths).toBe(4 + 3 + 4 + 4);
    const g = buildRoadGeometry(snap, { cache: false });
    expect(g.getAttribute('position').count).toBeGreaterThan(0);
    expect(Number.isFinite(g.boundingSphere ?? g.computeBoundingSphere() ?? g.boundingSphere!.radius)).toBe(true);
  });

  it('keeps splitter islands and the central island clear of every lane cars drive', () => {
    const w = scene(), snap = w.net.snapshot(), idx = indexNet(snap), lg = buildLaneGraph(snap);
    const rings = [...new Set(snap.segs.filter((s) => s.type === 'ring').flatMap((s) => [s.a, s.b]))].map((n) => ringNode(idx, n)!);
    let worst = Infinity;
    for (const p of lg.pieces) {
      for (let i = 0; i < p.x.length; i++) {
        const q = { x: p.x[i], y: p.y[i] };
        for (const r of rings) {
          if (Math.hypot(q.x - r.O.x, q.y - r.O.y) > r.R + 40) continue;
          // the island's apron begins at the ring's inner edge
          expect(Math.hypot(q.x - r.O.x, q.y - r.O.y)).toBeGreaterThan(r.R - r.hw + 0.9);
          for (const m of r.mouths) if (m.splitter) worst = Math.min(worst, polyDist(q, m.splitter));
        }
      }
    }
    // (a car is 1.8 m wide: half of that, and a little room)
    expect(worst).toBeGreaterThan(1.0);
  });
});
