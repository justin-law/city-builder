import type { BridgeStyle } from '../net/bridges';
import { waterDepth } from '../world/water';
import type { MeshBuilder } from './meshBuilder';

/**
 * Bridge structures under and over a deck: piers, arches, trusses, towers and
 * cables. Everything is built from boxes and thin prisms ("struts") along the
 * road's centreline samples, merged into the road's cached mesh.
 */
export type Sample = { x: number; y: number; h: number; tx: number; ty: number };
type At = (p: Sample, o: number, dy?: number) => number[];

const CONCRETE = '#b8b2a6', STONE = '#cdb48a', STONE_DARK = '#a8916a', IRON = '#2f5148', TOWER = '#c8452f', CABLE = '#e9e4da', PYLON = '#eef0f2';
const WATER_Y = 0.03;

/** A thin four-sided prism from a to b (three.js coordinates), faces wound outward. */
export function strut(m: MeshBuilder, a: number[], b: number[], r: number, color: string): void {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const L = Math.hypot(d[0], d[1], d[2]);
  if (L < 1e-3) return;
  const up = Math.abs(d[1]) / L > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const cross = (p: number[], q: number[]) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  const norm = (p: number[]) => { const l = Math.hypot(p[0], p[1], p[2]) || 1; return [p[0] / l * r, p[1] / l * r, p[2] / l * r]; };
  const u = norm(cross(d, up)), v = norm(cross(u, d));
  const off = [[u[0] + v[0], u[1] + v[1], u[2] + v[2]], [v[0] - u[0], v[1] - u[1], v[2] - u[2]], [-u[0] - v[0], -u[1] - v[1], -u[2] - v[2]], [u[0] - v[0], u[1] - v[1], u[2] - v[2]]];
  const A = off.map((o) => [a[0] + o[0], a[1] + o[1], a[2] + o[2]]), B = off.map((o) => [b[0] + o[0], b[1] + o[1], b[2] + o[2]]);
  for (let k = 0; k < 4; k++) {
    const k1 = (k + 1) % 4;
    const n = cross([A[k1][0] - A[k][0], A[k1][1] - A[k][1], A[k1][2] - A[k][2]], [B[k][0] - A[k][0], B[k][1] - A[k][1], B[k][2] - A[k][2]]);
    const out = [off[k][0] + off[k1][0], off[k][1] + off[k1][1], off[k][2] + off[k1][2]];
    if (n[0] * out[0] + n[1] * out[1] + n[2] * out[2] >= 0) m.quad(A[k], A[k1], B[k1], B[k], color);
    else m.quad(A[k], B[k], B[k1], A[k1], color);
  }
}

/** Distance-indexed access to centreline samples. */
function track(pts: Sample[]) {
  const s = [0];
  for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const total = s[s.length - 1];
  const point = (d: number): Sample => {
    d = Math.max(0, Math.min(total, d));
    let i = 1;
    while (i < s.length - 1 && s[i] < d) i++;
    const f = (d - s[i - 1]) / Math.max(1e-6, s[i] - s[i - 1]), a = pts[i - 1], b = pts[i];
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, h: a.h + (b.h - a.h) * f, tx: a.tx + (b.tx - a.tx) * f, ty: a.ty + (b.ty - a.ty) * f };
  };
  // The stretch over water (deck distances).
  let w0 = -1, w1 = -1;
  for (let i = 0; i < pts.length; i++) if (waterDepth(pts[i].x, pts[i].y) > 0) { if (w0 < 0) w0 = s[i]; w1 = s[i]; }
  if (w0 < 0) { w0 = total * 0.25; w1 = total * 0.75; }
  return { s, total, point, w0, w1 };
}

