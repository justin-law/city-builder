import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { chunkOf, mix, type ChunkPart } from './chunks';
import { crown, palmHead } from './foliage';
import { glowing, toonMaterial } from './toon';
import { theme, themed } from './themes';
import { bayLength, localPoint, type Block, type Building } from '../world/buildings';
import { footprint } from '../world/wedge';
import { MeshBuilder, RAISED, joinChunks, type Chunk } from './meshBuilder';
import { sizeOf } from '../world/sizes';
import { CAR_STYLES, parkedCarTris, type VTri } from './vehicle';
import { drawLotGround, groundEra, pavedColour } from './lotGround';
import { chimneyBoxes } from './chimneys';
import { guarded, nameOf } from './renderGuard';

const LOT = '#555a66', LINE = '#f2efe6';

/** Each building's triangles, by id: only ever used for the very building they were made from (see `cached`). */
const cache = new Map<number, Chunk>();
/** The architecture theme the cache was built in (see themes.ts). */
let cachedTheme = '';

/** Every lot, building and parking stall, cut into chunks by lot centre (see chunks.ts); not those in `skip` (going up, see construction.ts). */
export function buildingParts(buildings: Iterable<Building>, skip?: ReadonlySet<number>): Map<number, ChunkPart> {
  const per = new Map<number, { sig: number; list: Building[] }>();
  const used = new Set<number>();
  const look = `${theme().id}:${groundEra()}`; // (the architecture theme, and the ground's materials: see lotGround.ts)
  if (cachedTheme !== look) { cache.clear(); madeFrom.clear(); cachedTheme = look; }
  for (const b of buildings) {
    if (skip?.has(b.id)) { used.add(b.id); continue; }
    const k = lotChunk(b);
    const c = per.get(k) ?? per.set(k, { sig: mix(17, cachedTheme), list: [] }).get(k)!;
    c.list.push(b);
    c.sig = mix(c.sig, b.id);
    used.add(b.id);
  }
  for (const id of cache.keys()) if (!used.has(id)) { cache.delete(id); madeFrom.delete(id); }
  const out = new Map<number, ChunkPart>();
  for (const [k, c] of per) {
    out.set(k, {
      sig: c.sig,
      build: () => [joinChunks(c.list.map((b) => { let ch = cached(b); if (!ch) { ch = safeOne(b); cache.set(b.id, ch); madeFrom.set(b.id, b); } return ch; }))],
      forget: () => { for (const b of c.list) { cache.delete(b.id); madeFrom.delete(b.id); } }, // (out of a phone's range: see ChunkLayer.frame)
      lod: (level) => { const m = new MeshBuilder(); for (const b of c.list) guarded(`plain ${b.id}`, `the far mesh of ${nameOf(b)}`, () => plainOne(m, themed(b), level), undefined); return m.build(); },
    });
  }
  return out;
}

/** The building each cached mesh was made from. */
const madeFrom = new Map<number, Building>();
/**
 * The cached mesh of this very building, if there is one: not just of a building with its id. On the plane every building
 * comes again when the window moves on (world/plane.ts), as a new object with the same id at numbers moved by whole chunks,
 * and the chunks already drawn are only moved (ChunkLayer.shift). Taken by id, the old triangles at the old numbers went into
 * the next rebuild of a chunk (zooming back in, as each plain stand-in gave way to its full mesh: ChunkLayer.pumpDetail), and
 * those buildings were drawn kilometres away: there while zoomed out (the stand-ins are made afresh), gone again close up.
 * A planned building not in the world yet can share its id with one that is, too (an online client numbers its plans apart
 * from the server's ids).
 */
const cached = (b: Building): Chunk | undefined => (madeFrom.get(b.id) === b ? cache.get(b.id) : undefined);

/** One building's mesh (for the demolition effect, before the cache forgets it, and for previews). */
export function buildingChunk(b: Building): Chunk {
  return cached(b) ?? safeOne(b);
}
/** buildOne, or nothing for a building whose mesh throws (logged once: one bad building mustn't stop its chunk, or the frame, drawing). */
const safeOne = (b: Building): Chunk => guarded(`mesh ${b.id}`, `the mesh of ${nameOf(b)}`, () => buildOne(b), EMPTY);
const EMPTY: Chunk = new MeshBuilder().take();

const PLAZA_EDGE = '#a9a091', PLANTER = '#8f8577', BENCH = '#6b4a2e';
const URBAN = new Set(['tower', 'apartments', 'shops']);
/** Lots with downtown street furniture: the city kinds, and the tall services (built for downtown). */
const onPlaza = (b: Building) => URBAN.has(b.kind) || sizeOf(b) === 'tall';

/** Seeded per-building randomness (stable, so cached meshes don't change). */
const rng = (seed: number) => { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); };

/**
 * Downtown street furniture (the ground itself is the lot's: see lotGround.ts): granite edging round the buildings, planters with street
 * trees along the frontage, and on a tower's plaza a couple more and the odd bench.
 */
function plaza(m: MeshBuilder, b: Building): void {
  // Granite base around each ground-level building block (5.5 cm: under the courts and pads layouts lay at 6 cm, not in their plane).
  for (const k of b.blocks) {
    if ((k.y0 ?? 0) > 0 || k.h < 3) continue;
    if (k.taper) { blockBox(m, b, { ...k, w: k.w + 2.4, d: k.d + 2.4 }, 0, 0.055, PLAZA_EDGE); continue; }
    const q = localPoint(b, k.u, k.v);
    m.box(q.x, q.y, k.w + 2.4, k.d + 2.4, 0, 0.055, b.ux, b.uy, PLAZA_EDGE);
  }
  // Street trees in planters along the frontage, and a couple on the plaza, never on a driveway or garage ramp.
  const blocked = (u: number, v: number) =>
    b.paved.some((p) => Math.abs(u - p.u) < p.w / 2 + 1.6 && v > p.v - p.d / 2 - 3 && v < p.v + p.d / 2 + 1.6 && (p.v - p.d / 2 < 4 || v > 1)) ||
    (b.clear ?? []).some((c) => Math.abs(u - c.u) < c.w / 2 + 1 && Math.abs(v - c.v) < c.d / 2 + 1) ||
    b.blocks.some((k) => (k.y0 ?? 0) === 0 && k.h >= 2.5 && Math.abs(u - k.u) < k.w / 2 + 1.8 && Math.abs(v - k.v) < k.d / 2 + 1.8); // (nor in a podium or a wing: see lotfill.ts)
  for (let u = -b.w / 2 + 4; u <= b.w / 2 - 4; u += 11) {
    if (blocked(u, -0.4)) continue;
    const p = localPoint(b, u, -0.4);
    m.box(p.x, p.y, 1.8, 1.8, 0, 0.6, b.ux, b.uy, PLANTER);
    m.box(p.x, p.y, 0.35, 0.35, 0.6, 1.8, b.ux, b.uy, '#6b4a2e', undefined, false); // (stands in its planter)
    crown(m, p.x, p.y, 3.4, 1.7, YARD_GREENS[(u * 7 + b.id) & 3]);
  }
  if (b.kind === 'tower') {
    for (const su of [-1, 1]) {
      if (blocked(su * (b.w / 2 - 6), 4.5)) continue;
      const p = localPoint(b, su * (b.w / 2 - 6), 4.5);
      m.box(p.x, p.y, 3.2, 3.2, 0, 0.7, b.ux, b.uy, PLANTER);
      crown(m, p.x, p.y, 3.6, 2, YARD_GREENS[(b.id + su + 4) & 3]);
      const q = localPoint(b, su * (b.w / 2 - 11), 4.5);
      m.box(q.x, q.y, 2.6, 0.7, 0, 0.5, b.ux, b.uy, BENCH);
    }
  }
}

