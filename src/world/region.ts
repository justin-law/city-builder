import { straight } from '../net/geometry';
import type { RoadTypeId } from '../net/roadTypes';
import { indexNet, sampleShape, segShape } from '../net/shape';
import { APARTMENT_FORMS, blocked, centreOf, forceNextStyle, isHome, planBuilding, TOWER_FORMS, type BuildingKind } from './buildings';
import type { World } from './world';
import { SEATS, UTILITIES } from './living';
import { deepLot, frontageOf, GAP_EDGE, widestFit } from './infill';
import { DOWNTOWN, Plots, splitAtPlotBorders } from './plots';
import { setZone, zoneable } from './zoning';
import { mapId } from './maps';
import { fromLonLat, NYC_OLD_MANHATTAN_ROADS, nycSharedRoads } from './nyc';
import { buildManhattan, MANHATTAN_DESIGN, onManhattan } from './manhattan';

export { DOWNTOWN };

/**
 * The shared region (groundwork for multiplayer): a 10 km map that starts with
 * a downtown already standing on the west bank of the river, a highway past
 * it, and four avenues running out to the edges of the map through empty
 * land, which is where the suburbs will go. The land is divided into plots
 * (see plots.ts); the avenues and the highway run along plot edges and belong
 * to nobody.
 */
/** The downtown grid: 150 m blocks between these lines, round the middle of downtown (which the map sets). The outer lines are the ring. */
const GRID = [-450, -300, -150, 0, 150, 300, 450];
let XS = GRID.map((o) => DOWNTOWN.x + o), YS = GRID.map((o) => DOWNTOWN.y + o);
/** Where the four regional avenues meet the ring. */
let GATES = [{ x: XS[0], y: DOWNTOWN.y }, { x: XS[6], y: DOWNTOWN.y }, { x: DOWNTOWN.x, y: YS[0] }, { x: DOWNTOWN.x, y: YS[6] }];
/** Put the grid where downtown is on this map. */
function locate(): void {
  XS = GRID.map((o) => DOWNTOWN.x + o); YS = GRID.map((o) => DOWNTOWN.y + o);
  GATES = [{ x: XS[0], y: DOWNTOWN.y }, { x: XS[6], y: DOWNTOWN.y }, { x: DOWNTOWN.x, y: YS[0] }, { x: DOWNTOWN.x, y: YS[6] }];
}
const atGate = (n: { x: number; y: number }) => GATES.some((g) => Math.hypot(g.x - n.x, g.y - n.y) < 2);
/** Bump when the downtown's design changes: a saved region with an older one is rebuilt once (see rebuildDowntown). */
export const DOWNTOWN_DESIGN = 5; // (5: lots reaching to the middle of each block, wall to wall, and built over: see lotfill.ts) // (4: as 3, with the gaps filled in by shopfronts, walk-ups and terraces) // (3: the same plan as 2, rebuilt with the wider range of towers and apartment blocks)

/**
 * Downtown, as it stands on day one. It is built to work on its own and to
 * have room for the suburbs' cars, so that traffic is the suburbs' doing:
 *
 * - a **ring** of stroads (three lanes each way) round the edge, which the
 *   four regional avenues join: cars from outside spread round it and enter
 *   near where they are going, rather than all meeting at one crossing;
 * - **avenues** (two lanes each way) for every block inside, no back streets;
 * - the **offices spread** through the whole grid among the apartments, not
 *   stacked on the middle crossing: more kerb to arrive at, and more people
 *   living within a walk of their desk (short trips are made on foot, and
 *   half of apartment households keep no car: see traffic.ts).
 */
