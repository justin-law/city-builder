// Every building model, in every region's styles, at every size, checked for what draws badly: faces that lie in the same plane and
// fight (z-fighting), raised parts standing on nothing, blocks of no size or of NaN, parts outside the lot, and cars or trees inside
// walls. Prints a summary and writes the cases found to a JSON file for a closer look.
//
//   node --import tsx scripts/audit-models.mts [out.json]
import { writeFileSync } from 'node:fs';
import { straight } from '../src/net/geometry';
import { KINDS, planBuilding, setNextBuildingId, type Block, type Building, type BuildingKind } from '../src/world/buildings';
import { forceRegion, REGIONS, styleKey } from '../src/world/regions';
import { World } from '../src/world/world';
import { buildingChunk } from '../src/render/buildingMesh';
import type { SizeId } from '../src/world/sizes';
import { sizesOf } from '../src/world/sizes';

const out = process.argv[2] ?? 'audit.json';
const SEEDS = Number(process.env.SEEDS ?? 24);

const w = new World();
// A long avenue past downtown and out to the edge, and a street, so styles that go by where they are built (outskirts, kerbside) come up.
w.addRoad(straight({ x: -6000, y: 40 }, { x: 6000, y: 40 }), 'avenue', 0);
w.addRoad(straight({ x: -6000, y: 900 }, { x: 6000, y: 900 }), 'street', 0);
w.commit();
const segs = [...w.net.segs.values()];

interface Hit { check: string; region: string; kind: string; style?: string; size?: string; seed: number; t: number; side: number; detail: string; at?: number[] }
const hits: Hit[] = [];
const counts = new Map<string, number>();
const seen = new Map<string, number>(); // (check|kind|style -> how many cases, so the JSON keeps a few of each)

function report(h: Hit): void {
  const key = `${h.check}|${h.kind}|${h.style ?? ''}`;
  counts.set(key, (counts.get(key) ?? 0) + 1);
  const n = seen.get(key) ?? 0;
  if (n < 4) hits.push(h);
  seen.set(key, n + 1);
}

// ---- triangle checks

