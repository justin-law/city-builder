import { straight, type V2 } from '../net/geometry';
import { indexNet, sampleShape, segShape } from '../net/shape';
import { blocked, planBuilding, type Building, type BuildingKind } from './buildings';
import type { RSeg } from '../net/network';
import type { World } from './world';
import { setZone, zoneable, type ZoneId } from './zoning';

/**
 * Model City: a town laid out to do well by the simulation's own rules, to
 * set beside Sprawlville.
 *
 * - **A road hierarchy.** Avenues every 500 m make a grid of superblocks; inside
 *   each, three quiet streets that only the people who live on them drive down
 *   (traffic past the door costs a home desirability). An elevated highway runs
 *   well west of the homes, with two diamond interchanges onto the avenues.
 * - **Everything within reach.** Each superblock has a park, a shop row and an
 *   elementary school on its middle street; police, fire, high schools and
 *   sports fields are spread so no home is far from one; a hospital, a college,
 *   a cinema and an amusement park stand near the middle.
 * - **Mixed use.** The avenues are zoned for shops and the centre for offices and
 *   flats, so trips to work and the shops are short. The centre is denser
 *   (rowhouses and walk-ups), the outer blocks houses.
 * - **Industry downwind.** The wind blows east: factories, warehouses and the
 *   plants sit east of town behind a belt of solar farms, with wind farms
 *   further out, and farms on the southern edge.
 * - **Transit on the corridors.** Trams along the two central avenues, buses on
 *   the outer ones and out to the industrial park.
 */
/** Where the town is: the middle of the largest stretch of dry land near the centre of the map. */
export const MODEL_CITY = { x: -1300, y: -2600 };
const BLOCK = 500, HALF = 1000;