function buildDowntown(w: World): void {
  locate();
  const net = w.net;
  const P = (x: number, y: number) => ({ x, y });
  const before = new Set(net.segs.keys());
  const edge = (k: number) => k === 0 || k === 6;
  XS.forEach((x, k) => w.addRoad(straight(P(x, YS[0]), P(x, YS[6])), edge(k) ? 'stroad' : 'avenue', 0));
  YS.forEach((y, k) => w.addRoad(straight(P(XS[0], y), P(XS[6], y)), edge(k) ? 'stroad' : 'avenue', 0));
  w.commit();

  const idx = indexNet(net.snapshot());
  let k = 0, slot = 0, towers = 0, blocks = 0;
  // Downtown is the showcase: it has one of every kind of tower and apartment block there is (in an order that
  // keeps like from standing next to like), and between the towers the garages, car parks and lesser blocks.
  const mix = <T,>(a: T[]) => a.map((x, i) => [x, (i * 7919 + 13) % 97] as const).sort((p, q) => p[1] - q[1]).map((p) => p[0]);
  const towerForms = mix(TOWER_FORMS), blockForms = mix(APARTMENT_FORMS);
  const pair = ([style, form]: [number, number]) => ({ style, form });
  for (const seg of [...net.segs.values()]) {
    if (before.has(seg.id)) continue;
    const sh = segShape(idx, seg), len = sampleShape(sh, 1).length;
    for (let d = 34; d < len - 34; d += 60) {
      const t = sh.t0 + (sh.t1 - sh.t0) * (d / len), p = net.pointAt(seg, t);
      const far = Math.hypot(p.x - DOWNTOWN.x, p.y - DOWNTOWN.y);
      for (const side of [1, -1] as const) {
        // Towers thin out from the middle: every lot at the centre, one in three by the ring.
        const tower = far < 170 || (far < 480 && slot % (far < 330 ? 2 : 3) === 0);
        slot++;
        // Three towers in four are real ones, until every kind has been built once; after that, one in two.
        const want = towers < towerForms.length * 4 / 3 ? (towers % 4 === 3 ? 'filler' : pair(towerForms[(towers - Math.floor(towers / 4)) % towerForms.length])) : null;
        if (tower) forceNextStyle(want); else forceNextStyle(pair(blockForms[blocks % blockForms.length]));
        // Inside the grid, a lot takes its whole 60 m of frontage and reaches the middle of the block (see deepLot);
        // facing out from the ring, where the land beyond is the region's, it keeps the standard lot.
        const kind = tower ? 'tower' : 'apartments', seed = 4000 + k++ * 7919, std = planBuilding(net, kind, seg, t, side, seed);
        const c = centreOf(std), inGrid = c.x > XS[0] && c.x < XS[6] && c.y > YS[0] && c.y < YS[6];
        if (tower) forceNextStyle(want); else forceNextStyle(pair(blockForms[blocks % blockForms.length]));
        const b = inGrid ? deepLot(net, kind, seg, t, side, 58, seed, [...w.buildings.values()]) : blocked(net, std, w.buildings.values()) ? null : std;
        forceNextStyle(null);
        if (!b) continue;
        w.place(b);
        if (tower) towers++; else blocks++;
      }
    }
    const m = net.pointAt(seg, 0.5);
    if (zoneable(seg)) setZone(seg, 0, Math.hypot(m.x - DOWNTOWN.x, m.y - DOWNTOWN.y) < 330 ? 'office' : 'res-high');
  }
  // Infill: a downtown has no vacant lots. Whatever frontage the big buildings left (corners, the gaps between
  // them) is measured and built on to fit: shopfronts and walk-up flats come in any width from 10 m, and a
  // terrace of rowhouses takes a 30 m gap now and then. The widest thing that fits goes in, so little is left over.
  const kinds = ['storefront', 'walkup', 'storefront', 'rowhouse', 'walkup'] as const;
  for (const seg of [...net.segs.values()]) {
    if (before.has(seg.id)) continue;
    const f = frontageOf(net, seg, idx), mid = net.pointAt(seg, 0.5);
    const near = [...w.buildings.values()].filter((b) => Math.hypot(b.ox - mid.x, b.oy - mid.y) < f.len / 2 + 110);
    for (const side of [1, -1] as const) {
      for (let d = GAP_EDGE; d < f.len - GAP_EDGE;) {
        const kind = kinds[k % kinds.length];
        const b = widestFit(net, kind, seg, side, f, d, 9000 + k++ * 7919, near);
        if (!b) { d += 4; continue; }
        if (kind !== 'storefront') b.cars = 0.2; // homes between office towers: most who live in them walk
        w.place(b);
        near.push(b);
        d += b.w + 0.5;
      }
    }
  }
  // Every crossing gives way by road rank, no lights: measured, a grid of signals this tight loses a third of its speed.
  for (const n of net.nodes.values()) if (n.x >= XS[0] - 1 && n.x <= XS[6] + 1 && n.y >= YS[0] - 1 && n.y <= YS[6] + 1 && net.segsAt(n.id).length >= 3) n.control = 'priority';
  net.version++;
  w.downtownDesign = DOWNTOWN_DESIGN;
}

