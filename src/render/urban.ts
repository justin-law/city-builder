import * as THREE from 'three';
import type { Building } from '../world/buildings';
import { MeshBuilder } from './meshBuilder';
import { terrainVersion, waterDepth } from '../world/water';
import { backOf, bareYards, cityLot, groundColour, materialOf } from './lotGround';

/**
 * The ground inside city blocks, behind and between the lots (each lot draws its own: see lotGround.ts). Every city lot, and every
 * factory and warehouse, reaches out behind itself and a little to each side; ground that two or more of them reach is inside a block,
 * and takes the kind they ask for: gardens behind homes (where a third of them or more are homes) (the grass, drawn as nothing), service yards behind shops, offices and
 * industry, and plaza paving where towers stand round it (the downtown core). Built on an 8 m grid with per-lot stamping, a few
 * milliseconds per edit.
 */
export const URBAN_CELL = 8;
/** How far a lot reaches behind itself (to the middle of a 150 m block from the lots round its edge), and to each side. */
export const BACK = 40, SIDE = 8;
/** How far a house reaches behind itself, where it counts at all (bare-earth yards: see interiorVote). */
const HOUSE_BACK = 14;
export type UrbanKind = 'garden' | 'service' | 'plaza';

const key = (i: number, j: number) => (i + 4096) * 8192 + (j + 4096);
const isYard = (b: Building) => b.kind === 'house';
/** What a lot asks for inside its block, if anything. */
export function interiorVote(b: Building): 'garden' | 'service' | null {
  // (where yards are bare earth, a block of houses is earth inside too: see lotGround.ts yardEarth)
  if (b.kind === 'house') return bareYards() ? 'garden' : null;
  return cityLot(b) ? backOf(b) : b.kind === 'warehouse' || b.kind === 'factory' ? 'service' : null;
}
/**
 * The kind of a cell inside a block, from how many lots reach it, how many of those are homes and how many towers. Homes win from a third
 * of the lots round about: a block of walk-ups with shops on its corners is gardens inside, not a yard (a yard that big read as the old
 * downtown slab).
 */
export function interiorKind(n: number, gardens: number, towers: number): UrbanKind {
  return gardens * 3 >= n ? 'garden' : towers >= 2 ? 'plaza' : 'service';
}

type Lot = Pick<Building, 'ox' | 'oy' | 'ux' | 'uy' | 'vx' | 'vy' | 'w' | 'd'>;
/** The cells a lot reaches: its lot, `back` m behind it and `side` m to each side (cells whose middles are inside). */
export function reachOf(b: Lot, out: number[] = [], side = SIDE, back = BACK): number[] {
  const u0 = -b.w / 2 - side, u1 = b.w / 2 + side, v0 = 0, v1 = b.d + back;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [u, v] of [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]) {
    const x = b.ox + b.ux * u + b.vx * v, y = b.oy + b.uy * u + b.vy * v;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  for (let j = Math.floor(y0 / URBAN_CELL); j <= Math.floor(y1 / URBAN_CELL); j++) for (let i = Math.floor(x0 / URBAN_CELL); i <= Math.floor(x1 / URBAN_CELL); i++) {
    const dx = (i + 0.5) * URBAN_CELL - b.ox, dy = (j + 0.5) * URBAN_CELL - b.oy;
    const u = dx * b.ux + dy * b.uy, v = dx * b.vx + dy * b.vy;
    if (u >= u0 && u <= u1 && v >= v0 && v <= v1) out.push(key(i, j));
  }
  return out;
}

/** The filled cells (keys of i, j on the 8 m grid). */
export function urbanCells(buildings: Iterable<Building>): Set<number> {
  return new UrbanGround().update(buildings);
}

/** What one building does to the ground: city lots ask for their kind inside the block round about, house lots keep it off their own ground. */
interface Stamp { sig: string; b: Lot | null; garden: boolean; tower: boolean; yard: [number, number, number, number] | null; /** How far behind itself it reaches, if not BACK. */ back?: number }

/**
 * The block interiors, kept up to date as the city changes: each edit stamps only the buildings that came or went, and looks again only
 * at the cells those touch (on Manhattan, working the whole thing out again took hundreds of ms of every change to the world). Moving the
 * shoreline looks at every cell again.
 */
