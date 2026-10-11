import * as THREE from 'three';
import { toonMaterial } from './toon';
import { localPoint, type Building } from '../world/buildings';
import { MeshBuilder, joinChunks, type Chunk } from './meshBuilder';

const LOT = '#555a66', LINE = '#f2efe6';

/** Buildings never change after placement, so each one's triangles are cached by id. */
const cache = new Map<number, Chunk>();

/** One merged mesh for every lot, building and parking stall. */
export function buildBuildingGeometry(buildings: Iterable<Building>): THREE.BufferGeometry {
  const chunks: Chunk[] = [];
  const used = new Set<number>();
  for (const b of buildings) {
    let c = cache.get(b.id);
    if (!c) { c = buildOne(b); cache.set(b.id, c); }
    chunks.push(c);
    used.add(b.id);
  }
  for (const id of cache.keys()) if (!used.has(id)) cache.delete(id);
  return joinChunks(chunks);
}

/** One building's mesh (for the demolition effect, before the cache forgets it). */
export function buildingChunk(b: Building): Chunk {
  return cache.get(b.id) ?? buildOne(b);
}

const PLAZA = '#d4ccbb', PLAZA_EDGE = '#a9a091', PLAZA_TILE = '#c4bba9', PLANTER = '#8f8577', BENCH = '#6b4a2e';
const URBAN = new Set(['tower', 'apartments', 'shops']);

/** Seeded per-building randomness (stable, so cached meshes don't change). */
const rng = (seed: number) => { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); };

/**
 * Downtown ground: a paved plaza under the whole lot, spilling 7 m past its sides
 * and back so neighbouring plazas merge into continuous city blocks, down to the
 * kerb at the front. Granite edging, a few paving squares, planters with street
 * trees and the odd bench.
 */
function plaza(m: MeshBuilder, b: Building): void {
  const M = 7;
  const c = localPoint(b, 0, (b.d + M - 2.2) / 2 - 1.1);
  m.box(c.x, c.y, b.w + 2 * M, b.d + M + 2.2, 0, 0.03, b.ux, b.uy, PLAZA);
  const r = rng(b.id * 2654435761);
  for (let k = 0; k < 6; k++) { // paving squares
    const p = localPoint(b, (r() - 0.5) * (b.w - 6), 3 + r() * (b.d - 6));
    m.box(p.x, p.y, 3 + r() * 3, 3 + r() * 3, 0, 0.035, b.ux, b.uy, PLAZA_TILE);
  }
  // Granite base around each ground-level building block.
  for (const k of b.blocks) {
    if ((k.y0 ?? 0) > 0 || k.h < 3) continue;
    const q = localPoint(b, k.u, k.v);
    m.box(q.x, q.y, k.w + 2.4, k.d + 2.4, 0, 0.06, b.ux, b.uy, PLAZA_EDGE);
  }
  // Street trees in planters along the frontage, and a couple on the plaza, never on a driveway or garage ramp.
  const blocked = (u: number, v: number) =>
    b.paved.some((p) => Math.abs(u - p.u) < p.w / 2 + 1.6 && v > p.v - p.d / 2 - 3 && v < p.v + p.d / 2 + 1.6 && (p.v - p.d / 2 < 4 || v > 1)) ||
    (b.clear ?? []).some((c) => Math.abs(u - c.u) < c.w / 2 + 1 && Math.abs(v - c.v) < c.d / 2 + 1);
  for (let u = -b.w / 2 + 4; u <= b.w / 2 - 4; u += 11) {
    if (blocked(u, -0.4)) continue;
    const p = localPoint(b, u, -0.4);
    m.box(p.x, p.y, 1.8, 1.8, 0, 0.6, b.ux, b.uy, PLANTER);
    m.box(p.x, p.y, 0.35, 0.35, 0.6, 1.8, b.ux, b.uy, '#6b4a2e');
    crown(m, p.x, p.y, 3.4, 1.7, YARD_GREENS[(u * 7 + b.id) & 3]);
  }
  if (b.kind === 'tower') {
    for (const su of [-1, 1]) {
      if (blocked(su * (b.w / 2 - 6), 4.5)) continue;
      const p = localPoint(b, su * (b.w / 2 - 6), 4.5);
      m.box(p.x, p.y, 3.2, 3.2, 0, 0.7, b.ux, b.uy, PLANTER);
      crown(m, p.x, p.y, 3.6, 2, YARD_GREENS[(b.id + su + 4) & 3]);
      const q = localPoint(b, su * (b.w / 2 - 11), 4.5);
      m.box(q.x, q.y, 2.6, 0.7, 0, 0.5, b.ux, b.uy, BENCH);
    }
  }
}