function buildOne(original: Building): Chunk {
  const b = themed(original);
  const m = new MeshBuilder();
  drawLotGround(m, b, true, YARD_GREENS);
  if (onPlaza(b)) plaza(m, b);
  {
    // Paved areas
    for (const p of b.paved) {
      const c = localPoint(b, p.u, p.v);
      const color = pavedColour(p.color ?? LOT);
      m.box(c.x, c.y, p.w, p.d, 0, 0.04, b.ux, b.uy, color);
      if (p.noApron || !b.access) continue;
      // Connect to the street: an apron across the sidewalk (which sits 2 m in front of the lot),
      // and for lots set back from the road, an entrance drive up to them.
      const front = p.v - p.d / 2;
      const w = front <= 1.5 ? p.w : Math.min(9, Math.max(4, p.w * 0.25));
      if (front > 1.5) { const e = localPoint(b, p.u, front / 2); m.box(e.x, e.y, w, front + 0.2, 0, 0.05, b.ux, b.uy, color); }
      const a = localPoint(b, p.u, -1.05);
      m.box(a.x, a.y, w, 2.3, 0, 0.21, b.ux, b.uy, color);
    }
    // Stall lines: one line along each parked car's left side
    for (const sp of b.spaces) {
      if (b.kind === 'house' || b.kind === 'rowhouse' || b.kind === 'shops' || b.kind === 'storefront' || b.kind === 'walkup' || b.kind === 'gas' || (b.kind === 'tower' && !b.paved.some((p) => p.stalls))) break;
      const hx = Math.cos(sp.a), hy = Math.sin(sp.a);
      const off = sp.truck ? 2.4 : 1.35; // loading docks are longer and wider
      const lx = sp.x - hy * off, ly = sp.y + hx * off;
      m.box(lx, ly, sp.truck ? bayLength(b.kind) : 5.2, sp.truck ? 0.2 : 0.12, 0.05, 0.02, hx, hy, sp.truck ? '#f2c14e' : LINE); // (top 7 cm: clear of the road's surface at 6 cm, where kerbside stalls reach it)
    }
    // Buildings
    for (const [i, k] of b.blocks.entries()) {
      const c = localPoint(b, k.u, k.v);
      if (k.h < 0.05) continue; // roof colour markers handled below
      if (k.plain && k.w === 1.9 && k.d === 4.4 && k.h === 1.4) { parkedCar(m, b, k); continue; } // scenery cars (see parkCars)
      if (k.tank !== undefined) { waterTank(m, b, k); continue; }
      if (k.fireEscape) { fireEscape(m, b, k); continue; }
      if (b.kind === 'gas' && k.h < 1) {
        // canopy on posts
        m.box(c.x, c.y, k.w, k.d, 4.6, k.h, b.ux, b.uy, k.color, '#f2f2ee');
        for (const su of [-1, 1]) for (const sv of [-1, 1]) {
          const q = localPoint(b, k.u + su * (k.w / 2 - 1), k.v + sv * (k.d / 2 - 1));
          m.box(q.x, q.y, 0.5, 0.5, 0, 4.6, b.ux, b.uy, '#d8d8d2');
        }
        continue;
      }
      const y0 = k.y0 ?? 0;
      // Flat roofs get a deck in roofing grey inside a parapet, and air-conditioning units if nothing else is up there.
      // Thin slabs laid on top of a building (coloured parapets, cornices) count as its roof.
      const cap = !!k.plain && y0 > 3 && k.h <= 2.6 && k.w >= 10 && k.d >= 10;
      const flat = cap || (k.roof === 'flat' && !k.plain && k.h >= 3 && Math.min(k.w, k.d) >= 6);
      const taken = flat && roofTaken(b, k);
      // (a water tank or a cornice along its front leaves the deck to be seen: only another tier or a slab over most of it covers it)
      const covered = taken && roofTaken(b, k, true);
      blockBox(m, b, k, y0, k.h, k.color, flat && (cap || !covered) ? deckOf(b, k) : undefined);
      if (flat) flatRoof(m, b, k, i, taken);
      if (!k.plain) windows(m, b, k);
      if (k.roof === 'mansard') mansard(m, b, k.u, k.v, k.w + 0.3, k.d + 0.3, y0 + k.h, k.rise ?? 3, k.roofColor ?? '#4a4f55');
      if (k.roof === 'gable' || k.roof === 'hip') {
        const roofColor = k.roofColor ?? b.blocks.find((r) => r.h < 0.05)?.color ?? '#7a4a3a';
        if (k.roof === 'hip') hip(m, b, k.u, k.v, k.w + 0.7, k.d + 0.7, y0 + k.h, k.rise ?? 2.4, roofColor);
        else if (k.ridge === 'v') gableToStreet(m, b, k, y0 + k.h, roofColor);
        else gable(m, b, k.u, k.v, k.w + 0.6, k.d + 0.6, y0 + k.h, k.rise ?? 2.6, roofColor);
        if (k.tiles) tileCourses(m, b, k, y0 + k.h, roofColor);
      }
    }
    // A chimney (or two, or a flue, or none) through the house's roof, as is usual where it stands (see chimneys.ts).
    for (const c of chimneyBoxes(b)) { const q = localPoint(b, c.u, c.v); m.box(q.x, q.y, c.w, c.d, c.y0, c.h, b.ux, b.uy, c.color, undefined, false); }
    // Yard trees: a few triangles each, baked into the lot's mesh.
    for (const t of b.trees ?? []) {
      const p = localPoint(b, t.u, t.v);
      if (t.palm) { m.box(p.x, p.y, 0.34 * t.s, 0.34 * t.s, 0, 6 * t.s, b.ux, b.uy, '#8a7356'); palmHead(m, p.x, p.y, 6 * t.s, 2.9 * t.s, '#4f8a3a'); continue; }
      // (a conifer or a cypress: the same crown drawn tall and narrow; a birch: a white trunk under a lighter crown)
      const green = YARD_GREENS[Math.abs(Math.round(t.u * 7 + t.v * 13)) % YARD_GREENS.length];
      if (t.sp === 'conifer' || t.sp === 'cypress') {
        // (a cypress's crown comes down to the ground: no trunk to see)
        const tall = t.sp === 'cypress' ? 3.4 : 2.2, r = (t.sp === 'cypress' ? 0.95 : 1.9) * t.s;
        if (t.sp === 'conifer') m.box(p.x, p.y, 0.4 * t.s, 0.4 * t.s, 0, 1.2 * t.s, b.ux, b.uy, '#5a4030');
        crown(m, p.x, p.y, (t.sp === 'cypress' ? 0.2 : 1) * t.s + r * tall * 0.95, r, t.sp === 'cypress' ? '#2f4f2a' : '#2f5a35', tall);
        continue;
      }
      m.box(p.x, p.y, 0.45 * t.s, 0.45 * t.s, 0, 2.2 * t.s, b.ux, b.uy, t.sp === 'birch' ? '#e6e2d8' : '#6b4a2e');
      crown(m, p.x, p.y, 2.2 * t.s + 1.6 * t.s, (t.sp === 'birch' ? 1.9 : 2.3) * t.s, t.sp === 'birch' ? '#7fa64a' : green, t.sp === 'birch' ? 1.25 : undefined);
    }
  }
  return m.take();
}

