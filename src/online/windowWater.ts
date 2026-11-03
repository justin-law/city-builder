import { cellAt, unplace, windowToPlane, type CellPlacement, type PlaneCell, type PlaneWindow } from '../world/plane';
import { TILE } from '../world/tiles';
import { WATER_CELL, type WaterSource } from '../world/water';

/** Land that nobody has told this browser about yet: dry, as far from any shore as the field goes. */
const FAR = -60;

/**
 * A window's water, from the water of the cells it overlaps (each worked out once, in its own metres, and kept). Each point is
 * asked of the cell it is in. The source for a whole cell has a lattice of its own, but sampling it at any point is the same sum,
 * and a tile with no shore near it costs one number here too.
 */
export function windowWater(at: () => PlaneWindow, cells: () => { cell: PlaneCell; m: CellPlacement; water: WaterSource | null }[]): WaterSource {
  const near = (x0: number, y0: number, span: number) => {
    const seen = cells().filter((c) => {
      const a = unplace(c.m, { x: x0, y: y0 }), b = unplace(c.m, { x: x0 + span, y: y0 + span }), h = c.cell.half;
      return b.x >= -h && a.x <= h && b.y >= -h && a.y <= h;
    });
    return seen;
  };
  const key = (c: PlaneCell) => c.row * 100000 + c.col;
  function sample(x0: number, y0: number, step: number, nx: number, ny: number): Float32Array | number {
    const w = at();
    const list = near(x0, y0, Math.max(nx, ny) * step);
    if (!list.length) return FAR;
    if (list.length === 1) {
      const c = list[0], a = unplace(c.m, { x: x0, y: y0 }), s = step / c.m.scale, h = c.cell.half;
      // (all of it in the one cell: one call to its water)
      if (a.x >= -h && a.y >= -h && a.x + nx * s <= h && a.y + ny * s <= h) return c.water ? c.water.patch!(a.x, a.y, s, nx, ny) : FAR;
    }
    const out = new Float32Array(nx * ny).fill(FAR);
    for (const c of list) {
      if (!c.water) continue;
      const a = unplace(c.m, { x: x0, y: y0 }), s = step / c.m.scale, g = c.water.patch!(a.x, a.y, s, nx, ny), here = key(c.cell);
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const on = cellAt(windowToPlane(w, { x: x0 + i * step, y: y0 + j * step }));
        if (key(on) === here) out[j * nx + i] = typeof g === 'number' ? g : g[j * nx + i];
      }
    }
    return out;
  }
  return {
    tile(tx, ty) {
      const w = at();
      return sample(-w.half + tx * TILE * WATER_CELL, -w.half + ty * TILE * WATER_CELL, WATER_CELL, TILE, TILE);
    },
    grid(x0, y0, step, nx, ny) {
      const g = sample(x0, y0, step, nx, ny);
      return typeof g === 'number' ? new Float32Array(nx * ny).fill(g) : g;
    },
    beach(x, y) {
      const on = cellAt(windowToPlane(at(), { x, y })), c = cells().find((o) => key(o.cell) === key(on));
      if (!c?.water) return false;
      const q = unplace(c.m, { x, y });
      return c.water.beach(q.x, q.y);
    },
  };
}