function buildOne(b: Building): Chunk {
  const m = new MeshBuilder();
  if (URBAN.has(b.kind)) plaza(m, b);
  {
    // Paved areas
    for (const p of b.paved) {
      const c = localPoint(b, p.u, p.v);
      const color = p.color ?? LOT;
      m.box(c.x, c.y, p.w, p.d, 0, 0.04, b.ux, b.uy, color);
      if (p.noApron || !b.access) continue;
      // Connect to the street: an apron across the sidewalk (which sits 2 m in front of the lot),
      // and for lots set back from the road, an entrance drive up to them.
      const front = p.v - p.d / 2;
      const w = front <= 1.5 ? p.w : Math.min(9, Math.max(4, p.w * 0.25));
      if (front > 1.5) { const e = localPoint(b, p.u, front / 2); m.box(e.x, e.y, w, front + 0.2, 0, 0.05, b.ux, b.uy, color); }
      const a = localPoint(b, p.u, -1.05);
      m.box(a.x, a.y, w, 2.3, 0, 0.21, b.ux, b.uy, color);
    }
    // Stall lines: one line along each parked car's left side
    for (const sp of b.spaces) {
      if (b.kind === 'house' || b.kind === 'rowhouse' || b.kind === 'shops' || b.kind === 'gas' || (b.kind === 'tower' && !b.paved.some((p) => p.stalls))) break;
      const hx = Math.cos(sp.a), hy = Math.sin(sp.a);
      const lx = sp.x - hy * 1.35, ly = sp.y + hx * 1.35;
      m.box(lx, ly, 5.2, 0.12, 0.04, 0.02, hx, hy, LINE);
    }
    // Buildings
    for (const k of b.blocks) {
      const c = localPoint(b, k.u, k.v);
      if (k.h < 0.05) continue; // roof colour markers handled below
      if (b.kind === 'gas' && k.h < 1) {
        // canopy on posts
        m.box(c.x, c.y, k.w, k.d, 4.6, k.h, b.ux, b.uy, k.color, '#f2f2ee');
        for (const su of [-1, 1]) for (const sv of [-1, 1]) {
          const q = localPoint(b, k.u + su * (k.w / 2 - 1), k.v + sv * (k.d / 2 - 1));
          m.box(q.x, q.y, 0.5, 0.5, 0, 4.6, b.ux, b.uy, '#d8d8d2');
        }
        continue;
      }
      const y0 = k.y0 ?? 0;
      m.box(c.x, c.y, k.w, k.d, y0, k.h, b.ux, b.uy, k.color);
      if (!k.plain) windows(m, b, k);
      if (k.roof === 'gable' || k.roof === 'hip') {
        const roofColor = k.roofColor ?? b.blocks.find((r) => r.h < 0.05)?.color ?? '#7a4a3a';
        if (k.roof === 'hip') hip(m, b, k.u, k.v, k.w + 0.7, k.d + 0.7, y0 + k.h, k.rise ?? 2.4, roofColor);
        else gable(m, b, k.u, k.v, k.w + 0.6, k.d + 0.6, y0 + k.h, k.rise ?? 2.6, roofColor);
      }
    }
    // Yard trees: a few triangles each, baked into the lot's mesh.
    for (const t of b.trees ?? []) {
      const p = localPoint(b, t.u, t.v);
      m.box(p.x, p.y, 0.45 * t.s, 0.45 * t.s, 0, 2.2 * t.s, b.ux, b.uy, '#6b4a2e');
      crown(m, p.x, p.y, 2.2 * t.s + 1.6 * t.s, 2.3 * t.s, YARD_GREENS[Math.abs(Math.round(t.u * 7 + t.v * 13)) % YARD_GREENS.length]);
    }
  }
  return m.take();
}

const GLASS = '#3d4d6b', SHOPFRONT = '#5f7aa0';
const YARD_GREENS = ['#3f7d2c', '#4a8a32', '#5b9a3a', '#356b27'];

/** Octahedron tree crown centred at height y (8 triangles). */
function crown(m: MeshBuilder, x: number, y2d: number, y: number, r: number, color: string): void {
  const top = [x, y + r * 0.9, -y2d], bot = [x, y - r * 0.8, -y2d];
  const ring = [[x + r, y, -y2d], [x, y, -y2d - r], [x - r, y, -y2d], [x, y, -y2d + r]];
  for (let i = 0; i < 4; i++) {
    const a = ring[i], c = ring[(i + 1) % 4];
    m.tri(a, c, top, color);
    m.tri(c, a, bot, color);
  }
}

