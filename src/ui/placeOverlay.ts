import * as THREE from 'three';
import { buildOwnerGeometry } from '../render/roadMesh';
import type { V2 } from '../net/geometry';
import { lotCorners, centreOf } from '../world/buildings';
import type { MapTown, PlaneRing } from '../world/placeBook';
import type { PlanePoint } from '../world/plane';
import type { MetroRegion } from '../world/metroLock';
import type { World } from '../world/world';
import { ME_COLOUR, NOBODY_COLOUR } from '../online/builders';
import type { Legend } from './insight';
import { townColor } from './towns';

/**
 * A town picked out on the map while its card is open (sharedShell.ts), in the same way as the Player builds view picks out a player
 * (buildersView.ts): the city washed out, what is in the town's outline in blue, and everything else grey. main.ts draws it; nothing
 * here costs anything unless a card is open.
 */
export const placeHighlight = {
  /** The outline on the plane, or null: no card open. */
  rings: null as PlaneRing[] | null,
  /** A point on the plane in the browser's window (set by the shell). */
  toWindow: null as ((p: PlanePoint) => V2) | null,
  /** Which window that is: what is drawn has to follow it. */
  windowKey: '' as string | (() => string),
  /** Goes up when the outline changes. */
  version: 0,
  show(rings: PlaneRing[] | null): void { this.rings = rings; this.version++; },
};

/** The furthest out a place's card takes the camera to show its outline, and the closest (half height on screen, metres): closer than that, names go from the map. */
export const OUTLINE_ZOOM_MAX = 14000, OUTLINE_ZOOM_MIN = 500;
/** Far enough from a town for its outline to fill so little of the screen, it comes in. */
const TOO_FAR = 3;
/** The zoom to show an outline at, from this zoom, when `fit` is what would just fit it: out if it has to be, in if the town would be a speck, and otherwise left alone. */
export function outlineZoom(now: number, fit: number): number {
  const close = Math.max(fit, OUTLINE_ZOOM_MIN);
  return now > close * TOO_FAR ? Math.min(close, OUTLINE_ZOOM_MAX) : Math.max(now, Math.min(fit, OUTLINE_ZOOM_MAX));
}

/** The Places map view: every town round here, each in its own colour (main.ts draws it, only while the view is on). */
export const placesLayer = {
  /** The view is on. */
  on: false,
  towns: [] as MapTown[],
  /** Goes up when the towns change. */
  version: 0,
  /** The view has been turned on or off, and the window has moved on while on (set by the shell). */
  onToggle: null as ((on: boolean) => void) | null,
  onMoved: null as (() => void) | null,
  show(towns: MapTown[]): void { this.towns = towns; this.version++; },
};

/** A town's colour: its place in the list, so that neighbours differ (ten colours, and then round again). */
export const placeColour = (k: number): string => townColor(k + 1);

/** The key: the biggest towns round here. Names are players' words: escaped, as the key is written as a page's HTML. */
export function placesLegend(towns: MapTown[]): Legend {
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const rows = towns.map((t, k) => ({ t, k })).sort((a, b) => b.t.people - a.t.people);
  return {
    title: 'Places',
    rows: rows.slice(0, KEY_ROWS).map(({ t, k }) => ({ color: placeColour(k), label: esc(t.name), figure: `${t.people.toLocaleString()} ${t.people === 1 ? 'person' : 'people'}` })),
    note: towns.length ? (towns.length > KEY_ROWS ? `And ${towns.length - KEY_ROWS} more. ` : '') + 'Tap a name on the map for its figures.' : 'No named towns round here yet: a place needs a name and 125 people close together.',
  };
}
const KEY_ROWS = 8;

