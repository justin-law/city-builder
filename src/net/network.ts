import {
  bez, closest, curveIntersections, dist, quadToCubic, smoothstep, split, straight, type Cubic, type V2,
} from './geometry';
import { ROAD_TYPES, roadWidth, type RoadTypeId } from './roadTypes';
import { deckEnd, deckRun, runLift, tunnelDip, tunnelPortal, type BridgeStyle, type DeckWays } from './bridges';
import { cubicLength, isStraight, subCurve, tangent } from './geometry';
import { LEVEL_H } from '../config';
import { endSlopes, hermite } from './grade';
import { releaseAux } from './auxLanes';

export interface RNode {
  id: number;
  x: number;
  y: number;
  /** Elevation level (0 = ground). */
  level: number;
  /** Where a road leaves this cell of the plane for the next (world/plane.ts): traffic comes and goes here. */
  border?: true;
}

/** A road segment: a cubic Bézier from node a to node b. One-way roads run a→b. */
export interface RSeg {
  id: number;
  a: number;
  b: number;
  c1: V2;
  c2: V2;
  type: RoadTypeId;
  lanes: number;
  /** Set on the piece of road that spans water. */
  bridge?: BridgeStyle;
  /** A tunnel: the road dips underground between portal ramps at each end. */
  tunnel?: boolean;
  /** Frontage zoning per side (l = left of a→b, r = right); see world/zoning. */
  zones?: { l?: string; r?: string };
  /** Made one-way (not for highways, ramps or rings, which are anyway): 1 = a→b only, -1 = b→a. */
  oneWay?: 1 | -1;
  /** Highways: lanes of this piece that are a ramp's speed-change lane (see net/auxLanes), taken away with the ramp. */
  aux?: number;
  /**
   * Where this road really starts (a) or ends (b), as an offset from its node: a ramp at a gore leaves from beside
   * the highway's outer lane, not from the node on the highway's centreline (see net/auxLanes).
   */
  port?: { a?: V2; b?: V2 };
  /** Online: the player who built it (they may remove it again wherever it runs). */
  owner?: string;
  /** The shared world: when it was built (ms since 1970), for rolling an area back to how it was (see online/rollback.ts). */
  made?: number;
  /** The shared world: who zoned each side, and when (see online/shared.ts). */
  zoneBy?: { l?: [string, number]; r?: [string, number] };
  /**
   * A stacked road's upper deck: 1 for the second deck, 2 for the third (the bottom deck has none). Each deck
   * is a road of its own at its own height; this only says another deck of the same road runs under it, so it
   * stands on bents either side of the deck below rather than a pier through it, and rises with it over water.
   */
  deck?: number;
  /**
   * A link between two decks of a stacked road: a one-lane ramp inside the road's own width, from an inner lane
   * of one deck up or down to the next (see world/stackLinks). It has no supports of its own.
   */
  link?: boolean;
  /**
   * A deck cut into pieces for links (see world/stackLinks): the curve it was cut from and the part of it this
   * piece is, so that when the links go the pieces can be joined back into one, exactly (see join).
   */
  whole?: { c: Cubic; t0: number; t1: number };
  /** A stacked road's upper deck coming down onto its bottom deck where the stack ends (see world/stackEnds). */
  merge?: boolean;
  /** Only in what the simulation is sent: in a district with traffic calming (30 km/h), or with a heavy traffic ban. */
  calm?: boolean;
  noTrucks?: boolean;
}

export interface NetSnapshot {
  nodes: RNode[];
  segs: RSeg[];
}

/** Nodes and segments added or changed, and the ids of those gone (what a server's revision of the roads comes to). */
export interface NetEdit { nodes: RNode[]; segs: RSeg[]; nodesGone: number[]; segsGone: number[] }

/** How many revisions of the roads a network remembers the reach of (see changedSince). */
const EDITS_KEPT = 16;

/**
 * The shortest piece of ordinary road (street, avenue, stroad) that drawing may leave between two nodes, in metres:
 * the same as the shortest road that can be built (online/commands MIN_ROAD). Where a road would be cut, joined or
 * crossed nearer than this to a node already there, it goes to that node instead (see minPiece, splitSeg, addRoad,
 * tidyShort): pieces a few metres long squeezed junctions into each other, and the next road drawn there snapped
 * to the wrong one of two nodes side by side.
 */
export const MIN_SEG = 8;
/** Ordinary roads, which meet at grade: the ones kept free of short pieces (highways, ramps and rings have rules of their own). */
const AT_GRADE = new Set<RoadTypeId>(['street', 'avenue', 'stroad']);
export const atGrade = (t: RoadTypeId) => AT_GRADE.has(t);
/**
 * An ordinary road never joins a highway, wherever it is drawn: it passes over or under it, and the two are joined
 * only by ramps, which an interchange (the Connect tool, a junction pin, a ramp drawn by hand) builds when asked for.
 * Nor does it join a ramp partway along: ramps meet ordinary roads only at their own ends. This is the one rule for
 * where it crosses (firstCrossing), where its ends land (resolve, levelNear) and where the road tool snaps them
 * (input/squareUp.ts), in single player and on the server alike.
 */
const SEPARATE = new Set<RoadTypeId>(['highway', 'ramp']);
/** May a road of kind `type` join segment s partway along it (cutting it in two there)? */
export const mayCut = (type: RoadTypeId | undefined, s: RSeg): boolean => !type || !AT_GRADE.has(type) || !SEPARATE.has(s.type);
const SNAP = 6; // metres
const NONE: readonly RSeg[] = [];
const LEVEL_TOL = 0.4; // crossings closer than this in height become junctions

/** The editable road network (main thread). */
export class RoadNetwork {
  /** While it is set: each piece made by cutting another, and the piece it was first cut from. */
  halves: Map<number, number> | null = null;
  nodes = new Map<number, RNode>();
  segs = new Map<number, RSeg>();
  version = 0;
  private nextId = 1;

  static fromSnapshot(s: NetSnapshot): RoadNetwork {
    const n = new RoadNetwork();
    // (older saves kept a junction control a player had picked: control now follows the roads, see net/lanes)
    for (const { control: _, ...node } of s.nodes as (RNode & { control?: unknown })[]) n.nodes.set(node.id, node);
    for (const seg of s.segs) n.segs.set(seg.id, { ...seg, c1: { ...seg.c1 }, c2: { ...seg.c2 } });
    n.nextId = Math.max(0, ...s.nodes.map((x) => x.id), ...s.segs.map((x) => x.id)) + 1;
    return n;
  }

