import { addFigures, BRIDGE_CELLS, MIN_HOUSEHOLDS, noFigures, peopleOf, type Figures, type PlacePart, type PlaceReport, type Ring } from './places';
import { cell, cellToPlane, COLUMNS, merc, wrapX, type PlanePoint } from './plane';
import type { Pin } from './settlements';
import { regionRings, type MetroRegion } from './metroLock';

/**
 * The worlds' surveys (places.ts) put together, on the front: patches that meet across a border are one urban area, and each
 * pin's town is its parts wherever they are. A world asleep keeps its last report, so nothing here needs a world awake.
 */

/** A town with this share of its workers' jobs in a bigger urban area is in that area's metro. */
export const METRO_SHARE = 0.25;
/**
 * A place with no name this near a bigger named urban area (metres between their outlines, on the plane) is in its metro
 * whoever its workers work for: across a river or a strip of fields from a town, it is that town's, as anyone would say.
 */
export const METRO_NEAR = 2000;

/** What the book needs of a pin. */
export type BookPin = Pick<Pin, 'id' | 'name' | 'lat' | 'lon'> & { /** A neighbourhood of this pin (merged). */ of?: string };

export interface WorldReport { world: string; row: number; col: number; report: PlaceReport }

/** A part of a town or an area: which report, and which of its parts. */
interface PartRef { w: WorldReport; part: PlacePart; }

export interface Town {
  pin: string;
  /** Its own, whoever it has merged with. */
  own: Figures;
  /** And with its neighbourhoods. */
  fig: Figures;
  parts: PartRef[];
  /** Households by world, for adding up on the pin. */
  byWorld: Record<string, number>;
  /** The urban area most of it is in. */
  area: string | null;
  /** The metro it has joined, as an area's key: null if it isn't an outlying town of one. */
  metro: string | null;
}

export interface UrbanArea {
  key: string;
  /** The pins that name it, biggest first (neighbourhoods aren't among them). */
  pins: string[];
  name: string;
  fig: Figures;
  patches: { w: WorldReport; id: number }[];
  /** The towns outside it that have joined its metro, and places without a name that have. */
  outlying: string[];
  outlyingAreas: string[];
}

export interface PlaceBook {
  towns: Map<string, Town>;
  areas: Map<string, UrbanArea>;
  /** Households near a pin with no town yet. */
  loose: Map<string, number>;
  /** Each neighbourhood's town. */
  hoods: Map<string, string>;
}

/** A shared urban area's name: both, biggest first, or the biggest and how many more. */
export function areaName(names: string[]): string {
  if (!names.length) return 'Unnamed place';
  if (names.length === 1) return names[0];
  return names.length === 2 ? `${names[0]}–${names[1]}` : `${names[0]} and ${names.length - 1} others`;
}

/** Plane metres between a part and a pin, on the short way round. */
const planeGap = (a: PlanePoint, b: PlanePoint) => Math.hypot(wrapX(a.x - b.x), a.y - b.y);

/** An area's outline on the plane, for measuring between areas: its rings' points, and a box round them. */
interface AreaShape { rings: number[][]; x0: number; y0: number; x1: number; y1: number }

function areaShape(a: Pick<UrbanArea, 'patches'>): AreaShape {
  const rings: number[][] = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  // (x measured from the first point, the short way round, so an area across the date line stays in one piece)
  let ref: number | null = null;
  for (const { w, id } of a.patches) {
    const c = cell(w.row, w.col);
    for (const r of w.report.patches.find((p) => p.id === id)?.rings ?? []) {
      const pts: number[] = [];
      for (let k = 0; k < r.length; k += 2) {
        const p = cellToPlane(c, { x: r[k], y: r[k + 1] });
        ref ??= p.x;
        const x = ref + wrapX(p.x - ref);
        pts.push(x, p.y);
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
      }
      if (pts.length >= 4) rings.push(pts);
    }
  }
  return { rings, x0, y0, x1, y1 };
}

