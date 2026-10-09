import * as THREE from 'three';
import { localPoint, type Building } from '../world/buildings';
import { MeshBuilder, joinChunks, type Chunk } from './meshBuilder';

const LOT = '#4a4c51', LINE = '#e4e1d8';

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

function buildOne(b: Building): Chunk {
  const m = new MeshBuilder();
  {
    // Paved areas
    for (const p of b.paved) {
      const c = localPoint(b, p.u, p.v);
      m.box(c.x, c.y, p.w, p.d, 0, 0.04, b.ux, b.uy, LOT);
    }
    // Stall lines: one line along each parked car's left side
    for (const sp of b.spaces) {
      if (b.kind === 'house' || b.kind === 'rowhouse' || b.kind === 'shops' || b.kind === 'tower' || b.kind === 'gas') break;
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
      m.box(c.x, c.y, k.w, k.d, 0, k.h, b.ux, b.uy, k.color);
      if (k.roof === 'gable') {
        const roofColor = b.blocks.find((r) => r.h < 0.05)?.color ?? '#7a4a3a';
        gable(m, b, k.u, k.v, k.w + 0.6, k.d + 0.6, k.h, 2.6, roofColor);
      }
    }
  }
  return m.take();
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
    const main = b.blocks.reduce((a, k) => (k.w * k.d > a.w * a.d ? k : a));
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
      const pole = new THREE.Mesh(new THREE.BoxGeometry(0.6, 12, 0.6), new THREE.MeshLambertMaterial({ color: '#c8c8c0' }));
      pole.position.set(q.x, 6, -q.y);
      const board = new THREE.Mesh(new THREE.PlaneGeometry(9, 2.4), mesh.material);
      board.position.set(q.x, 12.5, -q.y);
      board.lookAt(q.x - b.vx * 10 + b.ux * 4, 12.5, -(q.y - b.vy * 10 + b.uy * 4));
      group.add(pole, board);
    }
  }
  return group;
}