/** Below this a building is a flat footprint from furthest away (level 2 of plainOne); above it, still a box. */
const TALL = 12;

/**
 * A building from further away (see detail.ts): level 1 is its lot paving and each block as a plain box, roofs as
 * the roof's colour on top; level 2 also flattens everything lower than TALL into its footprint at roof height.
 * No windows, roof clutter, plazas' furniture, yard trees, stall lines or parked cars: a few triangles a block.
 */
function plainOne(m: MeshBuilder, b: Building, level: number): void {
  drawLotGround(m, b, false, YARD_GREENS);
  for (const p of b.paved) { const c = localPoint(b, p.u, p.v); m.box(c.x, c.y, p.w, p.d, 0, 0.04, b.ux, b.uy, pavedColour(p.color ?? LOT)); }
  for (const k of b.blocks) {
    if (k.h < 0.05 || (k.plain && k.w === 1.9 && k.d === 4.4 && k.h === 1.4) || k.detail || k.fireEscape) continue; // (roof colour markers, parked cars, what is only drawn up close)
    if (k.tank !== undefined) { blockBox(m, b, k, (k.y0 ?? 0) - k.tank, k.h + k.tank, k.color, undefined, false); continue; } // (a tank and its legs: one box)
    const y0 = b.kind === 'gas' && k.h < 1 ? 4.6 : k.y0 ?? 0;
    const pitched = k.roof === 'gable' || k.roof === 'hip' || k.roof === 'mansard';
    const h = k.h + (pitched ? (k.rise ?? 2.5) / 2 : 0);
    const top = pitched ? k.roofColor ?? b.blocks.find((r) => r.h < 0.05)?.color ?? '#7a4a3a'
      : k.roof === 'flat' && !k.plain && k.h >= 3 ? deckOf(b, k) : undefined;
    if (level >= 2 && y0 + h < TALL) blockBox(m, b, k, y0 + h, 0, top ?? k.color, undefined, false);
    else blockBox(m, b, k, y0, h, k.color, top, false);
  }
}

/**
 * A block as a box, or on a wedge lot (see wedge.ts) as the prism of its tapered footprint. A raised block gets a bottom (a balcony,
 * an overhang, a canopy: Street View looks up at them), unless it stands on another block of the building.
 */
function blockBox(m: MeshBuilder, b: Building, k: Block, y0: number, h: number, color: string, top?: string, under = y0 >= RAISED && !standsOn(b, k, y0)): void {
  if (!k.taper) { const c = localPoint(b, k.u, k.v); m.box(c.x, c.y, k.w, k.d, y0, h, b.ux, b.uy, color, top, under); return; }
  m.prism(footprint(k.u, k.v, k.w, k.d, k.taper).map(([u, v]) => localPoint(b, u, v)), y0, h, color, top, under);
}

/** Does block k (its base at y0) sit wholly on top of another block of b, so its bottom can't be seen? */
function standsOn(b: Building, k: Block, y0: number): boolean {
  return b.blocks.some((o) => o !== k && o.h >= 0.05 && Math.abs((o.y0 ?? 0) + o.h - y0) < 0.05
    && Math.abs(o.u - k.u) + k.w / 2 <= o.w / 2 + 0.01 && Math.abs(o.v - k.v) + k.d / 2 <= o.d / 2 + 0.01);
}

/** A block's walls in lot coordinates: a point on each, the way along it, its length and the way out of it. */
function wallsOf(k: Block): { u: number; v: number; tu: number; tv: number; len: number; nu: number; nv: number }[] {
  if (!k.taper) return [
    { u: k.u, v: k.v - k.d / 2, tu: 1, tv: 0, len: k.w, nu: 0, nv: -1 },
    { u: k.u, v: k.v + k.d / 2, tu: 1, tv: 0, len: k.w, nu: 0, nv: 1 },
    { u: k.u - k.w / 2, v: k.v, tu: 0, tv: 1, len: k.d, nu: -1, nv: 0 },
    { u: k.u + k.w / 2, v: k.v, tu: 0, tv: 1, len: k.d, nu: 1, nv: 0 },
  ];
  const c = footprint(k.u, k.v, k.w, k.d, k.taper), out: ReturnType<typeof wallsOf> = [];
  for (let i = 0; i < 4; i++) {
    const [u0, v0] = c[i], [u1, v1] = c[(i + 1) % 4], len = Math.hypot(u1 - u0, v1 - v0);
    if (len < 1) continue; // (the point of a wedge)
    const tu = (u1 - u0) / len, tv = (v1 - v0) / len;
    // (the corners go anticlockwise in (u, v) from the front left: the outside is to the right of each wall)
    out.push({ u: (u0 + u1) / 2, v: (v0 + v1) / 2, tu, tv, len, nu: tv, nv: -tu });
  }
  return out;
}