/** Distance from (px, py) to the segment (ax, ay)-(bx, by). */
function toSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** The gap between two areas' outlines, in plane metres; anything over `cap` may come back as Infinity. */
function shapeGap(a: AreaShape, b: AreaShape, cap: number): number {
  // (the boxes first: most areas are nowhere near each other)
  const sx = wrapX(((b.x0 + b.x1) - (a.x0 + a.x1)) / 2), off = sx - ((b.x0 + b.x1) - (a.x0 + a.x1)) / 2;
  const bx0 = b.x0 + off, bx1 = b.x1 + off;
  if (Math.max(a.x0 - bx1, bx0 - a.x1, a.y0 - b.y1, b.y0 - a.y1) > cap) return Infinity;
  let best = Infinity;
  const pass = (p: AreaShape, q: AreaShape, dq: number) => {
    for (const r of p.rings) for (let i = 0; i < r.length; i += 2) {
      const x = r[i] - dq, y = r[i + 1];
      for (const s of q.rings) for (let j = 0; j < s.length; j += 2) {
        const k = (j + 2) % s.length;
        best = Math.min(best, toSegment(x, y, s[j], s[j + 1], s[k], s[k + 1]));
      }
    }
  };
  pass(a, b, off);
  pass(b, a, -off);
  return best;
}

