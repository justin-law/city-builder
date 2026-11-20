import type { RoadNetwork } from '../net/network';
import type { Block, Building, BuildingKind } from './buildings';

/**
 * Lot fill: a city building covers its lot. The layouts in buildings.ts draw
 * each kind at its standard size, and a standard building on a bigger lot (or
 * a tower on its own, with a plaza all round) leaves the block looking empty
 * between the roads. After a layout, the open ground left on the lot (not
 * parking, driveways, garage ramps or trees) is built on:
 *
 * - **podium**: under a tower, a low base built out to the lot lines (the
 *   tower rises out of it), as downtown towers stand on their shops and lobbies;
 * - **wing**: behind or beside a lower building, back wings and annexes that
 *   leave what is there alone.
 *
 * Lots are measured on a 1 m grid and the open ground taken in a few big
 * rectangles, so odd scraps stay open. Deterministic: it draws only on the
 * layout's own seeded random numbers.
 */
export type FillMode = 'podium' | 'wing';

/** Which kinds are filled, how, and the storey heights of what is added (min, max metres). */
export const FILL: Partial<Record<BuildingKind, { mode: FillMode; h: [number, number]; front: number }>> = {
  tower: { mode: 'podium', h: [7, 14], front: 1.5 },
  apartments: { mode: 'wing', h: [9.6, 16], front: 2.5 },
  shops: { mode: 'wing', h: [4, 8], front: 2 },
  smalloffice: { mode: 'wing', h: [6.4, 10], front: 2 },
};

const PODIUM = ['#d9c7a3', '#c7bfae', '#e8e4dc', '#b9b2a4', '#cdbfae', '#a9a498'];
const WING = ['#a8553f', '#b86b4a', '#8e4a3a', '#c9a77c', '#d9cdb5', '#9a6b52', '#c4b49a'];
/** Ignore open ground narrower than this (m), or smaller than MIN_AREA (m²). */
const MIN_SIDE = 6, MIN_AREA = 70;

