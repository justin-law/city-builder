import type { Block, Building, BuildingKind } from './buildings';

/**
 * Wedge lots: where two roads meet at a sharp angle, the land between them is a wedge, and a rectangular lot
 * on either road runs into the other one. A lot (and a building mass on it) can narrow towards its back, so
 * that one side runs along the other road: a trapezoid, or a triangle where it narrows to a point, as the
 * Flatiron Building stands between Broadway and Fifth Avenue.
 *
 * A taper keeps the front edge (along the road it faces) whole and pulls the back corners in: `l` metres from
 * the left, `r` from the right (seen facing the lot from the road, u running left to right). Where l + r is the
 * width, the back is a point. Lots find their taper in infill.ts (wedgeFit); this file reshapes a building laid
 * out for a rectangular lot to its wedge: city buildings are built new to the lot lines (flatirons), the rest
 * are cut back to stay inside it.
 */
export interface Taper { l: number; r: number }

/** A wedge lot as planned: its taper and its depth (often less than the standard depth, where the wedge is tight). */
export interface Wedge extends Taper { d: number }

/** Footprint corners in lot coordinates (u, v): front left, front right, back right, back left. */
export function footprint(u: number, v: number, w: number, d: number, t?: Taper): [number, number][] {
  const l = t?.l ?? 0, r = t?.r ?? 0, v0 = v - d / 2, v1 = v + d / 2;
  return [[u - w / 2, v0], [u + w / 2, v0], [u + w / 2 - r, v1], [u - w / 2 + l, v1]];
}

/** Ground area of a block (m²), less what its taper cuts off. */
export const blockArea = (k: Block) => k.w * k.d - ((k.taper?.l ?? 0) + (k.taper?.r ?? 0)) * k.d / 2;

/**
 * Kinds that can stand on a wedge lot: buildings, not the big yards and car parks laid out in rows. Not the office
 * park either: its lot is a campus (130 m by 120 m), and built to a wedge's lines it was one solid triangle of 5,000
 * to 12,000 m² and 30 m tall that stood out among everything round it (cut back instead, nothing of it was left).
 */
export const WEDGE_KINDS = new Set<BuildingKind>([
  'house', 'rowhouse', 'walkup', 'apartments', 'storefront', 'shops', 'smalloffice', 'tower',
  'police', 'fire', 'hospital', 'cinema', 'garage', 'warehouse', 'factory', 'datacenter',
]);

/** Kinds built anew to a wedge lot's lines (a flatiron), not cut back from their usual layout. */
export const FLATIRON_KINDS = new Set<BuildingKind>(['walkup', 'apartments', 'storefront', 'shops', 'smalloffice', 'tower']);

/** The lot's left and right lot lines at depth v (u), with the lot's taper. */
function lines(b: Building): { L: (v: number) => number; R: (v: number) => number } {
  const l = b.taper?.l ?? 0, r = b.taper?.r ?? 0;
  return { L: (v) => -b.w / 2 + (l * v) / b.d, R: (v) => b.w / 2 - (r * v) / b.d };
}

/**
 * A tapered block filling the lot between depths v0 and v1, `inset` metres inside its side lines (measured
 * square to them, slanted or not); where the sides meet before v1, it stops where it is `tip` metres across.
 * Null where it would be under 3 m across at its front.
 */
export function wedgeBlock(b: Building, v0: number, v1: number, inset: number, tip = 2.5): Pick<Block, 'u' | 'v' | 'w' | 'd' | 'taper'> | null {
  const { L, R } = lines(b), l = b.taper?.l ?? 0, r = b.taper?.r ?? 0;
  const sl = inset * Math.hypot(1, l / b.d), sr = inset * Math.hypot(1, r / b.d);
  const left = (v: number) => L(v) + sl, right = (v: number) => R(v) - sr;
  if (right(v0) - left(v0) < 3) return null;
  if (right(v1) - left(v1) < tip) {
    // (the width narrows linearly: where it is `tip` across)
    const w0 = right(v0) - left(v0), w1 = right(v1) - left(v1);
    v1 = v0 + ((v1 - v0) * (w0 - tip)) / (w0 - w1);
  }
  if (v1 - v0 < 3) return null;
  return taperOf(left(v0), right(v0), left(v1), right(v1), v0, v1);
}