/** Stitch the worlds' reports. `pins`: those there are now; `of` on one of them makes it a neighbourhood. */
export function stitchPlaces(reports: Iterable<WorldReport>, pins: Iterable<BookPin>): PlaceBook {
  const worlds = [...reports], known = new Map([...pins].map((p) => [p.id, p]));

  // One patch's number, across all the worlds.
  const parent = new Map<string, string>();
  const key = (w: WorldReport, id: number | string) => `${w.world}#${id}`;
  const find = (k: string): string => { let r = k; while (parent.get(r) !== r) r = parent.get(r)!; while (parent.get(k) !== r) { const n = parent.get(k)!; parent.set(k, r); k = n; } return r; };
  const join = (a: string, b: string) => { const x = find(a), y = find(b); if (x !== y) parent.set(x, y); };
  for (const w of worlds) for (const p of w.report.patches) parent.set(key(w, p.id), key(w, p.id));

  // Those that meet across a border. Rows differ a little in scale: along a border, compare on the plane.
  const at = new Map(worlds.map((w) => [`${w.row},${w.col}`, w]));
  const kOf = (w: WorldReport) => cell(w.row, w.col).k;
  for (const a of worlds) {
    const east = at.get(`${a.row},${(a.col + 1) % COLUMNS}`), north = at.get(`${a.row + 1},${a.col}`);
    for (const [b, mySide, itsSide] of [[east, 1, 0], [north, 3, 2]] as const) {
      if (!b || b === a) continue;
      const ka = kOf(a), kb = kOf(b);
      for (const p of a.report.patches) for (const [s, f0, t0, d0] of p.edge) {
        if (s !== mySide) continue;
        for (const q of b.report.patches) for (const [s2, f1, t1, d1] of q.edge) {
          if (s2 !== itsSide || d0 + d1 > BRIDGE_CELLS * 2) continue;
          if (f0 / ka <= t1 / kb + 1 && f1 / kb <= t0 / ka + 1) join(key(a, p.id), key(b, q.id));
        }
      }
    }
  }

  // Group them: the areas, and the pins with a sure claim on each.
  interface Draft { key: string; parts: PartRef[]; patches: { w: WorldReport; id: number }[]; households: number; sure: Set<string> }
  const drafts = new Map<string, Draft>();
  const draft = (k: string) => drafts.get(k) ?? drafts.set(k, { key: k, parts: [], patches: [], households: 0, sure: new Set() }).get(k)!;
  for (const w of worlds) for (const p of w.report.patches) draft(find(key(w, p.id))).patches.push({ w, id: p.id });
  for (const w of worlds) for (const part of w.report.parts) {
    const d = draft(find(key(w, part.patch)));
    d.parts.push({ w, part });
    d.households += part.fig.households;
    if (part.pin && !part.across && !part.grace && known.has(part.pin)) d.sure.add(part.pin);
  }

  const towns = new Map<string, Town>(), loose = new Map<string, number>(), areas = new Map<string, UrbanArea>();
  const townOf = (id: string): Town => towns.get(id) ?? towns.set(id, { pin: id, own: noFigures(), fig: noFigures(), parts: [], byWorld: {}, area: null, metro: null }).get(id)!;
  const addLoose = (id: string, households: number) => { if (households > 0) loose.set(id, (loose.get(id) ?? 0) + households); };
  for (const w of worlds) for (const [id, n] of Object.entries(w.report.loose)) if (known.has(id)) addLoose(id, n);

  const shares = new Map<string, Map<string, number>>();
  for (const d of drafts.values()) {
    // (a patch a border away from anything can be left over from a world that didn't know yet: too small on its own, and so on the whole)
    if (d.households < MIN_HOUSEHOLDS) {
      for (const { part } of d.parts) if (part.pin && known.has(part.pin) && !part.across) addLoose(part.pin, part.fig.households);
      continue;
    }
    const area: UrbanArea = { key: d.key, pins: [], name: '', fig: noFigures(), patches: d.patches, outlying: [], outlyingAreas: [] };
    areas.set(d.key, area);
    const pinsHere = new Map<string, number>();
    for (const ref of d.parts) {
      const { part } = ref;
      addFigures(area.fig, part.fig);
      // Whose: its own pin if that claim stands; else the nearest that has one (a pin across a border that turned out not to join, or none named it).
      let who: string | null = part.pin && known.has(part.pin) && (d.sure.has(part.pin) || part.grace) ? part.pin : null;
      if (!who && d.sure.size) {
        const p = cellToPlane(cell(ref.w.row, ref.w.col), part.at);
        let best = Infinity;
        for (const id of d.sure) { const e = planeGap(p, merc(known.get(id)!)); if (e < best) { best = e; who = id; } }
      }
      if (!who) continue;
      const t = townOf(who);
      addFigures(t.own, part.fig);
      t.parts.push(ref);
      t.byWorld[ref.w.world] = (t.byWorld[ref.w.world] ?? 0) + part.fig.households;
      pinsHere.set(who, (pinsHere.get(who) ?? 0) + part.fig.households);
      const s = shares.get(who) ?? shares.set(who, new Map()).get(who)!;
      s.set(d.key, (s.get(d.key) ?? 0) + part.fig.households);
    }
    area.pins = [...pinsHere.keys()].filter((id) => !known.get(id)!.of).sort((a, b) => pinsHere.get(b)! - pinsHere.get(a)! || a.localeCompare(b));
    area.name = areaName(area.pins.map((id) => known.get(id)!.name));
  }
  for (const [id, s] of shares) townOf(id).area = [...s].sort((a, b) => b[1] - a[1])[0][0];

  // A neighbourhood's figures are its own, and its town's too.
  for (const t of towns.values()) addFigures(t.fig, t.own);
  for (const t of towns.values()) {
    const big = known.get(t.pin)?.of;
    if (big && known.has(big)) addFigures(townOf(big).fig, t.own);
  }

  // Metros, within what each world's traffic can say: one level, each outlying place joining the one that takes most of its workers.
  const areaOfPatch = (w: WorldReport, patch: string) => { const r = parent.has(key(w, patch)) ? find(key(w, patch)) : null; return r && areas.has(r) ? r : null; };
  const joined = (own: string | null, parts: PartRef[], workers: number): string | null => {
    if (!workers) return null;
    const to = new Map<string, number>();
    for (const { w, part } of parts) for (const [patch, n] of Object.entries(part.fig.to)) { const a = areaOfPatch(w, patch); if (a && a !== own) to.set(a, (to.get(a) ?? 0) + n); }
    let best: string | null = null, most = 0;
    for (const [a, n] of to) if (n > most) { most = n; best = a; }
    const mine = own ? areas.get(own)!.fig.households : 0;
    return best && most / workers >= METRO_SHARE && areas.get(best)!.fig.households > mine ? best : null;
  };
  for (const t of towns.values()) {
    const m = joined(t.area, t.parts, t.own.workers);
    t.metro = m;
    if (m && !known.get(t.pin)?.of) areas.get(m)!.outlying.push(t.pin);
  }
  // A place with no name: the metro that takes enough of its workers, else the nearest bigger named area within METRO_NEAR.
  const named = [...areas.values()].filter((a) => a.pins.length);
  const shapes = new Map<string, AreaShape>();
  const shapeOf = (a: UrbanArea): AreaShape => shapes.get(a.key) ?? shapes.set(a.key, areaShape(a)).get(a.key)!;
  for (const a of areas.values()) {
    if (a.pins.length) continue;
    const d = drafts.get(a.key)!;
    let m = joined(a.key, d.parts, a.fig.workers);
    if (!m) {
      let best = METRO_NEAR;
      for (const b of named) {
        if (b.fig.households <= a.fig.households) continue;
        const gap = shapeGap(shapeOf(a), shapeOf(b), best);
        if (gap <= best) { best = gap; m = b.key; }
      }
    }
    if (m) areas.get(m)!.outlyingAreas.push(a.key);
  }
  const hoods = new Map<string, string>();
  for (const p of known.values()) if (p.of && known.has(p.of)) hoods.set(p.id, p.of);
  return { towns, areas, loose, hoods };
}

