import * as THREE from 'three';
import type { Building } from '../world/buildings';
import { MeshBuilder } from './meshBuilder';
import { waterDepth } from '../world/water';

/**
 * Downtown ground. Wherever three or more dense lots (towers, apartments, shop
 * rows) sit within 66 m, the ground is paved: block interiors, corners and the
 * gaps between plazas, so towers stand in a city instead of on a lawn. Built on
 * an 8 m grid with per-lot stamping, a few milliseconds per edit.
 */
export const URBAN_CELL = 8;
const REACH = 66; // (far enough to reach the middle of a 150 m block from the lots round its edge)
const MIN_LOTS = 3;
const PAVING = '#cbc3b2';

// Shop rows get their own plazas but don't pave the neighbourhood around them.
const isUrban = (b: Building) => b.kind === 'tower' || b.kind === 'apartments';
// (rowhouses among towers are city terraces: their back yards are paved courts like everything round them)
const isYard = (b: Building) => b.kind === 'house';
const key = (i: number, j: number) => (i + 4096) * 8192 + (j + 4096);

/** Paved cells (keys of i, j on the 8 m grid). */
export function urbanCells(buildings: Iterable<Building>): Set<number> {
  const count = new Map<number, number>();
  const r = Math.ceil(REACH / URBAN_CELL);
  const list = [...buildings];
  // Small city buildings (terraces, shop rows, offices over shops) count for half, and only beside something big:
  // a street of rowhouses in a suburb keeps its grass.
  const big = new Map<number, number>();
  for (const b of list) {
    const small = b.kind === 'rowhouse' || b.kind === 'shops' || b.kind === 'smalloffice' || b.kind === 'storefront' || b.kind === 'walkup';
    if (!isUrban(b) && !small) continue;
    const cx = b.ox + b.vx * b.d / 2, cy = b.oy + b.vy * b.d / 2;
    const ci = Math.floor(cx / URBAN_CELL), cj = Math.floor(cy / URBAN_CELL);
    for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
      if (di * di + dj * dj > r * r) continue;
      const k = key(ci + di, cj + dj);
      count.set(k, (count.get(k) ?? 0) + (small ? 0.5 : 1));
      if (!small) big.set(k, (big.get(k) ?? 0) + 1);
    }
  }
  const out = new Set<number>();
  for (const [k, n] of count) {
    if (n < MIN_LOTS || !big.has(k)) continue;
    const i = Math.floor(k / 8192) - 4096, j = (k % 8192) - 4096;
    if (waterDepth((i + 0.5) * URBAN_CELL, (j + 0.5) * URBAN_CELL) > -4) continue; // the waterfront stops at the bank
    out.add(k);
  }
  // Homes keep their gardens: no paving over house and rowhouse lots.
  if (out.size) for (const b of list) {
    if (!isYard(b)) continue;
    const x0 = Math.min(b.ox, b.ox + b.vx * b.d) - b.w / 2, x1 = Math.max(b.ox, b.ox + b.vx * b.d) + b.w / 2;
    const y0 = Math.min(b.oy, b.oy + b.vy * b.d) - b.w / 2, y1 = Math.max(b.oy, b.oy + b.vy * b.d) + b.w / 2;
    for (let j = Math.floor(y0 / URBAN_CELL); j <= Math.floor(y1 / URBAN_CELL); j++) for (let i = Math.floor(x0 / URBAN_CELL); i <= Math.floor(x1 / URBAN_CELL); i++) out.delete(key(i, j));
  }
  return out;
}

export function isUrbanCell(cells: Set<number>, x: number, y: number): boolean {
  return cells.has(key(Math.floor(x / URBAN_CELL), Math.floor(y / URBAN_CELL)));
}

/** One flat mesh of the paved cells, merged into horizontal runs. */
export function buildUrbanGround(cells: Set<number>): THREE.BufferGeometry {
  const m = new MeshBuilder();
  const rows = new Map<number, number[]>();
  for (const k of cells) {
    const i = Math.floor(k / 8192) - 4096, j = (k % 8192) - 4096;
    (rows.get(j) ?? rows.set(j, []).get(j)!).push(i);
  }
  const y = 0.02, S = URBAN_CELL;
  for (const [j, is] of rows) {
    is.sort((a, b) => a - b);
    for (let a = 0; a < is.length;) {
      let b = a;
      while (b + 1 < is.length && is[b + 1] === is[b] + 1) b++;
      const x0 = is[a] * S, x1 = (is[b] + 1) * S, y0 = j * S, y1 = (j + 1) * S;
      m.quad([x0, y, -y0], [x1, y, -y0], [x1, y, -y1], [x0, y, -y1], PAVING, [0, 1, 0]);
      a = b + 1;
    }
  }
  return m.build();
}