/** Build on the open ground of a lot (see above). `mode` defaults to the kind's. Returns how many blocks were added. */
export function fillLot(b: Building, rnd: () => number, mode?: FillMode): number {
  const spec = FILL[b.kind];
  if (!spec) return 0;
  // A downtown "filler" lot (a row of mid-rises, a garage: no tower style) gets wings, not a podium; a surface car park is all paving.
  const m: FillMode = mode ?? (b.kind === 'tower' && !b.form ? 'wing' : spec.mode);
  const nu = Math.floor(b.w), nv = Math.floor(b.d), u0 = -b.w / 2 + (b.w - nu) / 2;
  if (nu < MIN_SIDE || nv < MIN_SIDE) return 0;
  const free = new Uint8Array(nu * nv).fill(1);
  const mark = (cu: number, cv: number, w: number, d: number) => {
    const i0 = Math.max(0, Math.floor(cu - w / 2 - u0)), i1 = Math.min(nu - 1, Math.ceil(cu + w / 2 - u0) - 1);
    const j0 = Math.max(0, Math.floor(cv - d / 2)), j1 = Math.min(nv - 1, Math.ceil(cv + d / 2) - 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) free[j * nu + i] = 0;
  };
  // Keep a strip at the front (the sidewalk side) and a hair off the side and back lines.
  mark(0, spec.front / 2, b.w, spec.front);
  mark(-b.w / 2, b.d / 2, 0.8, b.d); mark(b.w / 2, b.d / 2, 0.8, b.d); mark(0, b.d, b.w, 0.8);
  for (const p of b.paved) mark(p.u, p.v, p.w + 1.2, p.d + 1.2);
  for (const c of b.clear ?? []) mark(c.u, c.v, c.w + 1, c.d + 1);
  for (const t of b.trees ?? []) mark(t.u, t.v, 4 * t.s, 4 * t.s);
  for (const s of b.spaces) {
    if (s.hidden) continue;
    const dx = s.x - b.ox, dy = s.y - b.oy, u = dx * b.ux + dy * b.uy, v = dx * b.vx + dy * b.vy;
    if (v > 0) mark(u, v, 6, 6);
  }
  // Wings go round what stands; a podium goes under it (only the ground-level details it would swallow are kept clear).
  for (const k of b.blocks) if (m === 'wing' || ((k.y0 ?? 0) === 0 && k.h < 2.5)) mark(k.u, k.v, k.w, k.d);

  const ground = b.blocks.filter((k) => (k.y0 ?? 0) === 0 && k.h >= 2.5), top = Math.max(0, ...ground.map((k) => k.h));
  const main = ground.reduce<Block | null>((a, k) => (!a || k.w * k.d > a.w * a.d ? k : a), null); // (an apartment block's wings are of a piece with it)
  let added = 0;
  for (let n = 0; n < 4; n++) {
    const r = largestRect(free, nu, nv);
    if (!r || r.w < MIN_SIDE || r.h < MIN_SIDE || r.w * r.h < MIN_AREA) break;
    for (let j = r.j; j < r.j + r.h; j++) for (let i = r.i; i < r.i + r.w; i++) free[j * nu + i] = 0;
    const [lo, hi] = spec.h;
    // Never taller than what it is built round (a wing stays below the main block), and clear of every roof it meets.
    let h = lo + rnd() * (hi - lo);
    if (m === 'wing' && top > 0) h = Math.min(h, Math.max(3.2, top * 0.75));
    if (m === 'wing' && b.kind === 'tower') h = Math.max(h, 10 + rnd() * 10); // (downtown: mid-rise backs)
    const blk: Block = {
      u: u0 + r.i + r.w / 2, v: r.j + r.h / 2, w: r.w, d: r.h, h, roof: 'flat',
      color: m === 'podium' ? PODIUM[(rnd() * PODIUM.length) | 0] : b.kind === 'apartments' && main ? main.color : WING[(rnd() * WING.length) | 0],
      ...(m === 'podium' ? { windows: 'bands' as const, glass: '#3f4f5c' } : {}),
    };
    blk.h = clearOfRoofs(b.blocks, blk);
    clearOfWalls(b.blocks, blk);
    b.blocks.push(blk);
    added++;
  }
  return added;
}

/** A height for `k` whose roof doesn't meet another roof (or a floor) it overlaps at the same level: two surfaces at one height flicker. */
function clearOfRoofs(blocks: Block[], k: Block): number {
  let h = k.h;
  const over = blocks.filter((o) => Math.abs(o.u - k.u) < (o.w + k.w) / 2 && Math.abs(o.v - k.v) < (o.d + k.d) / 2);
  for (let tries = 0; tries < 12; tries++) {
    if (!over.some((o) => Math.abs((o.y0 ?? 0) + o.h - h) < 0.3 || Math.abs((o.y0 ?? 0) - h) < 0.3)) break;
    h += 0.7;
  }
  return h;
}

/**
 * Draw `k` in a little where one of its walls would lie in the plane of a wall of a block it meets (a podium's edge on the 1 m grid
 * under a tower's tier on a whole metre): two walls in one plane, of different colours and windows, flicker.
 */
function clearOfWalls(blocks: Block[], k: Block): void {
  const INSET = 0.3;
  for (const o of blocks) {
    if (o.h < 0.05 || (o.y0 ?? 0) >= k.h || (o.y0 ?? 0) + o.h <= 0) continue;
    const ou = [o.u - o.w / 2, o.u + o.w / 2], ov = [o.v - o.d / 2, o.v + o.d / 2];
    const meetsV = Math.min(ov[1], k.v + k.d / 2) > Math.max(ov[0], k.v - k.d / 2), meetsU = Math.min(ou[1], k.u + k.w / 2) > Math.max(ou[0], k.u - k.w / 2);
    for (const s of [-1, 1]) {
      if (meetsV && ou.some((e) => Math.abs(k.u + s * k.w / 2 - e) < 0.05)) { k.w -= INSET; k.u -= s * INSET / 2; }
      if (meetsU && ov.some((e) => Math.abs(k.v + s * k.d / 2 - e) < 0.05)) { k.d -= INSET; k.v -= s * INSET / 2; }
    }
  }
}

