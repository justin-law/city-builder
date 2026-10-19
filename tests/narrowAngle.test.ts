import { describe, expect, it } from 'vitest';
import { bez, closest, straight } from '../src/net/geometry';
import { RoadNetwork } from '../src/net/network';
import { indexNet, segShape } from '../src/net/shape';

/** An avenue straight through, and a second one branching off it `deg` degrees from it. */
function fork(deg: number) {
  const net = new RoadNetwork();
  net.addRoad(straight({ x: -300, y: 0 }, { x: 300, y: 0 }), 'avenue', 0);
  const r = (deg * Math.PI) / 180;
  net.addRoad(straight({ x: 0, y: 0 }, { x: 300 * Math.cos(r), y: 300 * Math.sin(r) }), 'avenue', 0);
  return net.snapshot();
}

/** How far (metres) the worst-placed road runs onto another beside it, past where they are cut back. */
function overlap(snap: ReturnType<typeof fork>) {
  const idx = indexNet(snap);
  const shapes = snap.segs.map((s) => segShape(idx, s));
  let worst = 0;
  for (const p of shapes) for (const q of shapes) {
    if (p === q) continue;
    for (let k = 0; k <= 100; k++) {
      const h = closest(q.curve, bez(p.curve, k / 100)), over = p.width / 2 + q.width / 2 - h.d;
      if (h.t > 0.001 && h.t < 0.999 && over > 0.5) worst = Math.max(worst, over);
    }
  }
  return worst;
}

describe('narrow-angle junctions', () => {
  it("cuts roads back far enough that one road's lines never run across another's asphalt", () => {
    for (const deg of [15, 20, 30, 45, 60, 90]) expect(overlap(fork(deg)), `${deg} degrees`).toBe(0);
  });
});