/** The regional avenues carry every suburb's commuters: three lanes each way at least (anyone may add more). */
function widenRegionalAvenues(w: World): void {
  const net = w.net;
  for (const sg of [...net.segs.values()]) {
    const m = net.pointAt(sg, 0.5);
    const outside = m.x < XS[0] || m.x > XS[6] || m.y < YS[0] || m.y > YS[6];
    if (sg.type === 'avenue' && outside && (Math.abs(m.y - DOWNTOWN.y) < 2 || Math.abs(m.x - DOWNTOWN.x) < 2) && sg.lanes < 3) net.setLanes(sg.id, 3);
  }
}

/**
 * Replace the downtown of a saved region with the current design: everything
 * inside the grid goes (roads, buildings) and is built again. The rest of the
 * region, and everybody's land, is untouched. Returns false (and changes
 * nothing) if a player holds land inside it.
 */
export function rebuildDowntown(w: World): boolean {
  locate();
  const inside = (x: number, y: number, pad = 0) => x > XS[0] - pad && x < XS[6] + pad && y > YS[0] - pad && y < YS[6] + pad;
  if (w.plots) for (const k of w.plots.owner.keys()) { const c = w.plots.corner(k); if (inside(c.x + 250, c.y + 250, -1)) return false; }
  for (const b of [...w.buildings.values()]) if (inside(b.ox + b.vx * b.d / 2, b.oy + b.vy * b.d / 2, 60)) w.buildings.delete(b.id);
  for (const s of [...w.net.segs.values()]) { const p = w.net.pointAt(s, 0.5); if (inside(p.x, p.y, 1)) w.net.removeSeg(s.id); }
  w.routes = w.routes.filter((r) => !r.stops.some((p) => inside(p.x, p.y, 1)));
  // The four regional avenues end at the old grid's edge. Take up each one's last piece and lay it again once the
  // new grid is down, so that it joins the ring properly.
  const stubs: { c: ReturnType<typeof straight>; type: RoadTypeId; lanes: number; bridge?: string }[] = [];
  for (const g of GATES) {
    const n = w.net.nearestNode(g, 2);
    if (!n) continue;
    for (const s of w.net.segsAt(n.id)) { stubs.push({ c: w.net.cubic(s), type: s.type, lanes: s.lanes }); w.net.removeSeg(s.id); }
  }
  buildDowntown(w);
  for (const st of stubs) for (const id of w.addRoad(st.c, st.type, 0)) w.net.setLanes(id, st.lanes);
  for (const n of w.net.nodes.values()) if (atGate(n)) n.control = 'priority';
  widenRegionalAvenues(w);
  splitAtPlotBorders(w.net);
  w.commit();
  return true;
}