/** Window rows on every wall (or a shop-front band for retail): small static quads, merged and cached. */
function windows(m: MeshBuilder, b: Building, k: Building['blocks'][number]): void {
  if (k.h < 3 || b.kind === 'megamart' || b.kind === 'gas') return;
  const retail = b.kind === 'strip' || b.kind === 'shops' || b.kind === 'burger';
  // Local (u, v) -> three.js position at height y, pushed slightly off the wall.
  const at = (u: number, v: number, y: number) => { const p = localPoint(b, u, v); return [p.x, y, -p.y]; };
  const sides: { u: number; v: number; tu: number; tv: number; len: number; nu: number; nv: number }[] = [
    { u: k.u, v: k.v - k.d / 2 - 0.06, tu: 1, tv: 0, len: k.w, nu: 0, nv: -1 },
    { u: k.u, v: k.v + k.d / 2 + 0.06, tu: 1, tv: 0, len: k.w, nu: 0, nv: 1 },
    { u: k.u - k.w / 2 - 0.06, v: k.v, tu: 0, tv: 1, len: k.d, nu: -1, nv: 0 },
    { u: k.u + k.w / 2 + 0.06, v: k.v, tu: 0, tv: 1, len: k.d, nu: 1, nv: 0 },
  ];
  for (const sd of sides) {
    const nx = b.ux * sd.nu + b.vx * sd.nv, ny = b.uy * sd.nu + b.vy * sd.nv;
    const normal = [nx, 0, -ny];
    const quad = (a0: number, a1: number, y0: number, y1: number, color: string) => {
      const p0 = at(sd.u + sd.tu * a0, sd.v + sd.tv * a0, y0), p1 = at(sd.u + sd.tu * a1, sd.v + sd.tv * a1, y0);
      const p2 = at(sd.u + sd.tu * a1, sd.v + sd.tv * a1, y1), p3 = at(sd.u + sd.tu * a0, sd.v + sd.tv * a0, y1);
      // Wind the quad to face outwards (so it isn't culled).
      const ex = p1[0] - p0[0], ez = p1[2] - p0[2];
      const out = ex * normal[2] - ez * normal[0] > 0; // counter-clockwise seen from outside
      if (out) m.quad(p0, p1, p2, p3, color, normal); else m.quad(p1, p0, p3, p2, color, normal);
    };
    if (retail) { quad(-sd.len / 2 + 1, sd.len / 2 - 1, 0.7, Math.min(2.8, k.h - 0.6), SHOPFRONT); continue; }
    const base = k.y0 ?? 0, glass = k.glass ?? GLASS, style = k.windows ?? 'grid';
    if (style === 'curtain') { // all glass, with a spandrel line every few floors
      for (let y = base + 0.6; y < base + k.h - 1; y += 3.6 * 4) quad(-sd.len / 2 + 0.6, sd.len / 2 - 0.6, y, Math.min(y + 3.6 * 4 - 0.5, base + k.h - 0.6), glass);
      continue;
    }
    const floors = Math.max(1, Math.floor((k.h - 0.8) / 3.2));
    if (style === 'bands') { // one ribbon window per floor: fewer triangles, very modernist
      for (let f = 0; f < floors; f++) {
        const y = base + 1.1 + f * 3.2;
        if (y + 1.4 > base + k.h - 0.3) break;
        quad(-sd.len / 2 + 0.8, sd.len / 2 - 0.8, y, y + 1.4, glass);
      }
      continue;
    }
    const across = Math.max(1, Math.floor(sd.len / 3));
    const step = sd.len / across;
    for (let f = 0; f < floors; f++) {
      const y0 = base + 1.1 + f * 3.2;
      if (y0 + 1.5 > base + k.h - 0.3) break;
      for (let i = 0; i < across; i++) {
        const mid = -sd.len / 2 + step * (i + 0.5);
        quad(mid - 0.7, mid + 0.7, y0, y0 + 1.5, glass);
      }
    }
  }
}