const GLASS = '#46597a', SHOPFRONT = '#5f7aa0', FRAME = '#f4f0e6', LOBBY = '#34425c';
const YARD_GREENS = ['#3f7d2c', '#4a8a32', '#5b9a3a', '#356b27'];
const ROOF_DECKS = ['#a8a49b', '#9c988f', '#b1ada3', '#938f88']; // (darker than the paving round them: blocks read from above)
const AC_UNIT = '#e6e4de', SKYLIGHT = '#bfe0ee';
/** A flat roof's deck: by the building and the roof's height, so blocks of one height that overlap (an L of two wings) share one colour; in two, their decks would fight where they overlap. */
const deckOf = (b: Building, k: Block) => ROOF_DECKS[(b.id + Math.round(((k.y0 ?? 0) + k.h) * 4)) % ROOF_DECKS.length];

/** Is something standing on this block's roof (another tier, a parapet slab, plant rooms, parked cars)? */
function roofTaken(b: Building, k: Block, butTanks = false): boolean {
  const top = (k.y0 ?? 0) + k.h;
  return b.blocks.some((o) => o !== k && o.h >= 0.05 && !(butTanks && (o.tank !== undefined || o.w * o.d < 0.5 * k.w * k.d)) && (o.y0 ?? 0) > top - 0.95 && (o.y0 ?? 0) < top + 2.6
    && Math.abs(o.u - k.u) < (o.w + k.w) / 2 && Math.abs(o.v - k.v) < (o.d + k.d) / 2);
}

/** A parapet round a flat roof, and (on a clear roof) air-conditioning units, plus skylights on the really big ones. */
function flatRoof(m: MeshBuilder, b: Building, k: Block, i: number, taken: boolean): void {
  const top = (k.y0 ?? 0) + k.h, area = k.w * k.d, t = 0.4, rh = area > 2000 ? 0.9 : 0.55;
  if (k.taper) { // (a wedge's: a parapet along each wall, and its plant on the roof where there is room)
    for (const s of wallsOf(k)) {
      const p = localPoint(b, s.u - s.nu * t / 2, s.v - s.nv * t / 2);
      m.box(p.x, p.y, s.len, t, top, rh, b.ux * s.tu + b.vx * s.tv, b.uy * s.tu + b.vy * s.tv, k.color, undefined, false);
    }
    if (!taken && k.w > 12 && k.d > 12) { const p = localPoint(b, k.u + (k.taper.l - k.taper.r) / 6, k.v - k.d / 4); m.box(p.x, p.y, 2, 1.5, top, 1, b.ux, b.uy, AC_UNIT, undefined, false); }
    return;
  }
  // (not where another tier stands on the roof: there it would be inside that tier, and where the tier's wall carries on up the
  // podium's, its face would lie in the same plane as the parapet's and the two would flicker through each other)
  const tiers = b.blocks.filter((o) => o !== k && !o.taper && o.tank === undefined && o.h >= 0.5 && Math.abs((o.y0 ?? 0) - top) < 0.05);
  /** The stretches of [a0, a1] along u (or v) of the strip [c0, c1] across it that no tier covers. */
  const free = (a0: number, a1: number, c0: number, c1: number, alongU: boolean): [number, number][] => {
    let out: [number, number][] = [[a0, a1]];
    for (const o of tiers) {
      const [oa, ow, oc, od] = alongU ? [o.u, o.w, o.v, o.d] : [o.v, o.d, o.u, o.w];
      if (oc + od / 2 <= c0 + 0.01 || oc - od / 2 >= c1 - 0.01) continue;
      const x0 = oa - ow / 2, x1 = oa + ow / 2;
      out = out.flatMap(([p, q]) => (x1 <= p || x0 >= q ? [[p, q]] : [[p, Math.max(p, x0)], [Math.min(q, x1), q]]).filter(([r, s]) => s - r > 0.05) as [number, number][]);
    }
    return out;
  };
  for (const s of [-1, 1]) {
    const fv = k.v + s * (k.d / 2 - t / 2), eu = k.u + s * (k.w / 2 - t / 2);
    for (const [a0, a1] of free(k.u - k.w / 2, k.u + k.w / 2, fv - t / 2, fv + t / 2, true)) {
      const f = localPoint(b, (a0 + a1) / 2, fv);
      m.box(f.x, f.y, a1 - a0, t, top, rh, b.ux, b.uy, k.color, undefined, false);
    }
    for (const [a0, a1] of free(k.v - k.d / 2 + t, k.v + k.d / 2 - t, eu - t / 2, eu + t / 2, false)) {
      const e = localPoint(b, eu, (a0 + a1) / 2);
      m.box(e.x, e.y, t, a1 - a0, top, rh, b.ux, b.uy, k.color, undefined, false);
    }
  }
  if (taken || Math.min(k.w, k.d) < 7) return;
  const r = rng(b.id * 7919 + i * 131 + 1);
  const n = Math.max(1, Math.min(12, Math.round(area / 260)));
  const cols = Math.max(1, Math.round(Math.sqrt((n * k.w) / k.d))), rows = Math.ceil(n / cols);
  for (let a = 0; a < n; a++) {
    const u = k.u + (((a % cols) + 0.5) / cols - 0.5) * (k.w - 4) + (r() - 0.5) * 1.6;
    const v = k.v + ((Math.floor(a / cols) + 0.5) / rows - 0.5) * (k.d - 4) + (r() - 0.5) * 1.6;
    const big = r() < 0.3, p = localPoint(b, u, v);
    m.box(p.x, p.y, big ? 3.2 : 2, big ? 2.2 : 1.5, top, big ? 1.5 : 1, b.ux, b.uy, AC_UNIT, undefined, false);
  }
  if (area > 3000) { // rows of skylights on big-box stores
    for (let u = -k.w / 2 + 9; u < k.w / 2 - 6; u += 14) for (let v = -k.d / 2 + 8; v < k.d / 2 - 5; v += 16) {
      const p = localPoint(b, k.u + u, k.v + v);
      m.box(p.x, p.y, 2.4, 5.5, top, 0.09, b.ux, b.uy, SKYLIGHT, undefined, false);
    }
  }
}

const TANK_LID = '#5b3a28', TANK_STAND = '#3c3f44', IRON = '#33363b';

