import * as THREE from 'three';

/**
 * The static scenery (roads, lots and buildings) is cut into square chunks, a
 * mesh each. An edit rebuilds only the chunks whose contents changed, and the
 * renderer skips the chunks that are off screen. That is what lets the map be
 * far bigger than one merged mesh could be.
 */
export const CHUNK = 500;

/** The chunk containing a point (2D, y north). */
export const chunkOf = (x: number, y: number) => (Math.floor(y / CHUNK) + 512) * 1024 + Math.floor(x / CHUNK) + 512;

/** Order-dependent hash of strings and numbers, for chunk signatures. */
export function mix(h: number, v: string | number): number {
  if (typeof v === 'number') return Math.imul(h ^ (v | 0), 16777619) >>> 0;
  for (let i = 0; i < v.length; i++) h = Math.imul(h ^ v.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** One chunk's content: a signature that changes when the content does, and how to build its geometry (one per slot). */
export interface ChunkPart { sig: number; build(): THREE.BufferGeometry[] }

interface Slot {
  material: THREE.Material;
  renderOrder?: number;
  /** Also keep a ground-shadow twin of each mesh in this group (see shadows.ts). */
  shadow?: { group: THREE.Group; make(mesh: THREE.Mesh): THREE.Mesh };
  /** Only drawn close up (see `far`): lane markings, a pixel wide or less from far away. */
  nearOnly?: boolean;
}

/** A set of chunk meshes, one per slot (e.g. road surface, lane markings, tunnel mask) per chunk. */
export class ChunkLayer {
  readonly group = new THREE.Group();
  private live = new Map<number, { sig: number; meshes: THREE.Mesh[] }>();
  /** Drawn from far away? Then the near-only slots and the shadows are left out (a 40 km map holds hundreds of chunks). */
  private isFar = false;

  constructor(private readonly slots: Slot[]) {}

  /** From far away (true) or close up: returns whether that changed anything. */
  far(far: boolean): boolean {
    if (far === this.isFar) return false;
    this.isFar = far;
    for (const { meshes } of this.live.values()) for (const m of meshes) this.show(m);
    for (const slot of this.slots) if (slot.shadow) slot.shadow.group.visible = !far;
    return true;
  }
  private show(m: THREE.Mesh): void {
    m.visible = !(this.isFar && this.slots[m.userData.slot as number]?.nearOnly);
  }

  /** Bring the meshes in line with `parts`; returns how many chunks were rebuilt. */
  update(parts: Map<number, ChunkPart>): number {
    let rebuilt = 0;
    for (const [key, old] of this.live) if (!parts.has(key)) { this.drop(old.meshes); this.live.delete(key); }
    for (const [key, part] of parts) {
      const old = this.live.get(key);
      if (old && old.sig === part.sig) continue;
      if (old) this.drop(old.meshes);
      const meshes: THREE.Mesh[] = [];
      part.build().forEach((geo, k) => {
        const slot = this.slots[k];
        if (!slot || !geo.getAttribute('position')?.count) return;
        geo.computeBoundingSphere();
        geo.boundingSphere!.radius += 20; // lane lines are widened in their shader
        const mesh = new THREE.Mesh(geo, slot.material);
        mesh.userData.slot = k;
        this.show(mesh);
        if (slot.renderOrder !== undefined) mesh.renderOrder = slot.renderOrder;
        this.group.add(mesh);
        meshes.push(mesh);
        if (slot.shadow) {
          // The twin shares the vertex data but is culled by a wider sphere: a tower's shadow reaches well past its chunk.
          const g2 = new THREE.BufferGeometry();
          for (const [name, attr] of Object.entries(geo.attributes)) g2.setAttribute(name, attr);
          g2.boundingSphere = geo.boundingSphere!.clone();
          g2.boundingSphere.radius += 400;
          const twin = slot.shadow.make(new THREE.Mesh(g2));
          twin.frustumCulled = true;
          slot.shadow.group.add(twin);
          mesh.userData.twin = twin;
        }
      });
      this.live.set(key, { sig: part.sig, meshes });
      rebuilt++;
    }
    return rebuilt;
  }

  private drop(meshes: THREE.Mesh[]): void {
    for (const m of meshes) {
      this.group.remove(m);
      m.geometry.dispose();
      const twin = m.userData.twin as THREE.Mesh | undefined;
      if (twin) { twin.parent?.remove(twin); twin.geometry.dispose(); }
    }
  }

  get chunks(): number {
    return this.live.size;
  }
}
