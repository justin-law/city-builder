import { quadToCubic, straight, type V2 } from '../net/geometry';
import type { BuildingKind } from './buildings';
import type { World } from './world';

/**
 * A starter suburb: a stroad lined with big boxes, an avenue feeding curvy
 * cul-de-sac subdivisions, and an elevated highway with ramps.
 */
export function buildDemoTown(w: World): void {
  const net = w.net;
  const P = (x: number, y: number): V2 => ({ x, y });

  // Commerce Boulevard (east–west stroad) and Elm Avenue (north–south, gently curved)
  w.addRoad(straight(P(-900, 0), P(820, 0)), 'stroad', 0);
  w.addRoad(quadToCubic(P(-150, -760), P(-60, 0), P(-150, 760)), 'avenue', 0);
  w.addRoad(quadToCubic(P(-700, -500), P(-650, 0), P(-700, 500)), 'avenue', 0);

  // Elevated highway running north–south east of town, with a diamond interchange at the stroad
  w.addRoad(straight(P(560, -1100), P(560, 1100)), 'highway', 1);
  // Exurbs: avenues across the north and south ends of town, over the highway to new subdivisions.
  for (const y of [-760, 760]) {
    w.addRoad(straight(P(-150, y), P(1150, y)), 'avenue', 0);
    for (const x of [720, 870, 1020]) w.addRoad(quadToCubic(P(x, y), P(x + 30, y - Math.sign(y) * 160), P(x - 10, y - Math.sign(y) * 330)), 'street', 0);
  }
  for (const y of [0, -760, 760]) {
    const plan = w.planInterchange('diamond', P(560, y), false);
    if (typeof plan !== 'string') w.buildInterchange(plan);
  }

  // Cul-de-sac subdivisions branching off the avenues
  const cul = (x0: number, y0: number, dx: number, bend: number) => {
    net.addRoad(quadToCubic(P(x0, y0), P(x0 + dx * 0.5, y0 + bend), P(x0 + dx, y0 + bend * 0.4)), 'street', 0);
  };
  for (const y of [-620, -470, -320, 180, 330, 480, 630]) {
    const xAve = -150 + 90 * (1 - (y / 760) ** 2) * 1; // approx avenue x at y (quadratic bulge)
    cul(xAve, y, -260, (y > 0 ? 1 : -1) * 60);
    cul(xAve, y, 240, (y > 0 ? -1 : 1) * 50);
  }
  for (const y of [-380, -230, 220, 370]) {
    const xAve = -700 + 50 * (1 - (y / 500) ** 2);
    cul(xAve, y, -240, (y > 0 ? 1 : -1) * 40);
  }
  w.commit();

  // Houses along every street
  for (const s of [...net.segs.values()]) if (s.type === 'street') w.subdivide(s);

  // Big boxes along the stroad
  const place = (kind: BuildingKind, x: number, y: number) => {
    const plan = w.planAt(kind, P(x, y));
    if (plan?.ok) w.place(plan.b);
  };
  place('megamart', 160, -80);
  place('strip', 300, 50);
  place('burger', 40, 30);
  place('gas', -260, -30);
  place('strip', -420, 50);
  place('burger', -500, -30);
  place('office', 300, -90);
  place('office', 720, 80);
  place('megamart', -820, 90);
  place('gas', 700, -30);
  w.commit();
}