export class UrbanGround {
  private count = new Map<number, number>();
  private gardens = new Map<number, number>();
  private towers = new Map<number, number>();
  private yard = new Map<number, number>();
  private stamps = new Map<number, Stamp>();
  private terrain = -1;
  /** The filled cells (inside a block: the wild trees keep out of them): the same set, changed in place. */
  readonly cells = new Set<number>();
  /** What each filled cell is. */
  readonly kinds = new Map<number, UrbanKind>();
  /** Goes up whenever `cells` or `kinds` change. */
  version = 0;
  /** False after an update that ran out of time (see `update`): call it again for the rest. */
  done = true;
  /** The cells the stamps changed since they were last looked at. */
  private dirty = new Set<number>();

  /** Start again (the ground has been renumbered: world/plane.ts). */
  reset(): void {
    this.count.clear(); this.gardens.clear(); this.towers.clear(); this.yard.clear(); this.stamps.clear(); this.cells.clear(); this.kinds.clear(); this.dirty.clear();
    this.terrain = -1;
    this.version++;
  }

  /**
   * `budgetMs`: stamp new buildings for about so long, and leave the rest for the next call (`done` says whether there is
   * any): a zoom-out online brings thousands at once, most of a second's stamping on a phone. The cells are right for what
   * has been stamped so far.
   */
  update(buildings: Iterable<Building>, budgetMs = Infinity): Set<number> {
    const dirty = this.dirty, t0 = performance.now(), reach: number[] = [];
    const add = (m: Map<number, number>, k: number, v: number) => { const n = (m.get(k) ?? 0) + v; if (n === 0) m.delete(k); else m.set(k, n); dirty.add(k); };
    const apply = (s: Stamp, sign: number) => {
      if (s.b) {
        reach.length = 0;
        for (const k of reachOf(s.b, reach, SIDE, s.back ?? BACK)) {
          add(this.count, k, sign);
          if (s.garden) add(this.gardens, k, sign);
          if (s.tower) add(this.towers, k, sign);
        }
      }
      // (a home's own lot is its garden: no yard over it)
      if (s.b && s.garden) { reach.length = 0; for (const k of reachOf(s.b, reach, 0, 0)) add(this.yard, k, sign); }
      if (s.yard) for (let j = s.yard[2]; j <= s.yard[3]; j++) for (let i = s.yard[0]; i <= s.yard[1]; i++) add(this.yard, key(i, j), sign);
    };
    const seen = new Set<number>();
    let stamped = 0, done = true;
    for (const b of buildings) {
      seen.add(b.id);
      const sig = `${b.kind}:${b.size ?? ''}:${b.ox}:${b.oy}:${b.vx}:${b.vy}:${b.w}:${b.d}`, old = this.stamps.get(b.id);
      if (old?.sig === sig) continue;
      if (++stamped % 32 === 0 && performance.now() - t0 > budgetMs) { done = false; break; }
      if (old) apply(old, -1);
      const s = stampOf(b, sig);
      this.stamps.set(b.id, s);
      apply(s, 1);
    }
    // (only once every building has been looked at is one not seen known to be gone)
    if (done) for (const [id, s] of this.stamps) if (!seen.has(id)) { apply(s, -1); this.stamps.delete(id); }
    this.done = done;
    // (the shoreline moved: every cell is looked at again)
    const look = terrainVersion !== this.terrain ? new Set([...this.cells, ...this.count.keys()]) : dirty;
    this.terrain = terrainVersion;
    let changed = false;
    for (const k of look) {
      const kind = this.kindAt(k);
      if (kind === this.kinds.get(k)) continue;
      if (kind) { this.cells.add(k); this.kinds.set(k, kind); } else { this.cells.delete(k); this.kinds.delete(k); }
      changed = true;
    }
    dirty.clear();
    if (changed) this.version++;
    return this.cells;
  }

  /** The lots that ask for a yard or plaza inside their block (see buildUrbanGround). */
  *lots(gardens = false): Iterable<Lot> { for (const s of this.stamps.values()) if (s.b && s.garden === gardens) yield s.b; }

