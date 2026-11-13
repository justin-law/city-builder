import { straight, type V2 } from '../net/geometry';
import type { RoadTypeId } from '../net/roadTypes';
import { indexNet, sampleShape, segShape } from '../net/shape';
import { APARTMENT_FORMS, blocked, centreOf, forceNextStyle, isHome, isSchool, isUtility, planBuilding, TOWER_FORMS, type Building, type BuildingKind } from './buildings';
import type { World } from './world';
import { SEATS, UTILITIES } from './living';
import { deepLot, frontageOf, GAP_EDGE, widestFit } from './infill';
import { DOWNTOWN, PLOT, Plots, splitAtPlotBorders } from './plots';
import { setZone, zoneable } from './zoning';
import { currentMap, MAPS, mapId, setMap } from './maps';
import { moveToTrueScale } from './nycScale';
import { moveToPlane } from './nycPlane';
import { fromSave, toSave, type SaveData } from './save';
import { setHills } from './hills';
import { fromLonLat, LAND, NYC_MANHATTAN_CROSSINGS, NYC_MANHATTAN_PIECES, nycSharedRoads } from './nyc';
import { foliageStamps, setFoliage } from './foliage';
import { buildManhattan, MANHATTAN_FULL } from './manhattan';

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
 * nothing) if a player holds land inside it, or placed a building there by hand.
 */
export function rebuildDowntown(w: World): boolean {
  locate();
  const inside = (x: number, y: number, pad = 0) => x > XS[0] - pad && x < XS[6] + pad && y > YS[0] - pad && y < YS[6] + pad;
  if (w.plots) for (const k of w.plots.owner.keys()) { const c = w.plots.corner(k); if (inside(c.x + 250, c.y + 250, -1)) return false; }
  // (nor if anyone has placed a building there by hand: it stands until they bulldoze it)
  for (const b of w.buildings.values()) if (b.handPlaced && inside(b.ox + b.vx * b.d / 2, b.oy + b.vy * b.d / 2, 60)) return false;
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
  widenRegionalAvenues(w);
  splitAtPlotBorders(w.net);
  w.commit();
  return true;
}

/**
 * What a new world starts with, by the water its map's record names; a map whose water has none of these starts empty.
 * New York at the Earth's scale is made as every New York was, then moved the way a saved one is, so both come out the same.
 */
