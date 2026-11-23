import { CarMesh, vehicleGeometry } from './carMesh';
import { TRAM_LOD, tramTris } from './vehicle';
import type { TrackLine } from '../world/trams';
import { RAIL_TOP } from './transitMesh';

/** A tram's two cars meet at the bellows, its middle (where the sim has it), and each runs on two bogies this far along from there (render/vehicle.ts tramTris). */
const BOGIE_NEAR = 3, BOGIE_FAR = 9.5, MID = (BOGIE_NEAR + BOGIE_FAR) / 2;
/** A tram drawn this close to its line's track, pointing along it, is drawn on the track. */
const SNAP = 3;
/** The grid the track is found in (m). */
const CELL = 16;

/** One car of the tram (front: the half ahead of the bellows; else the one behind), with its own levels of detail. */
function halfTram(front: boolean) {
  const all = tramTris(), keep = all.map((t) => ((t.p[0][0] + t.p[1][0] + t.p[2][0]) / 3 >= 0) === front);
  const tris = all.filter((_, k) => keep[k]), lod = TRAM_LOD.map((n) => keep.slice(0, n).filter(Boolean).length);
  return vehicleGeometry([tris], lod);
}

interface Line { x: Float64Array; y: Float64Array; h: Float64Array; cum: Float64Array; total: number; closed: boolean }

/**
 * Trams, drawn on their rails. The sim has a tram as a point (the middle of it, at the bellows) and a heading, which a
 * rigid 24 m body drawn there would swing off the rails at every bend and corner, by metres. Each of its two cars is
 * drawn instead on its own two bogies, wherever they are along the track the rails are laid on (world/trams.ts
 * tramTrack): found from where the sim has the tram, the nearest point of the track there that runs the way it does.
 * A tram nowhere near its track (none drawn yet, or sent off it) is drawn as it was, one rigid body where the sim has it.
 *
 * The front car is this mesh; the back car is a second mesh drawn with it (its child, so it shows and hides with it).
 */
export class TramMesh extends CarMesh {
  private rear: CarMesh;
  private lines: Line[] = [];
  private grid = new Map<number, number[]>();
  /** The line each slot was last drawn on (to keep to it where lines cross or overlap). */
  private onLine = new Int32Array(0);
  private front = new Float32Array(0);
  private back = new Float32Array(0);

  constructor(palette: string[]) {
    super(halfTram(true), palette);
    this.rear = new CarMesh(halfTram(false), palette);
    this.mesh.add(this.rear.mesh);
    this.shadow.add(this.rear.shadow);
  }