/** A rooftop water tank (Block.tank): six staves round, a conical lid, on a stand. */
function waterTank(m: MeshBuilder, b: Building, k: Block): void {
  const c = localPoint(b, k.u, k.v), r = k.w / 2, y0 = k.y0 ?? 0, y1 = y0 + k.h, legs = k.tank ?? 0;
  const ring: number[][] = [], top: number[][] = [];
  for (let i = 0; i < 6; i++) {
    const a = ((i + 0.5) * Math.PI) / 3, du = Math.cos(a) * r, dv = Math.sin(a) * r;
    const x = c.x + b.ux * du + b.vx * dv, y = c.y + b.uy * du + b.vy * dv;
    ring.push([x, y0, -y]); top.push([x, y1, -y]);
  }
  // (u, v is anticlockwise seen from above, as box has it: the staves face out)
  for (let i = 0; i < 6; i++) { const j = (i + 1) % 6; m.quad(ring[i], ring[j], top[j], top[i], k.color); }
  const apex = [c.x, y1 + r * 0.55, -c.y];
  for (let i = 0; i < 6; i++) m.tri(top[i], top[(i + 1) % 6], apex, TANK_LID);
  if (legs > 0.1) m.box(c.x, c.y, r * 1.1, r * 1.1, y0 - legs, legs, b.ux, b.uy, TANK_STAND, undefined, false); // the stand (on the roof)
}

/** An iron fire escape (Block.fireEscape) on a street face: a landing at every floor, its rail, and a ladder up to the next. */
function fireEscape(m: MeshBuilder, b: Building, k: Block): void {
  const y0 = k.y0 ?? 0, top = y0 + k.h, front = k.v - k.d / 2;
  const P = (u: number, v: number, y: number) => { const p = localPoint(b, u, v); return [p.x, y, -p.y]; };
  const n = [-b.vx, 0, b.vy];
  // (wound to face the street, as the windows are, so it isn't culled)
  const face = (p0: number[], p1: number[], p2: number[], p3: number[]) => {
    if ((p1[0] - p0[0]) * n[2] - (p1[2] - p0[2]) * n[0] > 0) m.quad(p0, p1, p2, p3, IRON, n); else m.quad(p1, p0, p3, p2, IRON, n);
  };
  for (let y = y0; y <= top + 0.01; y += 3.2) {
    const c = localPoint(b, k.u, k.v);
    m.box(c.x, c.y, k.w, k.d, y + 0.1, 0, b.ux, b.uy, IRON); // (the landing: its deck alone)
    // The rail along its outer edge (facing the street), and the ladder up to the landing above.
    face(P(k.u - k.w / 2, front, y + 0.12), P(k.u + k.w / 2, front, y + 0.12), P(k.u + k.w / 2, front, y + 1), P(k.u - k.w / 2, front, y + 1));
    if (y + 3.2 <= top + 0.01) face(P(k.u - k.w / 2 + 0.2, front + 0.3, y + 0.12), P(k.u - k.w / 2 + 0.7, front + 0.3, y + 0.12), P(k.u + k.w / 2 - 0.4, front + 0.3, y + 3.2), P(k.u + k.w / 2 - 0.9, front + 0.3, y + 3.2));
  }
}

const carModels: VTri[][] = [];

/** A parked car as scenery, in the same shapes as the moving traffic. */
function parkedCar(m: MeshBuilder, b: Building, k: Block): void {
  const c = localPoint(b, k.u, k.v), y0 = k.y0 ?? 0;
  const seed = Math.abs(Math.round(k.u * 13 + k.v * 7)) + b.id;
  const flip = seed & 1 ? 1 : -1; // nose in, or backed in
  const fx = b.vx * flip, fy = b.vy * flip;
  const style = seed % 5 < 3 ? 0 : seed % 5 === 3 ? 1 : 2;
  const model = (carModels[style] ??= parkedCarTris(style % CAR_STYLES));
  const paint = new THREE.Color(k.color), col: [number, number, number] = [paint.r, paint.g, paint.b];
  for (const t of model) {
    const [p, q, s] = t.p.map(([x, y, z]) => [c.x + x * fx + z * fy, y0 + y, -c.y - x * fy + z * fx]);
    m.tri(p, q, s, t.color ?? col);
  }
}

