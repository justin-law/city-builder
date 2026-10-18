import { MAP_HALF } from '../config';
import type { V2 } from '../net/geometry';

/**
 * Districts: named areas the player paints over the map, each with its own
 * policies. The map is a grid of 50 m cells; a cell belongs to one district
 * or none. What the policies do is decided where it happens: the simulation
 * (free transit, traffic calming, heavy traffic ban, see sim/traffic.ts and
 * net/lanes.ts) and growth (the high-rise ban, see growth.ts).
 */
export const DISTRICT_CELL = 50;
/** Cells along each side (the map's size can change: see maps.ts). */
const cols = () => Math.ceil((MAP_HALF * 2) / DISTRICT_CELL);

export type PolicyId = 'freeTransit' | 'calming' | 'noTrucks' | 'noHighrise';
export const POLICIES: Record<PolicyId, { name: string; blurb: string }> = {
  freeTransit: { name: 'Free transit', blurb: 'Buses and trams are free to and from here. More people leave the car at home; the fares are lost.' },
  calming: { name: 'Traffic calming', blurb: 'Streets, avenues and stroads here are limited to 30 km/h. Through traffic goes round; people living here drive slower.' },
  noTrucks: { name: 'Heavy traffic ban', blurb: 'Trucks keep off these roads unless they are delivering here.' },
  noHighrise: { name: 'High-rise ban', blurb: 'No towers or apartment blocks go up here, whatever the zoning says.' },
};
export const POLICY_ORDER: PolicyId[] = ['freeTransit', 'calming', 'noTrucks', 'noHighrise'];

const NAMES = ['Elm Park', 'Riverside', 'Old Town', 'Hillcrest', 'Market Quarter', 'Northgate', 'Westbrook', 'Harbour Side', 'Greenfield', 'Station Row', 'Mill End', 'Oakdale', 'Fairview', 'Cedar Heights', 'Southbank', 'Kingsmead'];
const COLORS = ['#e0703a', '#3a8fd6', '#9b5fc0', '#2fa37a', '#d6487a', '#c9a227', '#4a6fd0', '#7a8f2f'];

export interface District {
  id: number;
  name: string;
  color: string;
  policies: PolicyId[];
  /** Online: the player who drew it (only they may change it). */
  owner?: string;
}

export class Districts {
  list: District[] = [];
  /** cell index → district id */
  private cells = new Map<number, number>();
  private nextId = 1;
  /** Goes up on any change (the overlay and the simulation watch it). */
  version = 0;

  static cellOf(x: number, y: number): number {
    const i = Math.floor((x + MAP_HALF) / DISTRICT_CELL), j = Math.floor((y + MAP_HALF) / DISTRICT_CELL), n = cols();
    return i < 0 || j < 0 || i >= n || j >= n ? -1 : j * n + i;
  }
  /** The middle of a cell. */
  static centre(cell: number): V2 {
    const n = cols();
    return { x: -MAP_HALF + ((cell % n) + 0.5) * DISTRICT_CELL, y: -MAP_HALF + (Math.floor(cell / n) + 0.5) * DISTRICT_CELL };
  }

  get(id: number): District | undefined {
    return this.list.find((d) => d.id === id);
  }

  create(owner?: string): District {
    const k = this.nextId++;
    const used = new Set(this.list.map((d) => d.name));
    const name = NAMES.find((n) => !used.has(n)) ?? `District ${k}`;
    const d: District = { id: k, name, color: COLORS[(k - 1) % COLORS.length], policies: [], ...(owner ? { owner } : {}) };
    this.list.push(d);
    this.version++;
    return d;
  }

  remove(id: number): void {
    this.list = this.list.filter((d) => d.id !== id);
    for (const [c, d] of this.cells) if (d === id) this.cells.delete(c);
    this.version++;
  }

  /** Turn a policy on or off in a district. Returns whether it is on now. */
  toggle(id: number, p: PolicyId): boolean {
    const d = this.get(id);
    if (!d || !POLICIES[p]) return false;
    const on = !d.policies.includes(p);
    d.policies = on ? [...d.policies, p] : d.policies.filter((x) => x !== p);
    this.version++;
    return on;
  }

  /** The district at a point, if any. */
  at(x: number, y: number): District | undefined {
    const id = this.cells.get(Districts.cellOf(x, y));
    return id === undefined ? undefined : this.get(id);
  }

  /** Whether the point lies in a district with this policy. */
  has(x: number, y: number, p: PolicyId): boolean {
    return !!this.at(x, y)?.policies.includes(p);
  }

  /** Cells a brush of radius r at p covers. */
  static brush(p: V2, r: number): number[] {
    const out: number[] = [];
    const R = Math.max(DISTRICT_CELL / 2, r);
    for (let y = p.y - R; y <= p.y + R; y += DISTRICT_CELL) for (let x = p.x - R; x <= p.x + R; x += DISTRICT_CELL) {
      const c = Districts.cellOf(x, y);
      if (c < 0) continue;
      const m = Districts.centre(c);
      if (Math.hypot(m.x - p.x, m.y - p.y) <= R + DISTRICT_CELL * 0.36 && !out.includes(c)) out.push(c);
    }
    return out;
  }

  /**
   * Paint the cells under a brush into district `id`, or out of any district (null). `may` can refuse a
   * cell (online: not your land, or another player's district). Returns how many cells changed.
   */
  paint(p: V2, r: number, id: number | null, may: (cell: number) => boolean = () => true): number {
    if (id !== null && !this.get(id)) return 0;
    let n = 0;
    for (const c of Districts.brush(p, r)) {
      if ((this.cells.get(c) ?? null) === id || !may(c)) continue;
      if (id === null) this.cells.delete(c); else this.cells.set(c, id);
      n++;
    }
    if (n) this.version++;
    return n;
  }

  /** Cells of a district (for drawing it). */
  cellsOf(id: number): number[] {
    const out: number[] = [];
    for (const [c, d] of this.cells) if (d === id) out.push(c);
    return out;
  }

  /** The district a cell is in (id), if any. */
  cellDistrict(cell: number): number | undefined {
    return this.cells.get(cell);
  }

  save() {
    return { next: this.nextId, list: this.list.map((d) => ({ ...d, policies: [...d.policies], cells: this.cellsOf(d.id) })) };
  }

  load(o: ReturnType<Districts['save']> | undefined): void {
    this.list = [];
    this.cells.clear();
    this.nextId = o?.next ?? 1;
    for (const d of o?.list ?? []) {
      const { cells, ...rest } = d;
      this.list.push({ ...rest, policies: rest.policies.filter((p) => POLICIES[p]) });
      for (const c of cells) this.cells.set(c, d.id);
    }
    this.version++;
  }
}
