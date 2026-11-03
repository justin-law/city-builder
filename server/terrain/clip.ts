import type { V2 } from '../../src/net/geometry';

/**
 * Geometry on the map's flat metres: clipping outlines and lines to a square +-R round the middle, thinning them,
 * and turning a coastline (land on its left, as OpenStreetMap draws it) into closed outlines of land.
 */

/** The signed area of a closed outline: positive if it runs anticlockwise (x east, y north). */
export function signedArea(ring: readonly V2[]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j].x * ring[i].y - ring[i].x * ring[j].y;
  return a / 2;
}

export function pointInRing(p: V2, ring: readonly V2[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

const inSquare = (p: V2, R: number) => Math.abs(p.x) <= R && Math.abs(p.y) <= R;

/**
 * A closed outline clipped to the square. A concave outline can come out as one ring with pieces of it joined along
 * the square's edge: those edges enclose nothing, and the square lies off the map (see `outlinesFrom` in generate.ts).
 */
export function clipRing(ring: readonly V2[], R: number): V2[] {
  type Side = { in: (p: V2) => boolean; cut: (a: V2, b: V2) => V2 };
  const sides: Side[] = [
    { in: (p) => p.x <= R, cut: (a, b) => ({ x: R, y: a.y + ((b.y - a.y) * (R - a.x)) / (b.x - a.x) }) },
    { in: (p) => p.x >= -R, cut: (a, b) => ({ x: -R, y: a.y + ((b.y - a.y) * (-R - a.x)) / (b.x - a.x) }) },
    { in: (p) => p.y <= R, cut: (a, b) => ({ x: a.x + ((b.x - a.x) * (R - a.y)) / (b.y - a.y), y: R }) },
    { in: (p) => p.y >= -R, cut: (a, b) => ({ x: a.x + ((b.x - a.x) * (-R - a.y)) / (b.y - a.y), y: -R }) },
  ];
  let out: V2[] = [...ring];
  for (const s of sides) {
    const src = out;
    out = [];
    for (let i = 0; i < src.length; i++) {
      const a = src[i], b = src[(i + 1) % src.length], ia = s.in(a), ib = s.in(b);
      if (ia) out.push(a);
      if (ia !== ib) out.push(s.cut(a, b));
    }
    if (!out.length) return [];
  }
  return out;
}

/** The parts of a line inside the square, in order, each running along the line's own direction. */
export function clipLine(line: readonly V2[], R: number): V2[][] {
  const pieces: V2[][] = [];
  let cur: V2[] | null = null;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i], b = line[i + 1];
    // (Liang-Barsky)
    let t0 = 0, t1 = 1, hit = true;
    const dx = b.x - a.x, dy = b.y - a.y;
    for (const [p, q] of [[-dx, a.x + R], [dx, R - a.x], [-dy, a.y + R], [dy, R - a.y]] as const) {
      if (p === 0) { if (q < 0) hit = false; continue; }
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
    }
    if (!hit || t0 > t1) { if (cur) { pieces.push(cur); cur = null; } continue; }
    const s = t0 === 0 ? a : { x: a.x + dx * t0, y: a.y + dy * t0 }, e = t1 === 1 ? b : { x: a.x + dx * t1, y: a.y + dy * t1 };
    if (!cur) cur = [s];
    cur.push(e);
    if (t1 < 1) { pieces.push(cur); cur = null; }
  }
  if (cur) pieces.push(cur);
  return pieces.filter((p) => p.length > 1);
}