export function buildRegion(w: World): void {
  const net = w.net;
  const P = (x: number, y: number) => ({ x, y });
  const xs = XS, ys = YS;
  buildDowntown(w);

  // Out to the edges of the map: an avenue each way (bridging whatever water is in the way) and a highway to the west.
  w.addRoad(straight(P(xs[0], 0), P(-4700, 0)), 'avenue', 0);
  w.addRoad(straight(P(xs[6], 0), P(4300, 0)), 'avenue', 0);
  w.addRoad(straight(P(DOWNTOWN.x, ys[6]), P(DOWNTOWN.x, 4300)), 'avenue', 0);
  w.addRoad(straight(P(DOWNTOWN.x, ys[0]), P(DOWNTOWN.x, -4700)), 'avenue', 0);
  widenRegionalAvenues(w);
  for (const n of net.nodes.values()) if (atGate(n)) n.control = 'priority';
  w.addRoad(straight(P(-2000, -4700), P(-2000, 4700)), 'highway', 1);
  const plan = w.planInterchange('diamond', P(-2000, 0), false);
  if (typeof plan !== 'string') w.buildInterchange(plan);
  // Utilities for the city as it stands, out along the south avenue: enough of each kind to cover what's built.
  w.plots = new Plots();
  let v = -1250;
  for (const [kind, each] of [['power', UTILITIES.power.capacity], ['waterworks', UTILITIES.water.capacity], ['landfill', UTILITIES.waste.capacity], ['sewage', UTILITIES.sewage.capacity]] as const) {
    let need = 0;
    for (const b of w.buildings.values()) need += b.households + b.jobs / 4;
    for (let n = Math.ceil((need * 1.15) / each); n > 0; n--, v -= 170) {
      const plan = w.planAt(kind, P(DOWNTOWN.x + (n % 2 ? 60 : -60), v));
      if (plan?.ok) w.place(plan.b);
    }
  }
  // Schools for its households, the same way: elementary schools and high schools (a college is for the players to build).
  for (const [kind, each] of [['primary', SEATS.primary], ['school', SEATS.school]] as const) {
    let need = 0;
    for (const b of w.buildings.values()) if (isHome(b.kind)) need += b.households;
    for (let n = Math.ceil(need / each); n > 0; n--, v -= 170) {
      const plan = w.planAt(kind, P(DOWNTOWN.x + (n % 2 ? 60 : -60), v));
      if (plan?.ok) w.place(plan.b);
    }
  }
  // The long avenues are cut at plot borders, so the frontage along each plot is zoned (and built on) separately.
  splitAtPlotBorders(net);
  w.living.survey(new Map());
  w.commit();
}

/**
 * A region saved before sewage works and elementary schools existed has none, and every home there
 * would lose desirability to it at once. Give it what a new region starts with: enough of each to
 * serve what stands, out along the south avenue below downtown, on land nobody holds. Kinds it
 * already has are left alone. Returns how many were built.
 */
export function addMissingServices(w: World): number {
  if (!w.plots || mapId() !== 'region') return 0; // (the south avenue below is the region's)
  const has = new Set([...w.buildings.values()].map((b) => b.kind));
  let units = 0, homes = 0;
  for (const b of w.buildings.values()) { units += b.households + b.jobs / 4; if (isHome(b.kind)) homes += b.households; }
  const want: [BuildingKind, number][] = [];
  if (!has.has('sewage')) want.push(['sewage', Math.ceil((units * 1.15) / UTILITIES.sewage.capacity)]);
  if (!has.has('primary')) want.push(['primary', Math.ceil(homes / SEATS.primary)]);
  if (!has.has('school')) want.push(['school', Math.ceil(homes / SEATS.school)]);
  let built = 0, v = -1250, side = 1;
  for (const [kind, n] of want) {
    for (let k = 0; k < n && v > -4600;) {
      const plan = w.planAt(kind, { x: DOWNTOWN.x + side * 60, y: v });
      if (plan?.ok && !w.plots.ownerAt(centreOf(plan.b))) { w.place(plan.b); built++; k++; }
      if (side < 0) v -= 170;
      side = -side;
    }
  }
  if (built) { w.living.survey(new Map()); w.commit(); }
  return built;
}


/**
 * New York on day one (the online world's other map, see maps.ts and nyc.ts): Manhattan street by street, built
 * up and with its subway and railways (manhattan.ts), and off the island the regional avenues nobody owns
 * (NYC_SHARED_ROADS), each three lanes each way, bridging the rivers and the Narrows on the way. The utilities
 * and schools it needs stand out in the Meadowlands along the crosstown avenue west, where the Jersey side keeps
 * its power stations and its landfill. Everything else is the players'.
 */
export function buildNYC(w: World): void {
  const net = w.net;
  for (const line of nycSharedRoads()) {
    for (let i = 0; i < line.length - 1; i++) {
      for (const id of w.addRoad(straight(line[i], line[i + 1]), 'avenue', 0)) if (net.segs.has(id)) net.setLanes(id, 3);
    }
  }
  buildManhattan(w);
  w.plots = new Plots();
  nycServices(w);
  splitAtPlotBorders(net);
  w.living.survey(new Map());
  w.commit();
}