  snapshot(): NetSnapshot {
    return { nodes: [...this.nodes.values()].map((n) => ({ ...n })), segs: [...this.segs.values()].map((s) => ({ ...s, c1: { ...s.c1 }, c2: { ...s.c2 } })) };
  }

  /**
   * A copy of the roads in the box [x0, y0, x1, y1] (and the nodes they use), with their own ids, whose new ids
   * carry on from this network's: for trying an edit out (a preview) without touching the real roads.
   */
  excerpt(x0: number, y0: number, x1: number, y1: number): RoadNetwork {
    const segs = this.segsIn(x0, y0, x1, y1), ids = new Set(segs.flatMap((s) => [s.a, s.b]));
    const n = RoadNetwork.fromSnapshot({ nodes: [...ids].map((id) => this.nodes.get(id)!).filter(Boolean), segs });
    n.nextId = this.nextId;
    return n;
  }

  /** Put back segments (and the nodes they need) that were taken away, as they were, with their own ids. */
  putBack(nodes: RNode[], segs: RSeg[]): void {
    for (const n of nodes) if (!this.nodes.has(n.id)) this.nodes.set(n.id, n);
    for (const s of segs) {
      if (this.segs.has(s.id)) continue;
      this.segs.set(s.id, s);
      this.segAdded(s);
    }
    this.adj = null;
    this.grid = null;
    this.gridOf.clear();
    this.version++;
  }

  /** Put the network back as it was in a snapshot (edits that turned out not to work, all taken back at once). */
  restore(s: NetSnapshot): void {
    const n = RoadNetwork.fromSnapshot(s);
    this.nodes = n.nodes;
    this.segs = n.segs;
    this.nextId = Math.max(this.nextId, n.nextId); // (ids keep moving on: none is used twice)
    this.adj = null;
    this.grid = null;
    this.gridOf.clear();
    this.version++;
  }

  /**
   * Bring the network up to date with a server's changes, where fromSnapshot would make it again from nothing: the
   * same network in the same order (a changed item keeps its place, a new one goes on the end), at a cost in proportion
   * to the edit. `group`: where the ids say which part of the order an item belongs in (the plane's cells, in their
   * order): a new one goes at the end of its own.
   */
  applyEdits(edits: readonly NetEdit[], version: number, group?: (id: number) => number): void {
    const from = this.version, near = new Set<number>(), reach = new Set<number>();
    let moved = false, first = Infinity, zonesOnly = true; // (nothing but zoning changed: no other road looks any different)
    const noted = (s: RSeg | undefined) => { if (s) near.add(s.a).add(s.b); };
    const unzoned = (s: RSeg) => JSON.stringify({ ...s, zones: undefined, zoneBy: undefined });
    for (const d of edits) {
      if (d.nodesGone.length || d.segsGone.length) zonesOnly = false;
      for (const id of d.nodesGone) { this.nodes.delete(id); near.add(id); }
      for (const id of d.segsGone) { noted(this.segs.get(id)); this.segGone(id); this.segs.delete(id); reach.add(id); }
      for (const { control: _, ...node } of d.nodes as (RNode & { control?: unknown })[]) {
        const was = this.nodes.get(node.id);
        if (zonesOnly && (!was || JSON.stringify(was) !== JSON.stringify(node))) zonesOnly = false;
        if (was && (was.x !== node.x || was.y !== node.y)) moved = true;
        else if (!was && group) first = Math.min(first, group(node.id));
        this.nodes.set(node.id, node);
        near.add(node.id);
        if (node.id >= this.nextId) this.nextId = node.id + 1;
      }
      for (const seg of d.segs) {
        const was = this.segs.get(seg.id), s = { ...seg, c1: { ...seg.c1 }, c2: { ...seg.c2 } };
        if (zonesOnly && (!was || unzoned(was) !== unzoned(s))) zonesOnly = false;
        if (was) { noted(was); this.segGone(seg.id); } else if (group) first = Math.min(first, group(seg.id));
        this.segs.set(seg.id, s);
        this.segAdded(s);
        noted(s);
        reach.add(seg.id);
        if (seg.id >= this.nextId) this.nextId = seg.id + 1;
      }
    }
    // (what comes later in the order goes back on after what was just added)
    if (group && first !== Infinity) {
      for (const m of [this.nodes, this.segs] as Map<number, RNode | RSeg>[]) {
        for (const [id, v] of [...m]) if (group(id) > first) { m.delete(id); m.set(id, v); }
      }
    }
    // (a moved node takes the segments at it along, in the grid as well)
    if (moved) { this.grid = null; this.gridOf.clear(); }
    this.adj = null;
    // How far an edit can reach what is drawn: a road's shape looks at the roads at its ends and the nodes at their far
    // ends, and a ramp at the piece of highway after the one it runs beside (net/shape.ts, render/roadMesh.ts rampContext).
    // (zoning is drawn along its own road alone)
    const at = this.adjacent();
    let ring: Set<number> = zonesOnly ? new Set() : near;
    for (let k = 0; k < 3; k++) {
      const next = new Set<number>();
      for (const n of ring) for (const s of at.get(n) ?? NONE) { reach.add(s.id); next.add(s.a).add(s.b); }
      ring = next;
    }
    this.version = version;
    this.edits.push({ from, to: version, reach, zonesOnly });
    if (this.edits.length > EDITS_KEPT) this.edits.shift();
  }

  /** The last revisions that came through applyEdits: where each started from, and the segments whose look it may have changed. */
  private edits: { from: number; to: number; reach: Set<number>; zonesOnly: boolean }[] = [];

  /**
   * The segments that may look different from when this network was at `version`, or null if that can't be said (it was
   * changed some other way, or too long ago): then all of them may. Lets a pass over every road keep what it worked out.
   */
  changedSince(version: number): Set<number> | null {
    const e = this.edits, out = new Set<number>();
    if (version === this.version) return out;
    if (!e.length || e[e.length - 1].to !== this.version) return null;
    for (let k = e.length - 1; k >= 0; k--) {
      if (k < e.length - 1 && e[k].to !== e[k + 1].from) return null;
      for (const id of e[k].reach) out.add(id);
      if (e[k].from === version) return out;
    }
    return null;
  }

  /** Has nothing but the zoning changed since `version` (each revision since came through applyEdits, and zoned or cleared roads only)? */
  zonesOnlySince(version: number): boolean {
    const e = this.edits;
    if (version === this.version || !e.length || e[e.length - 1].to !== this.version) return false;
    for (let k = e.length - 1; k >= 0; k--) {
      if (!e[k].zonesOnly || (k < e.length - 1 && e[k].to !== e[k + 1].from)) return false;
      if (e[k].from === version) return true;
    }
    return false;
  }