/** A line with points dropped wherever it stays within `tolerance` metres (Douglas-Peucker). The points kept are the ones given. */
export function simplifyLine<P extends V2>(line: readonly P[], tolerance: number): P[] {
  if (line.length < 3) return [...line];
  const keep = new Uint8Array(line.length);
  keep[0] = keep[line.length - 1] = 1;
  const stack: [number, number][] = [[0, line.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!, a = line[i], b = line[j], dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
    let worst = -1, far = tolerance * tolerance;
    for (let k = i + 1; k < j; k++) {
      const t = L > 0 ? Math.max(0, Math.min(1, ((line[k].x - a.x) * dx + (line[k].y - a.y) * dy) / L)) : 0;
      const d = (line[k].x - a.x - t * dx) ** 2 + (line[k].y - a.y - t * dy) ** 2;
      if (d > far) { far = d; worst = k; }
    }
    if (worst >= 0) { keep[worst] = 1; stack.push([i, worst], [worst, j]); }
  }
  return line.filter((_, k) => keep[k]);
}

/**
 * The stretches of a line that come within the square, each with two more points kept at either end. Unlike clipLine this
 * makes no new points, so a curve drawn through them (outlines.ts draws rivers as splines) has the same shape on the map
 * whichever city's square cut it. `at` is the line's places in metres; what comes back is the line's own points.
 */
export function linesNear<P>(line: readonly P[], at: readonly V2[], R: number): P[][] {
  const out: P[][] = [];
  let from = -1, to = -1;
  const flush = () => { if (from >= 0) out.push(line.slice(Math.max(0, from - 2), Math.min(line.length, to + 3))); from = -1; };
  for (let i = 0; i + 1 < at.length; i++) {
    if (clipLine([at[i], at[i + 1]], R).length) {
      // (runs whose extra points would touch are one run)
      if (from >= 0 && i > to + 4) flush();
      if (from < 0) from = i;
      to = i + 1;
    }
  }
  flush();
  return out;
}

const samePlace = (a: readonly number[], b: readonly number[]) => a[0] === b[0] && a[1] === b[1];
const placeKey = (p: readonly number[]) => `${p[0]},${p[1]}`;

/**
 * Directed lines joined end to start wherever one starts where another ends (a coastline comes as hundreds of short
 * ways). Lines are lists of any coordinate pair.
 */
export function joinDirected<P extends readonly number[]>(lines: readonly P[][]): P[][] {
  const startsAt = new Map<string, number[]>();
  lines.forEach((l, k) => { if (l.length > 1) (startsAt.get(placeKey(l[0])) ?? startsAt.set(placeKey(l[0]), []).get(placeKey(l[0]))!).push(k); });
  const used = new Uint8Array(lines.length), out: P[][] = [];
  const extend = (k: number) => {
    const chain = [...lines[k]];
    used[k] = 1;
    for (;;) {
      if (chain.length > 2 && samePlace(chain[0], chain[chain.length - 1])) break;
      const next = startsAt.get(placeKey(chain[chain.length - 1]))?.find((o) => !used[o]);
      if (next === undefined) break;
      used[next] = 1;
      chain.push(...lines[next].slice(1));
    }
    return chain;
  };
  // Begin at lines nothing runs into, so an open coast is one chain; what is left are closed loops.
  const hasPrev = new Set(lines.flatMap((l) => (l.length > 1 ? [placeKey(l[l.length - 1])] : [])));
  lines.forEach((l, k) => { if (l.length > 1 && !hasPrev.has(placeKey(l[0]))) out.push(extend(k)); });
  lines.forEach((l, k) => { if (l.length > 1 && !used[k]) out.push(extend(k)); });
  return out;
}

/**
 * Lines joined into closed outlines in whichever direction they were drawn (the members of a multipolygon). Lines that
 * do not close (the data is cut short) are left out and counted.
 */
export function joinRings<P extends readonly number[]>(lines: readonly P[][]): { rings: P[][]; open: number } {
  const ends = new Map<string, number[]>();
  const live = lines.filter((l) => l.length > 1);
  live.forEach((l, k) => { for (const p of [l[0], l[l.length - 1]]) (ends.get(placeKey(p)) ?? ends.set(placeKey(p), []).get(placeKey(p))!).push(k); });
  const used = new Uint8Array(live.length), rings: P[][] = [];
  let open = 0;
  for (let k = 0; k < live.length; k++) {
    if (used[k]) continue;
    used[k] = 1;
    const chain = [...live[k]];
    while (!samePlace(chain[0], chain[chain.length - 1])) {
      const tail = chain[chain.length - 1], next = ends.get(placeKey(tail))?.find((o) => !used[o]);
      if (next === undefined) break;
      used[next] = 1;
      const l = live[next];
      chain.push(...(samePlace(l[0], tail) ? l.slice(1) : [...l].reverse().slice(1)));
    }
    // (a loop thinned down to nothing is too small to matter, but it did close)
    if (!samePlace(chain[0], chain[chain.length - 1])) open++;
    else if (chain.length > 3) rings.push(chain.slice(0, -1));
  }
  return { rings, open };
}

/** How far anticlockwise round the square's edge a point on it is, from the south-west corner. */
function aroundEdge(p: V2, R: number): number {
  const dS = Math.abs(p.y + R), dE = Math.abs(p.x - R), dN = Math.abs(p.y - R), dW = Math.abs(p.x + R), m = Math.min(dS, dE, dN, dW);
  return m === dS ? p.x + R : m === dE ? 2 * R + p.y + R : m === dN ? 4 * R + R - p.x : 6 * R + R - p.y;
}

/** The nearest point on the square's edge. */
function toEdge(p: V2, R: number): V2 {
  const dE = R - p.x, dW = p.x + R, dN = R - p.y, dS = p.y + R, m = Math.min(dE, dW, dN, dS);
  return m === dE ? { x: R, y: p.y } : m === dW ? { x: -R, y: p.y } : m === dN ? { x: p.x, y: R } : { x: p.x, y: -R };
}

export interface CoastResult {
  /** Closed outlines of land, inside the square. */
  land: V2[][];
  /** Sea enclosed by land: closed coastlines that run clockwise. */
  water: V2[][];
  /** Land standing in that enclosed sea. */
  islands: V2[][];
  /** Coast ends that stopped inside the square (broken data), carried straight to the edge. */
  broken: number;
  /** True when no coastline touches the square, and it is all one thing: the caller has to say which. */
  undecided: boolean;
}

/**
 * Coastline chains (land on the left of the direction drawn) as closed outlines of land inside the square: each part
 * of the coast that crosses the square continues round the square's edge, anticlockwise, keeping the land on its left,
 * to where the coast comes back in.
 */
export function landFromCoast(chains: readonly V2[][], R: number): CoastResult {
  const eps = R * 1e-9, onEdge = (p: V2) => R - Math.abs(p.x) <= eps || R - Math.abs(p.y) <= eps;
  const pieces: V2[][] = [], loops: V2[][] = [];
  let broken = 0;
  for (const chain of chains) {
    const n = chain.length;
    const closed = n > 1 && chain[0].x === chain[n - 1].x && chain[0].y === chain[n - 1].y;
    const outside = chain.findIndex((p) => !inSquare(p, R));
    if (closed && outside < 0) { loops.push(chain.slice(0, -1)); continue; }
    // (a loop that crosses the edge: start it outside, so no piece is cut at its seam)
    const line = closed ? [...chain.slice(outside, -1), ...chain.slice(0, outside + 1)] : chain;
    for (const p of clipLine(line, R)) {
      if (!onEdge(p[0])) { p.unshift(toEdge(p[0], R)); broken++; }
      if (!onEdge(p[p.length - 1])) { p.push(toEdge(p[p.length - 1], R)); broken++; }
      pieces.push(p);
    }
  }

  const square = (): V2[] => [{ x: -R, y: -R }, { x: R, y: -R }, { x: R, y: R }, { x: -R, y: R }];
  const land: V2[][] = [], water: V2[][] = [], islands: V2[][] = [];
  const cw = loops.filter((l) => signedArea(l) < 0), ccw = loops.filter((l) => signedArea(l) > 0);
  water.push(...cw);
  for (const l of ccw) (cw.some((h) => pointInRing(l[0], h)) ? islands : land).push(l);

  if (!pieces.length) {
    if (!loops.length) return { land, water, islands, broken, undecided: true };
    // Only loops: the biggest says what they stand in. If it is a hole in the land, the land is everywhere else.
    const biggest = loops.reduce((a, b) => (Math.abs(signedArea(b)) > Math.abs(signedArea(a)) ? b : a));
    if (signedArea(biggest) < 0) land.push(square());
    return { land, water, islands, broken, undecided: false };
  }

  // Walk from where each piece leaves the square to where the next one comes in.
  const P = 8 * R, starts = pieces.map((p) => aroundEdge(p[0], R)), ends = pieces.map((p) => aroundEdge(p[p.length - 1], R));
  const corners: [number, V2][] = [[0, { x: -R, y: -R }], [2 * R, { x: R, y: -R }], [4 * R, { x: R, y: R }], [6 * R, { x: -R, y: R }]];
  const used = new Uint8Array(pieces.length);
  for (let k = 0; k < pieces.length; k++) {
    if (used[k]) continue;
    const ring: V2[] = [];
    for (let cur = k; ;) {
      used[cur] = 1;
      ring.push(...pieces[cur]);
      // (the next entry anticlockwise; a piece's own start counts, and closes the ring, if it comes first)
      let next = -1, gap = Infinity;
      for (let o = 0; o < pieces.length; o++) {
        if (used[o] && o !== k) continue;
        const g = ((starts[o] - ends[cur]) % P + P) % P;
        if (g < gap) { gap = g; next = o; }
      }
      for (const [t, c] of [...corners].sort((a, b) => ((a[0] - ends[cur]) % P + P) % P - ((b[0] - ends[cur]) % P + P) % P)) {
        const g = ((t - ends[cur]) % P + P) % P;
        if (g > 0 && g < gap) ring.push(c);
      }
      if (next === k) break;
      cur = next;
    }
    land.push(ring);
  }
  return { land, water, islands, broken, undecided: false };
}