/** A vertex colour as drawn by day: a lit window's night number (toon.ts glowing) and the unpaved mark (unpaved) taken off. */
const decode = (r: number, g: number, b: number) => [r >= 4 ? (r - 4) % 2 / 0.999 : r, g >= 2 ? g - 2 : g, b];
type Tri = { p: number[][]; n: number[]; d: number; c: number[]; i: number };
function trisOf(b: Building): Tri[] {
  const ch = buildingChunk(b), P = ch.P, C = ch.C, list: Tri[] = [];
  for (let o = 0, i = 0; o < P.length; o += 9, i++) {
    const p = [[P[o], P[o + 1], P[o + 2]], [P[o + 3], P[o + 4], P[o + 5]], [P[o + 6], P[o + 7], P[o + 8]]];
    const ux = p[1][0] - p[0][0], uy = p[1][1] - p[0][1], uz = p[1][2] - p[0][2];
    const vx = p[2][0] - p[0][0], vy = p[2][1] - p[0][1], vz = p[2][2] - p[0][2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (!Number.isFinite(l)) { list.push({ p, n: [NaN, NaN, NaN], d: NaN, c: [C[o], C[o + 1], C[o + 2]], i }); continue; }
    if (l < 1e-7) continue; // (degenerate: draws nothing)
    nx /= l; ny /= l; nz /= l;
    list.push({ p, n: [nx, ny, nz], d: nx * p[0][0] + ny * p[0][1] + nz * p[0][2], c: decode(C[o], C[o + 1], C[o + 2]), i });
  }
  return list;
}

/** Area of the overlap of two triangles lying in (nearly) the same plane, by clipping one by the other in 2D. */
function overlap(a: Tri, b: Tri): number {
  const n = a.n, ax = Math.abs(n[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0];
  // basis e1, e2 in the plane
  let e1 = [ax[1] * n[2] - ax[2] * n[1], ax[2] * n[0] - ax[0] * n[2], ax[0] * n[1] - ax[1] * n[0]];
  const l = Math.hypot(...e1); e1 = e1.map((x) => x / l);
  const e2 = [n[1] * e1[2] - n[2] * e1[1], n[2] * e1[0] - n[0] * e1[2], n[0] * e1[1] - n[1] * e1[0]];
  const pr = (p: number[]) => [p[0] * e1[0] + p[1] * e1[1] + p[2] * e1[2], p[0] * e2[0] + p[1] * e2[1] + p[2] * e2[2]];
  let poly = a.p.map(pr);
  let clip = b.p.map(pr);
  const area = (q: number[][]) => { let s = 0; for (let i = 0; i < q.length; i++) { const j = (i + 1) % q.length; s += q[i][0] * q[j][1] - q[j][0] * q[i][1]; } return s / 2; };
  if (area(poly) < 0) poly = poly.reverse();
  if (area(clip) < 0) clip = clip.reverse();
  for (let i = 0; i < clip.length && poly.length; i++) {
    const c0 = clip[i], c1 = clip[(i + 1) % clip.length];
    const inside = (p: number[]) => (c1[0] - c0[0]) * (p[1] - c0[1]) - (c1[1] - c0[1]) * (p[0] - c0[0]) >= -1e-9;
    const cut = (p: number[], q: number[]) => {
      const dx = q[0] - p[0], dy = q[1] - p[1], ex = c1[0] - c0[0], ey = c1[1] - c0[1];
      const den = ex * dy - ey * dx;
      const t = den === 0 ? 0 : (ex * (c0[1] - p[1]) - ey * (c0[0] - p[0])) / den;
      return [p[0] + dx * t, p[1] + dy * t];
    };
    const next: number[][] = [];
    for (let k = 0; k < poly.length; k++) {
      const p = poly[k], q = poly[(k + 1) % poly.length], pin = inside(p), qin = inside(q);
      if (pin) next.push(p);
      if (pin !== qin) next.push(cut(p, q));
    }
    poly = next;
  }
  return poly.length >= 3 ? Math.abs(area(poly)) : 0;
}

const bbox = (t: Tri) => { const xs = t.p.map((p) => p[0]), ys = t.p.map((p) => p[1]), zs = t.p.map((p) => p[2]); return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys), Math.min(...zs), Math.max(...zs)]; };
const boxesMeet = (a: number[], b: number[], e = 0.01) => a[0] < b[1] - e && b[0] < a[1] - e && a[2] < b[3] - e && b[2] < a[3] - e && a[4] < b[5] - e && b[4] < a[5] - e
  || (a[0] < b[1] && b[0] < a[1] && a[2] <= b[3] && b[2] <= a[3] && a[4] < b[5] && b[4] < a[5]);

/** Faces facing the same way in the same plane (within `gap` m), of different colours, overlapping: they flicker through each other. */
function coplanar(tris: Tri[], gap: number, minGap: number): { a: Tri; b: Tri; area: number; gap: number }[] {
  const groups = new Map<string, Tri[]>();
  for (const t of tris) {
    if (!Number.isFinite(t.d)) continue;
    const key = t.n.map((x) => Math.round(x * 200)).join(',');
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(t);
  }
  const found: { a: Tri; b: Tri; area: number; gap: number }[] = [];
  for (const g of groups.values()) {
    g.sort((x, y) => x.d - y.d);
    const boxes = g.map(bbox);
    for (let i = 0; i < g.length; i++) {
      for (let j = i + 1; j < g.length && g[j].d - g[i].d <= gap; j++) {
        const dd = g[j].d - g[i].d;
        if (dd < minGap) continue;
        const a = g[i], b = g[j];
        if (Math.abs(a.c[0] - b.c[0]) + Math.abs(a.c[1] - b.c[1]) + Math.abs(a.c[2] - b.c[2]) < 0.03) continue; // (same colour, same light: nothing to see)
        const A = boxes[i], B = boxes[j];
        // (pad the box test by the gap along the normal)
        if (!(A[0] <= B[1] + gap && B[0] <= A[1] + gap && A[2] <= B[3] + gap && B[2] <= A[3] + gap && A[4] <= B[5] + gap && B[4] <= A[5] + gap)) continue;
        const area = overlap(a, b);
        if (area > 0.01) found.push({ a, b, area, gap: dd });
      }
    }
  }
  return found;
}
void boxesMeet;