/** Each pin's people in each world, for Pins.counted: a town's, and for a place too small to be one, those round it. A neighbourhood's count towards its town under `merged`. */
export function peopleByWorld(book: PlaceBook, worlds: Iterable<string>, pins: Iterable<BookPin>): Map<string, Record<string, number>> {
  const out = new Map<string, Record<string, number>>(), list = [...pins], w = [...worlds];
  const of = new Map(list.map((p) => [p.id, p.of]));
  for (const p of list) {
    const row: Record<string, number> = {};
    for (const id of w) row[id] = 0;
    row.merged = 0;
    const t = book.towns.get(p.id);
    if (t && t.own.households > 0) for (const [id, n] of Object.entries(t.byWorld)) row[id] = peopleOf(n);
    else if (w.length) row[w[0]] = peopleOf(book.loose.get(p.id) ?? 0);
    out.set(p.id, row);
  }
  for (const [id, big] of of) {
    if (!big) continue;
    const row = out.get(big), t = book.towns.get(id);
    if (row && t) row.merged += peopleOf(t.own.households);
  }
  return out;
}

/** An outline on the plane, for a browser: x0, y0, x1, y1 ... and which of its sides lie on a border another part carries on across. */
export interface PlaneRing { pts: number[]; seam?: number[] }

/** The figures a card shows. */
export interface PlaceStats {
  people: number; jobs: number; km2: number;
  /** Shares of low, middle and high incomes. */
  incomes: [number, number, number];
  /** Out of 100; null: nobody lives there. */
  happy: number | null;
  /** What that is made of: each part of desirability (living.ts DESIRE_KEYS order), the average household's; null: not known yet. */
  why: number[] | null;
  /** Minutes; null: no trips made yet. */
  commute: number | null;
  builders: { name: string; n: number }[];
  moreBuilders: number;
  rings: PlaneRing[];
}

const MOST_BUILDERS = 5;

function statsOf(fig: Figures, rings: PlaneRing[], nameOf: (id: string) => string): PlaceStats {
  const all = fig.bands[0] + fig.bands[1] + fig.bands[2], top = Object.entries(fig.builders).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return {
    people: peopleOf(fig.households), jobs: Math.round(fig.jobs), km2: Math.round(fig.km2 * 100) / 100,
    incomes: all ? [fig.bands[0] / all, fig.bands[1] / all, fig.bands[2] / all] : [0, 0, 0],
    happy: fig.households ? Math.round(fig.desire / fig.households) : null,
    why: fig.households && fig.why && fig.why[0] > 0 ? fig.why.slice(1).map((v) => Math.round((v / fig.why![0]) * 10) / 10) : null,
    commute: fig.commuters ? Math.round((fig.commute / fig.commuters / 60) * 10) / 10 : null,
    builders: top.slice(0, MOST_BUILDERS).map(([id, n]) => ({ name: nameOf(id), n })),
    moreBuilders: Math.max(0, top.length - MOST_BUILDERS),
    rings,
  };
}

/** A world's outline on the plane. A side along the world's border is a seam if `across` says something of the same place is over that border. */
function toPlane(w: WorldReport, rings: Ring[], across: (w: WorldReport, side: number) => boolean): PlaneRing[] {
  const c = cell(w.row, w.col), lim = c.half - 1;
  const sideOf = (x0: number, y0: number, x1: number, y1: number): number => (x0 <= -lim && x1 <= -lim ? 0 : x0 >= lim && x1 >= lim ? 1 : y0 <= -lim && y1 <= -lim ? 2 : y0 >= lim && y1 >= lim ? 3 : -1);
  return rings.map((r) => {
    const pts: number[] = [], seam: number[] = [], m = r.length / 2;
    for (let k = 0; k < m; k++) {
      const x = r[2 * k], y = r[2 * k + 1], p = cellToPlane(c, { x, y }), e = (k + 1) % m;
      pts.push(Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10);
      const s = sideOf(x, y, r[2 * e], r[2 * e + 1]);
      if (s >= 0 && across(w, s)) seam.push(k);
    }
    return seam.length ? { pts, seam } : { pts };
  });
}

