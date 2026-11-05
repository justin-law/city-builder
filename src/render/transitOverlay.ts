import * as THREE from 'three';
import type { V2 } from '../net/geometry';
import type { RoadNetwork } from '../net/network';
import type { BusRoute } from '../world/world';
import { lineTrack, tramPath } from '../world/trams';

/**
 * Transit lines picked out on the map: each line a broad band in its colour along the way it runs (buses and trams
 * along the roads from stop to stop, the subway straight between stations), with a white-ringed dot at every stop.
 * Drawn over everything, so a line can be followed across the city. With `only`, that line is drawn bold and the
 * rest faint (a line picked in the inspector or the transit tray).
 */
export function buildTransitOverlay(routes: BusRoute[], net: RoadNetwork, only?: number, width = 9): THREE.Group {
  const g = new THREE.Group();
  for (const r of routes) {
    const on = only === undefined || only === r.id, w = on ? width : width * 0.6;
    const paths: V2[][] = r.metro ? [lineTrack(r.stops, r.shuttle)] : tramPath(net, r.stops, r.shuttle).map((p) => p.pts);
    const pos: number[] = [];
    for (const pts of paths) for (let k = 0; k + 1 < pts.length; k++) {
      const a = pts[k], b = pts[k + 1], l = Math.hypot(b.x - a.x, b.y - a.y) || 1, nx = ((b.y - a.y) / l) * w / 2, ny = (-(b.x - a.x) / l) * w / 2;
      const q = (p: V2, s: number) => [p.x + nx * s, 0.6, -(p.y + ny * s)];
      pos.push(...q(a, -1), ...q(b, -1), ...q(b, 1), ...q(a, -1), ...q(b, 1), ...q(a, 1));
    }
    const band = new THREE.BufferGeometry();
    band.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const mat = new THREE.MeshBasicMaterial({ color: r.color, transparent: true, opacity: on ? 0.9 : 0.25, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
    const m = new THREE.Mesh(band, mat);
    m.renderOrder = 20;
    g.add(m);
    // Stops: a white disc with the line's colour inside.
    for (const s of r.stops) {
      const R = (r.metro ? 1.6 : 1.1) * w;
      const ring = new THREE.Mesh(new THREE.CircleGeometry(R, 20).rotateX(-Math.PI / 2).translate(s.x, 0.7, -s.y), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: on ? 1 : 0.35, depthTest: false }));
      const dot = new THREE.Mesh(new THREE.CircleGeometry(R * 0.6, 20).rotateX(-Math.PI / 2).translate(s.x, 0.8, -s.y), new THREE.MeshBasicMaterial({ color: r.color, transparent: true, opacity: on ? 1 : 0.35, depthTest: false }));
      ring.renderOrder = dot.renderOrder = 21;
      dot.renderOrder = 22;
      g.add(ring, dot);
    }
  }
  return g;
}
