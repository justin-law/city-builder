import * as THREE from 'three';
import { localPoint, portBerth, portRoute, type Building } from '../world/buildings';
import { sizeOf } from '../world/sizes';
import { waterDepth } from '../world/water';
import type { BusRoute } from '../world/world';
import { MeshBuilder } from './meshBuilder';
import { toonMaterial } from './toon';

/**
 * Freight beyond the trucks, all cosmetic: container ships sailing in from the sea lane to every port and out
 * again, airliners landing at every airport and taking off, and trains running round every railway. Where each
 * one is comes from the time alone, so a frame costs one matrix per vessel (there are a few dozen at most).
 * What they carry is the simulation's business (sim/supply.ts): ships, planes and trains call there on their
 * own timetable, and this is the picture of it.
 */
const SHIP = { speed: 11, dwell: 45, away: 70 }, PLANE = { speed: 65, approach: 6000, high: 450, away: 50 }, TRAIN = { speed: 18 };
/** A railway's track stands this high over water (a causeway), and on the ground just above the road. */
export const railHeight = (x: number, y: number) => (waterDepth(x, y) > -2 ? 6 : 0.12);

/** A polyline with heights, and the distance along it to each point. */
interface Path { pts: { x: number; y: number; h: number }[]; cum: number[]; total: number }
function path(pts: { x: number; y: number; h: number }[]): Path {
  const cum = [0];
  for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y, pts[k].h - pts[k - 1].h));
  return { pts, cum, total: cum[cum.length - 1] };
}
/** Where along a path distance s is, and which way it faces there. */
function along(p: Path, s: number, out: { x: number; y: number; h: number; a: number }): void {
  s = Math.max(0, Math.min(p.total, s));
  let k = 1;
  while (k < p.cum.length - 1 && p.cum[k] < s) k++;
  const a = p.pts[k - 1], b = p.pts[k], f = (s - p.cum[k - 1]) / Math.max(1e-6, p.cum[k] - p.cum[k - 1]);
  out.x = a.x + (b.x - a.x) * f; out.y = a.y + (b.y - a.y) * f; out.h = a.h + (b.h - a.h) * f;
  out.a = Math.atan2(b.y - a.y, b.x - a.x);
}

/** A container ship about 110 m long facing +x: dark hull, a deck of containers, the bridge aft, a funnel. */
function shipGeometry(): THREE.BufferGeometry {
  const m = new MeshBuilder(), cont = ['#c8443a', '#2f63b8', '#2f8a5b', '#e3a02c', '#e9ebec', '#1fa3a3', '#8a5aa8'];
  m.box(0, 0, 100, 17, 0, 6, 1, 0, '#27344a', '#7a7f87');
  m.box(54, 0, 8, 11, 0, 6, 1, 0, '#27344a', '#7a7f87'); // the bow
  m.box(58.5, 0, 3, 5, 0, 6, 1, 0, '#27344a', '#7a7f87');
  m.box(0, 0, 101, 17.4, 0, 1.2, 1, 0, '#b83a32'); // red below the waterline
  for (let k = 0; k < 7; k++) for (let row = 0; row < 2; row++) for (let j = 0; j < 2; j++) m.box(-22 + k * 10.5, (row - 0.5) * 7.4, 9.6, 7, 6 + j * 2.6, 2.5, 1, 0, cont[(k * 3 + row * 5 + j) % cont.length]);
  m.box(-40, 0, 10, 16, 6, 11, 1, 0, '#f4f2ec'); // the bridge
  m.box(-40, 0, 10.4, 18, 17, 0.6, 1, 0, '#f4f2ec');
  m.box(-47, 0, 4, 4, 17, 6, 1, 0, '#c8443a'); // funnel
  return m.build();
}

/** An airliner about 38 m long facing +x: fuselage, wings, engines, tailplane and a coloured fin. */
function planeGeometry(): THREE.BufferGeometry {
  const m = new MeshBuilder();
  m.box(0, 0, 36, 4, 0, 4, 1, 0, '#f4f2ec');
  m.box(19, 0, 3, 3, 0.6, 2.8, 1, 0, '#d9dcdf'); // nose
  m.box(1, 0, 7, 36, 1.2, 0.6, 1, 0, '#e3e5e8'); // wings
  for (const s of [-1, 1]) m.box(4, s * 7, 4, 2.2, 0, 1.8, 1, 0, '#8d9198'); // engines
  m.box(-16, 0, 3.5, 13, 4, 0.5, 1, 0, '#e3e5e8'); // tailplane
  m.box(-15.5, 0, 5, 0.6, 4, 6.5, 1, 0, '#2f63b8'); // fin
  return m.build();
}

