import * as THREE from 'three';
import { buildOwnerGeometry } from '../render/roadMesh';
import { lotCorners } from '../world/buildings';
import type { World } from '../world/world';
import { builderKey, buildsOnMap, colourFor, NOBODY_COLOUR, zonedBy, type BuilderKey } from '../online/builders';
import { creditOf, type PlayerStat } from '../online/playerStats';

/**
 * The "Player builds" map view (the shared world's side menu, or Layers): roads, zoned frontage and building lots
 * tinted in their maker's colour (online/builders.ts). main.ts draws it while the view is on; the shell
 * (sharedShell.ts) shows its key and picks a player out. This is what the two share.
 */
export const builders = {
  /** Who is playing (set by the shell). */
  me: '',
  /** The stats list (playerStats.ts), for the names and the order of the key. */
  stats: null as PlayerStat[] | null,
  /** One player's builds picked out (the rest go grey), or null. */
  focus: null as string | null,
  /** The key as last drawn (main.ts sets it). */
  key: null as BuilderKey | null,
  /** Goes up when any of the above changes. */
  version: 0,
  /** The key has changed (set by the shell, to redraw it). */
  onKey: null as (() => void) | null,
  changed(): void { this.version++; },
};

/** The overlay for what this browser holds, and the key it was drawn with. */
export function buildBuildersOverlay(world: World): { group: THREE.Group; key: BuilderKey } {
  const key = builderKey(buildsOnMap(world), builders.stats, builders.me), focus = builders.focus;
  const tint = (owner: string | undefined) => colourFor(owner, key.colours, focus);
  const group = new THREE.Group();
  // Roads (nobody's faintly, so the street plan still reads) and zoned frontage (only where someone zoned it).
  const roads = new THREE.Mesh(buildOwnerGeometry(world.net.snapshot(), (s) => tint(s.owner), (s, side) => { const by = zonedBy(s, side); return by ? tint(by) : null; }),
    new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.78, depthWrite: false }));
  roads.renderOrder = 3;
  roads.frustumCulled = false;
  // Each building's lot, drawn over the building (as the Parking view does): a tower covers most of its lot.
  const pos: number[] = [], rgba: number[] = [], col = new THREE.Color();
  for (const b of world.buildings.values()) {
    const who = creditOf(world, b), c = tint(who), lit = c !== NOBODY_COLOUR;
    col.set(c);
    const a = lit ? 0.62 : 0.22, [p0, p1, p2, p3] = lotCorners(b), h = 0.9;
    for (const p of [p0, p1, p2, p0, p2, p3]) { pos.push(p.x, h, -p.y); rgba.push(col.r, col.g, col.b, a); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(rgba, 4));
  const lots = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide }));
  lots.renderOrder = 4;
  lots.frustumCulled = false;
  group.add(roads, lots);
  return { group, key };
}

export function disposeGroup(g: THREE.Group): void {
  for (const m of g.children as THREE.Mesh[]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
}