  cubic(s: RSeg): Cubic {
    const a = this.nodes.get(s.a)!, b = this.nodes.get(s.b)!, pa = s.port?.a, pb = s.port?.b;
    return { p0: { x: a.x + (pa?.x ?? 0), y: a.y + (pa?.y ?? 0) }, p1: s.c1, p2: s.c2, p3: { x: b.x + (pb?.x ?? 0), y: b.y + (pb?.y ?? 0) } };
  }

  /** Height in levels at parameter t (smoothed so ramps ease in and out). */
  /** Height in levels at t, including a bridge's climb over the water (unless `deck` is false). */
  levelAt(s: RSeg, t: number, deck = true): number {
    // (an end on a bridge's deck is at the deck: see bridges.ts)
    const a = deckEnd(s, s.a, this.ways), b = deckEnd(s, s.b, this.ways);
    let base = a;
    if (a !== b) {
      // (a road that carries on through its end nodes keeps its grade there: see grade.ts)
      const [ma, mb] = endSlopes(s, (id) => { const q = this.nodes.get(id)!, l = id === s.a ? a : id === s.b ? b : q.level; return l === q.level ? q : { ...q, level: l }; }, this.ways.segsAt, ROAD_TYPES[s.type].oneWay);
      base = hermite(a, b, ma, mb, t);
    }
    if (!deck || (!s.bridge && !s.tunnel)) return base;
    // (a stacked road's upper decks rise over water with the deck under them: lifted as much as the bottom one is)
    if (s.bridge) return base + runLift(deckRun(s, this.ways), (base - (s.deck ?? 0)) * LEVEL_H, t) / LEVEL_H;
    return base + tunnelDip(t, cubicLength(this.cubic(s)), tunnelPortal(this.segsAt(s.a)), tunnelPortal(this.segsAt(s.b))) / LEVEL_H;
  }

  private readonly ways: DeckWays<RSeg> = { node: (id) => this.nodes.get(id)!, segsAt: (id) => this.adjacent().get(id) ?? NONE };

  segsAt(nodeId: number): RSeg[] {
    return [...(this.adjacent().get(nodeId) ?? NONE)];
  }

  /** The segments at each node (rebuilt after an edit). */
  private adj: Map<number, RSeg[]> | null = null;
  private adjacent(): Map<number, RSeg[]> {
    if (this.adj) return this.adj;
    const m = (this.adj = new Map<number, RSeg[]>());
    for (const s of this.segs.values()) for (const n of [s.a, s.b]) (m.get(n) ?? m.set(n, []).get(n)!).push(s);
    return m;
  }

  halfWidth(s: RSeg): number {
    return roadWidth(ROAD_TYPES[s.type], s.lanes) / 2;
  }

  /**
   * The shortest piece of s a road of half width `wide` may cut off where it meets it (m): MIN_SEG, or half the
   * wider road's width where that is more (a junction takes up that much of the road either side of it), and no
   * minimum at all (beyond splitSeg's own 2 m) unless s is an ordinary road.
   */
  minPiece(s: RSeg, wide = 0): number {
    return AT_GRADE.has(s.type) ? Math.max(MIN_SEG, this.halfWidth(s), wide) : 0;
  }

  /** How far along s (m) it is from its a end to t. */
  lengthTo(s: RSeg, t: number): number {
    return t <= 0 ? 0 : cubicLength(split(this.cubic(s), Math.min(1, t))[0]);
  }

  // ------------------------------------------------------------ where the segments are

  /**
   * Segments by place: a grid of square cells, each listing the segments whose bounding box (with room for
   * the widest road) overlaps it. Finding the road under a click, or where a new road crosses old ones,
   * then looks at the segments nearby rather than every segment on the map: on a big map with a big
   * network an edit costs the same as on a small one. Built when first asked for, kept up to date as
   * segments come and go (see segAdded, segGone), and built again if it ever falls out of step.
   */
  private grid: Map<number, number[]> | null = null;
  private gridOf = new Map<number, number[]>();
  private static readonly CELL = 128;
  /** Room round a segment's control points for its width (wider than any road). */
  private static readonly WIDE = 40;
  private cellsOf(s: RSeg): number[] {
    const [x0, y0, x1, y1] = bbox(this.cubic(s)), C = RoadNetwork.CELL, W = RoadNetwork.WIDE, out: number[] = [];
    for (let j = Math.floor((y0 - W) / C); j <= Math.floor((y1 + W) / C); j++) for (let i = Math.floor((x0 - W) / C); i <= Math.floor((x1 + W) / C); i++) out.push(cellKey(i, j));
    return out;
  }
  private segAdded(s: RSeg): void {
    if (!this.grid) return;
    const cells = this.cellsOf(s);
    this.gridOf.set(s.id, cells);
    for (const k of cells) (this.grid.get(k) ?? this.grid.set(k, []).get(k)!).push(s.id);
  }
  private segGone(id: number): void {
    if (!this.grid) return;
    for (const k of this.gridOf.get(id) ?? []) { const l = this.grid.get(k); if (l) { const i = l.indexOf(id); if (i >= 0) l.splice(i, 1); } }
    this.gridOf.delete(id);
  }
  /** The segments that may be within the box [x0, y0, x1, y1], in the order of the segments map. */
  segsIn(x0: number, y0: number, x1: number, y1: number): RSeg[] {
    const C = RoadNetwork.CELL;
    // (a box over much of the map: as quick to look at everything)
    if ((x1 - x0) * (y1 - y0) > 4e6) return [...this.segs.values()];
    if (!this.grid || this.gridOf.size !== this.segs.size) {
      this.grid = new Map();
      this.gridOf.clear();
      for (const s of this.segs.values()) this.segAdded(s);
    }
    const ids = new Set<number>();
    for (let j = Math.floor(y0 / C); j <= Math.floor(y1 / C); j++) for (let i = Math.floor(x0 / C); i <= Math.floor(x1 / C); i++) for (const id of this.grid.get(cellKey(i, j)) ?? NO_IDS) ids.add(id);
    const out: RSeg[] = [];
    for (const id of [...ids].sort((a, b) => a - b)) { const sg = this.segs.get(id); if (sg) out.push(sg); }
    return out;
  }

  // ------------------------------------------------------------ queries

