import { quadToCubic, straight, tangent, type V2 } from '../net/geometry';
import { layPod } from './suburb';
import { blocked, planBuilding } from './buildings';
import { indexNet, sampleShape, segShape } from '../net/shape';
import type { BuildingKind } from './buildings';
import type { World } from './world';
import { setZone, zoneable } from './zoning';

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
  w.addRoad(straight(P(560, -1420), P(560, 1100)), 'highway', 1);
  // Exurbs: avenues across the north and south ends of town, over the highway to new subdivisions.
  for (const y of [-760, 760]) {
    w.addRoad(straight(P(-150, y), P(1150, y)), 'avenue', 0);
  }
  for (const y of [0, -760, 760]) {
    const plan = w.planInterchange('diamond', P(560, y), false);
    if (typeof plan !== 'string') w.buildInterchange(plan);
  }

  // Big boxes along the stroad
  const place = (kind: BuildingKind, x: number, y: number) => {
    const plan = w.planAt(kind, P(x, y));
    if (plan?.ok) w.place(plan.b);
  };
  place('megamart', 160, -80);
  place('strip', 250, 50);
  place('burger', 40, 30);
  place('gas', -260, -30);
  place('strip', -420, 50);
  place('burger', -500, -30);
  place('office', -600, -90);
  place('megamart', -820, 90);
  place('gas', 700, -30);
  // An industrial park out west, at the end of the avenue.
  w.addRoad(straight(P(-700, 500), P(-1300, 500)), 'avenue', 0);
  for (const s of net.segs.values()) if (s.type === 'avenue' && net.pointAt(s, 0.5).x < -705 && Math.abs(net.pointAt(s, 0.5).y - 500) < 5) setZone(s, 0, 'industrial');
  place('warehouse', -830, 560);
  place('factory', -960, 560);
  place('warehouse', -1100, 560);
  place('factory', -1030, 440);
  place('warehouse', -1170, 440);
  w.commit();

  // Uptown: a small grid east of the interchange, towers in the middle, apartments at the edges.
  const before = new Set(net.segs.keys());
  // Uptown's avenues run on north and south to the exurb avenues, and two more avenues come in from Elm Avenue
  // across the river: a downtown needs several ways in, or every commuter queues at one interchange.
  for (const x of [790, 1010]) w.addRoad(straight(P(x, -760), P(x, 760)), 'avenue', 0);
  for (const y of [-300, 300]) w.addRoad(straight(P(-105, y), P(1130, y)), 'avenue', 0);
  for (const y of [-175, 175]) w.addRoad(straight(P(650, y), P(1130, y)), 'street', 0);
  w.addRoad(straight(P(820, 0), P(1130, 0)), 'stroad', 0);
  const idx = indexNet(net.snapshot());
  let k = 0;
  for (const seg of [...net.segs.values()]) {
    if (before.has(seg.id) && !(seg.type === 'stroad' && net.pointAt(seg, 0.5).x > 600)) continue;
    const sh = segShape(idx, seg), len = sampleShape(sh, 1).length;
    for (let d = 36; d < len - 36; d += 62) {
      const t = sh.t0 + (sh.t1 - sh.t0) * (d / len), p = net.pointAt(seg, t);
      for (const side of [1, -1] as const) {
        const kind = Math.hypot(p.x - 900, p.y) < 200 ? 'tower' : 'apartments';
        const b = planBuilding(net, kind, seg, t, side, 9000 + k++ * 7919);
        if (Math.hypot(b.ox - 900, b.oy) < 360 && !blocked(net, b, w.buildings.values())) w.place(b);
      }
    }
  }
  w.commit();

  // Zoning to match: the stroads are commercial, uptown is office in the middle and apartments round it,
  // the avenues feeding the suburbs are low-density residential.
  for (const s of net.segs.values()) {
    if (!zoneable(s) || s.zones) continue;
    const p = net.pointAt(s, 0.5), dUp = Math.hypot(p.x - 900, p.y);
    if (dUp < 230) setZone(s, 0, 'office');
    else if (dUp < 420) setZone(s, 0, 'res-high');
    else if (s.type === 'stroad') setZone(s, 0, 'commercial');
    else if (s.type === 'avenue') setZone(s, 0, 'res-low');
  }

  // Subdivisions: pods of curving streets and cul-de-sacs off the avenues (and the exurb avenues).
  const pod = (p: V2, side: 1 | -1, seed: number, length?: number) => {
    const hit = net.nearestSeg(p, 40, (s) => s.type === 'avenue');
    if (!hit) return;
    const t = tangent(net.cubic(hit.seg), hit.t);
    layPod(w, hit.pt, { x: t.y * side, y: -t.x * side }, { seed, length });
  };
  let seed = 11;
  for (const y of [-650, -420, -190, 190, 420, 650]) for (const side of [1, -1] as const) pod(P(-105, y), side, seed++, 230);
  for (const y of [-420, -190, 190, 420]) pod(P(-690, y), -1, seed++, 250);
  for (const x of [330, 700, 930, 1140]) for (const y of [-760, 760]) pod(P(x, y), y > 0 ? 1 : -1, seed++, 280);
  // Fill in: developers keep adding pods off avenues and existing streets while there is clear land.
  // A suspension bridge from uptown across the estuary to open land in the south.
  w.addRoad(straight(P(1010, -340), P(1010, -1450)), 'avenue', 0, 'suspension');
  for (const s of net.segs.values()) if (s.type === 'avenue' && !s.zones && !s.bridge) setZone(s, 0, 'res-low');
  for (let k = 0; k < 40; k++) w.growth.newSubdivision();
  for (let k = 0; k < 3; k++) w.growth.addSchool(1e9);

  w.commit();
}