/** Vertical wall strip along the deck edge at offset o, between heights y0(d) and y1 (absolute). */
function wall(m: MeshBuilder, at: At, a: Sample, b: Sample, o: number, ya0: number, yb0: number, top: number, color: string): void {
  const p0 = at(a, o), p1 = at(b, o);
  const A0 = [p0[0], ya0, p0[2]], B0 = [p1[0], yb0, p1[2]], A1 = [p0[0], a.h + top, p0[2]], B1 = [p1[0], b.h + top, p1[2]];
  if (o > 0) m.quad(A1, A0, B0, B1, color); else m.quad(B1, B0, A0, A1, color);
}

/** A concrete pier: two columns and a cap under the deck. */
function beamPier(m: MeshBuilder, p: Sample, hw: number, depth: number): void {
  const top = p.h - depth;
  if (top < 1) return;
  m.box(p.x, p.y, hw * 2 + 0.6, 1.8, top - 1.3, 1.3, p.ty, -p.tx, CONCRETE);
  for (const o of [-0.55, 0.55]) m.box(p.x + p.ty * hw * o, p.y - p.tx * hw * o, 1.6, 1.6, -0.3, top - 1.0, p.ty, -p.tx, CONCRETE);
}

export function buildBridge(m: MeshBuilder, style: BridgeStyle, pts: Sample[], hw: number, at: At): void {
  const T = track(pts);
  const parapet = (color: string, y = 1.0) => {
    for (let i = 0; i < pts.length - 1; i++) for (const o of [-hw - 0.15, hw + 0.15]) {
      const a = pts[i], b = pts[i + 1];
      if (a.h < 0.6 && b.h < 0.6) continue;
      wall(m, at, a, b, o, a.h + 0.06, b.h + 0.06, y, color);
      wall(m, at, a, b, o > 0 ? o - 0.3 : o + 0.3, a.h + 0.06, b.h + 0.06, y, color);
    }
  };
  const approachPiers = (from: number, to: number, depth: number) => {
    for (let d = from; d <= to; d += 34) beamPier(m, T.point(d), hw, depth);
  };

  switch (style) {
    case 'beam': {
      for (let d = 18; d < T.total - 10; d += 36) beamPier(m, T.point(d), hw, 1.8);
      parapet('#d4cfc4', 0.9);
      break;
    }
    case 'arch': {
      // Masonry arches: walls down to an arched soffit, piers into the water.
      const span = Math.max(14, Math.min(26, (T.w1 - T.w0 + 20) / Math.max(1, Math.round((T.w1 - T.w0 + 20) / 22))));
      const start = T.w0 - 10;
      const bottom = (d: number, h: number) => {
        if (h < 2.2) return h; // on land: nothing below the deck
        const k = Math.floor((d - start) / span), u = (d - start - k * span) / span;
        const x = (u - 0.5) / 0.4;
        if (Math.abs(x) >= 1) return WATER_Y - 0.4; // pier
        return Math.min(h - 1.2, 0.8 + Math.min(h - 2.2, span * 0.45) * Math.sqrt(1 - x * x));
      };
      const step = 1.5;
      for (let d = 0; d < T.total - 0.01; d += step) {
        const a = T.point(d), b = T.point(Math.min(T.total, d + step));
        const ya = bottom(d, a.h), yb = bottom(d + step, b.h);
        if (a.h < 0.6 && b.h < 0.6) continue;
        for (const o of [-hw - 0.2, hw + 0.2]) wall(m, at, a, b, o, ya, yb, 1.0, STONE);
        // Soffit (underside of the barrel vault).
        const l0 = at(a, -hw - 0.2), r0 = at(a, hw + 0.2), l1 = at(b, -hw - 0.2), r1 = at(b, hw + 0.2);
        m.quad([r0[0], ya, r0[2]], [l0[0], ya, l0[2]], [l1[0], yb, l1[2]], [r1[0], yb, r1[2]], STONE_DARK, [0, -1, 0]);
      }
      // Cutwaters at the piers.
      for (let d = start + span; d < T.w1 + 10; d += span) {
        const p = T.point(d);
        if (p.h > 2.2) m.box(p.x, p.y, hw * 2 + 3, span * 0.16, WATER_Y - 0.3, 1.6, p.ty, -p.tx, STONE_DARK);
      }
      // Stone coping on the parapets.
      for (let i = 0; i < pts.length - 1; i++) for (const o of [-hw - 0.2, hw + 0.2]) {
        const a = pts[i], b = pts[i + 1];
        if (a.h < 0.6 && b.h < 0.6) continue;
        wall(m, at, a, b, o > 0 ? o - 0.4 : o + 0.4, a.h + 0.06, b.h + 0.06, 1.0, STONE);
      }
      break;
    }
    case 'truss': {
      // Riveted through-trusses (camelback top chords) between stone piers.
      const S0 = T.w0 - 6, S1 = T.w1 + 6, n = Math.max(1, Math.round((S1 - S0) / 64)), L = (S1 - S0) / n;
      approachPiers(14, S0 - 8, 1.2);
      approachPiers(S1 + 8, T.total - 14, 1.2);
      for (let k = 0; k <= n; k++) {
        const p = T.point(S0 + k * L);
        m.box(p.x, p.y, hw * 2 + 2.4, 3.2, WATER_Y - 0.3, p.h - 1.2, p.ty, -p.tx, STONE);
      }
      const panels = Math.max(4, Math.round(L / 9));
      for (let k = 0; k < n; k++) {
        const a0 = S0 + k * L;
        const height = (u: number) => 5 + 3.5 * Math.sin(Math.PI * u);
        const node = (i: number, o: number, top: boolean) => { const p = T.point(a0 + (L * i) / panels); return at(p, o, top ? height(i / panels) : 0.15); };
        for (const o of [-hw - 0.4, hw + 0.4]) {
          for (let i = 0; i < panels; i++) {
            strut(m, node(i, o, false), node(i + 1, o, false), 0.32, IRON); // bottom chord
            strut(m, node(i, o, true), node(i + 1, o, true), 0.32, IRON); // top chord
            strut(m, i < panels / 2 ? node(i, o, true) : node(i + 1, o, true), i < panels / 2 ? node(i + 1, o, false) : node(i, o, false), 0.2, IRON); // diagonals
          }
          for (let i = 0; i <= panels; i++) strut(m, node(i, o, false), node(i, o, true), 0.22, IRON);
        }
        for (let i = 1; i < panels; i++) strut(m, node(i, -hw - 0.4, true), node(i, hw + 0.4, true), 0.16, IRON); // top bracing
      }
      parapet('#5d6b66', 0.8);
      break;
    }
    case 'suspension': {
      const main0 = T.w0 + (T.w1 - T.w0) * 0.14, main1 = T.w1 - (T.w1 - T.w0) * 0.14;
      const half = (main1 - main0) / 2, mid = (main0 + main1) / 2;
      const deckAt = (d: number) => T.point(d).h;
      const Ht = Math.max(24, Math.min(80, half * 0.22 + 18));
      const o = hw + 1.6;
      // Towers: two legs, portal beams.
      for (const d of [main0, main1]) {
        const p = T.point(d), top = p.h + Ht;
        for (const s of [-1, 1]) {
          const q = at(p, s * o);
          m.box(q[0], -q[2], 2.4, 2.4, WATER_Y - 0.5, top + 0.5, p.ty, -p.tx, TOWER);
        }
        for (const y of [p.h - 2.4, p.h + Ht * 0.5, top - 2]) m.box(p.x, p.y, o * 2 + 2.4, 1.8, y, 2, p.ty, -p.tx, TOWER);
        m.box(p.x, p.y, o * 2 + 4, 6, WATER_Y - 0.5, 2.5, p.ty, -p.tx, CONCRETE); // footing
      }
      // Main cables and hangers: a parabola across the main span, straight back-stays to anchorages at the ends.
      const cableY = (d: number) => {
        if (d >= main0 && d <= main1) { const x = (d - mid) / half; return deckAt(mid) + 2 + (Ht - 2) * x * x; }
        const [d0, d1] = d < main0 ? [6, main0] : [T.total - 6, main1];
        const f = Math.max(0, Math.min(1, (d - d0) / (d1 - d0)));
        return deckAt(d0) + 1.5 + (deckAt(d1) + Ht - deckAt(d0) - 1.5) * f * f * 0.3 + (deckAt(d1) + Ht - deckAt(d0) - 1.5) * f * 0.7;
      };
      for (const s of [-1, 1]) {
        let prev: number[] | null = null;
        for (let d = 6; d <= T.total - 6 + 0.01; d += 6) {
          const p = T.point(d), q = at(p, s * o), c = [q[0], cableY(d), q[2]];
          if (prev) strut(m, prev, c, 0.45, CABLE);
          if (c[1] - p.h > 1.2) strut(m, [q[0], p.h + LIFT_DECK, q[2]], c, 0.08, CABLE);
          prev = c;
        }
      }
      for (const d of [6, T.total - 6]) { const p = T.point(d); m.box(p.x, p.y, o * 2 + 3, 7, -0.2, p.h + 2.5, p.ty, -p.tx, CONCRETE); } // anchorages
      approachPiers(20, main0 - 30, 2);
      approachPiers(main1 + 30, T.total - 20, 2);
      parapet('#9a9a94', 0.9);
      break;
    }
    case 'cablestay': {
      const span = T.w1 - T.w0;
      const pylons = span < 230 ? [(T.w0 + T.w1) / 2] : [T.w0 + span * 0.3, T.w1 - span * 0.3];
      const reach = pylons.length === 1 ? Math.max(40, span / 2 + 10) : span * 0.3;
      const Hp = Math.max(26, Math.min(85, reach * 0.42 + 12));
      const o = hw + 1.4;
      for (const d of pylons) {
        const p = T.point(d), apex = at(p, 0, Hp * 0.62);
        // Inverted Y: legs from the water outside the deck, joining above the road, then a single mast.
        for (const s of [-1, 1]) {
          const foot = at(p, s * (o + 2)), knee = at(p, s * o);
          strut(m, [foot[0], WATER_Y, foot[2]], [knee[0], p.h - 1, knee[2]], 1.2, PYLON);
          strut(m, [knee[0], p.h - 1, knee[2]], apex, 1.1, PYLON);
        }
        strut(m, apex, at(p, 0, Hp), 1.0, PYLON);
        m.box(p.x, p.y, o * 2 + 5, 6, WATER_Y - 0.5, 2.5, p.ty, -p.tx, CONCRETE);
        m.box(p.x, p.y, o * 2, 1.6, p.h - 2.6, 1.6, p.ty, -p.tx, PYLON); // cross beam under the deck
        // Fans of stays to both deck edges, both directions.
        for (const dir of [-1, 1]) for (let k = 1; k * 13 <= reach; k++) {
          const q = T.point(d + dir * k * 13);
          const mast = at(p, 0), anchor = [mast[0], p.h + Hp * (0.66 + 0.32 * Math.min(1, (k * 13) / reach)) + LIFT_DECK, mast[2]];
          for (const s of [-1, 1]) { const e = at(q, s * (hw + 0.2), 0.4); strut(m, anchor, e, 0.09, CABLE); }
        }
      }
      const lo = pylons[0] - reach - 10, hi = pylons[pylons.length - 1] + reach + 10;
      approachPiers(20, lo, 1.8);
      approachPiers(hi, T.total - 20, 1.8);
      if (pylons.length === 2) approachPiers(pylons[0] + reach + 12, pylons[1] - reach - 12, 1.8);
      parapet('#c9ccd0', 0.9);
      break;
    }
  }
}

const LIFT_DECK = 0.06;

/** Depth of the deck girder drawn by the road mesh for each style. */
export const girderDepth = (style: BridgeStyle) => (style === 'beam' ? 1.8 : style === 'arch' ? 0 : style === 'truss' ? 1.0 : 2.0);