const srgb = (x: number) => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);
const hex = (c: number[]) => '#' + c.map((x) => Math.round(Math.max(0, Math.min(1, srgb(x))) * 255).toString(16).padStart(2, '0')).join('');

/** Where a pair of faces is, in the lot's own frame (u along the road, v into the lot, y up), and the blocks with a face near there. */
function where(b: Building, x: Tri, y: Tri): string {
  const c = [0, 1, 2].map((i) => (x.p[0][i] + x.p[1][i] + x.p[2][i] + y.p[0][i] + y.p[1][i] + y.p[2][i]) / 6);
  const dx = c[0] - b.ox, dy = -c[2] - b.oy, u = dx * b.ux + dy * b.uy, v = dx * b.vx + dy * b.vy;
  const nu = x.n[0] * b.ux - x.n[2] * b.uy, nv = x.n[0] * b.vx - x.n[2] * b.vy;
  const face = Math.abs(x.n[1]) > 0.9 ? (x.n[1] > 0 ? 'up' : 'down') : Math.abs(nv) > 0.9 ? (nv < 0 ? 'front' : 'back') : Math.abs(nu) > 0.9 ? (nu < 0 ? 'left' : 'right') : 'slant';
  const near = b.blocks.map((k, i) => ({ k, i })).filter(({ k }) => Math.abs(u - k.u) <= k.w / 2 + 0.3 && Math.abs(v - k.v) <= k.d / 2 + 0.3 && c[1] >= (k.y0 ?? 0) - 0.3 && c[1] <= top(k) + 3)
    .map(({ k, i }) => `#${i} ${k.color}${k.plain ? ' plain' : ''} u${k.u.toFixed(2)} v${k.v.toFixed(2)} ${k.w.toFixed(2)}x${k.d.toFixed(2)} y${(k.y0 ?? 0).toFixed(2)}+${k.h.toFixed(2)}${k.roof ? ' ' + k.roof : ''}`);
  return `${face} face at u ${u.toFixed(2)} v ${v.toFixed(2)} y ${c[1].toFixed(2)} [${near.join(' | ')}]`;
}

// ---- block checks

