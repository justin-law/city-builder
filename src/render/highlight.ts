import * as THREE from 'three';
import type { V2 } from '../net/geometry';

/**
 * Search results drawn on the map: a translucent blue wash over the squares a player built in, outlined round
 * their edge (not every square's), or a ring round one place. Drawn over everything, like a map app's highlight.
 */
export class Highlight {
  readonly group = new THREE.Group();
  private readonly fill = new THREE.MeshBasicMaterial({ color: '#1a73e8', transparent: true, opacity: 0.26, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
  private readonly edge = new THREE.LineBasicMaterial({ color: '#1a73e8', transparent: true, opacity: 0.9, depthTest: false, depthWrite: false });

  constructor(scene: THREE.Scene) {
    this.group.renderOrder = 50;
    scene.add(this.group);
  }

  /** Is anything highlighted? */
  get shown(): boolean {
    return this.group.children.length > 0;
  }

  clear(): void {
    for (const o of [...this.group.children]) { this.group.remove(o); (o as THREE.Mesh).geometry.dispose(); }
  }

  /** Squares `size` metres a side, by their south-west corners (2D, y north). */
  cells(cells: V2[], size: number): void {
    this.clear();
    if (!cells.length) return;
    const have = new Set(cells.map((c) => `${Math.round(c.x / size)},${Math.round(c.y / size)}`));
    const tri: number[] = [], line: number[] = [], H = 1.5;
    for (const c of cells) {
      const x0 = c.x, x1 = c.x + size, z0 = -c.y, z1 = -(c.y + size);
      tri.push(x0, H, z0, x1, H, z0, x1, H, z1, x0, H, z0, x1, H, z1, x0, H, z1);
      const i = Math.round(c.x / size), j = Math.round(c.y / size);
      // (an edge only where the square next door is not highlighted too: one outline round each patch)
      if (!have.has(`${i},${j - 1}`)) line.push(x0, H, z0, x1, H, z0);
      if (!have.has(`${i},${j + 1}`)) line.push(x0, H, z1, x1, H, z1);
      if (!have.has(`${i - 1},${j}`)) line.push(x0, H, z0, x0, H, z1);
      if (!have.has(`${i + 1},${j}`)) line.push(x1, H, z0, x1, H, z1);
    }
    this.add(tri, line);
  }

  /** A ring of radius r round p. */
  ring(p: V2, r: number): void {
    this.clear();
    const tri: number[] = [], line: number[] = [], H = 1.5, N = 48;
    for (let k = 0; k < N; k++) {
      const a = (k / N) * Math.PI * 2, b = ((k + 1) / N) * Math.PI * 2;
      const ax = p.x + Math.cos(a) * r, az = -(p.y + Math.sin(a) * r), bx = p.x + Math.cos(b) * r, bz = -(p.y + Math.sin(b) * r);
      tri.push(p.x, H, -p.y, ax, H, az, bx, H, bz);
      line.push(ax, H, az, bx, H, bz);
    }
    this.add(tri, line);
  }

  private add(tri: number[], line: number[]): void {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(tri, 3));
    const m = new THREE.Mesh(g, this.fill);
    m.renderOrder = 50;
    m.frustumCulled = false;
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(line, 3));
    const l = new THREE.LineSegments(lg, this.edge);
    l.renderOrder = 51;
    l.frustumCulled = false;
    this.group.add(m, l);
  }
}