/** A block's frame from its front corners (u at v0) and back corners (u at v1). */
function taperOf(fl: number, fr: number, bl: number, br: number, v0: number, v1: number): Pick<Block, 'u' | 'v' | 'w' | 'd' | 'taper'> {
  const l = Math.max(0, bl - fl), r = Math.max(0, fr - br);
  return { u: (fl + fr) / 2, v: (v0 + v1) / 2, w: fr - fl, d: v1 - v0, ...(l > 0.05 || r > 0.05 ? { taper: { l, r } } : {}) };
}

/**
 * Cut a building laid out for a rectangular lot back to its wedge (b.taper and b.d already set): masses whose
 * corners fall outside are given slanted walls along the lot line (or, under a pitched roof, made narrower),
 * small fittings, paving, parked cars and yard trees outside it are dropped.
 */
export function clipToWedge(b: Building): void {
  const { L, R } = lines(b), inside = (u: number, v: number, m = 0) => v >= -0.01 && v <= b.d - m && u >= L(v) + m && u <= R(v) - m;
  const out: Block[] = [];
  for (const k of b.blocks) {
    if (k.h < 0.05 && !k.plain) { out.push(k); continue; } // (roof colour markers: no ground of their own)
    const a0 = k.u - k.w / 2, a1 = k.u + k.w / 2, c0 = k.v - k.d / 2;
    let c1 = Math.min(k.v + k.d / 2, b.d);
    if (inside(a0, c0) && inside(a1, c0) && inside(a0, c1) && inside(a1, c1) && c1 === k.v + k.d / 2) { out.push(k); continue; }
    const pitched = k.roof === 'gable' || k.roof === 'hip' || k.roof === 'mansard';
    if (k.w < 6 || k.d < 6 || c0 < 0) continue; // (a fitting, a car, a sign, a canopy over the sidewalk: gone where it doesn't fit)
    if (c1 - c0 < 3) continue;
    if (pitched) { // narrower under the same roof
      const n0 = Math.max(a0, L(c1)), n1 = Math.min(a1, R(c1));
      if (n1 - n0 < 3) continue;
      out.push({ ...k, u: (n0 + n1) / 2, w: n1 - n0, v: (c0 + c1) / 2, d: c1 - c0 });
      continue;
    }
    const width = (v: number) => Math.min(a1, R(v)) - Math.max(a0, L(v));
    if (width(c0) < 3) continue;
    if (width(c1) < 1.5) { let lo = c0, hi = c1; for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; if (width(m) >= 1.5) lo = m; else hi = m; } c1 = lo; }
    if (c1 - c0 < 3) continue;
    out.push({ ...k, ...taperOf(Math.max(a0, L(c0)), Math.min(a1, R(c0)), Math.max(a0, L(c1)), Math.min(a1, R(c1)), c0, c1) });
  }
  b.blocks = out;
  b.paved = b.paved.flatMap((p) => {
    const c0 = p.v - p.d / 2, c1 = Math.min(p.v + p.d / 2, b.d), n0 = Math.max(p.u - p.w / 2, L(Math.max(0, c1))), n1 = Math.min(p.u + p.w / 2, R(Math.max(0, c1)));
    if (c0 < 0 && c1 <= 0.5) return [p]; // (an apron over the sidewalk)
    return n1 - n0 >= 3 && c1 - c0 >= 2 ? [{ ...p, u: (n0 + n1) / 2, w: n1 - n0, v: (c0 + c1) / 2, d: c1 - c0 }] : [];
  });
  const local = (x: number, y: number) => { const dx = x - b.ox, dy = y - b.oy; return [dx * b.ux + dy * b.uy, dx * b.vx + dy * b.vy]; };
  b.spaces = b.spaces.filter((s) => { if (s.hidden) return true; const [u, v] = local(s.x, s.y); return v < 0 || inside(u, v, 1); });
  if (b.trees) b.trees = b.trees.filter((t) => inside(t.u, t.v, 1.5));
  if (b.clear) b.clear = b.clear.filter((c) => inside(c.u, c.v));
}

