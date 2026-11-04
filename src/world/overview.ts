type V2 = { x: number; y: number };

/**
 * A built cell from far off: its roads as a few simplified lines and where its buildings are as a coarse grid, at three levels of detail.
 * Worked out by the world itself when it saves (server/overview.ts) and read from disk, so a far view never wakes a sleeping cell. Points are
 * plane metres from the cell's middle, in steps of `q`, each line starting absolute and going on in differences.
 */
export interface OverviewLod {
  /** The size of a coordinate's step, in plane metres. */
  q: number;
  /** [road class, x0, y0, dx, dy, dx, dy, ...] */
  roads: number[][];
  /** Where the buildings are: a grid of `n` by `n` over the cell's `span` plane metres, as [difference of index, how built up (1 to 255), ...]. */
  built: { n: number; span: number; d: number[] };
}

/** Road classes: the map's colours and widths go by these. */
export const HIGHWAY = 0, AVENUE = 1, STREET = 2;
export const classOf = (type: string): number => (type === 'highway' || type === 'ramp' ? HIGHWAY : type === 'avenue' || type === 'stroad' ? AVENUE : STREET);

/** How much is in each level: what it is simplified to (plane metres), which classes, and how fine its grid. */
export const OVERVIEW_LODS = [
  { tolerance: 25, q: 5, classes: [HIGHWAY, AVENUE, STREET], grid: 128 },
  { tolerance: 120, q: 25, classes: [HIGHWAY, AVENUE], grid: 128 },
  { tolerance: 500, q: 100, classes: [HIGHWAY], grid: 64 },
] as const;

/** Douglas-Peucker: the points of a line to keep, so that nothing goes further than `tolerance` from it. Ends always stay. */
export function simplifyLine(pts: V2[], tolerance: number): V2[] {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length), stack: [number, number][] = [[0, pts.length - 1]], t2 = tolerance * tolerance;
  keep[0] = keep[pts.length - 1] = 1;
  while (stack.length) {
    const [a, b] = stack.pop()!, A = pts[a], B = pts[b], dx = B.x - A.x, dy = B.y - A.y, l2 = dx * dx + dy * dy;
    let worst = -1, at = -1;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i].x - A.x, py = pts[i].y - A.y, t = l2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / l2)) : 0, ex = px - t * dx, ey = py - t * dy, d = ex * ex + ey * ey;
      if (d > worst) { worst = d; at = i; }
    }
    if (worst > t2) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** A piece of road as the world has it: its ends' nodes, its class, and its points in order. */
export interface OverviewPiece { a: number; b: number; cls: number; pts: V2[] }

/** Pieces of a class joined end to end wherever only two meet, so that a long road is one line to simplify. */
export function chainPieces(pieces: OverviewPiece[]): V2[][] {
  const at = new Map<number, number[]>();
  pieces.forEach((p, i) => { for (const n of [p.a, p.b]) (at.get(n) ?? at.set(n, []).get(n)!).push(i); });
  const used = new Uint8Array(pieces.length), lines: V2[][] = [];
  const walk = (start: number, from: number) => {
    const line: V2[] = [];
    let i = start, node = from;
    for (;;) {
      used[i] = 1;
      const p = pieces[i], forward = p.a === node, pts = forward ? p.pts : p.pts.slice().reverse();
      line.push(...(line.length ? pts.slice(1) : pts));
      node = forward ? p.b : p.a;
      const there = at.get(node)!;
      if (there.length !== 2) break;
      const next = there[0] === i ? there[1] : there[0];
      if (next === i || used[next]) break;
      i = next;
    }
    lines.push(line);
  };
  // From the ends and the junctions first; what is left is rings.
  pieces.forEach((p, i) => {
    for (const n of [p.a, p.b]) if (!used[i] && at.get(n)!.length !== 2) walk(i, n);
  });
  pieces.forEach((p, i) => { if (!used[i]) walk(i, p.a); });
  return lines;
}

const lengthOf = (l: V2[]) => { let s = 0; for (let i = 1; i < l.length; i++) s += Math.hypot(l[i].x - l[i - 1].x, l[i].y - l[i - 1].y); return s; };

/** One level of a cell's overview. `pieces` and `buildings` in plane metres from the cell's middle; `span` the cell's side in plane metres. */
export function overviewLod(level: number, pieces: OverviewPiece[], buildings: V2[], span: number): OverviewLod {
  const { tolerance, q, classes, grid } = OVERVIEW_LODS[level], roads: number[][] = [];
  for (const cls of classes as readonly number[]) {
    for (const line of chainPieces(pieces.filter((p) => p.cls === cls))) {
      // (too short to be seen at this level)
      if (level > 0 && lengthOf(line) < tolerance * 2) continue;
      const kept = simplifyLine(line, tolerance), out: number[] = [cls];
      let x = 0, y = 0;
      for (const p of kept) {
        const qx = Math.round(p.x / q), qy = Math.round(p.y / q);
        if (out.length > 1 && qx === x && qy === y) continue;
        out.push(out.length > 1 ? qx - x : qx, out.length > 1 ? qy - y : qy);
        x = qx; y = qy;
      }
      if (out.length >= 5) roads.push(out);
    }
  }
  // How many buildings to a square of the grid, softened: a town comes out as a soft patch, not a pattern of squares.
  const count = new Float32Array(grid * grid), side = span / grid;
  for (const b of buildings) {
    const i = Math.floor((b.x + span / 2) / side), j = Math.floor((b.y + span / 2) / side);
    if (i >= 0 && j >= 0 && i < grid && j < grid) count[j * grid + i]++;
  }
  const d: number[] = [];
  let last = 0;
  for (let j = 0; j < grid; j++) for (let i = 0; i < grid; i++) {
    let s = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const x = i + a, y = j + b;
      if (x >= 0 && y >= 0 && x < grid && y < grid) s += count[y * grid + x] * (a || b ? 1 : 4);
    }
    const v = Math.min(255, Math.round((s / 12) * 96));
    if (v >= 16) { const k = j * grid + i; d.push(k - last, v); last = k; }
  }
  return { q, roads, built: { n: grid, span, d } };
}
