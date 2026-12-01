import type { V2 } from '../net/geometry';
import { centreOf, lotCorners, type Building } from './buildings';
import { alongCurve, type MetroRegion, type Runs } from './metroLock';
import type { PlanePoint } from './plane';
import type { World } from './world';

/**
 * A player's own work is theirs to build round, whosever metro it ends up in (Justin, 2026-11-20). A neighbourhood built beside a
 * metro and joined to it by road grows into one urban area with it (placeBook.ts), and its land was drawn into the metro: its
 * builder was then shut out of their own streets. The metro is still kept for its owners everywhere else.
 *
 * Inside someone else's metro, a point is open to a player when their own roads or buildings are within OWN_REACH of it, and none
 * of the metro owners' own work is nearer: the land round each player's work is theirs, split halfway where it meets the owners'.
 * Roads nobody built (the map's) are nobody's, and count for neither.
 */
export const OWN_REACH = 150;
/** Every how many metres along a road its work is looked at. */
const ALONG = 10;

/** A piece of someone's work: where, and whose. */
export interface WorkPoint { x: number; y: number; owner: string }

/** Whose work is where, in squares OWN_REACH across: what MetroLock.barring asks before keeping a player out. */
export class WorkNear {
  private readonly grid = new Map<string, WorkPoint[]>();
  private readonly byOwner = new Map<string, WorkPoint[]>();
  constructor(pts: Iterable<WorkPoint>, readonly reach = OWN_REACH) {
    for (const p of pts) {
      if (!p.owner || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      (this.byOwner.get(p.owner) ?? this.byOwner.set(p.owner, []).get(p.owner)!).push(p);
      const k = this.key(Math.floor(p.x / reach), Math.floor(p.y / reach));
      (this.grid.get(k) ?? this.grid.set(k, []).get(k)!).push(p);
    }
  }

  private key(i: number, j: number): string { return `${i},${j}`; }

  /** This player's work. */
  of(who: string): readonly WorkPoint[] { return this.byOwner.get(who) ?? []; }

  /** Is `p` open to `who` in a metro kept for `owners`: their own work within reach, and none of the owners' nearer? */
  opens(p: V2, who: string, owners: readonly string[], mates?: ReadonlySet<string>): boolean {
    const i0 = Math.floor(p.x / this.reach), j0 = Math.floor(p.y / this.reach);
    let mine = Infinity, theirs = Infinity;
    for (let i = i0 - 1; i <= i0 + 1; i++) for (let j = j0 - 1; j <= j0 + 1; j++) {
      for (const q of this.grid.get(this.key(i, j)) ?? []) {
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        if (q.owner === who || mates?.has(q.owner)) mine = Math.min(mine, d);
        else if (owners.includes(q.owner)) theirs = Math.min(theirs, d);
      }
    }
    return mine <= this.reach && mine < theirs;
  }
}

/**
 * The work in a world, as points: along each road every ALONG metres, and each building's middle and corners. `keep`: only these
 * roads and buildings (what stood before an edit, so that what it builds doesn't open the way for itself). `near`: only what is
 * within OWN_REACH of these points (an edit's), so a big city isn't gone through for each one.
 */
export function workIn(w: Pick<World, 'net' | 'buildings'>, keep?: { segs: ReadonlySet<number>; buildings: ReadonlySet<number> } | null, near?: readonly V2[]): WorkPoint[] {
  const out: WorkPoint[] = [], pts = near?.filter((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y));
  // (twice the reach: a point is open only if none of the owners' work is nearer than the player's, which is within the reach)
  const m = OWN_REACH * 2, box = pts?.length ? [Math.min(...pts.map((p) => p.x)) - m, Math.min(...pts.map((p) => p.y)) - m, Math.max(...pts.map((p) => p.x)) + m, Math.max(...pts.map((p) => p.y)) + m] : null;
  const inBox = (p: V2) => !box || (p.x >= box[0] && p.y >= box[1] && p.x <= box[2] && p.y <= box[3]);
  for (const s of w.net.segs.values()) {
    // (whoever built it, and whoever zoned a side of it that they didn't build: a side of the map's road zoned is that player's work too)
    const zoners = [s.zoneBy?.l?.[0], s.zoneBy?.r?.[0]].filter((z): z is string => !!z && z !== s.owner);
    if ((!s.owner && !zoners.length) || (keep && !keep.segs.has(s.id))) continue;
    const c = w.net.cubic(s);
    if (box && (Math.max(c.p0.x, c.p1.x, c.p2.x, c.p3.x) < box[0] || Math.min(c.p0.x, c.p1.x, c.p2.x, c.p3.x) > box[2] || Math.max(c.p0.y, c.p1.y, c.p2.y, c.p3.y) < box[1] || Math.min(c.p0.y, c.p1.y, c.p2.y, c.p3.y) > box[3])) continue;
    for (const owner of new Set([...(s.owner ? [s.owner] : []), ...zoners])) for (const p of alongCurve(c, ALONG)) if (inBox(p)) out.push({ x: p.x, y: p.y, owner });
  }
  for (const b of w.buildings.values()) {
    // (one grown on frontage someone zoned, or along their road, is theirs as shared.ts buildingOwner has it: it used to count for nobody)
    const owner = b.owner ?? grownBy(w, b);
    if (!owner || (keep && !keep.buildings.has(b.id))) continue;
    if (box && !inBox(centreOf(b)) && !lotCorners(b).some(inBox)) continue;
    for (const p of [...lotCorners(b), centreOf(b)]) out.push({ x: p.x, y: p.y, owner });
  }
  return out;
}

/** Whose a building with no owner of its own is: whoever zoned its side of the street, or else built the street (as shared.ts buildingOwner). */
function grownBy(w: Pick<World, 'net'>, b: Building): string | undefined {
  const s = b.access ? w.net.segs.get(b.access.seg) : undefined;
  return s ? s.zoneBy?.[b.access!.side === 1 ? 'r' : 'l']?.[0] ?? s.owner : undefined;
}

/** The work in a world, worked out again only when the world has changed (a browser asks as the mouse moves). */
export function workCache(): (w: Pick<World, 'net' | 'buildings' | 'version' | 'buildingsStamp'>) => WorkNear {
  let key = '', near: WorkNear | null = null;
  return (w) => {
    const k = `${w.version}:${w.net.version}:${w.net.segs.size}:${w.buildingsStamp}`;
    if (!near || k !== key) { near = new WorkNear(workIn(w)); key = k; }
    return near;
  };
}

/**
 * A metro as a player sees it: without the squares round their own work that are open to them (WorkNear.opens), for the red wash
 * while a tool is in hand. The same region if none are. `toPlane` / `toLocal`: between the work's metres and the plane.
 */
export function withoutOwn(r: MetroRegion, who: string, work: WorkNear, toPlane: (p: { x: number; y: number }) => PlanePoint, toLocal: (p: PlanePoint) => { x: number; y: number }, mates?: ReadonlySet<string>): MetroRegion {
  // (a friend's work opens the land round it as the player's own does, as MetroLock.barring has it: the wash used to leave it red)
  const mine = [...work.of(who), ...[...(mates ?? [])].filter((m) => m !== who).flatMap((m) => work.of(m))];
  if (!mine.length) return r;
  const open = new Map<number, Set<number>>(), tried = new Set<string>();
  for (const q of mine) {
    const a = toPlane(q), b = toPlane({ x: q.x + work.reach, y: q.y });
    const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / r.step) + 1, i0 = Math.floor((a.x - r.x0) / r.step), j0 = Math.floor((a.y - r.y0) / r.step);
    for (let j = Math.max(0, j0 - n); j <= Math.min(r.ny - 1, j0 + n); j++) for (let i = Math.max(0, i0 - n); i <= Math.min(r.nx - 1, i0 + n); i++) {
      const k = `${i},${j}`;
      if (tried.has(k)) continue;
      tried.add(k);
      if (!inRuns(r.rows[j], i)) continue;
      if (work.opens(toLocal({ x: r.x0 + (i + 0.5) * r.step, y: r.y0 + (j + 0.5) * r.step }), who, r.owners, mates)) (open.get(j) ?? open.set(j, new Set()).get(j)!).add(i);
    }
  }
  if (!open.size) return r;
  const rows = r.rows.map((runs, j) => {
    const gone = open.get(j);
    if (!gone) return runs;
    const out: Runs = [];
    for (let k = 0; k + 1 < runs.length; k += 2) {
      let from = -1;
      for (let i = runs[k]; i <= runs[k + 1]; i++) {
        const keep = i < runs[k + 1] && !gone.has(i);
        if (keep && from < 0) from = i;
        else if (!keep && from >= 0) { out.push(from, i); from = -1; }
      }
    }
    return out;
  });
  return { ...r, rows };
}

const inRuns = (runs: Runs, i: number) => { for (let k = 0; k + 1 < runs.length; k += 2) if (i >= runs[k] && i < runs[k + 1]) return true; return false; };