  /** The tracks of every tram line, as the rails are drawn (world coordinates: x east, y north). */
  setTracks(tracks: TrackLine[]): void {
    this.lines = [];
    this.grid.clear();
    for (const t of tracks) {
      const n = t.x.length;
      if (n < 2) continue;
      const L: Line = { x: Float64Array.from(t.x), y: Float64Array.from(t.y), h: Float64Array.from(t.h), cum: new Float64Array(n), total: 0, closed: t.closed };
      for (let k = 1; k < n; k++) L.cum[k] = L.cum[k - 1] + Math.hypot(L.x[k] - L.x[k - 1], L.y[k] - L.y[k - 1]);
      L.total = L.cum[n - 1] + (t.closed ? Math.hypot(L.x[0] - L.x[n - 1], L.y[0] - L.y[n - 1]) : 0);
      const li = this.lines.push(L) - 1;
      for (let k = 0; k < (t.closed ? n : n - 1); k++) {
        const j = (k + 1) % n, x0 = Math.floor(Math.min(L.x[k], L.x[j]) / CELL), x1 = Math.floor(Math.max(L.x[k], L.x[j]) / CELL);
        const y0 = Math.floor(Math.min(L.y[k], L.y[j]) / CELL), y1 = Math.floor(Math.max(L.y[k], L.y[j]) / CELL);
        for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
          const key = cellKey(gx, gy), list = this.grid.get(key);
          if (list) list.push(li, k); else this.grid.set(key, [li, k]);
        }
      }
    }
  }

  /** Where along a track the point closest to (x, y) is, on a stretch running the way (dx, dy) does: null if none is within SNAP. */
  private snap(x: number, y: number, dx: number, dy: number, was: number): { line: number; u: number } | null {
    let best: { line: number; u: number } | null = null, bd = Infinity;
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gy = cy - 1; gy <= cy + 1; gy++) {
      const list = this.grid.get(cellKey(gx, gy));
      if (!list) continue;
      for (let m = 0; m < list.length; m += 2) {
        const L = this.lines[list[m]], k = list[m + 1], j = (k + 1) % L.x.length;
        const ax = L.x[k], ay = L.y[k], sx = L.x[j] - ax, sy = L.y[j] - ay, len = Math.hypot(sx, sy);
        if (len < 1e-6 || (sx * dx + sy * dy) / len < 0.5) continue;
        const f = Math.max(0, Math.min(1, ((x - ax) * sx + (y - ay) * sy) / (len * len)));
        // (a little in favour of the line it was on, where two lines' tracks lie together)
        const d = Math.hypot(ax + sx * f - x, ay + sy * f - y) + (list[m] === was ? 0 : 0.5);
        if (d < bd) { bd = d; best = { line: list[m], u: L.cum[k] + len * f }; }
      }
    }
    return bd < SNAP + 0.5 ? best : null;
  }

  /** The point u metres along a line (round a loop; straight on past either end of one that isn't). */
  private at(L: Line, u: number): { x: number; y: number; h: number } {
    const n = L.x.length;
    if (L.closed) u = ((u % L.total) + L.total) % L.total;
    let k: number, f: number;
    if (u <= 0 && !L.closed) { k = 0; f = u / (L.cum[1] || 1); }
    else if (u >= L.cum[n - 1] && !L.closed) { k = n - 2; f = (u - L.cum[n - 2]) / (L.cum[n - 1] - L.cum[n - 2] || 1); }
    else if (u >= L.cum[n - 1]) { k = n - 1; f = (u - L.cum[n - 1]) / (L.total - L.cum[n - 1] || 1); }
    else {
      let lo = 0, hi = n - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (L.cum[mid] <= u) lo = mid; else hi = mid; }
      k = lo; f = (u - L.cum[k]) / (L.cum[k + 1] - L.cum[k] || 1);
    }
    const j = (k + 1) % n;
    return { x: L.x[k] + (L.x[j] - L.x[k]) * f, y: L.y[k] + (L.y[j] - L.y[k]) * f, h: L.h[k] + (L.h[j] - L.h[k]) * f };
  }

  /** One car on its bogies, u0 and u1 metres along (u0 the nearer the bellows), into out at o: its bellows end where the sim's pose goes. */
  private car(out: Float32Array, o: number, L: Line, u0: number, u1: number): void {
    const a = this.at(L, u0), b = this.at(L, u1), dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1, s = u1 > u0 ? 1 : -1;
    // (pointing the way the tram goes, from the back bogie to the front one; the bellows MID metres from between the two)
    const ux = (dx / l) * s, uy = (dy / l) * s, mx = (a.x + b.x) / 2 - ux * MID * s, my = (a.y + b.y) / 2 - uy * MID * s;
    out[o] = mx; out[o + 1] = (a.h + b.h) / 2 + RAIL_TOP; out[o + 2] = -my; out[o + 3] = Math.atan2(uy, ux);
  }

  override update(data: Float32Array, n: number): void {
    if (this.front.length < n * 4) { this.front = new Float32Array(n * 4 * 2); this.back = new Float32Array(n * 4 * 2); }
    if (this.onLine.length < n) { const o = this.onLine; this.onLine = new Int32Array(n * 2).fill(-1); this.onLine.set(o); }
    const F = this.front, B = this.back;
    for (let i = 0; i < n; i++) {
      const o = i * 4, x = data[o], y = -data[o + 2], a = data[o + 3];
      const hit = data[o + 1] > -100 && this.lines.length ? this.snap(x, y, Math.cos(a), Math.sin(a), this.onLine[i]) : null;
      if (!hit) {
        for (let k = 0; k < 4; k++) F[o + k] = B[o + k] = data[o + k];
        this.onLine[i] = -1;
        continue;
      }
      const L = this.lines[hit.line];
      this.onLine[i] = hit.line;
      this.car(F, o, L, hit.u + BOGIE_NEAR, hit.u + BOGIE_FAR);
      this.car(B, o, L, hit.u - BOGIE_NEAR, hit.u - BOGIE_FAR);
    }
    super.update(F, n);
    this.rear.update(B, n);
  }

  override tick(now: number): boolean {
    this.rear.tick(now);
    return super.tick(now);
  }

  override setDetail(level: number): void {
    super.setDetail(level);
    this.rear.setDetail(level);
  }

  override shiftBy(dx: number, dy: number): void {
    super.shiftBy(dx, dy);
    this.rear.shiftBy(dx, dy);
    // (the track moves with the ground: x east, y north)
    for (const L of this.lines) { for (let k = 0; k < L.x.length; k++) { L.x[k] -= dx; L.y[k] -= dy; } }
    this.setTracks(this.lines.map((L) => ({ x: Array.from(L.x), y: Array.from(L.y), h: Array.from(L.h), closed: L.closed })));
  }
}

const cellKey = (gx: number, gy: number) => (gx + 1048576) * 2097152 + (gy + 1048576);
