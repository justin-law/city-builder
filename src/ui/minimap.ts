import { MAP_HALF } from '../config';
import type { View } from '../render/view';
import { PLOT } from '../world/plots';
import { coarseDepth } from '../world/water';
import type { World } from '../world/world';

/**
 * The region at a glance, north up: water, roads, whose land is whose, and
 * where the camera is looking. Click or drag on it to go there.
 */
export class Minimap {
  private readonly base: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D;
  private stale = true;
  private size: number;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly world: World, private readonly view: View, private readonly moved: () => void) {
    this.size = canvas.width;
    this.base = document.createElement('canvas');
    this.base.width = this.base.height = this.size;
    this.g = canvas.getContext('2d')!;
    const go = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * 2 - 1, y = ((e.clientY - r.top) / r.height) * 2 - 1;
      view.target = { x: Math.max(-1, Math.min(1, x)) * MAP_HALF, y: -Math.max(-1, Math.min(1, y)) * MAP_HALF };
      view.updateCamera();
      view.invalidate();
      this.moved();
      this.draw();
    };
    canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); go(e); });
    canvas.addEventListener('pointermove', (e) => { if (e.buttons || e.pointerType === 'touch') go(e); });
  }

  /** Draw at this many screen pixels across (in device pixels, and at least twice as many, so it stays sharp at any size). */
  setSize(css: number): void {
    const size = Math.round(css * Math.max(2, Math.min(3, globalThis.devicePixelRatio || 1)));
    if (size === this.size && this.canvas.width === size) { this.draw(); return; }
    this.size = size;
    this.canvas.width = this.canvas.height = this.size;
    this.base.width = this.base.height = this.size;
    this.stale = true;
    this.draw();
  }

  /** The world changed: redraw the map itself next time. */
  invalidate(): void {
    this.stale = true;
  }

  private px = (v: number) => ((v + MAP_HALF) / (MAP_HALF * 2)) * this.size;
  private py = (v: number) => ((MAP_HALF - v) / (MAP_HALF * 2)) * this.size;

  private drawBase(): void {
    const S = this.size, g = this.base.getContext('2d')!, w = this.world;
    // Land and water, from the coarse copy of the field the game uses (so terraforming shows, and no part of a big map is worked out just for this).
    const N = 176, img = g.createImageData(N, N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const d = coarseDepth(-MAP_HALF + ((i + 0.5) / N) * MAP_HALF * 2, MAP_HALF - ((j + 0.5) / N) * MAP_HALF * 2);
      const c = d > 9 ? [63, 150, 210] : d > 0 ? [108, 196, 228] : d > -7 ? [222, 208, 156] : [134, 186, 104];
      img.data.set([c[0], c[1], c[2], 255], (j * N + i) * 4);
    }
    const small = document.createElement('canvas');
    small.width = small.height = N;
    small.getContext('2d')!.putImageData(img, 0, 0);
    g.imageSmoothingEnabled = true;
    g.drawImage(small, 0, 0, S, S);
    // Land: yours, and other people's.
    const plots = w.plots;
    if (plots) {
      const side = (PLOT / (MAP_HALF * 2)) * S;
      for (const [k, who] of plots.owner) {
        const c = plots.corner(k);
        g.fillStyle = who === plots.me ? 'rgba(255, 244, 150, 0.6)' : 'rgba(190, 120, 220, 0.5)';
        g.fillRect(this.px(c.x), this.py(c.y + PLOT), side, side);
      }
    }
    // Built-up ground, then the roads over it.
    g.fillStyle = 'rgba(236, 228, 212, 0.9)';
    for (const b of w.buildings.values()) g.fillRect(this.px(b.ox + b.vx * b.d / 2) - 1, this.py(b.oy + b.vy * b.d / 2) - 1, 2.2, 2.2);
    g.lineCap = 'round';
    for (const pass of [0, 1]) {
      for (const s of w.net.segs.values()) {
        const big = s.type === 'highway' || s.type === 'ramp';
        if ((pass === 1) !== big) continue;
        const c = w.net.cubic(s);
        g.strokeStyle = big ? '#4d5560' : s.type === 'street' ? 'rgba(108, 112, 120, 0.75)' : '#6c7078';
        g.lineWidth = big ? 2.2 : s.type === 'street' ? 0.8 : 1.5;
        g.beginPath();
        g.moveTo(this.px(c.p0.x), this.py(c.p0.y));
        g.bezierCurveTo(this.px(c.p1.x), this.py(c.p1.y), this.px(c.p2.x), this.py(c.p2.y), this.px(c.p3.x), this.py(c.p3.y));
        g.stroke();
      }
    }
  }

  /** Draw the map with the camera's patch of ground on it. Cheap: call it a few times a second. */
  draw(): void {
    if (!this.size || !this.canvas.getClientRects().length) return; // hidden (a phone with the map closed), or sized while the window had no size
    if (this.stale) { this.stale = false; this.drawBase(); }
    const g = this.g, b = this.view.groundBounds();
    g.clearRect(0, 0, this.size, this.size);
    g.drawImage(this.base, 0, 0);
    const x0 = this.px(b.x0), x1 = this.px(b.x1), y0 = this.py(b.y1), y1 = this.py(b.y0);
    const w = Math.max(8, x1 - x0), h = Math.max(8, y1 - y0), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    g.lineWidth = 3;
    g.strokeStyle = 'rgba(47, 58, 76, 0.55)';
    g.strokeRect(cx - w / 2, cy - h / 2, w, h);
    g.lineWidth = 1.6;
    g.strokeStyle = '#fff';
    g.strokeRect(cx - w / 2, cy - h / 2, w, h);
  }
}
