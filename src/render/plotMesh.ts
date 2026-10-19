import * as THREE from 'three';
import { MAP_HALF } from '../config';
import { PLOT, SHARED, SHARED_CORRIDOR, type PlotClass, type Plots } from '../world/plots';

const CLASS_TINT: Record<PlotClass, number | null> = { core: 0xf0b541, inner: 0x5a9fd8, suburb: null };
const THEIRS = 0xd9a6e8; // other players' land
const MINE = 0xfff3c4, GOOD = 0x58c4ff, BAD = 0xff5544;
export const SHARED_ROAD_TINT = 0xff7a2e; // the shared roads, while claiming

/**
 * Plot borders drawn over the map: the land you hold (always), and while
 * claiming land the whole grid, a tint for the downtown and inner-ring plots,
 * the shared roads (their whole corridor, drawn over bridges and highways too),
 * and the plot under the cursor. Lines are flat strips `line` metres wide, so
 * the caller can keep them a couple of pixels wide at any zoom.
 */
export function buildPlotOverlay(plots: Plots, opts: { grid: boolean; hover: number; hoverOk: boolean; line: number }): THREE.Group {
  const group = new THREE.Group();
  const fills = new Map<number, number[]>(); // colour -> triangle positions
  const strips = new Map<number, number[]>();
  const push = (m: Map<number, number[]>, color: number, x0: number, y0: number, x1: number, y1: number, h: number) => {
    const a = m.get(color) ?? m.set(color, []).get(color)!;
    a.push(x0, h, -y0, x1, h, -y0, x1, h, -y1, x0, h, -y0, x1, h, -y1, x0, h, -y1);
  };
  const border = (k: number, color: number, w: number, h: number) => {
    const c = plots.corner(k), x0 = c.x, y0 = c.y, x1 = c.x + PLOT, y1 = c.y + PLOT;
    push(strips, color, x0, y0, x1, y0 + w, h); push(strips, color, x0, y1 - w, x1, y1, h);
    push(strips, color, x0, y0, x0 + w, y1, h); push(strips, color, x1 - w, y0, x1, y1, h);
  };
  if (opts.grid) {
    const w = opts.line * 0.5;
    for (let v = -MAP_HALF; v <= MAP_HALF; v += PLOT) {
      push(strips, 0xffffff, -MAP_HALF, v - w / 2, MAP_HALF, v + w / 2, 0.5);
      push(strips, 0xffffff, v - w / 2, -MAP_HALF, v + w / 2, MAP_HALF, 0.5);
    }
    for (let k = 0; k < plots.count; k++) {
      const tint = CLASS_TINT[plots.classOf(k)];
      if (tint !== null) { const c = plots.corner(k); push(fills, tint, c.x, c.y, c.x + PLOT, c.y + PLOT, 0.45); }
    }
    for (const k of plots.owned) { const c = plots.corner(k); push(fills, MINE, c.x, c.y, c.x + PLOT, c.y + PLOT, 0.47); }
    for (const [k, who] of plots.owner) if (who !== plots.me) { const c = plots.corner(k); push(fills, THEIRS, c.x, c.y, c.x + PLOT, c.y + PLOT, 0.47); }
    if (opts.hover >= 0 && !plots.owned.has(opts.hover)) {
      const c = plots.corner(opts.hover), col = opts.hoverOk ? GOOD : BAD;
      push(fills, col, c.x, c.y, c.x + PLOT, c.y + PLOT, 0.49);
      border(opts.hover, col, opts.line, 0.56);
    }
    // The shared roads, as wide as the corridor that counts as one (plots.shared).
    const pos: number[] = [], half = Math.max(SHARED_CORRIDOR, opts.line * 2);
    for (const line of SHARED.lines) for (let i = 0; i < line.length - 1; i++) {
      const a = line[i], b = line[i + 1], L = Math.hypot(b.x - a.x, b.y - a.y);
      if (!L) continue;
      const nx = ((a.y - b.y) / L) * half, ny = ((b.x - a.x) / L) * half, h = 0.6;
      const q = [[a.x + nx, a.y + ny], [b.x + nx, b.y + ny], [b.x - nx, b.y - ny], [a.x - nx, a.y - ny]];
      for (const k of [0, 1, 2, 0, 2, 3]) pos.push(q[k][0], h, -q[k][1]);
    }
    if (pos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: SHARED_ROAD_TINT, transparent: true, opacity: 0.6, depthWrite: false, depthTest: false, side: THREE.DoubleSide }));
      mesh.renderOrder = 5;
      mesh.frustumCulled = false;
      group.add(mesh);
    }
  }
  for (const k of plots.owned) border(k, MINE, opts.line, 0.54);
  for (const [k, who] of plots.owner) if (who !== plots.me) border(k, THEIRS, opts.line * 0.8, 0.53);
  const add = (m: Map<number, number[]>, opacity: number) => {
    for (const [color, pos] of m) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide }));
      mesh.renderOrder = 4;
      mesh.frustumCulled = false;
      group.add(mesh);
    }
  };
  add(fills, 0.22);
  add(strips, opts.grid ? 0.55 : 0.8);
  return group;
}