/** Hip roof: four slopes up to a ridge along the longer side (or a pyramid on a square). */
function hip(m: MeshBuilder, b: Building, u: number, v: number, w: number, d: number, y0: number, rise: number, color: string): void {
  const P = (du: number, dv: number, y: number) => { const p = localPoint(b, u + du, v + dv); return [p.x, y, -p.y]; };
  const along = w >= d, half = Math.abs(w - d) / 2, top = y0 + rise;
  const rA = along ? P(-half, 0, top) : P(0, -half, top), rB = along ? P(half, 0, top) : P(0, half, top);
  const c = [P(-w / 2, -d / 2, y0), P(w / 2, -d / 2, y0), P(w / 2, d / 2, y0), P(-w / 2, d / 2, y0)];
  const base = new THREE.Color(color), dark = base.clone().multiplyScalar(0.82);
  // Each slope: its eave edge and the ridge point(s) above it; wind every face to point up.
  const up = (a: number[], bb: number[], cc: number[], col: THREE.Color) => {
    const ny = (bb[2] - a[2]) * (cc[0] - a[0]) - (bb[0] - a[0]) * (cc[2] - a[2]);
    if (ny >= 0) m.tri(a, bb, cc, col); else m.tri(a, cc, bb, col);
  };
  if (along) {
    up(c[0], c[1], rB, base); up(c[0], rB, rA, base); // front slope
    up(c[2], c[3], rA, dark); up(c[2], rA, rB, dark); // back slope
    up(c[3], c[0], rA, dark); up(c[1], c[2], rB, base); // ends
  } else {
    up(c[1], c[2], rB, base); up(c[1], rB, rA, base);
    up(c[3], c[0], rA, dark); up(c[3], rA, rB, dark);
    up(c[0], c[1], rA, base); up(c[2], c[3], rB, dark);
  }
}

function gable(m: MeshBuilder, b: Building, u: number, v: number, w: number, d: number, y0: number, rise: number, color: string): void {
  const P = (su: number, sv: number, y: number) => { const p = localPoint(b, u + su * w / 2, v + sv * d / 2); return [p.x, y, -p.y]; };
  const ridgeA = (() => { const p = localPoint(b, u - w / 2, v); return [p.x, y0 + rise, -p.y]; })();
  const ridgeB = (() => { const p = localPoint(b, u + w / 2, v); return [p.x, y0 + rise, -p.y]; })();
  const c = new THREE.Color(color), dark = c.clone().multiplyScalar(0.8);
  m.quad(P(-1, -1, y0), P(1, -1, y0), ridgeB, ridgeA, c);
  m.quad(P(1, 1, y0), P(-1, 1, y0), ridgeA, ridgeB, dark);
  m.tri(P(-1, 1, y0), P(-1, -1, y0), ridgeA, '#d9d2c4');
  m.tri(P(1, -1, y0), P(1, 1, y0), ridgeB, '#d9d2c4');
}

const signCache = new Map<string, THREE.Texture>();

function signTexture(text: string, bg: string, fg: string): THREE.Texture {
  const key = text + bg + fg;
  let t = signCache.get(key);
  if (t) return t;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = bg;
  g.fillRect(0, 0, 512, 128);
  g.fillStyle = fg;
  g.font = 'bold 76px "Arial Black", Impact, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 256, 68, 490);
  t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  signCache.set(key, t);
  return t;
}

/** Brand signs on rooftops (one small mesh per commercial building). */
export function buildSigns(buildings: Iterable<Building>): THREE.Group {
  const group = new THREE.Group();
  for (const b of buildings) {
    if (!b.sign) continue;
    const solid = b.blocks.filter((k) => k.h >= 2 && !k.plain);
    const main = (solid.length ? solid : b.blocks).reduce((a, k) => (k.w * k.d > a.w * a.d ? k : a));
    const w = Math.min(main.w * 0.7, b.sign.text.length * 4.2);
    const h = w / 4;
    const p = localPoint(b, main.u, main.v - main.d / 2 - 0.3);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: signTexture(b.sign.text, b.sign.bg, b.sign.fg), side: THREE.DoubleSide }));
    mesh.position.set(p.x, main.h + h / 2 + 0.5, -p.y);
    mesh.lookAt(p.x - b.vx * 10, main.h + h / 2 + 0.5, -(p.y - b.vy * 10));
    group.add(mesh);
    // A tall pylon sign by the road for big boxes
    if (b.kind === 'megamart' || b.kind === 'burger' || b.kind === 'gas') {
      const q = localPoint(b, -b.w / 2 + 6, 3);
      const pole = new THREE.Mesh(new THREE.BoxGeometry(0.6, 12, 0.6), toonMaterial({ color: '#c8c8c0' }));
      pole.position.set(q.x, 6, -q.y);
      const board = new THREE.Mesh(new THREE.PlaneGeometry(9, 2.4), mesh.material);
      board.position.set(q.x, 12.5, -q.y);
      board.lookAt(q.x - b.vx * 10 + b.ux * 4, 12.5, -(q.y - b.vy * 10 + b.uy * 4));
      group.add(pole, board);
    }
  }
  return group;
}
