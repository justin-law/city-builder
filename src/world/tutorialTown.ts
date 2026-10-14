import { straight, type V2 } from '../net/geometry';
import type { BuildingKind } from './buildings';
import { waterDepth } from './water';
import type { World } from './world';

/**
 * The tutorial's town: one avenue with a few shops and offices on it (so there
 * are jobs for the homes the player will zone), and an elevated highway
 * crossing it with no ramps yet. Money is no object. Returns where it is.
 */
export function buildTutorialTown(w: World): V2 {
  const o = drySpot(900);
  const P = (x: number, y: number): V2 => ({ x: o.x + x, y: o.y + y });
  w.addRoad(straight(P(-420, 0), P(700, 0)), 'avenue', 0);
  w.addRoad(straight(P(480, -650), P(480, 650)), 'highway', 1);
  const place = (kind: BuildingKind, x: number, y: number) => {
    const plan = w.planAt(kind, P(x, y));
    if (plan?.ok) w.place(plan.b);
  };
  place('office', -330, 40);
  place('smalloffice', -250, -30);
  place('shops', -180, 30);
  place('burger', -330, -40);
  w.economy.unlimited = true;
  w.growth.noDeals = true;
  w.commit();
  return o;
}

/** The most central place with no water within r metres. */
function drySpot(r: number): V2 {
  let best: V2 = { x: 0, y: 0 }, bd = Infinity;
  for (let gy = -3600; gy <= 3600; gy += 200) for (let gx = -3600; gx <= 3600; gx += 200) {
    const far = Math.max(Math.abs(gx), Math.abs(gy));
    if (far >= bd) continue;
    let dry = true;
    for (let dx = -r; dx <= r && dry; dx += 100) for (let dy = -r; dy <= r; dy += 100) if (waterDepth(gx + dx, gy + dy) > -4) { dry = false; break; }
    if (dry) { best = { x: gx, y: gy }; bd = far; }
  }
  return best;
}
