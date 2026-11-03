import { MAP_HALF } from '../config';
import { FOLIAGE, FOLIAGE_CELL, foliageStamps, keepFoliage, type FoliageStamp } from './foliage';
import { HILL_CELL, hillGrid, HILLS, hillStamps, pressStamp, setHills, takeHillDirty, type HillStamp } from './hills';
import { TiledField } from './tiles';

/**
 * Making room in the region's stamp lists without changing what they draw. The lists are replayed in order
 * (foliage.ts, hills.ts), so a stamp can go only if nothing can tell:
 *
 * - Planting: every cell it decides has been decided again by a later stamp, and the wild trees it cleared stay
 *   cleared by a later one (render/trees.ts marks each stamp's square, not its disc). Only a stamp of the same
 *   player counts as later, so taking one player's work away (rollback.ts) leaves what it did before.
 * - Hills: a group of stamps touching only each other's raised ground, all of which has gone back to the plain, has
 *   left no mark on the field. No stamp replaces another (even Flatten goes only part of the way), so that is the
 *   only way one can go. Where it was the last thing keeping wild trees off some ground, it stays, doing nothing (h 0).
 *
 * Stamps that may yet be undone (`settled` false) stay, and cover nothing: undoing them must bring back what was under
 * them. They are always the newest, so nothing settled was made on top of them.
 */

/** Hill ground under this height (metres) counts as the plain: raised and lowered again, a Float32 field is left with crumbs. */
const FLAT = 1e-3;
/** Metres the wild trees keep from a dug or raised stamp (render/trees.ts). */
const BARE_MARGIN = 6;
/** A cleanup not forced by a full list has to free this many: every client redraws its trees after one. */
const WORTH_IT = 20;
/** The most often a full list runs a cleanup, in ms. */
const MIN_GAP = 60_000;

const settledAlways = () => true;

/** A whole number for each cell of a grid over the map, 0 until set, in blocks made only where something is marked. */
class Grid {
  private blocks = new Map<number, Int32Array>();
  get(i: number, j: number): number {
    return this.blocks.get((j >> 6) * 65536 + (i >> 6))?.[((j & 63) << 6) | (i & 63)] ?? 0;
  }
  set(i: number, j: number, v: number): void {
    const k = (j >> 6) * 65536 + (i >> 6);
    let b = this.blocks.get(k);
    if (!b) this.blocks.set(k, (b = new Int32Array(4096)));
    b[((j & 63) << 6) | (i & 63)] = v;
  }
}

/** Call back for the 7 m cells of a stamp's square, as render/trees.ts marks them, until it says stop. */
function eachCell(x: number, y: number, r: number, visit: (i: number, j: number) => boolean | void): boolean {
  const n = Math.ceil((MAP_HALF * 2) / FOLIAGE_CELL);
  const i0 = Math.max(0, Math.floor((x - r + MAP_HALF) / FOLIAGE_CELL)), i1 = Math.min(n - 1, Math.floor((x + r + MAP_HALF) / FOLIAGE_CELL));
  const j0 = Math.max(0, Math.floor((y - r + MAP_HALF) / FOLIAGE_CELL)), j1 = Math.min(n - 1, Math.floor((y + r + MAP_HALF) / FOLIAGE_CELL));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (visit(i, j) === false) return false;
  return true;
}

/** Is this cell's middle in the disc: does the stamp plant or clear it (render/trees.ts rasterize)? */
const inDisc = (s: { x: number; y: number; r: number }, i: number, j: number) => {
  const dx = -MAP_HALF + (i + 0.5) * FOLIAGE_CELL - s.x, dy = -MAP_HALF + (j + 0.5) * FOLIAGE_CELL - s.y;
  return Math.sqrt(dx * dx + dy * dy) <= s.r;
};
/** What a planting list's cell has had from later stamps. */
const SQUARE = 1, DISC = 2;

/** The planting list without the stamps nothing can tell are gone (the same objects, in the same order). */
export function compactFoliage(list: readonly FoliageStamp[], settled: (s: FoliageStamp) => boolean = settledAlways): FoliageStamp[] {
  const covered = new Map<string, Grid>();
  const keep = new Array<boolean>(list.length).fill(true);
  for (let k = list.length - 1; k >= 0; k--) {
    const s = list[k];
    if (!settled(s)) continue;
    let mine = covered.get(s.by ?? '');
    if (!mine) covered.set(s.by ?? '', (mine = new Grid()));
    const grid = mine;
    if (eachCell(s.x, s.y, s.r, (i, j) => { const had = grid.get(i, j); return !!(had & SQUARE) && (!!(had & DISC) || !inDisc(s, i, j)); })) { keep[k] = false; continue; }
    eachCell(s.x, s.y, s.r, (i, j) => { grid.set(i, j, grid.get(i, j) | SQUARE | (inDisc(s, i, j) ? DISC : 0)); });
  }
  return list.filter((_, k) => keep[k]);
}

/**
 * The hill list without the stamps that left no mark on the field: the same objects, in the same order, but for a
 * stamp left only to keep the wild trees off, which becomes one that does nothing.
 */
