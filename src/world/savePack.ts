import type { NetSnapshot } from '../net/network';
import type { Block, Building, Space } from './buildings';

/**
 * How a save holds its buildings (see save.ts): each lot's blocks and parking in short lists of whole centimetres
 * instead of objects with long fractions, a quarter of the size. Buildings hold no seed, and were laid out by whatever
 * the layouts did the day they were built, so they can't be drawn again from less: this keeps every block and space, to
 * the centimetre, in fewer characters. Any other field on a building goes through as it is.
 */
export interface PackedLot {
  /** ox, oy, w, d in centimetres (w and d after the unit vectors), and ux, uy, vx, vy: [ox, oy, ux, uy, vx, vy, w, d]. */
  f: number[];
  /** Where it meets its road: [seg, t, side, x, y], absent if it doesn't. */
  at?: number[];
  /** [u, v, w, d, h, colour, flags, y0, rise, roofColor, anything else]: see packBlock. */
  blocks?: unknown[][];
  /** Runs of spaces alike: see packSpaces. */
  spaces?: number[][];
  queue?: number[][];
  /** [u, v, w, d, flags, colour]. */
  paved?: number[][];
  /** [u, v, s]. */
  trees?: number[][];
  /** [u, v, w, d]. */
  clear?: number[][];
  [other: string]: unknown;
}

const cm = (v: number): number => Math.round(v * 100);
/** (A size stays a size: something thin never rounds away to nothing.) */
const cmSize = (v: number): number => (v > 0 ? Math.max(1, cm(v)) : cm(v));
const fixed = (v: number, places: number): number => { const k = 10 ** places; return Math.round(v * k) / k; };
/** To the centimetre. */
const roundCm = (v: number): number => fixed(v, 2);
/** Unit vectors and shares of a road: a millimetre or so over the longest lot and the longest road. */
const UNIT_PLACES = 5, T_PLACES = 6;
/** Headings, in ten-thousandths of a radian. */
const HEADING = 1e4;

/** The colours in a save, each written once. */
export class Palette {
  readonly list: string[] = [];
  private readonly at = new Map<string, number>();
  of(c: string): number {
    let i = this.at.get(c);
    if (i === undefined) { i = this.list.length; this.list.push(c); this.at.set(c, i); }
    return i;
  }
}

const ROOFS: Record<string, number> = { flat: 1, gable: 2, hip: 3 }, ROOF_NAMES = [undefined, 'flat', 'gable', 'hip'] as const;

function packBlock(k: Block, p: Palette): unknown[] {
  const roof = k.roof ? ROOFS[k.roof] ?? 0 : 0;
  let rest: Record<string, unknown> | null = null;
  for (const key in k) {
    if (key === 'u' || key === 'v' || key === 'w' || key === 'd' || key === 'h' || key === 'color' || key === 'y0' || key === 'rise' || key === 'roofColor') continue;
    if ((key === 'plain' && k.plain === true) || (key === 'roof' && roof)) continue;
    (rest ??= {})[key] = (k as unknown as Record<string, unknown>)[key];
  }
  const t: unknown[] = [cm(k.u), cm(k.v), cmSize(k.w), cmSize(k.d), cmSize(k.h), p.of(k.color),
    (k.plain === true ? 1 : 0) | (roof << 1), k.y0 === undefined ? null : cm(k.y0), k.rise === undefined ? null : cm(k.rise), k.roofColor === undefined ? null : p.of(k.roofColor), rest];
  while (t.length > 6 && (t[t.length - 1] === null || (t.length === 7 && t[6] === 0))) t.pop();
  return t;
}

