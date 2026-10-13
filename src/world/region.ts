import { straight } from '../net/geometry';
import { indexNet, sampleShape, segShape } from '../net/shape';
import { blocked, planBuilding } from './buildings';
import type { World } from './world';
import { UTILITIES } from './living';
import { DOWNTOWN, Plots, splitAtPlotBorders } from './plots';
import { setZone, zoneable } from './zoning';

export { DOWNTOWN };

/**
 * The shared region (groundwork for multiplayer): a 10 km map that starts with
 * a downtown already standing on the west bank of the river, a highway past
 * it, and four avenues running out to the edges of the map through empty
 * land, which is where the suburbs will go. The land is divided into plots
 * (see plots.ts); the avenues and the highway run along plot edges and belong
 * to nobody.
 */
export function buildRegion(w: World): void {
  const net = w.net;
  const P = (x: number, y: number) => ({ x, y });
  // Downtown: a grid of 150 m blocks, avenues round the edge and through the middle.
  const xs = [-950, -800, -650, -500, -350, -200, -50], ys = [-450, -300, -150, 0, 150, 300, 450];
  const big = (k: number) => k === 0 || k === 3 || k === 6;
  xs.forEach((x, k) => w.addRoad(straight(P(x, ys[0]), P(x, ys[6])), big(k) ? 'avenue' : 'street', 0));
  ys.forEach((y, k) => w.addRoad(straight(P(xs[0], y), P(xs[6], y)), big(k) ? 'avenue' : 'street', 0));
  w.commit();

  // Towers in the middle, apartments round them.
  const idx = indexNet(net.snapshot());
  let k = 0;
  for (const seg of [...net.segs.values()]) {
    const sh = segShape(idx, seg), len = sampleShape(sh, 1).length;
    for (let d = 34; d < len - 34; d += 60) {
      const t = sh.t0 + (sh.t1 - sh.t0) * (d / len), p = net.pointAt(seg, t);
      const far = Math.hypot(p.x - DOWNTOWN.x, p.y - DOWNTOWN.y);
      for (const side of [1, -1] as const) {
        const b = planBuilding(net, far < 250 ? 'tower' : 'apartments', seg, t, side, 4000 + k++ * 7919);
        if (!blocked(net, b, w.buildings.values())) w.place(b);
      }
    }
  }
  for (const s of net.segs.values()) {
    if (!zoneable(s)) continue;
    const p = net.pointAt(s, 0.5);
    setZone(s, 0, Math.hypot(p.x - DOWNTOWN.x, p.y - DOWNTOWN.y) < 290 ? 'office' : 'res-high');
  }

  // Out to the edges of the map: an avenue each way (bridging whatever water is in the way) and a highway to the west.
  w.addRoad(straight(P(xs[0], 0), P(-4700, 0)), 'avenue', 0);
  w.addRoad(straight(P(xs[6], 0), P(4300, 0)), 'avenue', 0);
  w.addRoad(straight(P(DOWNTOWN.x, ys[6]), P(DOWNTOWN.x, 4300)), 'avenue', 0);
  w.addRoad(straight(P(DOWNTOWN.x, ys[0]), P(DOWNTOWN.x, -4700)), 'avenue', 0);
  w.addRoad(straight(P(-2000, -4700), P(-2000, 4700)), 'highway', 1);
  const plan = w.planInterchange('diamond', P(-2000, 0), false);
  if (typeof plan !== 'string') w.buildInterchange(plan);
  // Utilities for the city as it stands, out along the south avenue: enough of each kind to cover what's built.
  w.plots = new Plots();
  let v = -1250;
  for (const [kind, each] of [['power', UTILITIES.power.capacity], ['waterworks', UTILITIES.water.capacity], ['landfill', UTILITIES.waste.capacity]] as const) {
    let need = 0;
    for (const b of w.buildings.values()) need += b.households + b.jobs / 4;
    for (let n = Math.ceil((need * 1.15) / each); n > 0; n--, v -= 170) {
      const plan = w.planAt(kind, P(DOWNTOWN.x + (n % 2 ? 60 : -60), v));
      if (plan?.ok) w.place(plan.b);
    }
  }
  // The long avenues are cut at plot borders, so the frontage along each plot is zoned (and built on) separately.
  splitAtPlotBorders(net);
  w.living.survey(new Map());
  w.commit();
}