/** Every town's land as one wash (and buildPlacesEdges, one outline): two draw calls however many towns there are. */
export function buildPlacesLayer(towns: MapTown[], toWindow: (p: PlanePoint) => V2): THREE.Mesh {
  const pos: number[] = [], rgb: number[] = [], H = 0.8, col = new THREE.Color();
  towns.forEach((t, k) => {
    col.set(placeColour(k));
    const flat = ringsInWindow(t.rings, toWindow).map((r) => r.pts), outers = flat.filter((r) => signedArea(r) > 0), holes = flat.filter((r) => signedArea(r) <= 0);
    for (const r of outers) for (const p of triangles(r, holes.filter((h) => inRing(h[0], h[1], r)))) { pos.push(p.x, H, -p.y); rgb.push(col.r, col.g, col.b); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
  const wash = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.42, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
  wash.renderOrder = 2;
  wash.frustumCulled = false;
  return wash;
}

export function buildPlacesEdges(towns: MapTown[], toWindow: (p: PlanePoint) => V2, width: number): THREE.Mesh {
  const pos: number[] = [], rgb: number[] = [], col = new THREE.Color();
  towns.forEach((t, k) => {
    col.set(placeColour(k));
    const from = pos.length;
    edgeQuads(t.rings, toWindow, width, pos);
    for (let n = from; n < pos.length; n += 3) rgb.push(col.r, col.g, col.b);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
  const edge = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
  edge.renderOrder = 5;
  edge.frustumCulled = false;
  return edge;
}

/** A ring and its holes, as triangles. */
function triangles(r: number[], holes: number[][]): THREE.Vector2[] {
  const v2 = (s: number[]) => { const out: THREE.Vector2[] = []; for (let k = 0; k < s.length; k += 2) out.push(new THREE.Vector2(s[k], s[k + 1])); return out; };
  const shape = v2(r), hs = holes.map(v2), all = [...shape, ...hs.flat()];
  return THREE.ShapeUtils.triangulateShape(shape, hs).flatMap(([a, b, c]) => [all[a], all[b], all[c]]);
}

/** The outline in the window's metres, each ring x0, y0, x1, y1 ... */
const ringsInWindow = (rings: PlaneRing[], toWindow: (p: PlanePoint) => V2): { pts: number[]; seam: Set<number> }[] =>
  rings.map((r) => {
    const pts: number[] = [];
    for (let k = 0; k + 1 < r.pts.length; k += 2) { const p = toWindow({ x: r.pts[k], y: r.pts[k + 1] }); pts.push(p.x, p.y); }
    return { pts, seam: new Set(r.seam ?? []) };
  });

const signedArea = (r: number[]) => { let a = 0; for (let k = 0; k < r.length; k += 2) { const e = (k + 2) % r.length; a += r[k] * r[e + 1] - r[e] * r[k + 1]; } return a / 2; };

function inRing(x: number, y: number, r: number[]): boolean {
  let on = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) on = !on;
  }
  return on;
}

/** Is a point in the outline? `every`: all the rings, holes among them. A box first, so what is nowhere near costs next to nothing. */
function insideTest(rings: number[][]): (x: number, y: number) => boolean {
  const boxes = rings.map((r) => { let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (let k = 0; k < r.length; k += 2) { x0 = Math.min(x0, r[k]); x1 = Math.max(x1, r[k]); y0 = Math.min(y0, r[k + 1]); y1 = Math.max(y1, r[k + 1]); } return { x0, x1, y0, y1 }; });
  return (x, y) => {
    let on = false;
    for (let k = 0; k < rings.length; k++) { const b = boxes[k]; if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && inRing(x, y, rings[k])) on = !on; }
    return on;
  };
}

/** The town's roads and lots in blue and the rest grey, as the Player builds view draws them, and a wash over its land. */
export function buildPlaceOverlay(world: World, rings: PlaneRing[], toWindow: (p: PlanePoint) => V2): THREE.Group {
  const win = ringsInWindow(rings, toWindow), flat = win.map((r) => r.pts), inside = insideTest(flat);
  const group = new THREE.Group();

  // The wash: each outer ring with the holes inside it.
  const outers = flat.filter((r) => signedArea(r) > 0), holes = flat.filter((r) => signedArea(r) <= 0), pos: number[] = [], H = 0.8;
  for (const r of outers) for (const p of triangles(r, holes.filter((h) => inRing(h[0], h[1], r)))) pos.push(p.x, H, -p.y);
  const washG = new THREE.BufferGeometry();
  washG.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const wash = new THREE.Mesh(washG, new THREE.MeshBasicMaterial({ color: ME_COLOUR, transparent: true, opacity: 0.18, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
  wash.renderOrder = 2;
  wash.frustumCulled = false;

  // Roads, by their middles.
  const blue = new Set<number>();
  for (const s of world.net.segs.values()) {
    const c = world.net.cubic(s), x = (c.p0.x + c.p3.x) / 2, y = (c.p0.y + c.p3.y) / 2;
    if (inside(x, y)) blue.add(s.id);
  }
  const roads = new THREE.Mesh(buildOwnerGeometry(world.net.snapshot(), (s) => (blue.has(s.id) ? ME_COLOUR : NOBODY_COLOUR), () => null),
    new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.78, depthWrite: false }));
  roads.renderOrder = 3;
  roads.frustumCulled = false;

  // Lots, over the buildings.
  const lotPos: number[] = [], rgba: number[] = [], on = new THREE.Color(ME_COLOUR), off = new THREE.Color(NOBODY_COLOUR);
  for (const b of world.buildings.values()) {
    const m = centreOf(b), lit = inside(m.x, m.y), c = lit ? on : off, a = lit ? 0.62 : 0.22, [p0, p1, p2, p3] = lotCorners(b), h = 0.9;
    for (const p of [p0, p1, p2, p0, p2, p3]) { lotPos.push(p.x, h, -p.y); rgba.push(c.r, c.g, c.b, a); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(lotPos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(rgba, 4));
  const lots = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide }));
  lots.renderOrder = 4;
  lots.frustumCulled = false;
  group.add(wash, roads, lots);
  return group;
}

/** The outline itself, `width` metres wide (it stays the same on screen: main.ts draws it again as the camera zooms). Not along a border the town carries on across. */
export function buildPlaceEdge(rings: PlaneRing[], toWindow: (p: PlanePoint) => V2, width: number): THREE.Mesh {
  const pos: number[] = [];
  edgeQuads(rings, toWindow, width, pos);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const edge = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: ME_COLOUR, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
  edge.renderOrder = 5;
  edge.frustumCulled = false;
  return edge;
}

/** An outline as quads, into pos. */
function edgeQuads(rings: PlaneRing[], toWindow: (p: PlanePoint) => V2, width: number, pos: number[]): void {
  const H = 1.1, w = width / 2;
  for (const { pts, seam } of ringsInWindow(rings, toWindow)) {
    const m = pts.length / 2;
    for (let k = 0; k < m; k++) {
      if (seam.has(k)) continue;
      const e = (k + 1) % m, x0 = pts[2 * k], y0 = pts[2 * k + 1], x1 = pts[2 * e], y1 = pts[2 * e + 1], len = Math.hypot(x1 - x0, y1 - y0) || 1;
      const nx = (-(y1 - y0) / len) * w, ny = ((x1 - x0) / len) * w, ex = ((x1 - x0) / len) * w, ey = ((y1 - y0) / len) * w;
      // (a little past each end, so the corners meet)
      const a = [x0 - ex + nx, y0 - ey + ny], b = [x0 - ex - nx, y0 - ey - ny], c = [x1 + ex - nx, y1 + ey - ny], d = [x1 + ex + nx, y1 + ey + ny];
      for (const p of [a, b, c, a, c, d]) pos.push(p[0], H, -p[1]);
    }
  }
}

/**
 * Where this player can't build (someone else's metro: world/metroLock.ts), shaded red while a build tool is in hand, so a
 * newcomer sees it before drawing rather than after. The shell sets it; main.ts draws it.
 */
export const lockedLayer = {
  regions: null as MetroRegion[] | null,
  version: 0,
  show(regions: MetroRegion[] | null): void {
    const was = this.regions;
    if (!was && !regions) return;
    if (was && regions && was.length === regions.length && was.every((r, k) => r === regions[k])) return;
    this.regions = regions;
    this.version++;
  },
};

/** The locked metros as a red wash: each row's runs of squares as quads, on the ground. */
export function buildLockedWash(regions: readonly MetroRegion[], toWindow: (p: PlanePoint) => V2): THREE.Mesh {
  const pos: number[] = [], H = 0.85;
  for (const r of regions) {
    for (let j = 0; j < r.rows.length; j++) {
      const runs = r.rows[j], y0 = r.y0 + j * r.step, y1 = y0 + r.step;
      for (let k = 0; k + 1 < runs.length; k += 2) {
        const x0 = r.x0 + runs[k] * r.step, x1 = r.x0 + runs[k + 1] * r.step;
        const a = toWindow({ x: x0, y: y0 }), b = toWindow({ x: x1, y: y0 }), c = toWindow({ x: x1, y: y1 }), d = toWindow({ x: x0, y: y1 });
        for (const p of [a, b, c, a, c, d]) pos.push(p.x, H, -p.y);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xd93025, transparent: true, opacity: 0.2, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
  m.renderOrder = 2;
  m.frustumCulled = false;
  return m;
}