  nearestNode(p: V2, r = SNAP, level?: number, only?: (n: RNode) => boolean): RNode | null {
    let best: RNode | null = null, bd = r;
    for (const n of this.nodes.values()) {
      if (level !== undefined && Math.abs(n.level - level) > LEVEL_TOL) continue;
      const d = dist(n, p);
      if (d >= bd) continue;
      if (only && !only(n)) continue; // (after the distance: the filters look at the roads there, which costs)
      bd = d;
      best = n;
    }
    return best;
  }

  /** Nearest segment within r (plus its half width), optionally filtered. */
  nearestSeg(p: V2, r = SNAP, filter?: (s: RSeg) => boolean): { seg: RSeg; t: number; pt: V2; d: number } | null {
    let best: { seg: RSeg; t: number; pt: V2; d: number } | null = null, mid = Infinity;
    for (const s of this.segsIn(p.x - r, p.y - r, p.x + r, p.y + r)) {
      if (filter && !filter(s)) continue;
      const c = this.cubic(s);
      const minX = Math.min(c.p0.x, c.p1.x, c.p2.x, c.p3.x), maxX = Math.max(c.p0.x, c.p1.x, c.p2.x, c.p3.x);
      const minY = Math.min(c.p0.y, c.p1.y, c.p2.y, c.p3.y), maxY = Math.max(c.p0.y, c.p1.y, c.p2.y, c.p3.y);
      const pad = r + this.halfWidth(s);
      if (p.x < minX - pad || p.x > maxX + pad || p.y < minY - pad || p.y > maxY + pad) continue;
      const hit = closest(c, p);
      const d = Math.max(0, hit.d - this.halfWidth(s));
      // (on two roads' surfaces at once, at a junction: the one whose middle line is nearer. It used to be whichever came first, so a tap
      // on your own road where someone else's met it could pick theirs, and be refused: docs/permissions-audit.md 12)
      if (d <= r && (!best || d < best.d || (d === best.d && hit.d < mid))) { best = { seg: s, t: hit.t, pt: hit.pt, d }; mid = hit.d; }
    }
    return best;
  }

  // ------------------------------------------------------------ editing

  private addNode(p: V2, level: number): RNode {
    const n: RNode = { id: this.nextId++, x: p.x, y: p.y, level };
    this.nodes.set(n.id, n);
    return n;
  }

  private addSeg(a: number, b: number, c: Cubic, type: RoadTypeId, lanes: number, bridge?: BridgeStyle, tunnel?: boolean, zones?: RSeg['zones'], owner?: string, oneWay?: 1 | -1, aux?: number): RSeg {
    const s: RSeg = { id: this.nextId++, a, b, c1: c.p1, c2: c.p2, type, lanes };
    if (oneWay) s.oneWay = oneWay;
    if (aux) s.aux = aux;
    if (owner) s.owner = owner;
    if (bridge) s.bridge = bridge;
    if (tunnel) s.tunnel = true;
    if (zones) s.zones = { ...zones };
    this.segs.set(s.id, s);
    this.adj = null;
    this.segAdded(s);
    return s;
  }

  /**
   * Split a segment at t, returning the new middle node (or an endpoint if t is at an end). `min`: the shortest
   * piece the split may leave (m, measured along the road, see minPiece): nearer an end than that, it is that end's
   * node instead (if it is at the road's height there), so no piece shorter than it is made. `deadEnds` false: not
   * an end where the road stops (a road crossing near there takes the stub off instead, see addRoad).
   */
  splitSeg(segId: number, t: number, min = 0, deadEnds = true): RNode {
    const s = this.segs.get(segId)!;
    const c = this.cubic(s);
    if (min > 2) {
      const total = cubicLength(c), along = this.lengthTo(s, t), lv = this.levelAt(s, t, false);
      const ok = (id: number) => { const n = this.nodes.get(id)!; return Math.abs(n.level - lv) < LEVEL_TOL && !n.border && (deadEnds || this.segsAt(id).length > 1); };
      const nearA = along < min && ok(s.a), nearB = total - along < min && ok(s.b);
      if (nearA && nearB) return this.nodes.get(along <= total - along ? s.a : s.b)!;
      if (nearA) return this.nodes.get(s.a)!;
      if (nearB) return this.nodes.get(s.b)!;
    }
    const len = dist(c.p0, c.p3);
    if (t * len < 2) return this.nodes.get(s.a)!;
    if ((1 - t) * len < 2) return this.nodes.get(s.b)!;
    const [l, r] = split(c, t);
    const mid = this.addNode(l.p3, this.levelAt(s, t, false));
    this.segs.delete(segId);
    this.adj = null;
    this.segGone(segId);
    const L = this.addSeg(s.a, mid.id, l, s.type, s.lanes, s.bridge, s.tunnel, s.zones, s.owner, s.oneWay, s.aux);
    const Rg = this.addSeg(mid.id, s.b, r, s.type, s.lanes, s.bridge, s.tunnel, s.zones, s.owner, s.oneWay, s.aux);
    if (this.halves) { const root = this.halves.get(segId) ?? segId; this.halves.set(L.id, root); this.halves.set(Rg.id, root); }
    // (each half keeps the offset start or end it has; the new middle node is where the curve really is)
    if (s.port?.a) L.port = { a: s.port.a };
    if (s.port?.b) Rg.port = { b: s.port.b };
    if (s.deck) L.deck = Rg.deck = s.deck;
    if (s.made) L.made = Rg.made = s.made;
    if (s.zoneBy) { L.zoneBy = { ...s.zoneBy }; Rg.zoneBy = { ...s.zoneBy }; }
    if (s.whole) {
      const { c: w, t0, t1 } = s.whole, tm = t0 + (t1 - t0) * t;
      L.whole = { c: w, t0, t1: tm };
      Rg.whole = { c: w, t0: tm, t1 };
    }
    return mid;
  }

  /** Split a segment at t and return the two new pieces' ids (null if t is too close to an end). */
  splitAt(segId: number, t: number): [number, number] | null {
    const s = this.segs.get(segId)!;
    const mid = this.splitSeg(segId, t);
    if (mid.id === s.a || mid.id === s.b) return null;
    let l = -1, r = -1;
    for (const o of this.segs.values()) {
      if (o.a === s.a && o.b === mid.id) l = o.id;
      if (o.a === mid.id && o.b === s.b) r = o.id;
    }
    return [l, r];
  }