const neighbour = (w: WorldReport, side: number) => (side === 0 ? `${w.row},${(w.col + COLUMNS - 1) % COLUMNS}` : side === 1 ? `${w.row},${(w.col + 1) % COLUMNS}` : side === 2 ? `${w.row - 1},${w.col}` : `${w.row + 1},${w.col}`);

function townRings(t: Town): PlaneRing[] {
  const cells = new Set(t.parts.map((r) => `${r.w.row},${r.w.col}`));
  return t.parts.flatMap(({ w, part }) => toPlane(w, part.rings ?? w.report.patches.find((p) => p.id === part.patch)?.rings ?? [], (x, side) => cells.has(neighbour(x, side))));
}

function areaRings(a: UrbanArea): PlaneRing[] {
  const cells = new Set(a.patches.map((p) => `${p.w.row},${p.w.col}`));
  return a.patches.flatMap(({ w, id }) => toPlane(w, w.report.patches.find((p) => p.id === id)?.rings ?? [], (x, side) => cells.has(neighbour(x, side))));
}

/** A town on the Places map view. */
export interface MapTown { id: string; name: string; people: number; rings: PlaneRing[] }

/** These pins' towns, for the Places map view: those with land, a neighbourhood's within its town's. The smallest id first, so a town keeps its colour as others grow. */
export function mapTowns(book: PlaceBook, pins: readonly BookPin[]): MapTown[] {
  const out: MapTown[] = [];
  for (const p of pins) {
    const t = book.towns.get(p.id);
    if (p.of || !t || !t.area) continue;
    const hoods = [...book.towns.values()].filter((o) => book.hoods.get(o.pin) === p.id);
    out.push({ id: p.id, name: p.name, people: peopleOf(t.fig.households), rings: [...townRings(t), ...hoods.flatMap(townRings)] });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

export interface PlaceScopes {
  town: PlaceStats;
  area: PlaceStats & { name: string; towns: number };
  metro: PlaceStats & { name: string; towns: number; /** The core's name, when this town is an outlying part of someone else's. */ of?: string };
}

/**
 * What a pin's card shows, or null if it has no town yet. `metros`: the metros made solid (metroLock.ts), to draw its metro as
 * what is kept for its owners, holes filled: its own and those of its outlying towns.
 */
export function placeScopes(book: PlaceBook, id: string, nameOf: (player: string) => string, metros?: readonly MetroRegion[]): PlaceScopes | null {
  const t = book.towns.get(id);
  if (!t || !t.area) return null;
  // (a neighbourhood's card is about the neighbourhood; a town's own takes in its neighbourhoods)
  const hoods = [...book.towns.values()].filter((o) => book.hoods.get(o.pin) === t.pin);
  const rings = [...townRings(t), ...hoods.flatMap(townRings)];
  const area = book.areas.get(t.area)!;
  const coreKey = t.metro ?? t.area, core = book.areas.get(coreKey)!;
  const metroFig = addFigures(noFigures(), core.fig), metroRings = areaRings(core);
  for (const pin of core.outlying) { const o = book.towns.get(pin); if (o) { addFigures(metroFig, o.fig); metroRings.push(...townRings(o)); } }
  for (const key of core.outlyingAreas) { const o = book.areas.get(key); if (o) { addFigures(metroFig, o.fig); metroRings.push(...areaRings(o)); } }
  if (metros) {
    const keys = new Set([coreKey, ...core.outlying.flatMap((pin) => book.towns.get(pin)?.area ?? [])]), solid = metros.filter((m) => keys.has(m.key));
    if (solid.length) metroRings.splice(0, metroRings.length, ...solid.flatMap(regionRings));
  }
  return {
    town: statsOf(t.fig, rings, nameOf),
    area: { ...statsOf(area.fig, areaRings(area), nameOf), name: area.name, towns: area.pins.length },
    metro: { ...statsOf(metroFig, metroRings, nameOf), name: `${core.name} metro`, towns: core.pins.length + core.outlying.length + core.outlyingAreas.length, ...(t.metro ? { of: core.name } : {}) },
  };
}
