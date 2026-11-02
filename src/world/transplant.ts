import { MAP_HALF } from '../config';
import { bez, straight, type Cubic, type V2 } from '../net/geometry';
import type { RNode, RSeg } from '../net/network';
import type { Building } from './buildings';
import type { FoliageStamp } from './foliage';
import type { HillStamp } from './hills';
import { MAPS, setMap } from './maps';
import { fromLonLat, nycSharedRoads, onStatenIsland, toLonLat } from './nyc';
import { PLOT, plotsOnSharedRoads } from './plots';
import { buildNYC } from './region';
import { fromSave, toSave, type SaveData } from './save';
import { waterDepth, waterSpans, type Stamp } from './water';
import { World } from './world';

/**
 * Moving towns from one world onto Staten Island in a new New York world (the shared world going from the
 * region to New York, keeping some players' towns). Each player's land is taken in its connected pieces
 * (plots touching side by side), and each piece moves whole: its plots, the roads on them and along their
 * edges, the buildings, junction controls, zoning, and the ground the player shaped there, turned by a
 * quarter turn if that fits better and moved by whole plots, so the plot grid still lines up. Pieces land on
 * dry Staten Island plots, apart from each other, next to one of the regional avenues, and an avenue is laid
 * from the piece's nearest dead end (or road) to it. The players keep their ids (and so their accounts),
 * their money and influence, and their towns' tiers and requests. Everybody else, and everything else, is
 * left behind (in the backup the server takes first).
 */

export interface TransplantReport {
  players: {
    id: string;
    groups: { plots: number; buildings: number; roads: number; turned: number; lon: number; lat: number; connector: number }[];
    /** Things that could not come: buildings whose road did not come with them. */
    left: { buildings: number };
  }[];
}

const quarter = (r: number, v: V2): V2 => { let x = v.x, y = v.y; for (let k = 0; k < r; k++) [x, y] = [-y, x]; return { x, y }; };

interface Group { player: string; cells: number[] }

/** A player's plots in pieces that touch side by side (plot indices on a grid `n` a side). */
function groupsOf(player: string, owned: number[], n: number): Group[] {
  const left = new Set(owned), out: Group[] = [];
  for (const k of owned) {
    if (!left.has(k)) continue;
    const cells: number[] = [], todo = [k];
    left.delete(k);
    while (todo.length) {
      const c = todo.pop()!;
      cells.push(c);
      const i = c % n, j = Math.floor(c / n);
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const q = (j + b) * n + i + a;
        if (i + a >= 0 && i + a < n && j + b >= 0 && j + b < n && left.has(q)) { left.delete(q); todo.push(q); }
      }
    }
    out.push({ player, cells });
  }
  return out;
}

/**
 * Build a New York world holding the given players' towns from `src` (a save on any map), on Staten Island.
 * Leaves the current map as New York.
 */