/**
 * Utilities and schools enough for New York as it stands, less what it has (anybody's): alternating sides of the
 * Meadowlands stretch of the crosstown avenue west, 170 m apart, and on along it towards Newark when that is
 * full, on land nobody holds. Returns how many were built.
 */
export function nycServices(w: World): number {
  const stretches = [[fromLonLat(-74.07, 40.75), fromLonLat(-74.17, 40.735)], [fromLonLat(-74.17, 40.735), fromLonLat(-74.255, 40.73)]];
  let k = 0, d = 400, side = 1, built = 0;
  const place = (kind: BuildingKind): boolean => {
    for (; k < stretches.length; k++, d = 200) {
      const [a, b] = stretches[k], len = Math.hypot(b.x - a.x, b.y - a.y), ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
      for (; d < len - 200; d += 85, side = -side) {
        const plan = w.planAt(kind, { x: a.x + ux * d - uy * side * 60, y: a.y + uy * d + ux * side * 60 });
        if (plan?.ok && !w.plots?.ownerAt(centreOf(plan.b))) { w.place(plan.b); built++; d += 85; side = -side; return true; }
      }
    }
    return false;
  };
  let units = 0, homes = 0;
  const have: Partial<Record<BuildingKind, number>> = {};
  for (const b of w.buildings.values()) { units += b.households + b.jobs / 4; if (isHome(b.kind)) homes += b.households; have[b.kind] = (have[b.kind] ?? 0) + 1; }
  for (const [kind, each] of [['power', UTILITIES.power.capacity], ['waterworks', UTILITIES.water.capacity], ['landfill', UTILITIES.waste.capacity], ['sewage', UTILITIES.sewage.capacity]] as const) {
    for (let n = Math.ceil((units * 1.15) / each) - (have[kind] ?? 0); n > 0; n--) if (!place(kind)) break;
  }
  for (const [kind, each] of [['primary', SEATS.primary], ['school', SEATS.school]] as const) {
    for (let n = Math.ceil(homes / each) - (have[kind] ?? 0); n > 0; n--) if (!place(kind)) break;
  }
  return built;
}

/**
 * Bring a New York world saved with an older Manhattan (the first New York's: a downtown grid in Midtown and
 * the regional avenues straight across the island) up to the current one: everything on the island, and the
 * old shared roads' crossings from it, goes and is built again (manhattan.ts), and the utilities and schools it
 * now needs are added. Land a player holds is left exactly as it is, and nothing new is built on it. Returns
 * false (changing nothing) if the world is not on the New York map or has the current Manhattan already.
 */
export function rebuildManhattan(w: World): boolean {
  if (mapId() !== 'nyc' || w.manhattanDesign >= MANHATTAN_DESIGN) return false;
  const net = w.net, held = (p: { x: number; y: number }) => !!w.plots?.ownerAt(p);
  const keep = (p: { x: number; y: number }) => !held(p);
  const old = NYC_OLD_MANHATTAN_ROADS.map((line) => line.map(([lon, lat]) => fromLonLat(lon, lat)));
  const onOld = (p: { x: number; y: number }) => old.some((line) => line.some((a, i) => {
    const b = line[i + 1];
    if (!b) return false;
    const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L));
    return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) < 12;
  }));
  // The island's buildings, its roads (and the old crossings from it), and the routes that stopped on it (but not a player's subway).
  for (const b of [...w.buildings.values()]) { const c = centreOf(b); if (onManhattan(c) && keep(c)) w.buildings.delete(b.id); }
  for (const s of [...net.segs.values()]) {
    const a = net.nodes.get(s.a)!, b = net.nodes.get(s.b)!, m = net.pointAt(s, 0.5);
    if (held(m)) continue;
    if (onManhattan(a) || onManhattan(b) || onManhattan(m) || onOld(m)) net.removeSeg(s.id);
  }
  w.routes = w.routes.filter((r) => (r.owner && r.metro) || !r.stops.some((p) => onManhattan(p)));
  buildManhattan(w, keep);
  nycServices(w);
  splitAtPlotBorders(net);
  w.living.survey(new Map());
  w.commit();
  return true;
}