  /**
   * Close a small gap: the road that dead-ends at `nodeId` is stretched to meet `segId` at t (which is split
   * there), so the two join. For gaps of a few metres; a longer one wants a piece of road instead.
   */
  weld(nodeId: number, segId: number, t: number): boolean {
    const mine = this.segsAt(nodeId);
    if (mine.length !== 1 || mine[0].id === segId || !this.segs.has(segId)) return false;
    const to = this.splitSeg(segId, t), s = mine[0];
    if (to.id === nodeId || s.a === to.id || s.b === to.id) return false;
    this.segGone(s.id);
    if (s.a === nodeId) s.a = to.id; else s.b = to.id;
    this.segAdded(s);
    this.nodes.delete(nodeId);
    this.adj = null;
    this.version++;
    return true;
  }

  /**
   * The road a segment is part of, from junction to junction (through bends where only it carries on):
   * each piece with `flip` set where it is drawn the other way round from the first.
   */
  stretch(segId: number, keep?: (s: RSeg) => boolean): { seg: RSeg; flip: boolean }[] {
    const first = this.segs.get(segId);
    if (!first) return [];
    const out = [{ seg: first, flip: false }], seen = new Set([first.id]);
    // Walk out of each end: forward from b, back from a.
    for (const [start, back] of [[first.b, false], [first.a, true]] as const) {
      let node = start;
      for (let guard = 0; guard < 500; guard++) {
        const next = this.segsAt(node).filter((o) => !seen.has(o.id));
        // (`keep`: only so far as pieces it says, say those a player may change)
        if (this.segsAt(node).length !== 2 || next.length !== 1 || next[0].type !== first.type || (keep && !keep(next[0]))) break;
        const o = next[0];
        seen.add(o.id);
        // Carrying on the way we went: forward if it starts where we are (when walking forward).
        const along = o.a === node;
        const f = back ? along : !along;
        if (back) out.unshift({ seg: o, flip: f }); else out.push({ seg: o, flip: f });
        node = along ? o.b : o.a;
      }
    }
    return out;
  }

  setBridge(id: number, style: BridgeStyle | undefined): void {
    const s = this.segs.get(id);
    if (!s) return;
    if (style) s.bridge = style; else delete s.bridge;
    this.version++;
  }

  /**
   * Snap a point to an existing node, else split a segment there, else make a new node. `strict`: join only
   * what is at this height (a stacked road's decks, each of which must not dive to meet the one under it).
   */
  resolve(p: V2, level: number, snap = SNAP, strict = false, wide?: number, type?: RoadTypeId): RNode {
    const open = (q: RNode) => this.reachable(q) && this.mayJoin(type, q);
    const n = this.nearestNode(p, snap, level, open) ?? (strict ? null : this.nearestNode(p, snap * 0.6, undefined, open));
    if (n) return n;
    // Prefer a road at the same height; otherwise join one at any height (ramps climb to meet it).
    const same = this.nearestSeg(p, 0, (s) => !s.tunnel && mayCut(type, s) && Math.abs(this.levelAt(s, closestT(this.cubic(s), p)) - level) < LEVEL_TOL);
    const hit = same ?? (strict ? null : this.nearestSeg(p, 0, (s) => !s.tunnel && mayCut(type, s)));
    // (an ordinary road ending on another a few metres from a node there ends at that node: see MIN_SEG)
    if (hit && dist(hit.pt, p) < this.halfWidth(hit.seg) + 1) return this.splitSeg(hit.seg.id, hit.t, wide === undefined ? 0 : this.minPiece(hit.seg, wide));
    return this.addNode(p, level);
  }

  /** Does a tunnel meet this node? */
  tunnelNode(n: RNode): boolean {
    return this.segsAt(n.id).some((s) => s.tunnel);
  }

  /** Can a road in daylight join this node? Not where a tunnel only carries on through it, out of sight (its open end, it can). */
  reachable(n: RNode): boolean {
    const at = this.segsAt(n.id);
    return at.length < 2 || at.some((s) => !s.tunnel);
  }

  /**
   * May a road of kind `type` end at node n (see mayCut)? An ordinary road may not end on a highway or partway along a
   * ramp, but it may join a junction where ordinary roads already meet (a ramp's end on a road, a highway that ends on
   * one) and carry on from a ramp's open end.
   */
  mayJoin(type: RoadTypeId | undefined, n: RNode): boolean {
    if (!type || !AT_GRADE.has(type)) return true;
    const at = this.segsAt(n.id);
    if (!at.some((s) => SEPARATE.has(s.type))) return true;
    if (at.some((s) => !SEPARATE.has(s.type))) return true;
    return at.length === 1 && at[0].type === 'ramp';
  }

  /** Snap the end of a tunnel that stays below ground: it joins only other tunnels, and passes under everything else. */
  private resolveUnder(p: V2, level: number, noJunction?: (s: RSeg) => boolean): RNode {
    const n = this.nearestNode(p, SNAP, undefined, (q) => this.tunnelNode(q) && !this.segsAt(q.id).some((s) => noJunction?.(s)));
    if (n) return n;
    const hit = this.nearestSeg(p, 0, (s) => !!s.tunnel && !noJunction?.(s));
    if (hit && dist(hit.pt, p) < this.halfWidth(hit.seg) + 1) return this.splitSeg(hit.seg.id, hit.t);
    return this.addNode(p, level);
  }

  /** The height of whatever a new road ending at p would join (see resolve), or `level` if it would join nothing. */
  levelNear(p: V2, level: number, snap = SNAP, strict = false, type?: RoadTypeId): number {
    const open = (q: RNode) => this.reachable(q) && this.mayJoin(type, q);
    const n = this.nearestNode(p, snap, level, open) ?? (strict ? null : this.nearestNode(p, snap * 0.6, undefined, open));
    if (n) return n.level;
    const same = this.nearestSeg(p, 0, (s) => !s.tunnel && mayCut(type, s) && Math.abs(this.levelAt(s, closestT(this.cubic(s), p)) - level) < LEVEL_TOL);
    const hit = same ?? (strict ? null : this.nearestSeg(p, 0, (s) => !s.tunnel && mayCut(type, s)));
    return hit && dist(hit.pt, p) < this.halfWidth(hit.seg) + 1 ? this.levelAt(hit.seg, hit.t, false) : level;
  }

  /** A node exactly at p (and this height), or a new one. */
  resolveFree(p: V2, level: number, type?: RoadTypeId): RNode {
    return this.nearestNode(p, 0.5, level, (q) => this.mayJoin(type, q)) ?? this.addNode(p, level);
  }