function unpackBlock(t: unknown[], colours: string[]): Block {
  const n = t as number[], k: Block = { u: n[0] / 100, v: n[1] / 100, w: n[2] / 100, d: n[3] / 100, h: n[4] / 100, color: colours[n[5]] };
  if (t.length === 6) return k;
  if (n[6] & 1) k.plain = true;
  const roof = ROOF_NAMES[n[6] >> 1];
  if (roof) k.roof = roof;
  if (t[7] != null) k.y0 = n[7] / 100;
  if (t[8] != null) k.rise = n[8] / 100;
  if (t[9] != null) k.roofColor = colours[n[9]];
  if (t[10]) Object.assign(k, t[10]);
  return k;
}

/**
 * Spaces in their order (the simulation numbers them so), in runs of the same heading and the same flags (1 hidden,
 * 2 and 4 the truck's kind): [heading, flags, dx, dy, dx, dy...], each step in centimetres from the one before, the
 * first from the front of the lot. A parking lot's rows come down to a few short steps.
 */
function packSpaces(list: Space[], ox: number, oy: number): number[][] {
  const out: number[][] = [];
  let px = ox, py = oy, run: number[] | null = null;
  for (const s of list) {
    const a = Math.round(s.a * HEADING), flags = (s.hidden ? 1 : 0) | ((s.truck ?? 0) << 1), x = cm(s.x), y = cm(s.y);
    if (!run || run[0] !== a || run[1] !== flags) out.push((run = [a, flags]));
    run.push(x - px, y - py);
    px = x; py = y;
  }
  return out;
}

function unpackSpaces(runs: number[][], ox: number, oy: number): Space[] {
  const out: Space[] = [];
  let x = ox, y = oy;
  for (const run of runs) {
    const a = run[0] / HEADING, flags = run[1];
    for (let i = 2; i < run.length; i += 2) {
      x += run[i]; y += run[i + 1];
      const s: Space = { x: x / 100, y: y / 100, a };
      if (flags & 1) s.hidden = true;
      if (flags >> 1) s.truck = (flags >> 1) as 1 | 2;
      out.push(s);
    }
  }
  return out;
}

/** What rarely changes on a lot and takes the room: its blocks, parking, paving and trees. */
function packGoods(b: Building, p: Palette): Partial<PackedLot> {
  const out: Partial<PackedLot> = {}, ox = cm(b.ox), oy = cm(b.oy);
  if (b.blocks?.length) out.blocks = b.blocks.map((k) => packBlock(k, p));
  if (b.spaces?.length) out.spaces = packSpaces(b.spaces, ox, oy);
  if (b.queue) out.queue = packSpaces(b.queue, ox, oy);
  if (b.paved?.length) out.paved = b.paved.map((q) => {
    const t = [cm(q.u), cm(q.v), cmSize(q.w), cmSize(q.d)], flags = (q.stalls ? 1 : 0) | (q.noApron ? 2 : 0);
    if (flags || q.color !== undefined) t.push(flags);
    if (q.color !== undefined) t.push(p.of(q.color));
    return t;
  });
  if (b.trees) out.trees = b.trees.map((t) => [cm(t.u), cm(t.v), cm(t.s)]);
  if (b.clear) out.clear = b.clear.map((c) => [cm(c.u), cm(c.v), cmSize(c.w), cmSize(c.d)]);
  return out;
}

/** Where it stands, and every other field as it is (but for the ones that come and go all the time: see lively). */
function packFrame(b: Building): PackedLot {
  const { blocks: _b, spaces: _s, queue: _q, paved: _p, trees: _t, clear: _c, ox, oy, ux, uy, vx, vy, w, d, access, desire: _de, wealth: _we, harvest: _ha, cutOff: _co, ...rest } = b;
  const out: PackedLot = { ...rest, f: [cm(ox), cm(oy), fixed(ux, UNIT_PLACES), fixed(uy, UNIT_PLACES), fixed(vx, UNIT_PLACES), fixed(vy, UNIT_PLACES), cmSize(w), cmSize(d)] };
  if (access) out.at = [access.seg, fixed(access.t, T_PLACES), access.side, cm(access.x), cm(access.y)];
  return out;
}