const STONE = ['#d9c7a3', '#c7a77a', '#e8e4dc', '#cdbfae', '#b9ab95'];
const BRICK = ['#a8553f', '#b86b4a', '#8e4a3a', '#c4785a', '#9a6b52'];
const TRIM = ['#efe9dc', '#e3dccb', '#d6cdb9'];
const GLASS = ['#46597a', '#3d4d6b', '#4f6f8f', '#2f4a63'];

/**
 * A city building made for its wedge (b.taper and b.d already set): built out to the lot lines, a storey of
 * shops or a lobby in stone, the floors above in brick or stone, a cornice round the top following every wall,
 * and on a tower a set-back crown. Its narrow end is the prow on the corner. Drawn from the layout's random
 * numbers, so the same lot always gets the same building.
 */
export function flatironLayout(b: Building, rnd: () => number, scale: number): void {
  const base = ({ tower: [42, 60], office: [20, 18], apartments: [17, 15], smalloffice: [11, 8], walkup: [11, 5], shops: [7, 5], storefront: [7, 5] } as Partial<Record<BuildingKind, [number, number]>>)[b.kind] ?? [10, 6];
  const H = (base[0] + rnd() * base[1]) * (b.kind === 'tower' || b.kind === 'office' ? scale : 1);
  const stone = STONE[(rnd() * STONE.length) | 0], body = rnd() < 0.55 ? BRICK[(rnd() * BRICK.length) | 0] : stone;
  const trim = TRIM[(rnd() * TRIM.length) | 0], glass = GLASS[(rnd() * GLASS.length) | 0];
  const front = 1.5, back = b.d - 0.8;
  const ground = Math.min(4.6, H), main = wedgeBlock(b, front, back, 0.8);
  b.blocks = []; b.trees = []; b.clear = [];
  b.paved = b.paved.filter((p) => p.v + p.d / 2 <= 0.5); // (only what is in front of the lot)
  b.spaces = b.spaces.filter((s) => { const v = (s.x - b.ox) * b.vx + (s.y - b.oy) * b.vy; return v < 0 || s.hidden; });
  if (!main) return;
  b.blocks.push({ ...main, h: ground, color: stone, roof: 'flat', glass });
  if (H > ground + 2) {
    b.blocks.push({ ...main, h: H - ground, y0: ground, color: body, roof: 'flat', glass });
    const sill = wedgeBlock(b, front - 0.25, back + 0.25, 0.55); // (a band between the shops and the floors above)
    if (sill) b.blocks.push({ ...sill, h: 0.6, y0: ground - 0.3, color: trim, plain: true });
  }
  const cornice = wedgeBlock(b, front - 0.4, back + 0.4, 0.4);
  if (cornice) b.blocks.push({ ...cornice, h: 1.2, y0: H - 1.4, color: trim, plain: true });
  if (b.kind === 'tower' || (b.kind === 'office' && H > 30)) { // a set-back crown, a sixth to a third as tall again
    const crown = wedgeBlock(b, front + 4, back - 3, 4.5);
    if (crown) {
      const ch = H * (0.15 + rnd() * 0.2);
      b.blocks.push({ ...crown, h: ch, y0: H, color: body === stone ? stone : TRIM[0], roof: 'flat', glass });
      const cap = wedgeBlock(b, front + 3.7, back - 2.7, 4.2);
      if (cap) b.blocks.push({ ...cap, h: 0.8, y0: H + ch - 0.9, color: trim, plain: true });
      return;
    }
  }
  // A water tank on the roof, a few metres in from the front, where the wedge is widest.
  const l = main.taper?.l ?? 0, r = main.taper?.r ?? 0, at = 5;
  if (main.w - ((l + r) * at) / main.d > 10 && rnd() < 0.7) b.blocks.push({ u: main.u + ((l - r) * at) / (2 * main.d), v: front + at, w: 3.2, d: 3.2, h: 4, y0: H, color: '#8a5a3c', plain: true });
}