export function buildModelCity(w: World): V2 {
  const o = MODEL_CITY, net = w.net;
  const P = (x: number, y: number): V2 => ({ x: o.x + x, y: o.y + y });
  const lines = [-1000, -500, 0, 500, 1000];

  // Avenues: the superblock grid, and out east to the industrial park and west to the highway.
  for (const v of lines) {
    w.addRoad(straight(P(v, -HALF), P(v, HALF)), 'avenue', 0);
    w.addRoad(straight(P(-HALF, v), P(HALF, v)), 'avenue', 0);
  }
  for (const y of [-500, 0, 500]) w.addRoad(straight(P(HALF, y), P(1700, y)), 'avenue', 0);
  w.addRoad(straight(P(1500, -700), P(1500, 700)), 'avenue', 0);
  for (const y of [-500, 500]) w.addRoad(straight(P(-HALF, y), P(-1650, y)), 'avenue', 0);
  // The highway, 450 m west of the first homes (its noise and fumes drift east, so it keeps its distance).
  w.addRoad(straight(P(-1450, -1300), P(-1450, 1300)), 'highway', 1);
  for (const y of [-500, 500]) {
    const plan = w.planInterchange('diamond', P(-1450, y), false);
    if (typeof plan !== 'string') w.buildInterchange(plan);
  }
  // Streets: three across each superblock, east to west; two in the blocks of the hospital and the college,
  // which need the room between them.
  const big = (bx: number, by: number) => (bx === -500 && by === -500) || (bx === 0 && by === 0);
  for (let bx = -HALF; bx < HALF; bx += BLOCK) for (let by = -HALF; by < HALF; by += BLOCK) {
    for (const dy of big(bx, by) ? [100, 400] : [100, 250, 400]) w.addRoad(straight(P(bx, by + dy), P(bx + BLOCK, by + dy)), 'street', 0);
  }
  w.commit();

  const place = (kind: BuildingKind, x: number, y: number): boolean => {
    const plan = w.planAt(kind, P(x, y));
    if (!plan?.ok) return false;
    w.place(plan.b);
    return true;
  };
  // First what needs the most room: the hospital, the college and the town hall offices in the middle,
  // the industrial park east of town behind solar farms, wind farms beyond it, farms to the south.
  for (const [kind, x, y] of [
    ['hospital', -250, -315], ['college', 250, 185], ['office', 70, 40], ['office', -70, -40], ['office', 70, -40],
    ['solar', 1150, -560], ['solar', 1150, 60], ['solar', 1150, 560], ['solar', 1300, -440],
    ['waterworks', 1300, 60], ['sewage', 1300, 440],
    ['factory', 1560, -600], ['warehouse', 1440, -600], ['factory', 1560, -300], ['warehouse', 1440, -300],
    ['factory', 1560, 300], ['warehouse', 1440, 300], ['warehouse', 1560, 600], ['factory', 1440, 600],
    ['power', 1640, 60], ['recycling', 1640, -150], ['landfill', 1640, 500],
    ['wind', 1700, -600], ['wind', 1700, 600],
    ['farm', -750, -1090], ['farm', -250, -1090], ['farm', 250, -1090], ['farm', 750, -1090],
  ] as [BuildingKind, number, number][]) place(kind, x, y);
  // The civic buildings of each superblock, on its middle street (block centres at ±250 and ±750).
  const centres = [-750, -250, 250, 750];
  const pinwheel = (i: number, j: number, k: number) => (i + 2 * j) % 4 === k;
  for (const [i, cx] of centres.entries()) for (const [j, cy] of centres.entries()) {
    const inner = Math.abs(cx) < 500 && Math.abs(cy) < 500;
    const civic: BuildingKind[] = ['park', 'primary', 'shops'];
    if (pinwheel(i, j, 0)) civic.push('police', 'sportsfield');
    if (pinwheel(i, j, 1)) civic.push('fire', 'school');
    if (pinwheel(i, j, 2)) civic.push('police', 'cinema');
    if (pinwheel(i, j, 3)) civic.push('fire', 'school', 'sportsfield');
    if (inner && cx < 0 && cy > 0) civic.push('amusement');
    if (inner && cx > 0 && cy < 0) civic.push('storefront', 'storefront', 'shops');
    // Along the middle street from its middle outwards, alternating sides.
    let at = 0;
    for (const kind of civic) {
      for (let tries = 0; tries < 12; tries++, at++) {
        const dx = (at % 2 ? 1 : -1) * (40 + Math.floor(at / 2) * 55);
        if (Math.abs(dx) > 210) break;
        if (place(kind, cx + dx, cy + (at % 4 < 2 ? 22 : -22))) { at++; break; }
      }
    }
  }

  // Lots wall to wall along a road, both sides (as a subdivision lays them): where one won't fit, slide along
  // a little and try again. `pick` chooses the kind at each spot (null: leave it); `keep` vetoes a lot.
  const idx = indexNet(net.snapshot());
  let seed = 4242;
  const fill = (seg: RSeg, pick: (x: number, y: number) => BuildingKind | null, keep: (b: Building) => boolean = () => true) => {
    const sh = segShape(idx, seg), len = sampleShape(sh, 1).length;
    for (const side of [1, -1] as const) {
      for (let d = 14; d < len - 14;) {
        const t = sh.t0 + (sh.t1 - sh.t0) * (d / len), p = net.pointAt(seg, t), kind = pick(p.x - o.x, p.y - o.y);
        const b = kind ? planBuilding(net, kind, seg, t, side, seed++ * 7919) : null;
        if (b && keep(b) && !blocked(net, b, w.buildings.values())) { w.place(b); d += b.w + 1; } else d += 3;
      }
    }
  };
  const town = (x: number, y: number) => Math.abs(x) <= HALF + 1 && Math.abs(y) <= HALF + 1;
  const inTown = (b: Building) => town(b.ox + b.vx * b.d / 2 - o.x, b.oy + b.vy * b.d / 2 - o.y);

  // Homes: the centre's streets get rowhouses and walk-ups, the outer blocks' streets houses.
  for (const s of [...net.segs.values()]) {
    if (s.type !== 'street') continue;
    const mid = net.pointAt(s, 0.5);
    if (Math.abs(mid.x - o.x) < 500 && Math.abs(mid.y - o.y) < 500) { fill(s, (x, y) => (Math.floor((x + y + 2000) / 45) % 3 ? 'rowhouse' : 'walkup')); setZone(s, 0, 'res-med'); } else w.subdivide(s);
  }
  // The avenues: offices round the middle, flats, offices and walk-ups in the rest of the centre, and out in
  // the blocks shop rows with a stretch of walk-ups every so often (on the town side of the outer avenues only).
  const stretch = (x: number, y: number) => Math.floor((x + y + 4000) / 70) % 3;
  for (const s of [...net.segs.values()]) {
    if (s.type !== 'avenue') continue;
    const mid = net.pointAt(s, 0.5);
    if (!town(mid.x - o.x, mid.y - o.y)) continue;
    fill(s, (x, y) => (Math.hypot(x, y) < 260 ? (stretch(x, y) ? 'smalloffice' : 'apartments')
      : Math.abs(x) < 520 && Math.abs(y) < 520 ? (['apartments', 'smalloffice', 'walkup'] as const)[stretch(x, y)]
      : stretch(x, y) === 2 ? 'walkup' : 'storefront'), inTown);
  }

  // Zoning, so the city keeps growing the same way: shops on the avenues (offices and flats in the
  // centre), industry in the park, houses on the outer streets (subdividing zoned those already).
  const zoneOfAvenue = (x: number, y: number): ZoneId | null => (x > HALF + 100 ? 'industrial' : !town(x, y) ? null : Math.hypot(x, y) < 300 ? 'office' : Math.abs(x) < 520 && Math.abs(y) < 520 ? 'res-high' : 'commercial');
  for (const s of net.segs.values()) {
    if (!zoneable(s) || s.zones || s.type !== 'avenue') continue;
    const p = net.pointAt(s, 0.5), z = zoneOfAvenue(p.x - o.x, p.y - o.y);
    if (z) setZone(s, 0, z);
  }
  // Signals where avenues cross: they carry the town's traffic, and lights share the junction fairly.
  for (const n of net.nodes.values()) {
    const avenues = [...net.segs.values()].filter((s) => (s.a === n.id || s.b === n.id) && s.type === 'avenue').length;
    if (avenues >= 3 && Math.abs(n.x - o.x) <= HALF + 1 && Math.abs(n.y - o.y) <= HALF + 1) n.control = 'signal';
  }

  // Trams along the two central avenues, buses round the outer ones and out to the industrial park.
  w.addRoute([P(-900, 0), P(-450, 0), P(0, 0), P(450, 0), P(900, 0)], 4, true);
  w.addRoute([P(0, -900), P(0, -450), P(0, 0), P(0, 450), P(0, 900)], 4, true);
  w.addRoute([P(-900, -500), P(-300, -500), P(300, -500), P(900, -500), P(1500, -300)], 3);
  w.addRoute([P(-900, 500), P(-300, 500), P(300, 500), P(900, 500), P(1500, 300)], 3);
  w.commit();
  return P(0, 0);
}