/** A lot's fields that change all the time: every home's desirability, each time the city is scored. */
const lively = (b: Building) => ({ ...(b.desire !== undefined ? { desire: b.desire } : {}), ...(b.wealth !== undefined ? { wealth: b.wealth } : {}), ...(b.harvest !== undefined ? { harvest: b.harvest } : {}), ...(b.cutOff !== undefined ? { cutOff: b.cutOff } : {}) });

export function packLot(b: Building, p: Palette): PackedLot {
  return { ...packFrame(b), ...lively(b), ...packGoods(b, p) };
}

export function unpackLot(lot: PackedLot, colours: string[]): Building {
  const { f, at, blocks, spaces, queue, paved, trees, clear, ...rest } = lot;
  const b = {
    ...rest,
    ox: f[0] / 100, oy: f[1] / 100, ux: f[2], uy: f[3], vx: f[4], vy: f[5], w: f[6] / 100, d: f[7] / 100,
    access: at ? { seg: at[0], t: at[1], side: at[2] as 1 | -1, x: at[3] / 100, y: at[4] / 100 } : null,
    blocks: (blocks ?? []).map((t) => unpackBlock(t, colours)),
    spaces: unpackSpaces(spaces ?? [], f[0], f[1]),
    paved: (paved ?? []).map((t) => {
      const q: Building['paved'][number] = { u: t[0] / 100, v: t[1] / 100, w: t[2] / 100, d: t[3] / 100 };
      if (t[4] & 1) q.stalls = true;
      if (t[4] & 2) q.noApron = true;
      if (t[5] !== undefined) q.color = colours[t[5]];
      return q;
    }),
  } as unknown as Building;
  if (queue) b.queue = unpackSpaces(queue, f[0], f[1]);
  if (trees) b.trees = trees.map((t) => ({ u: t[0] / 100, v: t[1] / 100, s: t[2] / 100 }));
  if (clear) b.clear = clear.map((t) => ({ u: t[0] / 100, v: t[1] / 100, w: t[2] / 100, d: t[3] / 100 }));
  return b;
}

/** A network's snapshot (a copy) to the centimetre. */
export function roundNet(s: NetSnapshot): NetSnapshot {
  for (const n of s.nodes) { n.x = roundCm(n.x); n.y = roundCm(n.y); }
  for (const g of s.segs) {
    g.c1.x = roundCm(g.c1.x); g.c1.y = roundCm(g.c1.y);
    g.c2.x = roundCm(g.c2.x); g.c2.y = roundCm(g.c2.y);
    if (g.port) {
      const { a, b } = g.port;
      g.port = { ...(a ? { a: { x: roundCm(a.x), y: roundCm(a.y) } } : {}), ...(b ? { b: { x: roundCm(b.x), y: roundCm(b.y) } } : {}) };
    }
  }
  return s;
}

/** A lot as last written, to tell whether it needs writing again. */
interface LotMemo {
  json: string; goods: string; frame: string;
  desire?: number; wealth?: number; harvest?: number; cutOff?: number;
  // what its goods were written from
  blocks: Block[]; spaces: Space[]; queue?: Space[]; paved: Building['paved']; trees?: Building['trees']; clear?: Building['clear'];
  blockN: number; spaceN: number; queueN: number; pavedN: number; treeN: number; clearN: number;
  ox: number; oy: number; w: number; d: number;
  // and its frame: every field as it stood, and where it met its road
  seen: unknown[];
  seg: number; t: number; x: number; y: number;
}

/**
 * Lots as JSON, each kept from one save to the next, so that saving a big city doesn't mean writing out every block of
 * it again (most of a save's time on the shard's thread: see worldHost.ts). A lot is written again if a field of it has
 * changed; its goods only if they are new arrays, or longer or shorter, or the lot has moved or changed size. (A layout
 * edits them as it is made, and nothing after it but those.) A fresh LotWriter writes everything, and a save the
 * world's next start depends on uses one: see worldHost.ts, saveNow. The lively fields are added on to the rest by hand:
 * they change on every home at once, and a whole frame each is what would take the time.
 */
