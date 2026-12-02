import * as THREE from 'three';

/**
 * The static scenery (roads, lots and buildings) is cut into square chunks, a
 * mesh each. An edit rebuilds only the chunks whose contents changed, and the
 * renderer skips the chunks that are off screen. That is what lets the map be
 * far bigger than one merged mesh could be.
 *
 * On a phone even that is too much for a 40 km map (every road in New York and
 * every building in Midtown came to over 2 GB), so a layer can be given a range
 * (see `frame`): only the chunks round the view are built, a few each frame,
 * and those left well behind are let go.
 */
export const CHUNK = 512;
/** How far past the ground in view a chunk's meshes stay in the scene (see ChunkLayer.cull): the tallest building leaning in. */
const CULL_MARGIN = CHUNK + 100;
/** How far from the ground in view a chunk's shadows are still looked at one by one (further, none can reach it). */
const SHADOW_REACH = 3 * CHUNK;

/** A built chunk: its meshes, and (see `cull`) whether it was last over the view, or near enough for a shadow to reach it. */
interface Live { sig: number; meshes: THREE.Mesh[]; on?: boolean; near?: boolean; /** Only a stand-in so far (see `quick`): the full meshes are still to build. */ plain?: boolean }

/** The chunk containing a point (2D, y north). */
export const chunkOf = (x: number, y: number) => (Math.floor(y / CHUNK) + 512) * 1024 + Math.floor(x / CHUNK) + 512;

/** The middle of a chunk (2D, y north). */
export const chunkCentre = (key: number) => ({ x: ((key % 1024) - 512 + 0.5) * CHUNK, y: (Math.floor(key / 1024) - 512 + 0.5) * CHUNK });

/** A patch of ground (2D, y north). */
export interface Box { x0: number; x1: number; y0: number; y1: number }
/** Does a chunk overlap the box? */
const overlaps = (key: number, b: Box) => { const c = chunkCentre(key), h = CHUNK / 2; return c.x + h > b.x0 && c.x - h < b.x1 && c.y + h > b.y0 && c.y - h < b.y1; };