/** Window rows on every wall (or a shop-front band for retail): small static quads, merged and cached. */
function windows(m: MeshBuilder, b: Building, k: Building['blocks'][number]): void {
  if (k.h < 3 || b.kind === 'gas') return;
  const retail = b.kind === 'strip' || b.kind === 'shops' || b.kind === 'storefront' || b.kind === 'burger';
  const home = b.kind === 'house' || b.kind === 'rowhouse';
  // Local (u, v) -> three.js position at height y, pushed `off` metres out from the wall.
  const sides = wallsOf(k);
  // Which windows light up when, after dark (see glowing): stable per window, so a block of flats lights up a few at a time.
  let lights = b.id * 2654435761 + Math.round(k.u * 31 + k.v * 17 + (k.y0 ?? 0) * 7);
  const lit = (color: string, always = false) => glowing(color, always ? 0 : 1 + ((lights = Math.imul(lights ^ (lights >>> 15), 2246822519) >>> 0) % 15));
  for (const sd of sides) {
    const nx = b.ux * sd.nu + b.vx * sd.nv, ny = b.uy * sd.nu + b.vy * sd.nv;
    const normal = [nx, 0, -ny];
    const quad = (a0: number, a1: number, y0: number, y1: number, color: string | [number, number, number], off = 0.07) => {
      const at = (a: number, y: number) => { const p = localPoint(b, sd.u + sd.tu * a + sd.nu * off, sd.v + sd.tv * a + sd.nv * off); return [p.x, y, -p.y]; };
      const p0 = at(a0, y0), p1 = at(a1, y0), p2 = at(a1, y1), p3 = at(a0, y1);
      // Wind the quad to face outwards (so it isn't culled).
      const ex = p1[0] - p0[0], ez = p1[2] - p0[2];
      const out = ex * normal[2] - ez * normal[0] > 0; // counter-clockwise seen from outside
      if (out) m.quad(p0, p1, p2, p3, color, normal); else m.quad(p1, p0, p3, p2, color, normal);
    };
    if (b.kind === 'megamart') { // no windows: a glazed entrance, and a pale stripe round the big box
      if (k.d < 10) { if (sd.nv === -1) quad(-sd.len / 2 + 4, sd.len / 2 - 4, 0.4, 4.6, lit(LOBBY, true)); }
      else quad(-sd.len / 2 + 0.3, sd.len / 2 - 0.3, k.h - 2.8, k.h - 1.7, '#e9edf5');
      continue;
    }
    if (b.kind === 'warehouse' && k.h > 8) { // a blank shed: roller doors along the dock side
      if (sd.nv === -1) for (let a = -sd.len / 2 + 6; a < sd.len / 2 - 3; a += 5.6) quad(a - 1.7, a + 1.7, 1.1, 4.7, '#5b626b');
      continue;
    }
    if (retail) { quad(-sd.len / 2 + 1, sd.len / 2 - 1, 0.7, Math.min(2.8, k.h - 0.6), glowing(SHOPFRONT, 1 + (b.id % 4))); continue; }
    const base = k.y0 ?? 0, glass = k.glass ?? GLASS, style = k.windows ?? 'grid';
    // Glass walls are cut into a floor and about 10 m of facade per piece: one colour by day, lit office by office at night.
    const glassWall = (a0: number, a1: number, y0: number, y1: number, floor: number) => {
      const n = Math.max(1, Math.round((a1 - a0) / 10));
      for (let y = y0; y < y1 - 0.01; y += floor) for (let i = 0; i < n; i++) quad(a0 + ((a1 - a0) * i) / n, a0 + ((a1 - a0) * (i + 1)) / n, y, Math.min(y + floor, y1), lit(glass));
    };
    if (style === 'curtain') { // all glass, with a spandrel line every few floors
      for (let y = base + 0.6; y < base + k.h - 1; y += 3.6 * 4) glassWall(-sd.len / 2 + 0.6, sd.len / 2 - 0.6, y, Math.min(y + 3.6 * 4 - 0.5, base + k.h - 0.6), 3.6);
      continue;
    }
    const floors = Math.max(1, Math.floor((k.h - 0.8) / 3.2));
    if (style === 'bands') { // one ribbon window per floor: fewer triangles, very modernist
      for (let f = 0; f < floors; f++) {
        const y = base + 1.1 + f * 3.2;
        if (y + 1.4 > base + k.h - 0.3) break;
        glassWall(-sd.len / 2 + 0.8, sd.len / 2 - 0.8, y, y + 1.4, 1.4);
      }
      continue;
    }
    const across = Math.max(1, Math.floor(sd.len / 3));
    const step = sd.len / across;
    // Tall buildings standing on the ground have a glazed lobby instead of ground-floor windows.
    const lobby = !home && base === 0 && k.h > 12 && sd.len > 8;
    if (lobby) quad(-sd.len / 2 + 1.2, sd.len / 2 - 1.2, 0.5, 3.5, lit(LOBBY, true));
    for (let f = lobby ? 1 : 0; f < floors; f++) {
      const y0 = base + 1.1 + f * 3.2;
      if (y0 + 1.5 > base + k.h - 0.3) break;
      for (let i = 0; i < across; i++) {
        const mid = -sd.len / 2 + step * (i + 0.5);
        if (home) quad(mid - 0.88, mid + 0.88, y0 - 0.18, y0 + 1.68, FRAME, 0.04); // painted frames on houses
        // (shutters: one panel behind the window on the street face, open either side of it; the other walls go without)
        if (k.shutters && sd.nv === -1) quad(mid - 1.25, mid + 1.25, y0 - 0.05, y0 + 1.55, k.shutters, 0.05);
        quad(mid - 0.7, mid + 0.7, y0, y0 + 1.5, lit(glass));
      }
    }
    // Half-timbering: a post between each pair of windows and a beam at each floor (behind the windows' frames).
    if (k.timber) {
      for (let i = 0; i <= across; i++) { const a = -sd.len / 2 + step * i; quad(a - 0.09, a + 0.09, base + 0.4, base + k.h - 0.15, k.timber, 0.03); }
      for (let f = 1; f <= floors; f++) { const y = Math.min(base + f * 3.2, base + k.h - 0.3); quad(-sd.len / 2, sd.len / 2, y - 0.1, y + 0.1, k.timber, 0.03); }
    }
  }
}

/** Hip roof: four slopes up to a ridge along the longer side (or a pyramid on a square). */
function hip(m: MeshBuilder, b: Building, u: number, v: number, w: number, d: number, y0: number, rise: number, color: string): void {
  const P = (du: number, dv: number, y: number) => { const p = localPoint(b, u + du, v + dv); return [p.x, y, -p.y]; };
  const along = w >= d, half = Math.abs(w - d) / 2, top = y0 + rise;
  const rA = along ? P(-half, 0, top) : P(0, -half, top), rB = along ? P(half, 0, top) : P(0, half, top);
  const c = [P(-w / 2, -d / 2, y0), P(w / 2, -d / 2, y0), P(w / 2, d / 2, y0), P(-w / 2, d / 2, y0)];
  const base = new THREE.Color(color), dark = base.clone().multiplyScalar(0.82);
  // Each slope: its eave edge and the ridge point(s) above it; wind every face to point up.
  const up = (a: number[], bb: number[], cc: number[], col: THREE.Color) => {
    const ny = (bb[2] - a[2]) * (cc[0] - a[0]) - (bb[0] - a[0]) * (cc[2] - a[2]);
    if (ny >= 0) m.tri(a, bb, cc, col); else m.tri(a, cc, bb, col);
  };
  if (along) {
    up(c[0], c[1], rB, base); up(c[0], rB, rA, base); // front slope
    up(c[2], c[3], rA, dark); up(c[2], rA, rB, dark); // back slope
    up(c[3], c[0], rA, dark); up(c[1], c[2], rB, base); // ends
  } else {
    up(c[1], c[2], rB, base); up(c[1], rB, rA, base);
    up(c[3], c[0], rA, dark); up(c[3], rA, rB, dark);
    up(c[0], c[1], rA, base); up(c[2], c[3], rB, dark);
  }
}

/**
 * A mansard (Block.roof 'mansard'): steep slopes on all four sides up to a flat top, a storey's worth of roof. The same few triangles
 * near and far.
 */
function mansard(m: MeshBuilder, b: Building, u: number, v: number, w: number, d: number, y0: number, rise: number, color: string): void {
  const i = Math.min(1.4, w * 0.18, d * 0.18), y1 = y0 + rise;
  const P = (du: number, dv: number, y: number) => { const p = localPoint(b, u + du, v + dv); return [p.x, y, -p.y]; };
  const c = [P(-w / 2, -d / 2, y0), P(w / 2, -d / 2, y0), P(w / 2, d / 2, y0), P(-w / 2, d / 2, y0)];
  const t = [P(-w / 2 + i, -d / 2 + i, y1), P(w / 2 - i, -d / 2 + i, y1), P(w / 2 - i, d / 2 - i, y1), P(-w / 2 + i, d / 2 - i, y1)];
  for (let a = 0; a < 4; a++) { const z = (a + 1) % 4; m.quad(c[a], c[z], t[z], t[a], color); }
  m.quad(t[0], t[1], t[2], t[3], new THREE.Color(color).multiplyScalar(1.12), [0, 1, 0]);
}

/**
 * Courses of clay tiles across a pitched roof's long slopes (Block.tiles), up close: four darker lines up each, following the slope
 * (the hip's ends are left plain: from above they read the same).
 */