export function transplantToNYC(src: SaveData, players: string[]): { save: SaveData; report: TransplantReport } {
  const srcHalf = (src.mapRecord ?? MAPS[src.map ?? 'region']).half, sn = Math.round((srcHalf * 2) / PLOT);
  const srcCorner = (k: number): V2 => ({ x: -srcHalf + (k % sn) * PLOT, y: -srcHalf + Math.floor(k / sn) * PLOT });
  const srcPlot = (p: V2) => { const i = Math.floor((p.x + srcHalf) / PLOT), j = Math.floor((p.y + srcHalf) / PLOT); return i < 0 || j < 0 || i >= sn || j >= sn ? -1 : j * sn + i; };
  const owners = new Map((src.world.plots?.owner ?? []) as [number, string][]);
  const nodes = new Map(src.net.nodes.map((n) => [n.id, n]));
  const cubicOf = (s: RSeg): Cubic => { const a = nodes.get(s.a)!, b = nodes.get(s.b)!; return { p0: { x: a.x, y: a.y }, p1: s.c1, p2: s.c2, p3: { x: b.x, y: b.y } }; };

  // ---- the new world, and where the pieces may go
  setMap('nyc');
  const base = new World();
  buildNYC(base);
  const H = MAP_HALF, n = Math.round((H * 2) / PLOT), corner = (k: number): V2 => ({ x: -H + (k % n) * PLOT, y: -H + Math.floor(k / n) * PLOT });
  const shared = plotsOnSharedRoads();
  const dry = new Map<number, boolean>();
  const usable = (k: number) => {
    if (!dry.has(k)) {
      const c = corner(k);
      let ok = !shared.has(k);
      for (let a = 0; a < 5 && ok; a++) for (let b = 0; b < 5 && ok; b++) {
        const p = { x: c.x + (a + 0.5) * PLOT / 5, y: c.y + (b + 0.5) * PLOT / 5 };
        ok = onStatenIsland(p) && waterDepth(p.x, p.y) < -3;
      }
      dry.set(k, ok);
    }
    return dry.get(k)!;
  };
  const taken = new Set<number>();
  const anchor = fromLonLat(-74.12, 40.59); // (the middle of the island: pieces gather round it)

  const groups = players.flatMap((p) => groupsOf(p, [...owners].filter(([, who]) => who === p).map(([k]) => k), sn)).sort((a, b) => b.cells.length - a.cells.length);
  const report: TransplantReport = { players: players.map((id) => ({ id, groups: [], left: { buildings: 0 } })) };
  const segsOut: RSeg[] = [], nodesOut: RNode[] = [], buildingsOut: Building[] = [];
  const terrain: Stamp[] = [], hills: HillStamp[] = [], foliage: FoliageStamp[] = [];
  const ownerOut: [number, string][] = [];
  let nextId = Math.max(0, ...base.net.snapshot().nodes.map((x) => x.id), ...base.net.snapshot().segs.map((x) => x.id)) + 1;
  let nextBuilding = Math.max(0, ...[...base.buildings.keys()]) + 1;
  const usedSegs = new Set<number>(), usedBuildings = new Set<number>();
  const placed: { group: Group; nodes: number[] }[] = [];

  for (const g of groups) {
    const cs = g.cells.map(srcCorner), x0 = Math.min(...cs.map((c) => c.x)), y0 = Math.min(...cs.map((c) => c.y));
    const W = Math.max(...cs.map((c) => c.x)) + PLOT - x0, Hh = Math.max(...cs.map((c) => c.y)) + PLOT - y0;
    // Where it could go: every quarter turn, every whole-plot offset over the island; the nearest the middle wins.
    let best: { r: number; I: number; J: number; score: number; cells: number[] } | null = null;
    for (let r = 0; r < 4; r++) {
      const rw = r % 2 ? Hh : W, rh = r % 2 ? W : Hh;
      // A source point's place in the turned piece, from the piece's south-west corner.
      const turn = (p: V2): V2 => { const q = quarter(r, { x: p.x - x0, y: p.y - y0 }); return { x: q.x + (r === 1 || r === 2 ? rw : 0), y: q.y + (r === 2 || r === 3 ? rh : 0) }; };
      const rel = cs.map((c) => { const q = turn({ x: c.x + PLOT / 2, y: c.y + PLOT / 2 }); return [Math.floor(q.x / PLOT), Math.floor(q.y / PLOT)]; });
      for (let J = 0; J + rh / PLOT <= n; J++) for (let I = 0; I + rw / PLOT <= n; I++) {
        const c0 = corner(J * n + I);
        if (Math.hypot(c0.x - anchor.x, c0.y - anchor.y) > 12000) continue;
        const cells = rel.map(([a, b]) => (J + b) * n + I + a);
        if (!cells.every(usable)) continue;
        // Apart from the pieces already placed (a plot's gap all round), and touching a plot a regional avenue crosses.
        const near = (k: number, d: number[][]) => d.map(([a, b]) => k + b * n + a);
        const all8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
        if (cells.some((k) => taken.has(k) || near(k, all8).some((q) => taken.has(q)))) continue;
        if (!cells.some((k) => near(k, all8.slice(0, 4)).some((q) => shared.has(q)))) continue;
        const score = Math.hypot(c0.x + rw / 2 - anchor.x, c0.y + rh / 2 - anchor.y);
        if (!best || score < best.score) best = { r, I, J, score, cells };
      }
    }
    if (!best) throw new Error(`No room on Staten Island for a piece of ${g.cells.length} plots.`);
    const { r, I, J } = best, rw = r % 2 ? Hh : W, rh = r % 2 ? W : Hh, at = corner(J * n + I);
    const move = (p: V2): V2 => { const q = quarter(r, { x: p.x - x0, y: p.y - y0 }); return { x: q.x + (r === 1 || r === 2 ? rw : 0) + at.x, y: q.y + (r === 2 || r === 3 ? rh : 0) + at.y }; };
    const spin = (v: V2): V2 => quarter(r, v);
    for (const k of best.cells) { taken.add(k); ownerOut.push([k, g.player]); }

    // What stands on the piece: roads on it or along its edges, the buildings on it, the ground shaped there.
    const cellSet = new Set(g.cells);
    const on = (p: V2, pad = 0) => [[0, 0], [pad, 0], [-pad, 0], [0, pad], [0, -pad]].some(([a, b]) => cellSet.has(srcPlot({ x: p.x + a, y: p.y + b })));
    const segIds = new Map<number, number>(), nodeIds = new Map<number, number>();
    let roads = 0, built = 0;
    // (and the road any building on it fronts, even where that road runs on past the piece's edge)
    const fronted = new Set(src.buildings.filter((b) => !usedBuildings.has(b.id) && on({ x: b.ox + b.vx * b.d / 2, y: b.oy + b.vy * b.d / 2 })).map((b) => b.access?.seg));
    for (const s of src.net.segs) {
      if (usedSegs.has(s.id) || !(on(bez(cubicOf(s), 0.5), 15) || fronted.has(s.id))) continue;
      usedSegs.add(s.id);
      for (const id of [s.a, s.b]) if (!nodeIds.has(id)) {
        const o = nodes.get(id)!, q = move(o);
        nodeIds.set(id, nextId);
        nodesOut.push({ ...o, id: nextId++, x: q.x, y: q.y });
      }
      const c: RSeg = { ...s, id: nextId++, a: nodeIds.get(s.a)!, b: nodeIds.get(s.b)!, c1: move(s.c1), c2: move(s.c2) };
      if (s.port) c.port = { ...(s.port.a ? { a: spin(s.port.a) } : {}), ...(s.port.b ? { b: spin(s.port.b) } : {}) };
      segIds.set(s.id, c.id);
      segsOut.push(c);
      roads++;
    }
    // (a bridge whose water stayed behind is a road on the ground again)
    for (const s of segsOut.slice(segsOut.length - roads)) {
      if (!s.bridge) continue;
      const a = nodesOut.find((x) => x.id === s.a)!, b = nodesOut.find((x) => x.id === s.b)!;
      if (!waterSpans({ p0: a, p1: s.c1, p2: s.c2, p3: b }).length) delete s.bridge;
    }
    const mine = report.players.find((p) => p.id === g.player)!;
    for (const b of src.buildings) {
      if (usedBuildings.has(b.id) || !on({ x: b.ox + b.vx * b.d / 2, y: b.oy + b.vy * b.d / 2 })) continue;
      usedBuildings.add(b.id);
      if (b.access && !segIds.has(b.access.seg)) { mine.left.buildings++; continue; }
      const o = move({ x: b.ox, y: b.oy }), u = spin({ x: b.ux, y: b.uy }), v = spin({ x: b.vx, y: b.vy });
      const space = <T extends { x: number; y: number; a: number }>(s: T): T => { const q = move(s); return { ...s, x: q.x, y: q.y, a: s.a + (r * Math.PI) / 2 }; };
      const nb: Building = { ...b, id: nextBuilding++, ox: o.x, oy: o.y, ux: u.x, uy: u.y, vx: v.x, vy: v.y, spaces: b.spaces.map(space), ...(b.queue ? { queue: b.queue.map(space) } : {}) };
      if (b.access) { const q = move(b.access); nb.access = { ...b.access, seg: segIds.get(b.access.seg)!, x: q.x, y: q.y }; }
      buildingsOut.push(nb);
      built++;
    }
    for (const s of src.world.terrain ?? []) if (on(s)) terrain.push({ ...s, ...move(s) });
    for (const s of src.world.hills ?? []) if (on(s)) hills.push({ ...s, ...move(s) });
    for (const s of src.world.foliage ?? []) if (on(s)) foliage.push({ ...s, ...move(s) });
    const mid = toLonLat({ x: at.x + rw / 2, y: at.y + rh / 2 });
    mine.groups.push({ plots: g.cells.length, buildings: built, roads, turned: r * 90, lon: +mid.lon.toFixed(4), lat: +mid.lat.toFixed(4), connector: 0 });
    placed.push({ group: g, nodes: [...nodeIds.values()] });
  }

  // ---- the new world's save, with the pieces in it
  const d = JSON.parse(JSON.stringify(toSave(base, 'region', src.clock))) as SaveData;
  d.net = { nodes: [...d.net.nodes, ...nodesOut], segs: [...d.net.segs, ...segsOut] };
  d.buildings = [...d.buildings, ...buildingsOut];
  const sp = src.world.plots!;
  const pick = <T,>(list: [string, T][] | undefined) => (list ?? []).filter(([id]) => players.includes(id));
  d.world.plots = { me: players[0], owner: ownerOut, influences: pick(sp.influences), cashes: pick(sp.cashes), away: pick(sp.away) };
  d.world.goals = [...(d.world.goals ?? []), ...pick(src.world.goals)];
  d.world.terrain = terrain;
  d.world.hills = hills;
  d.world.foliage = foliage;

  // ---- each piece joined to a regional avenue: from its nearest dead end (or, failing that, its nearest road)
  const w = new World();
  fromSave(JSON.parse(JSON.stringify(d)) as SaveData, w);
  const avenue: V2[] = [];
  for (const line of nycSharedRoads()) for (let i = 0; i < line.length - 1; i++) {
    const a = line[i], b = line[i + 1], k = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 20);
    for (let q = 0; q <= k; q++) avenue.push({ x: a.x + ((b.x - a.x) * q) / k, y: a.y + ((b.y - a.y) * q) / k });
  }
  placed.forEach(({ group, nodes: ids }, gi) => {
    let best: { from: V2; to: V2; d: number } | null = null;
    for (const id of ids) {
      const node = w.net.nodes.get(id);
      if (!node || node.level !== 0) continue;
      const deadEnd = w.net.segsAt(id).length === 1;
      for (const p of avenue) {
        const dd = Math.hypot(p.x - node.x, p.y - node.y) + (deadEnd ? 0 : 300);
        if (!best || dd < best.d) best = { from: { x: node.x, y: node.y }, to: p, d: dd };
      }
    }
    if (!best) return;
    const len = Math.hypot(best.to.x - best.from.x, best.to.y - best.from.y);
    if (len > 8) w.addRoad(straight(best.from, best.to), 'avenue', 0);
    const mine = report.players.find((p) => p.id === group.player)!;
    mine.groups[groups.filter((x, k) => x.player === group.player && k < gi).length].connector = Math.round(len);
  });
  w.commit();
  return { save: toSave(w, 'region', src.clock), report };
}
