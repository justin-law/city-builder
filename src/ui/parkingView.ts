import * as THREE from 'three';
import { isHome, isParking, lotCorners, PARKING_REACH, type Building } from '../world/buildings';
import type { World } from '../world/world';
import type { Legend } from './insight';

/**
 * The Parking view: every lot with visitor parking, green where drivers find a space and amber to red where
 * they have lately been arriving to a full car park (and circling, or giving up and going home). Car parks
 * themselves are blue. The figures come from the simulation (TrafficSim.parkingMisses), so only where it
 * runs in this browser: online the server drives the cars.
 */

/** Cars an hour finding no space: under SOME a place counts as fine, from OFTEN it is drawn at its reddest. */
export const PARK_MISS = { some: 1, often: 12 } as const;
const GOOD = new THREE.Color('#4cae4f'), SOME = new THREE.Color('#f0a830'), BAD = new THREE.Color('#d64541'), LOT = new THREE.Color('#2f7fd8');

/** The places the view colours: anywhere visitors drive to (homes' driveways are always free). */
const counts = (b: Building) => !isHome(b.kind) && (b.spaces.length > 0 || b.jobs > 0);

function colour(miss: number, out: THREE.Color): THREE.Color {
  if (miss < PARK_MISS.some) return out.copy(GOOD);
  const t = Math.min(1, Math.log(miss / PARK_MISS.some) / Math.log(PARK_MISS.often / PARK_MISS.some));
  return out.copy(SOME).lerp(BAD, t);
}

/** A tint over each lot, drawn over the buildings on it. `miss` is cars an hour finding no space, by building id. */
export function buildParkingOverlay(world: World, miss: Map<number, number>): THREE.Mesh {
  const pos: number[] = [], rgba: number[] = [], col = new THREE.Color();
  for (const b of world.buildings.values()) {
    let a: number;
    if (isParking(b.kind)) { col.copy(LOT); a = 0.55; }
    else if (counts(b)) { const m = miss.get(b.id) ?? 0; colour(m, col); a = m < PARK_MISS.some ? 0.3 : 0.6; }
    else continue;
    const [p0, p1, p2, p3] = lotCorners(b), h = 0.9;
    for (const p of [p0, p1, p2, p0, p2, p3]) { pos.push(p.x, h, -p.y); rgba.push(col.r, col.g, col.b, a); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(rgba, 4));
  // Over the buildings too: a tower covers most of its lot, and it is the tower that is short of spaces.
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide }));
  mesh.renderOrder = 4;
  mesh.frustumCulled = false;
  return mesh;
}

/** The key: how many places are fine, short now and then, or often full, and how many car parks there are. */
export function parkingLegend(world: World, miss: Map<number, number>, online: boolean): Legend {
  let ok = 0, some = 0, often = 0, lots = 0, turned = 0;
  for (const b of world.buildings.values()) {
    if (isParking(b.kind)) { lots++; continue; }
    if (!counts(b)) continue;
    const m = miss.get(b.id) ?? 0;
    turned += m;
    if (m < PARK_MISS.some) ok++; else if (m < PARK_MISS.often) some++; else often++;
  }
  const places = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'place' : 'places'}`;
  return {
    title: 'Drivers who found no space',
    rows: [
      { color: `#${GOOD.getHexString()}`, label: 'Room to park', figure: places(ok) },
      { color: `#${SOME.getHexString()}`, label: 'Full now and then', figure: places(some) },
      { color: `#${BAD.getHexString()}`, label: `Often full (${PARK_MISS.often}+ cars an hour)`, figure: places(often) },
      { color: `#${LOT.getHexString()}`, label: 'Car parks', figure: lots.toLocaleString() },
    ],
    note: online
      ? 'Only in a city of your own: online the server drives the cars, and does not send this.'
      : `About ${Math.round(turned).toLocaleString()} cars an hour are arriving to a full car park, lately. They circle the block, and after three tries go home. A car park within ${PARKING_REACH} m takes a building's overflow.`,
  };
}
