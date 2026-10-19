import type { Building } from './buildings';

/**
 * How built up the city is: homes and jobs per hectare, on a grid of square cells. Each building's
 * households and jobs are spread over its lot (sampled every few metres), so a long farm or a big
 * plant shares its people out among the cells it covers, while a tower puts them all on one or two.
 */

/** A hectare: the cells are 100 m across, so a cell's count is already "per hectare". */
export const DENSITY_CELL = 100;

/** The bands the view and its key use, in homes and jobs per hectare (the lower bound of each). */
export const DENSITY_BANDS = [
  { min: 200, label: 'Packed (200+)' },
  { min: 60, label: 'Dense (60 to 200)' },
  { min: 15, label: 'Moderate (15 to 60)' },
  { min: 0, label: 'Sparse (under 15)' },
] as const;

/** Where on the pale-to-deep ramp a density sits, 0 to 1 (logarithmic, so a suburb and a downtown both read; eased so streets of houses stay pale). */
export const densityT = (perHa: number) => Math.max(0, Math.min(1, Math.log1p(perHa) / Math.log1p(400))) ** 1.4;

export interface DensityGrid {
  /** Cells along each side; cell (i, j) covers x from -half + i * cell. */
  n: number;
  half: number;
  cell: number;
  /** Homes plus jobs in each cell, row by row (j * n + i). */
  count: Float32Array;
}

type Lot = Pick<Building, 'ox' | 'oy' | 'ux' | 'uy' | 'vx' | 'vy' | 'w' | 'd' | 'households' | 'jobs'>;

/** Homes and jobs per cell over a map spanning ±half (worked out at call time: the map size can change). */
export function densityGrid(buildings: Iterable<Lot>, half: number, cell = DENSITY_CELL): DensityGrid {
  const n = Math.ceil((half * 2) / cell), count = new Float32Array(n * n);
  for (const b of buildings) {
    const people = (b.households ?? 0) + (b.jobs ?? 0);
    if (people <= 0) continue;
    // Sample points across the lot, a few per cell's width (at most 12 a side, so a huge lot stays cheap).
    const nu = Math.max(1, Math.min(12, Math.ceil(b.w / (cell / 4)))), nv = Math.max(1, Math.min(12, Math.ceil(b.d / (cell / 4))));
    const share = people / (nu * nv);
    for (let a = 0; a < nu; a++) for (let c = 0; c < nv; c++) {
      const u = -b.w / 2 + ((a + 0.5) / nu) * b.w, v = ((c + 0.5) / nv) * b.d;
      const x = b.ox + b.ux * u + b.vx * v, y = b.oy + b.uy * u + b.vy * v;
      const i = Math.floor((x + half) / cell), j = Math.floor((y + half) / cell);
      if (i >= 0 && j >= 0 && i < n && j < n) count[j * n + i] += share;
    }
  }
  return { n, half, cell, count };
}

/** Per hectare, whatever the cell size. */
export const perHectare = (g: DensityGrid, k: number) => g.count[k] / ((g.cell * g.cell) / 10000);

/** Homes and jobs in each band (in DENSITY_BANDS' order): what the key to the density view shares out. */
export function densityPeople(g: DensityGrid): number[] {
  const people = new Array<number>(DENSITY_BANDS.length).fill(0);
  for (let k = 0; k < g.count.length; k++) {
    if (g.count[k] <= 0) continue;
    const d = perHectare(g, k);
    people[DENSITY_BANDS.findIndex((band) => d >= band.min)] += g.count[k];
  }
  return people;
}