/** A train about 95 m long facing +x: a locomotive and five wagons (box cars, a tanker, containers). */
function trainGeometry(): THREE.BufferGeometry {
  const m = new MeshBuilder(), wagons = ['#7a3b2a', '#2f5fa8', '#c9bfae', '#3f6f4a', '#e3a02c'];
  m.box(38, 0, 19, 3.1, 0.5, 4.2, 1, 0, '#c8443a');
  m.box(44, 0, 6, 3.2, 3.2, 1.2, 1, 0, '#2a2d33'); // cab windows
  for (let k = 0; k < 5; k++) m.box(18 - k * 15.5, 0, 14.5, 2.9, 0.6, k === 2 ? 3 : 3.5, 1, 0, wagons[k]);
  return m.build();
}

export class Freight {
  readonly group = new THREE.Group();
  private ships = this.fleet(shipGeometry());
  private planes = this.fleet(planeGeometry());
  private trains = this.fleet(trainGeometry());
  private shipRuns: { route: Path; phase: number }[] = [];
  private planeRuns: { land: Path; leave: Path; phase: number }[] = [];
  private trainRuns: { loop: Path; phase: number }[] = [];
  private t = 0;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private up = new THREE.Vector3(0, 1, 0);
  private pos = new THREE.Vector3();
  private one = new THREE.Vector3(1, 1, 1);
  private none = new THREE.Vector3(0, 0, 0);
  private at = { x: 0, y: 0, h: 0, a: 0 };

  private fleet(geo: THREE.BufferGeometry): { mesh: THREE.InstancedMesh; geo: THREE.BufferGeometry } {
    const mesh = new THREE.InstancedMesh(geo, toonMaterial(), 1);
    mesh.count = 0;
    mesh.frustumCulled = false;
    this.group.add(mesh);
    return { mesh, geo };
  }

  private resize(f: { mesh: THREE.InstancedMesh; geo: THREE.BufferGeometry }, n: number): { mesh: THREE.InstancedMesh; geo: THREE.BufferGeometry } {
    if (n <= f.mesh.instanceMatrix.count) { f.mesh.count = n; return f; }
    this.group.remove(f.mesh);
    f.mesh.dispose();
    const mesh = new THREE.InstancedMesh(f.geo, f.mesh.material, Math.ceil(n * 1.5));
    mesh.count = n;
    mesh.frustumCulled = false;
    this.group.add(mesh);
    return { mesh, geo: f.geo };
  }