  /**
   * Add a road along curve c. Crossings at the same height become junctions. Returns new segment ids.
   * Options: a different height at the end, and "free" ends that only join a node already at that exact
   * spot (used for the inner points of ramps, which must not attach to roads they pass over). `strict` ends
   * join only roads at their own height, and `deck` marks a stacked road's upper deck (see RSeg.deck). A tunnel's
   * `underStart` and `underEnd` stay below ground: they join only tunnels. Its other ends carry on from a tunnel
   * there if there is one (right on the spot), or else come up to join what is there. `startNode` and `endNode`: an
   * end whose node has been worked out already (see rampJoin.ts).
   */
  addRoad(c: Cubic, type: RoadTypeId, level: number, lanes = ROAD_TYPES[type].lanes, opts: { levelEnd?: number; freeStart?: boolean; freeEnd?: boolean; tunnel?: boolean; underStart?: boolean; underEnd?: boolean; noJunction?: (s: RSeg) => boolean; strict?: boolean; deck?: number; startNode?: RNode | null; endNode?: RNode | null } = {}): number[] {
    const levelEnd = opts.levelEnd ?? level;
    // An ordinary road keeps clear of short pieces (MIN_SEG): where it ends, starts or crosses a few metres from a node
    // already there, it goes to that node.
    const tidy = AT_GRADE.has(type) && !opts.tunnel, wide = tidy ? roadWidth(ROAD_TYPES[type], lanes) / 2 : undefined;
    // (an ordinary road never joins a highway, nor a ramp partway along: see mayCut, mayJoin)
    const noJunction = (s: RSeg) => !mayCut(type, s) || !!opts.noJunction?.(s);
    const resolve = (p: V2, lv: number, under?: boolean) => (under ? this.resolveUnder(p, lv, noJunction) : (opts.tunnel ? this.nearestNode(p, 1, undefined, (q) => this.tunnelNode(q) && this.mayJoin(type, q)) : null) ?? this.resolve(p, lv, SNAP, opts.strict, wide, type));
    const a = opts.startNode ?? (opts.freeStart ? this.resolveFree(c.p0, level, type) : resolve(c.p0, level, opts.underStart));
    let b = opts.endNode ?? (opts.freeEnd ? this.resolveFree(c.p3, levelEnd, type) : resolve(c.p3, levelEnd, opts.underEnd));
    if (a.id === b.id) return [];
    // (a straight road stays straight when its ends snap onto a junction or a road nearby: no kink from the old middle)
    const str = isStraight(c);
    const shaped = (k: Cubic, p: RNode, q: RNode): Cubic => (str ? straight(p, q) : { p0: { x: p.x, y: p.y }, p1: k.p1, p2: k.p2, p3: { x: q.x, y: q.y } });
    let rest: Cubic = shaped(c, a, b);
    let start = a;
    const out: number[] = [];
    for (let guard = 0; guard < 64 && !opts.tunnel; guard++) { // tunnels pass under everything
      const hit = this.firstCrossing(rest, start, b, noJunction);
      if (!hit) break;
      const crossed = this.segs.get(hit.seg)!;
      const near = tidy ? Math.max(MIN_SEG, wide!, AT_GRADE.has(crossed.type) ? this.halfWidth(crossed) : 0) : 0;
      const junction = this.splitSeg(hit.seg, hit.tOld, tidy ? this.minPiece(crossed, wide) : 0, false);
      if (junction.id === start.id || junction.id === b.id) break;
      const [l, r] = split(rest, hit.tNew);
      if (tidy) {
        // (crossed a few metres from where the other road stops: the stub left poking out past the junction goes)
        // (one stub, and only where the rest of that road carries on from the junction: a short road crossed in the middle stays)
        const stub = (o: RSeg) => { const end = o.a === junction.id ? o.b : o.a; return this.plain(o) && this.segsAt(end).length === 1 && !this.nodes.get(end)!.border && cubicLength(this.cubic(o)) < near; };
        const mine = this.segsAt(junction.id).filter((o) => o.type === crossed.type);
        const cut = mine.find(stub);
        if (cut && mine.some((o) => o !== cut && !stub(o))) this.removeSeg(cut.id);
        // A crossing a few metres from where this road starts (or ends): if that end is a node of its own, it starts
        // (or ends) at the crossing instead; if it is on a road, the crossing is brought to it, one junction (see mergeNode).
        if (cubicLength(l) < near) {
          if (!this.segsAt(start.id).length && start !== opts.startNode) { this.nodes.delete(start.id); start = junction; rest = shaped(r, junction, b); continue; }
          if (this.mergeNode(junction.id, start.id)) continue;
        } else if (cubicLength(r) < near) {
          if (!this.segsAt(b.id).length && b !== opts.endNode) { this.nodes.delete(b.id); b = junction; rest = shaped(l, start, junction); break; }
          if (this.mergeNode(junction.id, b.id)) continue;
        }
      }
      l.p3 = { x: junction.x, y: junction.y };
      r.p0 = { x: junction.x, y: junction.y };
      out.push(this.addSeg(start.id, junction.id, tidy && str ? straight(start, junction) : l, type, lanes).id);
      start = junction;
      rest = tidy && str ? straight(junction, b) : r;
    }
    out.push(this.addSeg(start.id, b.id, rest, type, lanes, undefined, opts.tunnel).id);
    if (opts.deck) for (const id of out) this.segs.get(id)!.deck = opts.deck;
    this.version++;
    return out;
  }

  /** Convenience: straight road, or a curve through a control point. */
  addRoadPoints(p0: V2, p1: V2, ctrl: V2 | null, type: RoadTypeId, level: number): number[] {
    return this.addRoad(ctrl ? quadToCubic(p0, ctrl, p1) : straight(p0, p1), type, level);
  }

  /** First same-height crossing of `c` with an existing segment, in order along `c`. */
  private firstCrossing(c: Cubic, from: RNode, to: RNode, skip?: (s: RSeg) => boolean): { seg: number; tNew: number; tOld: number } | null {
    let best: { seg: number; tNew: number; tOld: number } | null = null;
    const levelNew = (t: number) => from.level + (to.level - from.level) * smoothstep(t);
    const box = bbox(c);
    for (const s of this.segsIn(box[0], box[1], box[2], box[3])) {
      if (s.a === from.id || s.b === from.id || s.a === to.id || s.b === to.id) continue;
      if (skip?.(s)) continue; // grade-separated: no junction here (it gets an overpass instead)
      const cs = this.cubic(s), b2 = bbox(cs);
      if (b2[0] > box[2] || b2[2] < box[0] || b2[1] > box[3] || b2[3] < box[1]) continue; // can't cross
      for (const [tNew, tOld] of curveIntersections(c, cs)) {
        if (tNew < 0.01 || tNew > 0.99) continue;
        if (Math.abs(levelNew(tNew) - this.levelAt(s, tOld)) > LEVEL_TOL) continue; // passes over/under
        if (!best || tNew < best.tNew) best = { seg: s.id, tNew, tOld };
      }
    }
    return best;
  }

