import * as THREE from 'three';
import type { BuildingKind } from '../world/buildings';
import { FULL_SHARE, reachOf as reachOfKind } from '../world/living';
import { cellState, coverage, type Coverage, homesOf, REACH_KINDS, serviceKinds, serviceName, servicePoints, sourcesOf, type Source } from '../world/serviceCoverage';
import type { World } from '../world/world';
import type { Legend } from './insight';
import { metres } from './insight';

/**
 * The Service reach view: for one service (the one in hand while placing a school, a hospital, a park..., or one
 * picked in its key), every building of it marked with a pin that stays the same size however far out the camera
 * is, a faint ring at the edge of each one's reach, and the ground shaded green where a home would get it (deeper
 * nearer, where it gets all of it) and red where homes get none of it: the deserts. Empty land out of reach is
 * left alone. The rules are the simulation's (world/serviceCoverage.ts). Worked out once per change of buildings
 * (main.ts drawReach), never per frame.
 */

const FULL = new THREE.Color('#2e9d4f'), PART = new THREE.Color('#8fd16a'), DESERT = new THREE.Color('#e0412f');
export const PIN_COLOR = '#1a73e8';
/** More of the service than this and the rings are left out (a city of parks would be a tangle of circles). */
const MAX_RINGS = 400;

/** A round map pin, drawn once. */
let pinTexture: THREE.Texture | null = null;
function pin(): THREE.Texture {
  if (pinTexture) return pinTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.beginPath(); g.arc(32, 32, 30, 0, Math.PI * 2); g.fill();
  g.fillStyle = PIN_COLOR;
  g.beginPath(); g.arc(32, 32, 23, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#ffffff';
  g.beginPath(); g.arc(32, 32, 8, 0, Math.PI * 2); g.fill();
  pinTexture = new THREE.CanvasTexture(c);
  pinTexture.colorSpace = THREE.SRGBColorSpace;
  return pinTexture;
}

/** The reach of `kind`'s service over the map: what the view draws and its key counts. */
export function serviceReach(world: World, kind: BuildingKind): { sources: Source[]; cover: Coverage } {
  const sources = sourcesOf(world.buildings.values(), kind);
  return { sources, cover: coverage(sources, homesOf(world.buildings.values())) };
}

/**
 * What the view depends on, in one string: the homes (and their households) and the service's buildings (and their
 * sizes). The world changes all the time (roads, zoning); the view is worked out again only when this does.
 */
export function reachStamp(world: World, kind: BuildingKind): string {
  const kinds = serviceKinds(kind);
  let homes = 0, hh = 0, here = 0, ids = 0;
  for (const b of world.buildings.values()) {
    if (b.households > 0) { homes = (homes + b.id) % 1e9; hh += b.households; }
    else if (kinds.includes(b.kind)) { here++; ids = (ids + b.id * 31 + Math.round((b.scale ?? 1) * 100)) % 1e9; }
  }
  return `${kind}:${homes}:${hh}:${here}:${ids}`;
}

/** The view's meshes: the shaded squares, the rings, the pins (`pixelRatio`: the screen's, so pins are the same size on any). */
export function buildReachOverlay(r: ReturnType<typeof serviceReach>, pixelRatio = 1): THREE.Group {
  const group = new THREE.Group(), { sources, cover } = r, size = cover.cell;
  // The squares.
  const pos: number[] = [], rgba: number[] = [], col = new THREE.Color();
  for (const c of cover.cells.values()) {
    const s = cellState(c);
    if (!s) continue;
    let a: number;
    if (s === 'full') { col.copy(FULL); a = 0.42; }
    else if (s === 'part') { col.copy(PART).lerp(FULL, c.cover); a = 0.16 + 0.24 * c.cover; }
    else { col.copy(DESERT); a = 0.55; }
    const x0 = c.i * size, y0 = c.j * size, x1 = x0 + size, y1 = y0 + size, h = 0.7;
    pos.push(x0, h, -y0, x1, h, -y0, x1, h, -y1, x0, h, -y0, x1, h, -y1, x0, h, -y1);
    for (let n = 0; n < 6; n++) rgba.push(col.r, col.g, col.b, a);
  }
  if (pos.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(rgba, 4));
    const sheet = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    sheet.renderOrder = 2;
    sheet.frustumCulled = false;
    group.add(sheet);
  }
  // A ring at the edge of each one's reach, and a fainter one where it stops giving all of it.
  if (sources.length && sources.length <= MAX_RINGS) {
    const line: number[] = [], N = 72;
    for (const s of sources) for (const [rr] of [[s.r], [s.r * FULL_SHARE]]) for (let k = 0; k < N; k++) {
      const a0 = (k / N) * Math.PI * 2, a1 = ((k + 1) / N) * Math.PI * 2;
      line.push(s.x + Math.cos(a0) * rr, 1, -(s.y + Math.sin(a0) * rr), s.x + Math.cos(a1) * rr, 1, -(s.y + Math.sin(a1) * rr));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(line, 3));
    const rings = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: FULL, transparent: true, opacity: 0.55, depthWrite: false }));
    rings.renderOrder = 3;
    rings.frustumCulled = false;
    group.add(rings);
  }
  // A pin over each one, on top of everything, the same size on screen at any zoom.
  if (sources.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(sources.flatMap((s) => [s.x, 30, -s.y]), 3));
    const pins = new THREE.Points(g, new THREE.PointsMaterial({ map: pin(), size: 22 * pixelRatio, sizeAttenuation: false, transparent: true, alphaTest: 0.3, depthTest: false, depthWrite: false }));
    pins.renderOrder = 20;
    pins.frustumCulled = false;
    group.add(pins);
  }
  return group;
}

const homes = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'household' : 'households'}`;

/** The key: households reached in full, in part, and not at all, the reach rule, and the other services to switch to. */
export function reachLegend(r: ReturnType<typeof serviceReach>, kind: BuildingKind, online: boolean): Legend {
  const h = r.cover.households, n = r.sources.length, name = serviceName(kind), pts = servicePoints(kind);
  const part = pts.part === 'amenities' ? 'shops and schools' : pts.part, shops = serviceKinds(kind).length > 1;
  const reach = Math.round((reachOfKind(kind) ?? 0) / 10) * 10;
  return {
    title: `${name}: who they reach`,
    rows: [
      { color: PIN_COLOR, label: `${name} ${online ? 'near here' : 'on the map'}`, figure: n.toLocaleString() },
      { color: `#${FULL.getHexString()}`, label: 'Fully covered', figure: homes(h.full) },
      { color: `#${PART.getHexString()}`, label: 'Partly covered', figure: homes(h.part) },
      { color: `#${DESERT.getHexString()}`, label: 'None in reach (desert)', figure: homes(h.none) },
    ],
    note: `${shops ? 'A shop reaches' : `One reaches`} ${metres(reach)}${pts.part !== 'amenities' && kind !== 'cemetery' ? ' (a bigger one further)' : ''}: homes within half of that get all ${pts.points} of its points (${part}), fewer from there out, none past the ring. A home counts only the nearest one.`
      + (n ? '' : ` There are no ${name.toLowerCase()} ${online ? 'near here' : 'yet'}, so every home is in a desert.`)
      + (online ? ' Counted over the part of the world loaded round the view.' : ''),
    picks: REACH_KINDS.map((k) => ({ id: k, label: serviceName(k), on: k === kind || (shops && k === 'shops') })),
  };
}
