import type { V2 } from '../net/geometry';
import type { Building } from './buildings';
import type { World } from './world';

/**
 * The buildings by 250 m cell, for the question growth asks many times a pulse: what stands within so far of
 * here? It is rebuilt when the world has changed since it was built (a building placed or taken away, which the
 * world's size and placement count show), a few milliseconds for a big city, where a scan of every building for
 * every candidate lot took most of a pulse.
 */
export class BuildingIndex {
  static readonly CELL = 250;
  private cells = new Map<number, Building[]>();
  private stamp = '';

  constructor(private readonly world: World) {}

  /** Build again at the next question, whatever the world's stamp says (a building changed in place, say). */
  invalidate(): void { this.stamp = ''; }

  private refresh(): void {
    const w = this.world, stamp = w.buildingsStamp;
    if (stamp === this.stamp) return;
    this.stamp = stamp;
    const C = BuildingIndex.CELL, cells = this.cells;
    cells.clear();
    for (const b of w.buildings.values()) {
      const k = cellKey(Math.floor(b.ox / C), Math.floor(b.oy / C));
      const list = cells.get(k);
      if (list) list.push(b); else cells.set(k, [b]);
    }
  }

  /** The buildings whose origin is within r of p (the same test as a scan of them all: a square, then the distance). */
  near(p: V2, r: number): Building[] {
    this.refresh();
    const C = BuildingIndex.CELL, out: Building[] = [];
    const x0 = Math.floor((p.x - r) / C), x1 = Math.floor((p.x + r) / C), y0 = Math.floor((p.y - r) / C), y1 = Math.floor((p.y + r) / C);
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      const list = this.cells.get(cellKey(cx, cy));
      if (!list) continue;
      for (const b of list) {
        const dx = b.ox - p.x, dy = b.oy - p.y;
        if (dx < r && dx > -r && dy < r && dy > -r && Math.sqrt(dx * dx + dy * dy) < r) out.push(b);
      }
    }
    return out;
  }
}

/** One number for a cell (cells either side of the origin: the map is centred on it). */
const cellKey = (cx: number, cy: number) => (cx + 32768) * 65536 + (cy + 32768);