/** The biggest all-free rectangle in a grid (cells, row-major, nu wide), by the histogram method. */
function largestRect(free: Uint8Array, nu: number, nv: number): { i: number; j: number; w: number; h: number } | null {
  const hgt = new Int32Array(nu);
  let best: { i: number; j: number; w: number; h: number } | null = null, bestA = 0;
  const stack: number[] = [];
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) hgt[i] = free[j * nu + i] ? hgt[i] + 1 : 0;
    stack.length = 0;
    for (let i = 0; i <= nu; i++) {
      const hi = i < nu ? hgt[i] : 0;
      while (stack.length && hgt[stack[stack.length - 1]] >= hi) {
        const top = stack.pop()!, h = hgt[top], left = stack.length ? stack[stack.length - 1] + 1 : 0, w = i - left;
        // (prefer rectangles that are not too thin: a 1 m sliver the length of the lot is no building)
        const a = Math.min(w, h) >= MIN_SIDE ? w * h : 0;
        if (a > bestA) { bestA = a; best = { i: left, j: j - h + 1, w, h }; }
      }
      stack.push(i);
    }
  }
  return best;
}

/**
 * How much of some land is built on: of the ground inside the given
 * rectangles that is not road, the share under a building (roof) and the
 * share inside some lot (lot). Sampled every 2 m. For the lot-fill tests and
 * scripts/measure-lots.mts.
 */
export function coverage(net: RoadNetwork, buildings: Building[], rects: { x0: number; y0: number; x1: number; y1: number }[]): { roof: number; lot: number } {
  const STEP = 2;
  // Roads: centreline samples and half widths, to leave the carriageway out of the land.
  const roads: { pts: { x: number; y: number }[]; hw: number }[] = [];
  for (const s of net.segs.values()) {
    const c = net.cubic(s), n = Math.max(2, Math.ceil(Math.hypot(c.p3.x - c.p0.x, c.p3.y - c.p0.y) / 2));
    const pts = []; for (let i = 0; i <= n; i++) pts.push(net.pointAt(s, i / n));
    roads.push({ pts, hw: net.halfWidth(s) });
  }
  let land = 0, roof = 0, lot = 0;
  for (const R of rects) {
    const near = buildings.filter((b) => {
      const cx = b.ox + b.vx * b.d / 2, cy = b.oy + b.vy * b.d / 2, r = Math.hypot(b.w, b.d) / 2;
      return cx + r > R.x0 && cx - r < R.x1 && cy + r > R.y0 && cy - r < R.y1;
    });
    const nearRoads = roads.filter((r) => r.pts.some((p) => p.x > R.x0 - 30 && p.x < R.x1 + 30 && p.y > R.y0 - 30 && p.y < R.y1 + 30));
    for (let x = R.x0 + STEP / 2; x < R.x1; x += STEP) for (let y = R.y0 + STEP / 2; y < R.y1; y += STEP) {
      if (nearRoads.some((r) => r.pts.some((p) => Math.abs(p.x - x) < r.hw && Math.abs(p.y - y) < r.hw && Math.hypot(p.x - x, p.y - y) < r.hw))) continue;
      land++;
      let inLot = false, under = false;
      for (const b of near) {
        const dx = x - b.ox, dy = y - b.oy, u = dx * b.ux + dy * b.uy, v = dx * b.vx + dy * b.vy;
        if (Math.abs(u) > b.w / 2 || v < 0 || v > b.d) continue;
        inLot = true;
        if (b.blocks.some((k) => k.h >= 2.5 && k.w * k.d >= 6 && Math.abs(u - k.u) <= k.w / 2 && Math.abs(v - k.v) <= k.d / 2)) { under = true; break; }
      }
      if (inLot) lot++;
      if (under) roof++;
    }
  }
  return { roof: land ? roof / land : 0, lot: land ? lot / land : 0 };
}