const STARTS: Record<string, (w: World) => void> = {
  region: (w) => buildRegion(w),
  nyc: (w) => buildNYC(w),
  'nyc-true': (w) => buildTrueNYC(w),
  'nyc-plane': (w) => buildPlaneNYC(w),
};
/** A new New York at the Earth's scale, and leaves the map on it. */
export function buildTrueNYC(w: World, opts: { fullManhattan?: boolean } = {}): void {
  setMap(MAPS.nyc);
  buildNYC(w, opts);
  const d = JSON.parse(JSON.stringify(toSave(w, 'region', 0))) as SaveData;
  const report = moveToTrueScale(d, { even: !!opts.fullManhattan, bridges: true });
  for (const warning of report.warnings) console.warn(warning);
  fromSave(d, w);
  w.bridgeCrossings(report.toBridge);
  w.commit();
}
/** A new New York in its cell of the plane, and leaves the map on it. */
export function buildPlaneNYC(w: World, opts: { fullManhattan?: boolean } = {}): void {
  buildTrueNYC(w, opts);
  const d = JSON.parse(JSON.stringify(toSave(w, 'region', 0))) as SaveData;
  moveToPlane(d); // (a new New York has nothing near enough to the border to come out past it)
  fromSave(d, w);
  w.commit();
}
export function buildStart(w: World): void {
  const start = STARTS[currentMap().water];
  if (start) { start(w); return; }
  setHills([]); // (water on flat land: see docs/TERRAIN_GEN.md)
  w.plots = new Plots();
  w.living.survey(new Map());
  w.commit();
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
 * New York on day one (the online world's other map, see maps.ts and nyc.ts): the same downtown as the
 * region's, standing in Midtown, and the regional avenues nobody owns (NYC_SHARED_ROADS), each three lanes
 * each way, bridging the rivers and the Narrows on the way. The utilities and schools it needs stand out
 * in the Meadowlands along the crosstown avenue west, where the Jersey side keeps its power stations
 * and its landfill. Everything else is the players'. This is the online world's New York.
 *
 * With fullManhattan, Manhattan street by street instead of the downtown (manhattan.ts): the 1811 grid, about
 * 14,000 buildings, the bridges and tunnels, the subway and railways (nycTransit.ts), and the utilities and
 * schools all that needs. Far heavier (a 28 MB save, and some 35 s to build): a map of its own, not online.
 */
export function buildNYC(w: World, opts: { fullManhattan?: boolean } = {}): void {
  if (opts.fullManhattan) { buildFullNYC(w); return; }
  buildDowntown(w);
  const net = w.net;
  for (const raw of nycSharedRoads()) {
    const line = raw.map((p) => GATES.find((g) => Math.hypot(g.x - p.x, g.y - p.y) < 30) ?? p); // (meeting the ring exactly at its gates)
    for (let i = 0; i < line.length - 1; i++) {
      for (const id of w.addRoad(straight(line[i], line[i + 1]), 'avenue', 0)) if (net.segs.has(id)) net.setLanes(id, 3);
    }
  }
  w.plots = new Plots();
  nycServices(w);
  w.manhattanDesign = MANHATTAN_FIRST_AGAIN;
  splitAtPlotBorders(net);
  w.living.survey(new Map());
  w.commit();
}

/**
 * Utilities and schools for what nobody holds in New York (downtown, on day one): alternating sides of the
 * Meadowlands stretch of the crosstown avenue west, 170 m apart, on land nobody holds.
 */
function nycServices(w: World): void {
  const a = fromLonLat(-74.07, 40.75), b = fromLonLat(-74.17, 40.735), len = Math.hypot(b.x - a.x, b.y - a.y);
  const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
  const held = (p: { x: number; y: number }) => !!w.plots?.ownerAt(p);
  let d = 400, side = 1;
  const place = (kind: BuildingKind): boolean => {
    for (; d < len - 200; d += 85, side = -side) {
      const plan = w.planAt(kind, { x: a.x + ux * d - uy * side * 60, y: a.y + uy * d + ux * side * 60 });
      if (plan?.ok && !held(centreOf(plan.b))) { w.place(plan.b); d += 85; side = -side; return true; }
    }
    return false;
  };
  // (a building on a player's land by its front or its middle is theirs: a house at the edge of a plot reaches past it)
  const shared = () => [...w.buildings.values()].filter((b) => !held(centreOf(b)) && !held({ x: b.ox, y: b.oy }));
  const units = () => { let n = 0; for (const b of shared()) n += b.households + b.jobs / 4; return n; };
  const homes = () => { let n = 0; for (const b of shared()) if (isHome(b.kind)) n += b.households; return n; };
  for (const [kind, each] of [['power', UTILITIES.power.capacity], ['waterworks', UTILITIES.water.capacity], ['landfill', UTILITIES.waste.capacity], ['sewage', UTILITIES.sewage.capacity]] as const) {
    for (let n = Math.ceil((units() * 1.15) / each); n > 0; n--) if (!place(kind)) break;
  }
  for (const [kind, each] of [['primary', SEATS.primary], ['school', SEATS.school]] as const) {
    for (let n = Math.ceil(homes() / each); n > 0; n--) if (!place(kind)) break;
  }
}

/** New York with the full Manhattan (see buildNYC): the shared roads off the island, then Manhattan street by street. */
function buildFullNYC(w: World): void {
  const net = w.net;
  for (const line of nycSharedRoads(true)) {
    for (let i = 0; i < line.length - 1; i++) {
      for (const id of w.addRoad(straight(line[i], line[i + 1]), 'avenue', 0)) if (net.segs.has(id)) net.setLanes(id, 3);
    }
  }
  buildManhattan(w);
  w.plots = new Plots();
  fullNycServices(w);
  splitAtPlotBorders(net);
  w.living.survey(new Map());
  w.commit();
}

/**
 * Utilities and schools enough for New York with the full Manhattan, less what it has: alternating sides of the
 * Meadowlands stretch of the crosstown avenue west, 170 m apart, and on along it towards Newark when that is
 * full, on land nobody holds. Returns how many were built.
 */
function fullNycServices(w: World): number {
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

/** World.manhattanDesign: 0, the first New York (never rebuilt); 1, Manhattan street by street as every New York's (2026-10-16 to 10-18); 2, the first one back; 3, built with the full Manhattan on purpose (MANHATTAN_FULL, manhattan.ts). */
export const MANHATTAN_STREET_BY_STREET = 1, MANHATTAN_FIRST_AGAIN = 2;
export { MANHATTAN_FULL };

/**
 * Put the first New York's Manhattan back in a world saved with the street-by-street one (manhattanDesign 1),
 * which made the shared world too heavy to play: everything nobody holds on the island goes (its streets,
 * highways and buildings, the parks' trees), with its bridges and tunnels, the subway and railway lines nobody
 * owns, and the utilities and schools nobody holds out in the Meadowlands; then downtown is
 * built again in Midtown, the shared roads laid across the island again, and the utilities and schools that
 * serve downtown put back in the Meadowlands. Land a player holds is left exactly as it is, and so is every
 * road off the island that was not Manhattan's (the shared roads, and those players laid between their
 * plots). Returns false, changing nothing, on any other world (a first New York, design 0, included), or when
 * a building somebody placed by hand stands among what would go.
 */
export function restoreFirstManhattan(w: World): boolean {
  if (mapId() !== 'nyc' || w.manhattanDesign !== MANHATTAN_STREET_BY_STREET) return false;
  locate();
  const net = w.net, held = (p: V2) => !!w.plots?.ownerAt(p);
  const toXY = (lines: [number, number][][]) => lines.map((line) => line.map(([lon, lat]) => fromLonLat(lon, lat)));
  const island = LAND.manhattan.map(([lon, lat]) => fromLonLat(lon, lat));
  const crossings = toXY(NYC_MANHATTAN_CROSSINGS), pieces = toXY(NYC_MANHATTAN_PIECES), lines = nycSharedRoads();
  const onIsland = (p: V2) => insidePolygon(p, island);
  const near = (lines: V2[][], p: V2, tol: number) => lines.some((line) => line.some((a, i) => i + 1 < line.length && distToLine(p, a, line[i + 1]) < tol));
  // (the utilities and schools New York had nobody held stood along the crosstown avenue west, in the Meadowlands and on towards Newark)
  const meadowlands = toXY([[[-74.07, 40.75], [-74.17, 40.735], [-74.255, 40.73]]]);
  const goes = (b: Building) => { const c = centreOf(b); return !held(c) && !held({ x: b.ox, y: b.oy }) && (onIsland(c) || ((isUtility(b.kind) || isSchool(b.kind)) && near(meadowlands, c, 200))); };
  // (a building placed there by hand stands until somebody bulldozes it: Manhattan is left as it is)
  if ([...w.buildings.values()].some((b) => b.handPlaced && goes(b))) return false;
  for (const b of [...w.buildings.values()]) if (goes(b)) w.buildings.delete(b.id);
  for (const s of [...net.segs.values()]) {
    const a = net.nodes.get(s.a)!, b = net.nodes.get(s.b)!, m = net.pointAt(s, 0.5);
    if (held(m)) continue;
    const manhattans = onIsland(a) || onIsland(b) || onIsland(m) || near(pieces, m, 12) || [a, b, m].every((p) => near(crossings, p, 12));
    if (manhattans) net.removeSeg(s.id);
    // (a shared road a crossing joined took the crossing's lanes where they met: three again)
    else if (s.type === 'avenue' && s.lanes !== 3 && (near(crossings, a, 12) || near(crossings, b, 12)) && [a, b, m].every((p) => near(lines, p, 3))) net.setLanes(s.id, 3);
  }
  setFoliage(foliageStamps().filter((f) => !onIsland(f) || held(f)));
  w.routes = w.routes.filter((r) => r.owner);
  // Downtown again in Midtown (unless somebody has come to hold land there), and the shared roads across the island to its gates.
  const inGrid = (x: number, y: number) => x > XS[0] - 1 && x < XS[6] + 1 && y > YS[0] - 1 && y < YS[6] + 1;
  const taken = !!w.plots && [...w.plots.owner.keys()].some((k) => { const c = w.plots!.corner(k); return inGrid(c.x + PLOT / 2, c.y + PLOT / 2); });
  if (!taken) buildDowntown(w);
  for (const raw of pieces) {
    const line = raw.map((p) => GATES.find((g) => Math.hypot(g.x - p.x, g.y - p.y) < 30) ?? p);
    for (let i = 0; i < line.length - 1; i++) {
      if (held(line[i]) || held(line[i + 1])) continue;
      for (const id of w.addRoad(straight(line[i], line[i + 1]), 'avenue', 0)) if (net.segs.has(id)) net.setLanes(id, 3);
    }
  }
  // A player's bus or tram route with a stop on a street that has gone goes too (their subway and railway lines stay).
  w.routes = w.routes.filter((r) => r.metro || r.stops.every((p) => net.nearestSeg(p, 20)));
  nycServices(w);
  w.manhattanDesign = MANHATTAN_FIRST_AGAIN;
  splitAtPlotBorders(net);
  w.living.survey(new Map());
  w.commit();
  return true;
}

function insidePolygon(p: V2, ring: V2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function distToLine(p: V2, a: V2, b: V2): number {
  const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