function tileCourses(m: MeshBuilder, b: Building, k: Block, y0: number, color: string): void {
  const hipped = k.roof === 'hip', along = k.ridge === 'v' ? false : k.w >= k.d || !hipped, rise = k.rise ?? (hipped ? 2.4 : 2.6);
  // (the roof's own overhang: a hip's is 0.7 m, a gable's 0.6; with the other, the courses cut into the slope and fight it)
  const pad = hipped ? 0.7 : 0.6, W = (along ? k.w : k.d) + pad, D = (along ? k.d : k.w) + pad, ridge = hipped ? Math.abs(W - D) / 2 : W / 2;
  const P = (a: number, c: number, y: number) => { const p = along ? localPoint(b, k.u + a, k.v + c) : localPoint(b, k.u + c, k.v + a); return [p.x, y, -p.y]; };
  const dark = new THREE.Color(color).multiplyScalar(0.72);
  const up = (p: number[][]) => { // (wound to face up)
    const ny = (p[1][2] - p[0][2]) * (p[2][0] - p[0][0]) - (p[1][0] - p[0][0]) * (p[2][2] - p[0][2]);
    if (ny >= 0) m.quad(p[0], p[1], p[2], p[3], dark); else m.quad(p[3], p[2], p[1], p[0], dark);
  };
  for (const s of [-1, 1]) for (const f of [0.2, 0.4, 0.6, 0.8]) {
    const g = f + 0.06, half = (q: number) => W / 2 - q * (W / 2 - ridge);
    const c0 = s * (D / 2) * (1 - f), c1 = s * (D / 2) * (1 - g), y = (q: number) => y0 + q * rise + 0.05;
    up([P(-half(f), c0, y(f)), P(half(f), c0, y(f)), P(half(g), c1, y(g)), P(-half(g), c1, y(g))]);
  }
}

/**
 * A gable end to the street (Block.ridge 'v'): the ridge runs back from the street, the gable ends in the wall's own colour; stepped
 * (Block.stepped), the end to the street rises in four steps above the roof, as the Low countries' houses do.
 */
function gableToStreet(m: MeshBuilder, b: Building, k: Block, y0: number, color: string): void {
  const w = k.w + 0.5, d = k.d + 0.3, rise = k.rise ?? 4, u = k.u, v = k.v;
  const P = (du: number, dv: number, y: number) => { const p = localPoint(b, u + du, v + dv); return [p.x, y, -p.y]; };
  const c = new THREE.Color(color), dark = c.clone().multiplyScalar(0.8);
  const facing = (pts: number[][], out: number[], col: THREE.Color | string) => { // (wound to face `out`, so it isn't culled)
    const e1 = [pts[1][0] - pts[0][0], pts[1][1] - pts[0][1], pts[1][2] - pts[0][2]], e2 = [pts[2][0] - pts[0][0], pts[2][1] - pts[0][1], pts[2][2] - pts[0][2]];
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const ok = n[0] * out[0] + n[1] * out[1] + n[2] * out[2] >= 0, p = ok ? pts : [...pts].reverse();
    if (p.length === 4) m.quad(p[0], p[1], p[2], p[3], col); else m.tri(p[0], p[1], p[2], col);
  };
  const toward = (du: number, dv: number) => { const q = localPoint(b, u + du, v + dv), o = localPoint(b, u, v); return [q.x - o.x, 0, -(q.y - o.y)]; };
  for (const s of [-1, 1]) facing([P(s * w / 2, -d / 2, y0), P(s * w / 2, d / 2, y0), P(0, d / 2, y0 + rise), P(0, -d / 2, y0 + rise)], [...toward(s, 0).slice(0, 1), 1, ...toward(s, 0).slice(2)], s < 0 ? c : dark);
  for (const s of [-1, 1]) {
    const end = s * (k.d / 2), out = toward(0, s);
    if (s < 0 && k.stepped) { // (four steps, each a little proud of the wall and a little above the roof's slope)
      for (let i = 0; i < 4; i++) { const p = localPoint(b, u, v + end - 0.15); m.box(p.x, p.y, k.w * (1 - i / 4.5), 0.5, y0 - 0.05 + (i * rise) / 4, rise / 4 + 0.35, b.ux, b.uy, k.color, undefined, false); }
      continue;
    }
    facing([P(-k.w / 2, end, y0), P(k.w / 2, end, y0), P(0, end, y0 + rise)], out, k.color);
  }
}

function gable(m: MeshBuilder, b: Building, u: number, v: number, w: number, d: number, y0: number, rise: number, color: string): void {
  const P = (su: number, sv: number, y: number) => { const p = localPoint(b, u + su * w / 2, v + sv * d / 2); return [p.x, y, -p.y]; };
  const ridgeA = (() => { const p = localPoint(b, u - w / 2, v); return [p.x, y0 + rise, -p.y]; })();
  const ridgeB = (() => { const p = localPoint(b, u + w / 2, v); return [p.x, y0 + rise, -p.y]; })();
  const c = new THREE.Color(color), dark = c.clone().multiplyScalar(0.8);
  m.quad(P(-1, -1, y0), P(1, -1, y0), ridgeB, ridgeA, c);
  m.quad(P(1, 1, y0), P(-1, 1, y0), ridgeA, ridgeB, dark);
  m.tri(P(-1, 1, y0), P(-1, -1, y0), ridgeA, '#d9d2c4');
  m.tri(P(1, -1, y0), P(1, 1, y0), ridgeB, '#d9d2c4');
}

const signCache = new Map<string, THREE.Texture>();

function signTexture(text: string, bg: string, fg: string): THREE.Texture {
  const key = text + bg + fg;
  let t = signCache.get(key);
  if (t) return t;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = bg;
  g.fillRect(0, 0, 512, 128);
  g.fillStyle = fg;
  g.font = 'bold 76px "Arial Black", Impact, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 256, 68, 490);
  t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  signCache.set(key, t);
  return t;
}

const signMaterials = new Map<string, THREE.MeshBasicMaterial>();
const poleMaterial = toonMaterial({ color: '#c8c8c0' });

/** One building's sign faces (positions and normals, each face a quad as PlaneGeometry lays it out) by brand, and its pylon poles. */
interface SignShape { key: string; blocks: Block[]; n: number; ox: number; oy: number; faces: Map<string, { pos: number[]; nrm: number[] }>; poles: THREE.BufferGeometry[] }
/**
 * Each building's signs as worked out, kept with the very building object (a building that comes again, as online and on the plane
 * every building does as the window moves on, is worked out again). The signs are put together again whenever what is drawn of
 * the buildings changes (see buildSigns' `drawn`), a few times a second while a phone builds chunks round a moving view: worked
 * out afresh each time, 3,000 signs took 70 ms; from here, a few.
 */