const top = (k: Block) => (k.y0 ?? 0) + k.h;
const marker = (k: Block) => k.h < 0.05;
function blockChecks(b: Building, base: Omit<Hit, 'check' | 'detail'>): void {
  const real = b.blocks.filter((k) => !marker(k));
  for (const k of b.blocks) {
    const nums = [k.u, k.v, k.w, k.d, k.h, k.y0 ?? 0];
    if (nums.some((x) => !Number.isFinite(x))) report({ ...base, check: 'nan-block', detail: JSON.stringify(k) });
    else if (k.w <= 0 || k.d <= 0 || k.h < 0) report({ ...base, check: 'bad-size', detail: `${k.color} ${k.w}x${k.d}x${k.h}` });
  }
  for (const k of real) {
    const y0 = k.y0 ?? 0;
    if (y0 < -0.01 && k.tank === undefined) report({ ...base, check: 'sunken', detail: `${k.color} y0=${y0.toFixed(2)} ${k.w}x${k.d}x${k.h}` });
    // Out of its lot (a little over the front is a canopy or a stoop over the sidewalk: allow 2.2 m there, 0.3 m elsewhere).
    if (!b.taper) {
      const u0 = k.u - k.w / 2, u1 = k.u + k.w / 2, v0 = k.v - k.d / 2, v1 = k.v + k.d / 2;
      const over = Math.max(-b.w / 2 - u0, u1 - b.w / 2, v1 - b.d, -v0 - 2.2 + 0.3);
      if (over > 0.3) report({ ...base, check: 'outside-lot', detail: `${k.color} u ${u0.toFixed(1)}..${u1.toFixed(1)} v ${v0.toFixed(1)}..${v1.toFixed(1)} in lot ${b.w.toFixed(1)}x${b.d.toFixed(1)} (over by ${over.toFixed(1)} m)` });
    }
    // Floating: raised and touching nothing (no block, roof or tank stand reaches it).
    if (y0 > 0.15 && k.tank === undefined && !k.fireEscape) {
      const touches = real.some((o) => {
        if (o === k) return false;
        const oy0 = (o.y0 ?? 0) - (o.tank ?? 0), oy1 = top(o) + (o.roof && o.roof !== 'flat' ? (o.rise ?? 2.6) : 0) + (o.tank !== undefined ? o.w * 0.3 : 0);
        const e = 0.06;
        return Math.abs(o.u - k.u) <= (o.w + k.w) / 2 + e + (o.roof && o.roof !== 'flat' ? 0.7 : 0) && Math.abs(o.v - k.v) <= (o.d + k.d) / 2 + e + (o.roof && o.roof !== 'flat' ? 0.7 : 0) && oy0 <= top(k) + e && oy1 >= y0 - e;
      });
      if (!touches) report({ ...base, check: 'floating', detail: `${k.color} ${k.w.toFixed(2)}x${k.d.toFixed(2)}x${k.h.toFixed(2)} at y0=${y0.toFixed(2)} (u ${k.u.toFixed(1)}, v ${k.v.toFixed(1)})${k.detail ? ' detail' : ''}` });
    }
  }
  // Rooftop clutter on a pitched roof: a box standing at the eaves inside the roof's footprint (not a chimney: those come from chimneys.ts
  // and stand on purpose) is either buried in the slope or pokes out of it.
  for (const r of real) {
    if (!(r.roof === 'gable' || r.roof === 'hip' || r.roof === 'mansard')) continue;
    for (const k of real) {
      if (k === r || Math.abs((k.y0 ?? 0) - top(r)) > 0.05) continue;
      if (Math.abs(k.u - r.u) + k.w / 2 > r.w / 2 + 0.01 || Math.abs(k.v - r.v) + k.d / 2 > r.d / 2 + 0.01) continue;
      report({ ...base, check: 'box-on-pitched-roof', detail: `${k.color} ${k.w.toFixed(1)}x${k.d.toFixed(1)}x${k.h.toFixed(1)} on a ${r.roof} roof (${r.w.toFixed(1)}x${r.d.toFixed(1)}, rise ${(r.rise ?? 2.6).toFixed(1)})${k.tank !== undefined ? ' tank' : ''}` });
    }
  }
  // Parked cars and yard trees inside a building's walls.
  const solid = real.filter((k) => k.h >= 2 && (k.y0 ?? 0) < 1 && !(k.plain && k.w === 1.9 && k.d === 4.4 && k.h === 1.4));
  const inside = (u: number, v: number, r: number) => solid.find((k) => Math.abs(u - k.u) < k.w / 2 - r && Math.abs(v - k.v) < k.d / 2 - r);
  const local = (x: number, y: number) => { const dx = x - b.ox, dy = y - b.oy; return [dx * b.ux + dy * b.uy, dx * b.vx + dy * b.vy]; };
  for (const s of b.spaces) {
    if (s.hidden) continue;
    const [u, v] = local(s.x, s.y), k = inside(u, v, 0.3);
    if (k) report({ ...base, check: 'car-in-wall', detail: `parked car at (${u.toFixed(1)}, ${v.toFixed(1)}) inside ${k.color} ${k.w.toFixed(1)}x${k.d.toFixed(1)}` });
  }
  for (const t of b.trees ?? []) {
    const k = inside(t.u, t.v, 0.2);
    if (k) report({ ...base, check: 'tree-in-wall', detail: `tree at (${t.u.toFixed(1)}, ${t.v.toFixed(1)}) inside ${k.color} ${k.w.toFixed(1)}x${k.d.toFixed(1)}x${k.h.toFixed(1)}` });
  }
  // Scenery cars (blocks) inside a building.
  for (const c of real.filter((k) => k.plain && k.w === 1.9 && k.d === 4.4 && k.h === 1.4)) {
    const k = solid.find((o) => Math.abs(c.u - o.u) < o.w / 2 - 0.5 && Math.abs(c.v - o.v) < o.d / 2 - 0.5 && Math.abs((c.y0 ?? 0) - (o.y0 ?? 0)) < 1);
    if (k) report({ ...base, check: 'car-in-wall', detail: `scenery car at (${c.u.toFixed(1)}, ${c.v.toFixed(1)}) inside ${k.color} ${k.w.toFixed(1)}x${k.d.toFixed(1)}` });
  }
}