export function compactHills(list: readonly HillStamp[], settled: (s: HillStamp) => boolean = settledAlways): HillStamp[] {
  const n = hillGrid().n, f = new TiledField(n, () => 0), grid = (v: number) => (v + MAP_HALF) / HILL_CELL;
  // Which group of stamps made each cell that isn't flat (its stamp's number + 1), how many such cells each group has, and who is in a group with whom.
  const madeBy = new Grid(), parent = list.map((_, k) => k), live = new Array<number>(list.length).fill(0);
  const find = (k: number): number => { while (parent[k] !== k) k = parent[k] = parent[parent[k]]; return k; };
  list.forEach((s, k) => {
    const i0 = Math.max(0, Math.floor(grid(s.x - s.r))), i1 = Math.min(n - 1, Math.ceil(grid(s.x + s.r)));
    const j0 = Math.max(0, Math.floor(grid(s.y - s.r))), j1 = Math.min(n - 1, Math.ceil(grid(s.y + s.r)));
    // (a stamp reads the ground in its reach, and smoothing the cells round that: what it does depends on whoever made those)
    let me = k;
    for (let j = Math.max(0, j0 - 1); j <= Math.min(n - 1, j1 + 1); j++) for (let i = Math.max(0, i0 - 1); i <= Math.min(n - 1, i1 + 1); i++) {
      const by = madeBy.get(i, j);
      if (!by) continue;
      const a = find(by - 1);
      if (a !== me) { parent[a] = me; live[me] += live[a]; live[a] = 0; }
    }
    pressStamp(f, s);
    me = find(k);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const was = madeBy.get(i, j) !== 0, now = f.get(i, j) > FLAT;
      if (now && !was) { madeBy.set(i, j, k + 1); live[me]++; } else if (!now && was) { madeBy.set(i, j, 0); live[me]--; }
    }
  });
  // A group all of whose ground is flat again, and none of it still to be undone, is gone.
  const stuck = new Set<number>();
  list.forEach((s, k) => { if (!settled(s)) stuck.add(find(k)); });
  const gone = list.map((_, k) => live[find(k)] === 0 && !stuck.has(find(k)));
  // What it still does: keep the wild trees off ground nothing else (that will stay) does.
  const bare = new Grid(), mark = (s: HillStamp) => { eachCell(s.x, s.y, s.r + BARE_MARGIN, (i, j) => { bare.set(i, j, 1); }); };
  list.forEach((s, k) => { if (!gone[k] && settled(s)) mark(s); });
  const out: HillStamp[] = [];
  list.forEach((s, k) => {
    if (!gone[k]) { out.push(s); return; }
    if (eachCell(s.x, s.y, s.r + BARE_MARGIN, (i, j) => bare.get(i, j) === 1)) return;
    mark(s);
    out.push(s.h === 0 && !s.op ? s : { x: s.x, y: s.y, r: s.r, h: 0, ...(s.by ? { by: s.by } : {}) });
  });
  // (nothing to gain: leave the list as it is)
  return out.length < list.length ? out : [...list];
}

/**
 * Runs the cleanups on the live lists, on the server. Stamps made within the undo window are left for later; the
 * caller sends the new lists to everyone.
 */
export class StampCompactor {
  private madeAt = new WeakMap<object, number>();
  private ranAt = { foliage: -Infinity, hills: -Infinity };
  private sizes = { foliage: -1, hills: -1 };
  constructor(private undoMs: number) {}

  /** These stamps were just made. */
  note(stamps: readonly object[], now = Date.now()): void {
    for (const s of stamps) this.madeAt.set(s, now);
  }

  /** Clean up one list, if it is worth it (see run). Returns how many went. */
  private one<K extends 'foliage' | 'hills'>(which: K, now: number, full: boolean, size: number, compact: (settled: (s: object) => boolean) => object[], apply: (list: object[]) => void): number {
    if (full ? now - this.ranAt[which] < MIN_GAP : size === this.sizes[which]) return 0;
    this.ranAt[which] = now;
    this.sizes[which] = size;
    const left = compact((s) => now - (this.madeAt.get(s) ?? -Infinity) > this.undoMs), freed = size - left.length;
    if (freed < (full ? 1 : WORTH_IT)) return 0;
    apply(left);
    this.sizes[which] = left.length;
    return freed;
  }

  /**
   * Clean up, if it is worth it. `full`: that list, or a player's share of it, has run out, so whatever comes free is
   * worth having (at most once a minute). Otherwise both lists, if they have changed and it frees a good many.
   * Returns how many went from each.
   */
  run(now = Date.now(), full?: 'foliage' | 'hills'): { foliage: number; hills: number } {
    const foliage = !full || full === 'foliage' ? this.one('foliage', now, !!full, foliageStamps().length, (settled) => compactFoliage(foliageStamps(), settled), (left) => keepFoliage(left as FoliageStamp[])) : 0;
    const hills = !full || full === 'hills' ? this.one('hills', now, !!full, hillStamps().length, (settled) => compactHills(hillStamps(), settled), (left) => { setHills(left as HillStamp[]); takeHillDirty(); }) : 0;
    return { foliage, hills };
  }
}

/** How close to a limit a command may come before a cleanup is tried first: the most dabs one command can carry. */
const NEAR = 16;
/** Has the region's planting, or this player's share of it, nearly run out? */
export const foliageNearlyFull = (who: string): boolean =>
  foliageStamps().length > FOLIAGE.maxStamps - NEAR || foliageStamps().filter((s) => s.by === who).length > FOLIAGE.perPlayer - NEAR;
/** Has the region's hill shaping, or this player's share of it, nearly run out? */
export const hillsNearlyFull = (who: string): boolean =>
  hillStamps().length > HILLS.maxStamps - NEAR || hillStamps().filter((s) => s.by === who).length > HILLS.perPlayer - NEAR;