  private kindAt(k: number): UrbanKind | null {
    // Inside a block: reached by two lots or more. Homes keep their own gardens: nothing over their lots.
    const n = this.count.get(k) ?? 0;
    if (n < 2 || this.yard.has(k)) return null;
    const i = Math.floor(k / 8192) - 4096, j = (k % 8192) - 4096;
    if (waterDepth((i + 0.5) * URBAN_CELL, (j + 0.5) * URBAN_CELL) > -4) return null; // the waterfront stops at the bank
    return interiorKind(n, this.gardens.get(k) ?? 0, this.towers.get(k) ?? 0);
  }
}

function stampOf(b: Building, sig: string): Stamp {
  const vote = interiorVote(b);
  let yard: Stamp['yard'] = null;
  if (isYard(b)) {
    const x0 = Math.min(b.ox, b.ox + b.vx * b.d) - b.w / 2, x1 = Math.max(b.ox, b.ox + b.vx * b.d) + b.w / 2;
    const y0 = Math.min(b.oy, b.oy + b.vy * b.d) - b.w / 2, y1 = Math.max(b.oy, b.oy + b.vy * b.d) + b.w / 2;
    yard = [Math.floor(x0 / URBAN_CELL), Math.floor(x1 / URBAN_CELL), Math.floor(y0 / URBAN_CELL), Math.floor(y1 / URBAN_CELL)];
  }
  const geo = vote ? { ox: b.ox, oy: b.oy, ux: b.ux, uy: b.uy, vx: b.vx, vy: b.vy, w: b.w, d: b.d, ...(b.kind === 'house' ? { back: HOUSE_BACK } : {}) } : null;
  // (a house reaches only its back yard's width behind it: a row of them facing open country isn't a block)
  return { sig, b: geo, garden: vote === 'garden', tower: b.kind === 'tower', yard, ...(b.kind === 'house' ? { back: HOUSE_BACK } : {}) };
}

export function isUrbanCell(cells: Set<number>, x: number, y: number): boolean {
  return cells.has(key(Math.floor(x / URBAN_CELL), Math.floor(y / URBAN_CELL)));
}

/**
 * One flat mesh of the yards and plazas inside blocks (gardens are the grass): behind each lot that asks for a yard, a strip as wide as
 * the lot and squared to it, as deep as the block's paved inside reaches straight back from it (so its edges follow the streets, not
 * the 8 m grid the inside is worked out on).
 */
export function buildUrbanGround(g: UrbanGround): THREE.BufferGeometry {
  const m = new MeshBuilder(), y = 0.02, STEP = 2;
  const kindAt = (x: number, y: number) => g.kinds.get(key(Math.floor(x / URBAN_CELL), Math.floor(y / URBAN_CELL)));
  for (const b of g.lots()) {
    const kind = kindAt(b.ox + b.vx * (b.d + STEP), b.oy + b.vy * (b.d + STEP));
    if (!kind || !materialOf(kind)) continue; // (gardens are the grass, except where they are bare earth: see yardEarth)
    strip(b, kind);
  }
  // (and where gardens are bare earth, behind the homes too, as far as the block's garden reaches)
  // (a house's own yard reaches a cell or so past its lot: look a little further back)
  if (materialOf('garden')) for (const b of g.lots(true)) for (let s = STEP; s <= URBAN_CELL + STEP; s += STEP) if (kindAt(b.ox + b.vx * (b.d + s), b.oy + b.vy * (b.d + s)) === 'garden') { strip(b, 'garden', s, (b as { back?: number }).back ?? BACK); break; }
  function strip(b: { ox: number; oy: number; ux: number; uy: number; vx: number; vy: number; w: number; d: number }, kind: UrbanKind, from = STEP, reachBack = BACK): void {
    const at = (u: number, v: number) => [b.ox + b.ux * u + b.vx * v, y, -(b.oy + b.uy * u + b.vy * v)];
    const probe = (v: number) => kindAt(b.ox + b.vx * v, b.oy + b.vy * v);
    let v = b.d + from;
    while (v + STEP <= b.d + reachBack && probe(v + STEP) === kind) v += STEP;
    const c = groundColour(materialOf(kind)!), v1 = v + STEP / 2;
    m.quad(at(-b.w / 2, b.d), at(b.w / 2, b.d), at(b.w / 2, v1), at(-b.w / 2, v1), c, [0, 1, 0]);
  }
  return m.build();
}
