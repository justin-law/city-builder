import { MAP_HALF } from '../config';
import type { V2 } from '../net/geometry';

/**
 * A number for every square cell of the map: pollution today; later land
 * value, noise, ground water, crime. Cells are `cell` metres across and the
 * grid covers the whole map, row by row from the south-west corner.
 */
export class Field {
  private n_ = 0;
  private data_ = new Float32Array(0);
  private half_ = 0;

  /** `half`: the half-width it covers; by default the map's, following the map when it changes (maps.ts). */
  constructor(readonly cell: number, private readonly fixedHalf?: number) {
    this.fit();
  }

  /** (Re)size to the map: a field made for another map starts again at nothing. */
  private fit(): void {
    const half = this.fixedHalf ?? MAP_HALF;
    if (half === this.half_) return;
    this.half_ = half;
    this.n_ = Math.ceil((half * 2) / this.cell);
    this.data_ = new Float32Array(this.n_ * this.n_);
  }

  get half(): number { this.fit(); return this.half_; }
  /** Cells along each side. */
  get n(): number { this.fit(); return this.n_; }
  get data(): Float32Array { this.fit(); return this.data_; }

  /** The cell a point falls in, or -1 off the map. */
  index(p: V2): number {
    const i = Math.floor((p.x + this.half) / this.cell), j = Math.floor((p.y + this.half) / this.cell);
    return i < 0 || j < 0 || i >= this.n || j >= this.n ? -1 : j * this.n + i;
  }

  /** The value at a point (0 off the map). */
  at(p: V2): number {
    const k = this.index(p);
    return k < 0 ? 0 : this.data[k];
  }

  add(p: V2, v: number): void {
    const k = this.index(p);
    if (k >= 0) this.data[k] += v;
  }

  fill(v: number): void {
    this.data.fill(v);
  }

  /** Every cell whose centre may lie within r of (x, y): its index and centre. The caller measures the distance. */
  forCells(x: number, y: number, r: number, fn: (k: number, cx: number, cy: number) => void): void {
    const { n, cell, half } = this;
    const i0 = Math.max(0, Math.floor((x - r + half) / cell)), i1 = Math.min(n - 1, Math.floor((x + r + half) / cell));
    const j0 = Math.max(0, Math.floor((y - r + half) / cell)), j1 = Math.min(n - 1, Math.floor((y + r + half) / cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) fn(j * n + i, -half + (i + 0.5) * cell, -half + (j + 0.5) * cell);
  }

  /**
   * Add a soft round bump: `strength` at p, falling off to nothing at radius r. `through`, if given, says
   * how much of it reaches each cell centre (0 to 1): hills in the way, for noise.
   */
  stamp(p: V2, strength: number, r: number, through?: (cx: number, cy: number) => number): void {
    this.forCells(p.x, p.y, r, (k, cx, cy) => {
      const d = Math.hypot(cx - p.x, cy - p.y);
      if (d < r) this.data[k] += strength * (1 - d / r) ** 2 * (through ? through(cx, cy) : 1);
    });
  }

  /**
   * Let values seep into their neighbours: each pass, a cell keeps `keep` of
   * itself and takes the rest from the average of the four beside it (cells
   * off the map count as 0, so a total leaks away at the edges).
   */
  spread(passes = 1, keep = 0.5): void {
    const { n } = this;
    let a = this.data.slice(), b = new Float32Array(a.length);
    for (let pass = 0; pass < passes; pass++) {
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const k = j * n + i;
        const around = (i > 0 ? a[k - 1] : 0) + (i < n - 1 ? a[k + 1] : 0) + (j > 0 ? a[k - n] : 0) + (j < n - 1 ? a[k + n] : 0);
        b[k] = keep * a[k] + (1 - keep) * around / 4;
      }
      [a, b] = [b, a];
    }
    this.data.set(a);
  }
}