export class LotWriter {
  readonly palette = new Palette();
  private readonly memo = new WeakMap<Building, LotMemo>();

  json(b: Building): string {
    let m = this.memo.get(b), stale = false;
    if (!m || !sameGoods(m, b)) {
      const goods = JSON.stringify(packGoods(b, this.palette)).slice(1, -1);
      m = { ...(m ?? { json: '', frame: '', seen: [], seg: 0, t: 0, x: 0, y: 0 }), goods, blocks: b.blocks, spaces: b.spaces, queue: b.queue, paved: b.paved, trees: b.trees, clear: b.clear,
        blockN: b.blocks?.length ?? 0, spaceN: b.spaces?.length ?? 0, queueN: b.queue?.length ?? 0, pavedN: b.paved?.length ?? 0, treeN: b.trees?.length ?? 0, clearN: b.clear?.length ?? 0, ox: b.ox, oy: b.oy, w: b.w, d: b.d };
      this.memo.set(b, m);
      stale = true;
    }
    if (!sameFrame(m, b)) {
      m.frame = JSON.stringify(packFrame(b)).slice(0, -1);
      const seen: unknown[] = [];
      for (const k in b) if (!isLively(k)) seen.push(b[k as keyof Building]);
      m.seen = seen;
      const a = b.access;
      m.seg = a?.seg ?? -1; m.t = a?.t ?? 0; m.x = a?.x ?? 0; m.y = a?.y ?? 0;
      stale = true;
    }
    if (stale || m.desire !== b.desire || m.wealth !== b.wealth || m.harvest !== b.harvest || m.cutOff !== b.cutOff) {
      m.desire = b.desire; m.wealth = b.wealth; m.harvest = b.harvest; m.cutOff = b.cutOff;
      let live = '';
      if (b.desire !== undefined) live += `,"desire":${jsonNumber(b.desire)}`;
      if (b.wealth !== undefined) live += `,"wealth":${jsonNumber(b.wealth)}`;
      if (b.harvest !== undefined) live += `,"harvest":${jsonNumber(b.harvest)}`;
      if (b.cutOff !== undefined) live += `,"cutOff":${jsonNumber(b.cutOff)}`;
      m.json = m.goods ? `${m.frame}${live},${m.goods}}` : `${m.frame}${live}}`;
    }
    return m.json;
  }
}

const isLively = (k: string): boolean => k === 'desire' || k === 'wealth' || k === 'harvest' || k === 'cutOff';
/** (As JSON writes a number that isn't one.) */
const jsonNumber = (v: number): string => (Number.isFinite(v) ? String(v) : 'null');

function sameGoods(m: LotMemo, b: Building): boolean {
  return m.blocks === b.blocks && m.spaces === b.spaces && m.queue === b.queue && m.paved === b.paved && m.trees === b.trees && m.clear === b.clear
    && m.blockN === (b.blocks?.length ?? 0) && m.spaceN === (b.spaces?.length ?? 0) && m.queueN === (b.queue?.length ?? 0) && m.pavedN === (b.paved?.length ?? 0) && m.treeN === (b.trees?.length ?? 0) && m.clearN === (b.clear?.length ?? 0)
    && m.ox === b.ox && m.oy === b.oy && m.w === b.w && m.d === b.d;
}

function sameFrame(m: LotMemo, b: Building): boolean {
  const a = b.access;
  if ((a?.seg ?? -1) !== m.seg || (a?.t ?? 0) !== m.t || (a?.x ?? 0) !== m.x || (a?.y ?? 0) !== m.y) return false;
  const seen = m.seen, o = b as unknown as Record<string, unknown>;
  let n = 0;
  for (const k in o) if (!isLively(k) && o[k] !== seen[n++]) return false; // (a field added or taken away shifts the rest along)
  return n === seen.length;
}