  /** Work out every ship's, plane's and train's way (call when buildings, lines or the shoreline change). */
  update(buildings: Iterable<Building>, routes: BusRoute[]): void {
    this.shipRuns = [];
    this.planeRuns = [];
    for (const b of buildings) {
      if (b.kind === 'seaport') {
        const r = portRoute(b);
        if (!r) continue;
        const berth = portBerth(b), quay = localPoint(b, 0, b.d + 14);
        const pts = [...r, berth].map((p) => ({ x: p.x, y: p.y, h: 0 }));
        // (the last stretch runs along the quay, so the ship lies alongside it)
        const side = localPoint(b, 40, b.d + 14);
        pts.push({ x: quay.x, y: quay.y, h: 0 }, { x: side.x, y: side.y, h: 0 });
        for (let k = 0; k < 2; k++) this.shipRuns.push({ route: path(dedupe(pts)), phase: ((b.id * 0.37) % 1) + k * 0.5 });
      } else if (b.kind === 'airport') {
        // The runway (see airportLayout): b.d - 50 back and 480 m long, nearer the back and shorter at a small airport, longer at a large one.
        const z = sizeOf(b), [back, r] = z === 'small' ? [40, 0.73] : z === 'large' ? [60, 1.36] : [50, 1];
        const mid = localPoint(b, 0, b.d - back), u = { x: b.ux, y: b.uy }, at = (d: number, h: number) => ({ x: mid.x + u.x * d * r, y: mid.y + u.y * d * r, h });
        const land = path([at(-220 - PLANE.approach / r, PLANE.high), at(-220, 0.5), at(180, 0.5)]);
        const leave = path([at(-200, 0.5), at(120, 0.5), at(120 + PLANE.approach / r, PLANE.high * 1.4)]);
        for (let k = 0; k < 2; k++) this.planeRuns.push({ land, leave, phase: ((b.id * 0.23) % 1) + k * 0.5 });
      }
    }
    this.trainRuns = [];
    for (const r of routes) {
      if (!r.rail || r.stops.length < 2) continue;
      const pts: { x: number; y: number; h: number }[] = [], under = new Set(r.under ?? []);
      for (let k = 0; k <= r.stops.length; k++) {
        const a = r.stops[k % r.stops.length], b = r.stops[(k + 1) % r.stops.length];
        if (k === r.stops.length) { pts.push({ x: a.x, y: a.y, h: railHeight(a.x, a.y) }); break; }
        const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 40)); // (so it climbs onto a causeway over water)
        // (in tunnel, out of sight below the ground)
        for (let j = 0; j < n; j++) { const x = a.x + ((b.x - a.x) * j) / n, y = a.y + ((b.y - a.y) * j) / n; pts.push({ x, y, h: under.has(k) && j > 0 ? -30 : railHeight(x, y) }); }
      }
      const loop = path(pts);
      for (let k = 0; k < r.buses; k++) this.trainRuns.push({ loop, phase: k / Math.max(1, r.buses) });
    }
    this.ships = this.resize(this.ships, this.shipRuns.length);
    this.planes = this.resize(this.planes, this.planeRuns.length);
    this.trains = this.resize(this.trains, this.trainRuns.length);
    this.place();
  }

  /** Per frame: the clock runs while the game does. */
  frame(dtMs: number, running: boolean, zoom: number): void {
    const show = zoom < 4000;
    this.group.visible = show;
    if (!running || !show) return;
    this.t += Math.min(0.1, dtMs / 1000);
    this.place();
  }

  private put(mesh: THREE.InstancedMesh, i: number, x: number, h: number, y: number, a: number, seen = true): void {
    this.pos.set(x, h, -y);
    this.q.setFromAxisAngle(this.up, a);
    this.m.compose(this.pos, this.q, seen ? this.one : this.none);
    mesh.setMatrixAt(i, this.m);
  }

  private place(): void {
    const at = this.at;
    // Ships: in from the sea lane, a while at the quay, out again, a while away.
    this.shipRuns.forEach((r, i) => {
      const T = r.route.total / SHIP.speed, cycle = 2 * T + SHIP.dwell + SHIP.away;
      const u = (((this.t / cycle + r.phase) % 1) + 1) % 1 * cycle;
      if (u < T) { along(r.route, u * SHIP.speed, at); this.put(this.ships.mesh, i, at.x, 0, at.y, at.a); }
      else if (u < T + SHIP.dwell) { along(r.route, r.route.total, at); this.put(this.ships.mesh, i, at.x, 0, at.y, at.a); }
      else if (u < 2 * T + SHIP.dwell) { along(r.route, r.route.total - (u - T - SHIP.dwell) * SHIP.speed, at); this.put(this.ships.mesh, i, at.x, 0, at.y, at.a + Math.PI); }
      else this.put(this.ships.mesh, i, 0, -500, 0, 0, false);
    });
    // Planes: down the glide path onto the runway, away to the gate; later off down the runway and up.
    this.planeRuns.forEach((r, i) => {
      const a = r.land.total / PLANE.speed, b = r.leave.total / PLANE.speed, cycle = a + b + 2 * PLANE.away;
      const u = (((this.t / cycle + r.phase) % 1) + 1) % 1 * cycle;
      if (u < a) { along(r.land, u * PLANE.speed, at); this.put(this.planes.mesh, i, at.x, at.h, at.y, at.a); }
      else if (u >= a + PLANE.away && u < a + PLANE.away + b) { along(r.leave, (u - a - PLANE.away) * PLANE.speed, at); this.put(this.planes.mesh, i, at.x, at.h, at.y, at.a); }
      else this.put(this.planes.mesh, i, 0, -500, 0, 0, false);
    });
    // Trains: round and round the line.
    this.trainRuns.forEach((r, i) => {
      along(r.loop, (((this.t * TRAIN.speed) / r.loop.total + r.phase) % 1) * r.loop.total, at);
      this.put(this.trains.mesh, i, at.x, at.h, at.y, at.a);
    });
    for (const f of [this.ships, this.planes, this.trains]) f.mesh.instanceMatrix.needsUpdate = true;
  }

  /** How many of each are about (for tests and the console). */
  counts(): { ships: number; planes: number; trains: number } {
    return { ships: this.shipRuns.length, planes: this.planeRuns.length, trains: this.trainRuns.length };
  }
}

function dedupe(pts: { x: number; y: number; h: number }[]): { x: number; y: number; h: number }[] {
  return pts.filter((p, k) => !k || Math.hypot(p.x - pts[k - 1].x, p.y - pts[k - 1].y) > 1);
}