const signShapes = new WeakMap<Building, SignShape>();
const signShapeKey = (s: NonNullable<Building['sign']>) => s.text + s.bg + s.fg;

function shapeOfSigns(b: Building, s: NonNullable<Building['sign']>): SignShape | null {
  const key = signShapeKey(s);
  const was = signShapes.get(b);
  if (was && was.key === key && was.blocks === b.blocks && was.n === b.blocks.length && was.ox === b.ox && was.oy === b.oy) return was;
  const shape: SignShape = { key, blocks: b.blocks, n: b.blocks.length, ox: b.ox, oy: b.oy, faces: new Map(), poles: [] };
  signShapes.set(b, shape);
  if (!b.blocks.length) return shape; // (nothing to hang it on: a wedge lot that cut the whole building away, as placed before that was refused)
  const o = new THREE.Object3D();
  const list = shape.faces.get(key) ?? shape.faces.set(key, { pos: [], nrm: [] }).get(key)!;
  /** A sign's two faces back to back, so the name reads the right way round from behind as well. */
  const sign = (w: number, h: number, x: number, y: number, z: number, tx: number, tz: number) => {
    o.position.set(x, y, z);
    o.rotation.set(0, 0, 0);
    o.lookAt(tx, y, tz);
    for (let side = 0; side < 2; side++) {
      if (side) o.rotateY(Math.PI);
      o.updateMatrix();
      const g = new THREE.PlaneGeometry(w, h).applyMatrix4(o.matrix);
      list.pos.push(...(g.getAttribute('position').array as Float32Array));
      list.nrm.push(...(g.getAttribute('normal').array as Float32Array));
      g.dispose();
    }
  };
  const solid = b.blocks.filter((k) => k.h >= 2 && !k.plain);
  const main = (solid.length ? solid : b.blocks).reduce((a, k) => (k.w * k.d > a.w * a.d ? k : a));
  // A row of shops under one name: the name on its board across the fronts (see storefrontLayout), not over one of the shops.
  const board = b.kind === 'storefront' ? b.blocks.find((k) => k.plain && k.d === 0.6 && k.h === 2.2 && k.y0 === 4.6) : undefined;
  if (board) {
    const w = Math.min(board.w - 1, (board.h - 0.4) * 4, s.text.length * 4.2), q = localPoint(b, board.u, board.v - board.d / 2 - 0.04);
    sign(w, w / 4, q.x, board.y0! + board.h / 2, -q.y, q.x - b.vx * 10, -(q.y - b.vy * 10));
    return shape;
  }
  const w = Math.min(main.w * 0.7, s.text.length * 4.2, b.kind === 'warehouse' || b.kind === 'factory' ? 34 : Infinity); // sheds are long; their signs needn't be
  const h = w / 4;
  const p = localPoint(b, main.u, main.v - main.d / 2 - 0.3);
  sign(w, h, p.x, main.h + h / 2 + 0.5, -p.y, p.x - b.vx * 10, -(p.y - b.vy * 10));
  // A tall pylon sign by the road for big boxes
  if (b.kind === 'megamart' || b.kind === 'burger' || b.kind === 'gas') {
    const q = localPoint(b, -b.w / 2 + 6, 3);
    shape.poles.push(new THREE.BoxGeometry(0.6, 12, 0.6).translate(q.x, 6, -q.y));
    sign(9, 2.4, q.x, 12.5, -q.y, q.x - b.vx * 10 + b.ux * 4, -(q.y - b.vy * 10 + b.uy * 4));
  }
  return shape;
}

/** The chunk a building's lot is drawn in (see buildingParts): its sign is drawn only while that chunk is. */
export const lotChunk = (b: Building): number => chunkOf(b.ox + b.vx * b.d / 2, b.oy + b.vy * b.d / 2);

/**
 * Brand signs on rooftops, and pylons by the road for big boxes: one mesh for every sign of a brand, one for
 * all the poles (a mesh a sign came to thousands in Manhattan, and three.js visits each one every frame).
 * The materials are shared and kept: when the signs are rebuilt, only the old geometry needs freeing.
 *
 * `drawn`: is the building itself drawn just now? A sign is drawn only over a building that is (see drawSigns in main.ts).
 */
export function buildSigns(buildings: Iterable<Building>, drawn?: (b: Building) => boolean): THREE.Group {
  const group = new THREE.Group();
  const faces = new Map<string, { pos: number[]; nrm: number[] }[]>(), poles: THREE.BufferGeometry[] = [];
  const brands = new Map<string, NonNullable<Building['sign']>>();
  // (each building on its own: one that throws is logged and left without its sign, and the rest still get theirs: see renderGuard.ts)
  for (const b of buildings) {
    if (!b.sign || (drawn && !drawn(b))) continue;
    const shape = guarded(`sign ${b.id}`, `the sign of ${nameOf(b)}`, () => shapeOfSigns(b, b.sign!), null);
    if (!shape) continue;
    for (const [key, f] of shape.faces) { (faces.get(key) ?? faces.set(key, []).get(key)!).push(f); brands.set(key, b.sign); }
    poles.push(...shape.poles);
  }
  for (const [key, list] of faces) {
    let n = 0;
    for (const f of list) n += f.pos.length;
    if (!n) continue;
    const pos = new Float32Array(n), nrm = new Float32Array(n), quads = n / 12, uv = new Float32Array(quads * 8), index = new Uint32Array(quads * 6);
    let at = 0;
    for (const f of list) { pos.set(f.pos, at); nrm.set(f.nrm, at); at += f.pos.length; }
    for (let q = 0; q < quads; q++) {
      uv.set([0, 1, 1, 1, 0, 0, 1, 0], q * 8); // (PlaneGeometry's corners: top left, top right, bottom left, bottom right)
      const v = q * 4;
      index.set([v, v + 2, v + 1, v + 2, v + 3, v + 1], q * 6);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    const s = brands.get(key)!;
    // (guarded as the shapes are: a texture that can't be made costs that brand its signs, not the frame loop)
    const material = signMaterials.get(key) ?? guarded(`sign texture ${key}`, `the sign ${s.text}`, () => new THREE.MeshBasicMaterial({ map: signTexture(s.text, s.bg, s.fg) }), null);
    if (!material) { geo.dispose(); continue; }
    signMaterials.set(key, material);
    add(geo, material);
  }
  if (poles.length) add(mergeGeometries(poles), poleMaterial); // (the cached poles are kept for next time, and were never drawn themselves)
  function add(geo: THREE.BufferGeometry, material: THREE.Material): void {
    const mesh = new THREE.Mesh(geo, material);
    mesh.matrixAutoUpdate = mesh.matrixWorldAutoUpdate = false;
    group.add(mesh);
  }
  return group;
}