  /**
   * Move one end of segment `id` onto node `to` (the node it left goes, if nothing else uses it), optionally with
   * a new control point at that end.
   */
  moveEnd(id: number, end: 'a' | 'b', to: number, ctrl?: V2, port?: V2): void {
    const s = this.segs.get(id);
    if (!s || !this.nodes.has(to)) return;
    const from = s[end];
    this.segGone(s.id);
    s[end] = to;
    if (ctrl) { if (end === 'a') s.c1 = ctrl; else s.c2 = ctrl; }
    const ports = { ...(s.port ?? {}) };
    if (port) ports[end] = port; else delete ports[end];
    if (ports.a || ports.b) s.port = ports; else delete s.port;
    this.segAdded(s);
    this.adj = null;
    if (from !== to && !this.segsAt(from).length) this.nodes.delete(from);
    this.version++;
  }

  /**
   * Move nodes to new places (the Move tool: world/moveRoad.ts), the segments meeting them reshaped to follow (see
   * followEnds): a straight road stays straight, a curve keeps its heading where it meets each node.
   */
  moveNodes(to: ReadonlyMap<number, V2>): void {
    const touched = new Map<number, RSeg>();
    for (const id of to.keys()) for (const s of this.segsAt(id)) touched.set(s.id, s);
    const was = new Map([...touched.values()].map((s) => [s.id, this.cubic(s)]));
    for (const s of touched.values()) this.segGone(s.id);
    for (const [id, p] of to) { const n = this.nodes.get(id); if (n) { n.x = p.x; n.y = p.y; } }
    for (const s of touched.values()) {
      const c = followEnds(was.get(s.id)!, to.get(s.a) ?? null, to.get(s.b) ?? null);
      s.c1 = c.p1;
      s.c2 = c.p2;
      this.segAdded(s);
    }
    this.adj = null;
    this.version++;
  }

  /**
   * Add a stacked road's link from node a (on one deck) to node b (on the next): a ramp along c, whose ends are
   * offset from the nodes onto the decks' inner lanes (port). It crosses nothing: it runs inside its decks.
   */
  addLink(a: number, b: number, c: Cubic, lanes = 1): RSeg {
    const na = this.nodes.get(a)!, nb = this.nodes.get(b)!;
    const s = this.addSeg(a, b, c, 'ramp', lanes);
    s.link = true;
    s.port = { a: { x: c.p0.x - na.x, y: c.p0.y - na.y }, b: { x: c.p3.x - nb.x, y: c.p3.y - nb.y } };
    this.version++;
    return s;
  }

  /**
   * Join the two pieces of road at node n back into one, where they were cut from one curve (RSeg.whole) and are
   * alike in every other way: the node goes. Returns the joined segment, or null if they can't be joined.
   */
  join(n: number): RSeg | null {
    const at = this.segsAt(n);
    if (at.length !== 2) return null;
    const L = at.find((s) => s.b === n), R = at.find((s) => s.a === n);
    if (!L || !R || L === R || !L.whole || !R.whole || L.whole.c !== R.whole.c && JSON.stringify(L.whole.c) !== JSON.stringify(R.whole.c)) return null;
    if (Math.abs(L.whole.t1 - R.whole.t0) > 1e-6 || L.port || R.port) return null;
    const same = (k: keyof RSeg) => JSON.stringify(L[k] ?? null) === JSON.stringify(R[k] ?? null);
    if (!(['type', 'lanes', 'oneWay', 'deck', 'bridge', 'tunnel', 'zones', 'owner', 'aux', 'merge'] as const).every(same)) return null;
    const w = L.whole.c, t0 = L.whole.t0, t1 = R.whole.t1, c = subCurve(w, t0, t1);
    const a = this.nodes.get(L.a)!, b = this.nodes.get(R.b)!;
    if (dist(a, c.p0) > 0.5 || dist(b, c.p3) > 0.5) return null; // (an end has moved since: leave them be)
    this.segs.delete(R.id);
    this.segGone(R.id);
    this.segGone(L.id);
    L.b = R.b;
    L.c1 = c.p1;
    L.c2 = c.p2;
    if (t0 < 1e-6 && t1 > 1 - 1e-6) delete L.whole; else L.whole = { c: w, t0, t1 };
    this.segAdded(L);
    this.nodes.delete(n);
    this.adj = null;
    this.version++;
    return L;
  }

  /** A plain piece of ordinary road: one the short-piece tidying may move the ends of (see mergeNode, tidyShort). */
  private plain(s: RSeg): boolean {
    return AT_GRADE.has(s.type) && !s.tunnel && !s.port && !s.link && !s.deck && !s.whole && !s.merge;
  }

  /** Move end `end` of s onto node `to`, keeping its shape (a straight road stays straight; a curve's control point there moves with the end). */
  private shiftEnd(s: RSeg, end: 'a' | 'b', to: RNode): void {
    const straightBefore = isStraight(this.cubic(s)), was = this.nodes.get(s[end])!, dx = to.x - was.x, dy = to.y - was.y;
    this.segGone(s.id);
    s[end] = to.id;
    if (straightBefore) { const k = straight(this.nodes.get(s.a)!, this.nodes.get(s.b)!); s.c1 = k.p1; s.c2 = k.p2; }
    else if (end === 'a') s.c1 = { x: s.c1.x + dx, y: s.c1.y + dy };
    else s.c2 = { x: s.c2.x + dx, y: s.c2.y + dy };
    this.segAdded(s);
  }

  /**
   * Bring every road at node `from` to node `into` (a few metres away) instead, so the two are one junction; `drop`,
   * a piece between them, goes. Only plain ordinary roads at the same height, and not where two roads would then run
   * between the same two nodes: false, with nothing changed, where it can't be done.
   */
  mergeNode(from: number, into: number, drop?: number): boolean {
    const f = this.nodes.get(from), t = this.nodes.get(into);
    if (!f || !t || from === into || f.border || t.border || Math.abs(f.level - t.level) > LEVEL_TOL) return false;
    const moving = this.segsAt(from).filter((s) => s.id !== drop), staying = this.segsAt(into).filter((s) => s.id !== drop);
    const far = (s: RSeg, n: number) => (s.a === n ? s.b : s.a);
    const ends = new Set(staying.map((s) => far(s, into)));
    for (const s of moving) {
      const o = far(s, from);
      if (!this.plain(s) || o === into || o === from || ends.has(o)) return false;
      ends.add(o);
    }
    if (drop !== undefined) { this.segs.delete(drop); this.segGone(drop); }
    for (const s of moving) this.shiftEnd(s, s.a === from ? 'a' : 'b', t);
    this.nodes.delete(from);
    this.adj = null;
    this.version++;
    return true;
  }

