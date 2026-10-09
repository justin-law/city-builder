import { straight, type V2 } from '../net/geometry';
import type { RSeg } from '../net/network';
import { indexNet, sampleShape, segShape } from '../net/shape';
import { blocked, planBuilding, type BuildingKind } from './buildings';
import type { World } from './world';

/**
 * Old Harbor, before the expressways: a dense pre-war street grid with
 * rowhouses, shops on the avenues and office towers downtown. No highways
 * yet. That's your job.
 */
export function buildOldCity(w: World): void {
  const net = w.net;
  const P = (x: number, y: number): V2 => ({ x, y });
  const S = 130;
  const xs = [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5].map((k) => k * S);
  const ys = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map((k) => k * S);
  const avenueX = new Set([-3 * S, 0, 3 * S]), avenueY = new Set([-2 * S, 2 * S, 0]);
  for (const x of xs) w.addRoad(straight(P(x, ys[0] - 40), P(x, ys[ys.length - 1] + 40)), avenueX.has(x) ? 'avenue' : 'street', 0);
  for (const y of ys) w.addRoad(straight(P(xs[0] - 40, y), P(xs[xs.length - 1] + 40, y)), avenueY.has(y) ? 'avenue' : 'street', 0);
  w.commit();

  const idx = indexNet(net.snapshot());
  const segs = [...net.segs.values()];
  const line = (seg: RSeg, kind: BuildingKind, spacing: number) => {
    const sh = segShape(idx, seg);
    const len = sampleShape(sh, 1).length;
    for (let s = spacing / 2 + 4; s < len - spacing / 2 - 4; s += spacing) {
      const t = sh.t0 + (sh.t1 - sh.t0) * (s / len);
      for (const side of [1, -1] as const) {
        const b = planBuilding(net, kind, seg, t, side, (s * 7919 + seg.id * 104729) | 0);
        if (!blocked(net, b, w.buildings.values())) w.place(b);
      }
    }
  };
  const downtown = (s: RSeg) => { const m = net.pointAt(s, 0.5); return Math.abs(m.x) <= 2 * S && Math.abs(m.y) <= S; };
  for (const s of segs) if (downtown(s)) line(s, 'tower', 62);
  for (const s of segs) if (s.type === 'avenue' && !downtown(s)) line(s, 'shops', 44);
  for (const s of segs) if (s.type === 'street' && !downtown(s)) line(s, 'rowhouse', 33);
  w.commit();
}