// ---- the sweep

const kinds = (process.env.KIND ? process.env.KIND.split(",") : Object.keys(KINDS)) as BuildingKind[]; // (KIND=apartments,tower: only those)
const regions: (string | null)[] = [null, ...REGIONS.map((r) => r.key)];

const STYLED = new Set<BuildingKind>(['house', 'rowhouse', 'walkup', 'apartments', 'storefront', 'strip']);
let models = 0, tris = 0;
const styleSeen = new Map<string, number>();
const t0 = Date.now();
for (const region of regions) {
  forceRegion(region);
  for (const kind of kinds) {
    // (only the styled kinds look different by region: the rest are checked once, in the default region)
    if (region && !STYLED.has(kind)) continue;
    for (const size of [undefined, ...sizesOf(kind).filter((z) => z !== 'medium')] as (SizeId | undefined)[]) {
      const n = STYLED.has(kind) ? SEEDS : Math.max(4, SEEDS >> 2);
      for (let s = 0; s < n; s++) {
        const seed = s * 7919 + 13, seg = segs[s % 2], t = [0.5, 0.52, 0.62, 0.8, 0.95][s % 5], side = (s & 4 ? -1 : 1) as 1 | -1;
        setNextBuildingId(1000 + s);
        let b: Building;
        try { b = planBuilding(w.net, kind, seg, t, side, seed, undefined, size); } catch (e) { report({ check: 'throws', region: region ?? 'default', kind, size, seed, t, side, detail: String(e) }); continue; }
        models++;
        const base = { region: region ?? 'default', kind, style: styleKey(b), size, seed, t, side };
        styleSeen.set(`${kind}:${base.style ?? '-'}`, (styleSeen.get(`${kind}:${base.style ?? '-'}`) ?? 0) + 1);
        blockChecks(b, base);
        let list: Tri[];
        try { list = trisOf(b); } catch (e) { report({ ...base, check: 'mesh-throws', detail: String(e) }); continue; }
        tris += list.length;
        if (list.some((x) => !Number.isFinite(x.d))) report({ ...base, check: 'nan-mesh', detail: 'triangles with NaN or infinite corners' });
        for (const f of coplanar(list, 0.0015, 0)) {
          report({ ...base, check: 'z-fight', detail: `${hex(f.a.c)} vs ${hex(f.b.c)}, ${f.area.toFixed(2)} m², ${where(b, f.a, f.b)}` });
        }
        for (const f of coplanar(list, 0.012, 0.0015)) {
          report({ ...base, check: 'near-coplanar', detail: `${hex(f.a.c)} vs ${hex(f.b.c)}, ${(f.gap * 100).toFixed(1)} cm apart, ${f.area.toFixed(2)} m², normal ${f.a.n.map((x) => x.toFixed(2)).join(',')}`, at: f.a.p[0] });
        }
      }
    }
  }
}
forceRegion(null);
const summary = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, n]) => `${String(n).padStart(6)}  ${k}`);
console.log(`${models} models, ${tris} triangles, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
console.log(summary.join('\n'));
writeFileSync(out, JSON.stringify({ counts: Object.fromEntries(counts), hits, styles: Object.fromEntries(styleSeen) }, null, 1));