  /**
   * Where only two pieces of the same road meet at node n, carrying straight on, and one is shorter than MIN_SEG:
   * the longer one is stretched to the far end of the short one, which goes. Returns whether it did.
   */
  private absorbShort(n: number, keep?: Set<number>): boolean {
    const at = this.segsAt(n);
    if (at.length !== 2 || this.nodes.get(n)?.border) return false;
    const [p, q] = at, len = (s: RSeg) => cubicLength(this.cubic(s));
    if (!this.plain(p) || !this.plain(q) || p.a === q.a && p.b === q.b || p.a === q.b && p.b === q.a) return false;
    // (the same road: alike in every way, drawn the same way round)
    if (!((p.b === n && q.a === n) || (p.a === n && q.b === n))) return false;
    const same = (k: keyof RSeg) => JSON.stringify(p[k] ?? null) === JSON.stringify(q[k] ?? null);
    if (!(['type', 'lanes', 'oneWay', 'bridge', 'zones', 'owner', 'aux'] as const).every(same)) return false;
    // (not a piece just drawn into one that was there, or the other way about: a new piece has no owner yet while it is built, so it
    // looked like the map's own road, and a short link a guest drew went into the map's road, theirs no more: docs/permissions-audit.md 11)
    if (keep && keep.has(p.id) !== keep.has(q.id)) return false;
    const tp = tangent(this.cubic(p), p.b === n ? 1 : 0), tq = tangent(this.cubic(q), q.a === n ? 0 : 1);
    if (tp.x * tq.x + tp.y * tq.y < 0.95) return false; // (a corner: two roads, not one)
    const [short, long] = len(p) <= len(q) ? [p, q] : [q, p];
    if (len(short) >= MIN_SEG) return false;
    const to = this.nodes.get(short.a === n ? short.b : short.a)!;
    if (this.segsAt(to.id).some((s) => s !== short && (s.a === (long.a === n ? long.b : long.a) || s.b === (long.a === n ? long.b : long.a)))) return false;
    this.segs.delete(short.id);
    this.segGone(short.id);
    this.adj = null;
    this.shiftEnd(long, long.a === n ? 'a' : 'b', to);
    this.nodes.delete(n);
    this.adj = null;
    this.version++;
    return true;
  }

  /**
   * Tidy away pieces of ordinary road shorter than MIN_SEG at these nodes: ones an older version made (they are still in
   * saved cities), or an edit left. A short piece on a road that only carries on through its end is taken into the piece
   * next to it; one between two junctions goes, and the junctions become one (mergeNode). Short dead ends stay (someone
   * built them that way; tieEnds cuts the stubs drawing leaves), and so do the pieces in `keep` (a short link just drawn
   * on purpose between two roads). Returns how many pieces went.
   */
  tidyShort(around: Iterable<number>, keep?: Set<number>): number {
    let gone = 0;
    for (const n of new Set(around)) {
      if (!this.nodes.has(n)) continue;
      for (const s of this.segsAt(n)) {
        if (!this.segs.has(s.id) || !this.plain(s) || cubicLength(this.cubic(s)) >= MIN_SEG) continue;
        const da = this.segsAt(s.a).length, db = this.segsAt(s.b).length;
        if (da === 1 || db === 1) continue;
        if ((da === 2 && this.absorbShort(s.a, keep)) || (db === 2 && this.absorbShort(s.b, keep))) { gone++; continue; }
        if (keep?.has(s.id)) continue;
        // (the quieter junction goes to the busier one)
        const [from, into] = da <= db ? [s.a, s.b] : [s.b, s.a];
        if (this.mergeNode(from, into, s.id) || this.mergeNode(into, from, s.id)) gone++;
      }
    }
    return gone;
  }

  removeSeg(id: number): void {
    const s = this.segs.get(id);
    if (!s) return;
    this.segs.delete(id);
    this.adj = null;
    this.segGone(id);
    for (const n of [s.a, s.b]) if (!this.segsAt(n).length) this.nodes.delete(n);
    this.version++;
    if (s.type === 'ramp') releaseAux(this); // (its speed-change lanes go with it)
  }

  setLanes(id: number, lanes: number): boolean {
    const s = this.segs.get(id);
    if (!s) return false;
    const t = ROAD_TYPES[s.type];
    const n = Math.max(t.minLanes, Math.min(t.maxLanes, lanes));
    if (n === s.lanes) return false;
    s.lanes = n;
    this.version++;
    return true;
  }

  pointAt(s: RSeg, t: number): V2 {
    return bez(this.cubic(s), t);
  }
}

/**
 * A road's curve with its ends taken to new places (null: that end stays): straight stays straight; a curve's
 * control points go with their ends, so it meets each end at the same heading as before.
 */
export function followEnds(c: Cubic, a: V2 | null, b: V2 | null): Cubic {
  const p0 = a ?? c.p0, p3 = b ?? c.p3;
  if (isStraight(c)) return straight(p0, p3);
  return {
    p0: { x: p0.x, y: p0.y }, p1: { x: c.p1.x + p0.x - c.p0.x, y: c.p1.y + p0.y - c.p0.y },
    p2: { x: c.p2.x + p3.x - c.p3.x, y: c.p2.y + p3.y - c.p3.y }, p3: { x: p3.x, y: p3.y },
  };
}

const NO_IDS: readonly number[] = [];
const cellKey = (i: number, j: number) => (j + 32768) * 65536 + (i + 32768);

/** Bounding box of a cubic's control points [minX, minY, maxX, maxY] (contains the curve). */
function bbox(c: Cubic): [number, number, number, number] {
  return [
    Math.min(c.p0.x, c.p1.x, c.p2.x, c.p3.x), Math.min(c.p0.y, c.p1.y, c.p2.y, c.p3.y),
    Math.max(c.p0.x, c.p1.x, c.p2.x, c.p3.x), Math.max(c.p0.y, c.p1.y, c.p2.y, c.p3.y),
  ];
}

function closestT(c: Cubic, p: V2): number {
  return closest(c, p).t;
}