/** Order-dependent hash of strings and numbers, for chunk signatures. */
export function mix(h: number, v: string | number): number {
  if (typeof v === 'number') return Math.imul(h ^ (v | 0), 16777619) >>> 0;
  for (let i = 0; i < v.length; i++) h = Math.imul(h ^ v.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** One chunk's content: a signature that changes when the content does, and how to build its geometry (one per slot). */
export interface ChunkPart {
  sig: number;
  build(): THREE.BufferGeometry[];
  /** The chunk has been let go (out of range): forget anything kept for building it again. */
  forget?(): void;
  /**
   * A plainer stand-in for the `lod` slot's mesh, drawn from further away (level 1 and up; see `lod`). Built only once
   * that level is wanted, a few chunks a frame; until then the full mesh stays up.
   */
  lod?(level: number): THREE.BufferGeometry;
}

interface Slot {
  material: THREE.Material;
  renderOrder?: number;
  /** Also keep a ground-shadow twin of each mesh in this group (see shadows.ts). */
  shadow?: { group: THREE.Group; make(mesh: THREE.Mesh): THREE.Mesh };
  /** Only drawn close up (see `far`): lane markings, a pixel wide or less from far away. */
  nearOnly?: boolean;
  /** The slot a part's `lod` stands in for from further away (its shadow twin too). */
  lod?: boolean;
}

/** A set of chunk meshes, one per slot (e.g. road surface, lane markings, tunnel mask) per chunk. */
export class ChunkLayer {
  readonly group = new THREE.Group();
  private live = new Map<number, Live>();
  /**
   * The ground in view (see `cull`), or null: everything built is in the scene. three.js looks at every object in
   * the scene every frame, culled or not, and a built-up city has a few thousand chunk meshes, most of them off
   * screen: with a view, only the meshes of the chunks over it (and the shadows that reach it) are in the scene.
   */
  private view: Box | null = null;
  /** Drawn from far away? Then the near-only slots and the shadows are left out (a 40 km map holds hundreds of chunks). */
  private isFar = false;
  /** The shadows are left out (from far away, or on Low graphics). */
  private noShadows = false;
  /** The latest contents, built or not. */
  private parts = new Map<number, ChunkPart>();
  /** Where chunks are built (`want`) and kept once built (`keep`); null: everywhere, all at once (see `frame`). */
  private range: { want: Box; keep: Box } | null = null;

  /**
   * Milliseconds an update may spend building chunks that were not drawn before (Infinity: all at once). Beyond it they
   * are left for `pump`, a few a frame: online, the buildings of a dozen chunks can arrive together as the view moves.
   * Chunks already drawn are always rebuilt at once, so an edit shows straight away.
   */
  budgetMs = Infinity;
  /** The same for chunks already drawn, which keep their old meshes meanwhile (Infinity: rebuilt at once, so an edit shows straight away). */
  rebuildBudgetMs = Infinity;
  /** New chunks still to build (see budgetMs). */
  private later = new Set<number>();
  /**
   * A chunk not drawn yet goes up first as its plain stand-in (ChunkPart.lod, level 1 or the level wanted), a fraction of
   * the work of its full mesh, so a city being zoomed into shows every building straight away; the full meshes follow
   * in `pumpDetail`, nearest the view first, and only while close up (level 0), where they are drawn.
   */
  quick = false;
  /**
   * Shadows from the stand-ins (Medium graphics): a chunk's stand-in is kept once its full mesh is up, and casts the shadow in its
   * place. A shadow is a flat shape on the ground: windows and roof clutter cost as much to squash as to draw, and hardly show.
   */
  private plainShadows = false;
  setPlainShadows(on: boolean): void {
    if (on === this.plainShadows) return;
    this.plainShadows = on;
    for (const { meshes } of this.live.values()) this.showLod(meshes);
  }
  /** The whole layer has just been shifted: the next update's contents are the same as what is drawn, with other numbers (see `shift`). */
  private adopting = false;

  /**
   * The ground has been renumbered by this much, a whole number of chunks each way (the window on the plane has moved on:
   * world/plane.ts). What is drawn is still right, so it isn't built again: every mesh just moves. The next `update`, which
   * has the same contents at their new places, takes them as they are.
   */
  shift(dx: number, dy: number): void {
    const di = Math.round(dx / CHUNK), dj = Math.round(dy / CHUNK), by = (k: number) => k - dj * 1024 - di, live = new Map<number, Live>();
    for (const [k, e] of this.live) {
      live.set(by(k), e);
      for (const m of e.meshes) {
        for (const o of [m, m.userData.twin as THREE.Mesh | undefined]) {
          if (!o) continue;
          o.position.x -= dx;
          o.position.z += dy;
          o.updateMatrix();
          o.matrixWorld.copy(o.matrix);
        }
      }
    }
    this.live = live;
    this.later = new Set([...this.later].map(by));
    this.plain = new Set([...this.plain].map(by));
    this.adopting = true;
    this.cullDirty = true;
  }

  /** Which way the sun's light travels (see shadows.ts): each shadow twin is culled by where its shadow falls. */
  private light = new THREE.Vector3(0, -1, 0);

  /** The level of detail wanted (see ChunkPart.lod): 0 the full meshes. */
  private level = 0;
  /** Every built chunk has its stand-in for `level` (nothing for `pumpLod` to do). */
  private lodDone = true;

  constructor(private readonly slots: Slot[]) {}

  /**
   * The sun has moved: move each shadow's bounds with it. A shadow reaches from the foot of what casts it to
   * as far as the light carries its top, so the twin is culled by a sphere round both (rather than one padded
   * by a fixed 400 m, which drew most of the shadows off screen as well).
   */
  sun(light: THREE.Vector3): void {
    this.light.copy(light);
    this.cullDirty = true;
    for (const { meshes } of this.live.values()) for (const m of meshes) { const t = m.userData.twin as THREE.Mesh | undefined; if (t) this.fitShadow(t); }
  }
  private fitShadow(twin: THREE.Mesh): void {
    const { centre, radius, height } = twin.userData.casts as { centre: THREE.Vector3; radius: number; height: number };
    const k = height / Math.max(0.05, -this.light.y), dx = this.light.x * k, dz = this.light.z * k;
    const s = twin.geometry.boundingSphere!;
    s.center.set(centre.x + dx / 2, centre.y, centre.z + dz / 2);
    s.radius = radius + Math.hypot(dx, dz) / 2 + 2;
  }

  /**
   * From far away (true) or close up: returns whether that changed anything. `noShadows` leaves the shadows out
   * close up as well (Low graphics: the lane lines stay, a phone's avenues looked just like streets without them).
   */
  far(far: boolean, noShadows = far): boolean {
    if (far === this.isFar && noShadows === this.noShadows) return false;
    const was = this.isFar;
    this.isFar = far; this.noShadows = noShadows;
    if (far !== was) for (const { meshes } of this.live.values()) { for (const m of meshes) this.show(m); this.showLod(meshes); }
    for (const slot of this.slots) if (slot.shadow) slot.shadow.group.visible = !noShadows;
    return true;
  }
  private show(m: THREE.Mesh): void {
    m.visible = !(this.isFar && this.slots[m.userData.slot as number]?.nearOnly);
  }

  /**
   * The ground in view (2D, y north): only the meshes of the chunks over it stay in the scene, and the shadows that
   * reach it (see `view`). Returns whether that changed anything. Call every frame; without a call, everything stays in.
   */
  cull(view: Box): boolean {
    // (the same view, the same sun and nothing built or moved since: the same answer, so nothing to do. Most frames are this)
    const v = this.view;
    if (!this.cullDirty && v && v.x0 === view.x0 && v.x1 === view.x1 && v.y0 === view.y0 && v.y1 === view.y1) return false;
    this.cullDirty = false;
    this.view = view;
    // (a tall building's top leans into view from a chunk whose ground is just outside it: a chunk's worth of margin)
    this.viewPad = { x0: view.x0 - CULL_MARGIN, x1: view.x1 + CULL_MARGIN, y0: view.y0 - CULL_MARGIN, y1: view.y1 + CULL_MARGIN };
    const shadowPad = { x0: view.x0 - SHADOW_REACH, x1: view.x1 + SHADOW_REACH, y0: view.y0 - SHADOW_REACH, y1: view.y1 + SHADOW_REACH };
    let changed = false;
    for (const [key, e] of this.live) {
      // One test a chunk, and nothing more for the many that are well away and were last time, or over the view and
      // were: only the chunks changing state, and those near enough for a shadow to reach in, go mesh by mesh.
      const on = overlaps(key, this.viewPad), near = !on && overlaps(key, shadowPad);
      if (on === e.on && !near && e.near === false) continue;
      e.on = on; e.near = near;
      for (const m of e.meshes) if (this.attach(m, key)) changed = true;
    }
    return changed;
  }
  private viewPad: Box | null = null;
  /** Something has been built, let go, shifted or lit differently since the last `cull`. */
  private cullDirty = true;
  /** Put a mesh and its shadow twin in or out of the scene as the view asks; true if either moved. */
  private attach(m: THREE.Mesh, key: number): boolean {
    const v = this.view, on = !v || overlaps(key, this.viewPad!);
    let changed = this.put(m, this.group, on);
    const twin = m.userData.twin as THREE.Mesh | undefined;
    if (twin) {
      // (a shadow reaches as far as its sphere says: see fitShadow. Three.js coordinates: z is south.)
      const s = twin.geometry.boundingSphere!;
      const shadowOn = on || (s.center.x + s.radius > v!.x0 && s.center.x - s.radius < v!.x1 && -s.center.z + s.radius > v!.y0 && -s.center.z - s.radius < v!.y1);
      if (this.put(twin, this.slots[m.userData.slot as number].shadow!.group, shadowOn)) changed = true;
    }
    return changed;
  }
  private put(o: THREE.Object3D, group: THREE.Group, on: boolean): boolean {
    if (on === (o.parent === group)) return false;
    if (on) group.add(o); else group.remove(o);
    return true;
  }

  /**
   * The level of detail to draw (see ChunkPart.lod): returns whether that changed anything. The stand-ins are built by
   * `pumpLod`; a chunk keeps its full mesh up until its stand-in is ready.
   */
  lod(level: number): boolean {
    if (level === this.level) return false;
    this.level = level;
    this.lodDone = level === 0;
    for (const { meshes } of this.live.values()) this.showLod(meshes);
    return true;
  }
  /**
   * Show either a chunk's full `lod`-slot mesh or its stand-in for the level, whichever is due (and the matching shadow).
   * A chunk with no full mesh yet (see `quick`) shows whatever stand-in it has.
   */
  private showLod(meshes: THREE.Mesh[]): void {
    let alt = this.level ? meshes.find((m) => m.userData.lod === this.level) : undefined;
    if (!alt && !meshes.some((m) => m.userData.lod === undefined && this.slots[m.userData.slot as number]?.lod)) alt = meshes.find((m) => m.userData.lod !== undefined);
    for (const m of meshes) {
      const lod = m.userData.lod as number | undefined;
      if (lod === undefined && !this.slots[m.userData.slot as number]?.lod) continue;
      m.visible = lod === undefined ? !alt : m === alt;
      const twin = m.userData.twin as THREE.Mesh | undefined;
      if (twin) twin.visible = m.visible;
    }
    const plain = this.plainShadows && !alt ? meshes.find((m) => m.userData.lod === 1 && m.userData.twin) : undefined;
    if (!plain) return;
    for (const m of meshes) {
      const twin = m.userData.twin as THREE.Mesh | undefined;
      if (twin && this.slots[m.userData.slot as number]?.lod) twin.visible = m === plain;
    }
  }

  /** Build stand-ins for the level of detail wanted, for up to `budgetMs`; true if any were. */
  pumpLod(budgetMs: number): boolean {
    if (this.lodDone) return false;
    const t0 = performance.now();
    let built = false;
    for (const [key, entry] of this.live) {
      if (entry.meshes.some((m) => m.userData.lod === this.level)) continue;
      const part = this.parts.get(key);
      const slot = this.slots.findIndex((s) => s.lod);
      if (!part?.lod || part.sig !== entry.sig || slot < 0) continue;
      const mesh = this.addMesh(part.lod(this.level), slot, key);
      if (mesh) { mesh.userData.lod = this.level; entry.meshes.push(mesh); this.showLod(entry.meshes); }
      built = true;
      if (performance.now() - t0 > budgetMs) return true;
    }
    this.lodDone = true;
    return built;
  }

  /**
   * Bring the meshes in line with `parts`; returns how many chunks were rebuilt. With a range (see `frame`),
   * only chunks already built are rebuilt here (an edit shows at once); the others are left for `frame`.
   */
  update(parts: Map<number, ChunkPart>): number {
    let rebuilt = 0;
    this.parts = parts;
    const t0 = performance.now();
    for (const [key, old] of this.live) if (!parts.has(key)) { this.drop(old.meshes); this.unlive(key); }
    for (const [key, part] of parts) {
      const old = this.live.get(key);
      if (old && this.adopting) old.sig = part.sig;
      if (old && old.sig === part.sig) continue;
      if (this.range && !old) continue;
      if (old && performance.now() - t0 > this.rebuildBudgetMs) { this.later.add(key); continue; }
      if (old) this.drop(old.meshes);
      if (this.range && !overlaps(key, this.range.want)) { this.unlive(key); continue; }
      // (a new chunk off screen waits for `pump`, which builds those over the view first: the budget goes on what can be seen)
      if (!old && (performance.now() - t0 > this.budgetMs || (this.budgetMs < Infinity && this.viewPad && !overlaps(key, this.viewPad)))) { this.later.add(key); continue; }
      this.build(key, part, !old || this.level > 0);
      rebuilt++;
    }
    this.adopting = false;
    return rebuilt;
  }

  /**
   * Build only round the view (a phone): the chunks overlapping `want` that aren't built yet, nearest the
   * middle first, until `budgetMs` has gone (at least one a call); let go of those no longer overlapping
   * `keep`. Returns whether anything changed. (Without calls to this, every chunk is built in `update`.)
   */
  frame(want: Box, keep: Box, budgetMs: number): boolean {
    this.range = { want, keep };
    let changed = false;
    for (const [key, old] of this.live) if (!overlaps(key, keep)) {
      this.drop(old.meshes);
      this.unlive(key);
      this.parts.get(key)?.forget?.();
      changed = true;
    }
    const mx = (want.x0 + want.x1) / 2, my = (want.y0 + want.y1) / 2;
    const todo = [...this.parts.keys()].filter((k) => !this.live.has(k) && overlaps(k, want))
      .map((k) => { const c = chunkCentre(k); return { k, d: Math.hypot(c.x - mx, c.y - my) }; }).sort((a, b) => a.d - b.d);
    const t0 = performance.now();
    for (const { k } of todo) {
      this.build(k, this.parts.get(k)!, true);
      changed = true;
      if (performance.now() - t0 > budgetMs) break;
    }
    return changed;
  }

  /**
   * Build some of the new chunks an update left (see budgetMs), for up to `budgetMs`: those over the view first, then the
   * nearest its middle. `inView`: only those over the view. True if any were built (or let go).
   *
   * (In the order they came, a city flown into built every road of the map, a few a frame, before the ones under the camera:
   * seconds with nothing to see, though they had all arrived.)
   */
  pump(budgetMs: number, inView = false): boolean {
    if (!this.later.size || budgetMs <= 0) return false;
    const pad = this.viewPad, v = this.view, mx = v ? (v.x0 + v.x1) / 2 : 0, my = v ? (v.y0 + v.y1) / 2 : 0;
    const todo: { k: number; d: number }[] = [];
    for (const k of this.later) {
      const on = !pad || overlaps(k, pad);
      if (inView && !on) continue;
      const c = chunkCentre(k);
      todo.push({ k, d: (on ? 0 : 1e9) + Math.hypot(c.x - mx, c.y - my) });
    }
    if (!todo.length) return false;
    todo.sort((a, b) => a.d - b.d);
    const t0 = performance.now();
    for (const { k: key } of todo) {
      this.later.delete(key);
      const part = this.parts.get(key);
      if (!part || this.live.get(key)?.sig === part.sig) continue;
      const old = this.live.get(key);
      if (old) this.drop(old.meshes);
      this.build(key, part, !old || this.level > 0);
      if (performance.now() - t0 > budgetMs) break;
    }
    return true;
  }

  /**
   * Build the full meshes of chunks put up as stand-ins (see `quick`), for up to `budgetMs`: those over the view first,
   * then the nearest its middle. Only close up (level 0): further out the stand-ins are what is drawn. True if any were.
   */
  pumpDetail(budgetMs: number): boolean {
    if (!this.plain.size || this.level !== 0) return false;
    const v = this.view, mx = v ? (v.x0 + v.x1) / 2 : 0, my = v ? (v.y0 + v.y1) / 2 : 0;
    const todo = [...this.plain].map((k) => {
      const c = chunkCentre(k);
      return { k, d: (this.live.get(k)?.on === false ? 1e9 : 0) + Math.hypot(c.x - mx, c.y - my) };
    }).sort((a, b) => a.d - b.d);
    const t0 = performance.now();
    let built = false;
    for (const { k } of todo) {
      this.plain.delete(k);
      const entry = this.live.get(k), part = this.parts.get(k);
      if (!entry?.plain || !part || part.sig !== entry.sig) continue; // (gone or stale: the next update rebuilds it)
      // (the stand-in goes: as a chunk built in full, it is made again only if the camera moves out. A phone's memory is short)
      // (unless it is to cast the shadow: see plainShadows)
      const keep = (m: THREE.Mesh) => m.userData.lod === undefined || (this.plainShadows && m.userData.lod === 1);
      this.drop(entry.meshes.filter((m) => !keep(m)));
      entry.meshes = entry.meshes.filter(keep);
      part.build().forEach((geo, slot) => { const m = this.addMesh(geo, slot, k); if (m) entry.meshes.push(m); });
      entry.plain = false;
      this.showLod(entry.meshes);
      this.cullDirty = true;
      if (this.range) part.forget?.();
      built = true;
      if (performance.now() - t0 > budgetMs) break;
    }
    return built;
  }

  /** Chunks drawn only as stand-ins so far (see `quick`). */
  get plainChunks(): number {
    return this.plain.size;
  }
  /** Is this chunk drawn only as its stand-in so far? */
  isPlain(key: number): boolean {
    return this.plain.has(key);
  }

  /** Chunks with contents not built (out of range, or not reached yet). */
  get pending(): number {
    let n = 0;
    for (const k of this.parts.keys()) if (!this.live.has(k)) n++;
    return n;
  }

  /** Chunks shown as stand-ins, their full meshes still to build (see `pumpDetail`). */
  private plain = new Set<number>();
  private unlive(key: number): void {
    this.live.delete(key);
    this.plain.delete(key);
    this.liveVersion++;
  }
  /**
   * Changes whenever a chunk is built (or built again) or let go: what hangs on the chunks drawn (the rooftop signs: see
   * buildSigns) is made again when it has. (Not when the layer is only shifted: what is drawn is the same, at other numbers.)
   */
  liveVersion = 0;
  /** Is this chunk drawn (in full, or as its stand-in)? */
  isLive(key: number): boolean {
    return this.live.has(key);
  }

  /** Build a chunk: its full meshes, or with `quick` and `plainFirst` its stand-in alone (see `quick`). */
  private build(key: number, part: ChunkPart, plainFirst = false): void {
    const meshes: THREE.Mesh[] = [];
    this.liveVersion++;
    const slot = this.quick && plainFirst && part.lod ? this.slots.findIndex((s) => s.lod) : -1;
    if (slot >= 0) {
      const level = Math.max(1, this.level), m = this.addMesh(part.lod!(level), slot, key);
      if (m) { m.userData.lod = level; meshes.push(m); }
      this.live.set(key, { sig: part.sig, meshes, plain: true });
      this.plain.add(key);
      this.cullDirty = true;
      this.showLod(meshes);
      return;
    }
    this.plain.delete(key);
    part.build().forEach((geo, k) => { const m = this.addMesh(geo, k, key); if (m) meshes.push(m); });
    this.live.set(key, { sig: part.sig, meshes });
    this.cullDirty = true;
    // (rebuilt in full without its stand-in going up first: it still casts the shadow)
    const at = this.plainShadows && !this.level && part.lod ? this.slots.findIndex((s) => s.lod) : -1, caster = at >= 0 ? this.addMesh(part.lod!(1), at, key) : null;
    if (caster) { caster.userData.lod = 1; meshes.push(caster); this.showLod(meshes); }
    if (this.level) { this.lodDone = false; this.showLod(meshes); }
    // With a range (a phone), the pieces it was joined from are not kept as well: they are as big again as the chunk.
    if (this.range) part.forget?.();
  }

  /** A mesh (and its shadow twin) for slot `k`, added to the layer; null for an empty geometry. */
  private addMesh(geo: THREE.BufferGeometry, k: number, key: number): THREE.Mesh | null {
    const slot = this.slots[k];
    if (!slot || !geo.getAttribute('position')?.count) { geo.dispose(); return null; }
    geo.computeBoundingSphere();
    geo.boundingSphere!.radius += 20; // lane lines are widened in their shader
    const mesh = new THREE.Mesh(geo, slot.material);
    mesh.userData.slot = k;
    mesh.matrixAutoUpdate = mesh.matrixWorldAutoUpdate = false; // (scenery never moves: three.js need not work out where it is every frame)
    this.show(mesh);
    if (slot.renderOrder !== undefined) mesh.renderOrder = slot.renderOrder;
    if (slot.shadow) {
      // The twin shares the vertex data but is culled by a wider sphere: a tower's shadow reaches well past its chunk.
      const g2 = new THREE.BufferGeometry();
      for (const [name, attr] of Object.entries(geo.attributes)) g2.setAttribute(name, attr);
      if (!geo.boundingBox) geo.computeBoundingBox();
      g2.boundingSphere = geo.boundingSphere!.clone();
      const twin = slot.shadow.make(new THREE.Mesh(g2));
      twin.userData.casts = { centre: g2.boundingSphere.center.clone(), radius: g2.boundingSphere.radius, height: Math.max(0, geo.boundingBox!.max.y) };
      this.fitShadow(twin);
      twin.frustumCulled = true;
      twin.matrixAutoUpdate = twin.matrixWorldAutoUpdate = false;
      mesh.userData.twin = twin;
    }
    this.attach(mesh, key); // (into the scene, if its chunk is in view)
    return mesh;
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
