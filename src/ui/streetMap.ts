import type { V2 } from '../net/geometry';
import type { View } from '../render/view';
import { localPoint } from '../world/buildings';
import { coarseDepth, coarseWater } from '../world/water';
import type { World } from '../world/world';
import { baseReach, coneWidth, mapLayout, mapRotation, mapScale, mapToWorld, type MapFrame } from './streetMapMath';
import './streetMap.css';

/**
 * Street View's little map: the streets round you with a blue arrow where you stand and a cone the way you look, as
 * on a phone in Google Maps. Under the picture on a phone held upright (the picture gets the rest of the screen), in
 * a bottom corner otherwise. It turns with you (or keeps north up), a tap on it goes to the road there, and it can be
 * put away. Land, buildings and roads are drawn once to a picture bigger than the map, which each frame only moves
 * and turns; that picture is drawn again when the world changes or you walk near its edge.
 */

export interface StreetMapDeps {
  world: World;
  view: View;
  /** Go to the road nearest this point on the ground. */
  goTo(p: V2): void;
}

const STORE = 'oml-street-map';
/** How far you walk (metres) before the base picture is drawn again. */
const MARGIN = 200;
/** A phone: draw the map at most this often (ms), and look for changes in the world this often (the frame rate is the picture's). */
const TOUCH = matchMedia('(pointer: coarse)').matches;
const FRAME = TOUCH ? 66 : 0;
const CHECK = TOUCH ? 3000 : 1000;
/** The largest base picture (pixels across). */
const BASE_MAX = 2048;
const LAND = '#e9ebe1';
/** How roads are drawn, widest last: true to their width, but never thinner than `min` (CSS pixels). */
const ROAD: Record<string, { rank: number; min: number; fill: string; edge: string }> = {
  street: { rank: 0, min: 2.5, fill: '#ffffff', edge: '#c3c6cc' },
  ring: { rank: 1, min: 2.5, fill: '#ffffff', edge: '#c3c6cc' },
  avenue: { rank: 2, min: 3.5, fill: '#ffffff', edge: '#b4b8c0' },
  stroad: { rank: 3, min: 4, fill: '#fff6d8', edge: '#d3c28c' },
  ramp: { rank: 4, min: 3, fill: '#f7cf79', edge: '#d39f3c' },
  highway: { rank: 5, min: 6, fill: '#f5bf55', edge: '#c98f2c' },
};

export class StreetMap {
  private readonly box = document.createElement('div');
  private readonly opener = document.createElement('button');
  private readonly canvas = document.createElement('canvas');
  private readonly base = document.createElement('canvas');
  private readonly north: HTMLElement;
  private readonly turnBtn: HTMLElement;
  private on = false;
  private split = false;
  private raf = 0;
  /** The map's size on the page (CSS pixels) and its backing pixels to each. */
  private w = 0;
  private h = 0;
  private dpr = 1;
  /** The base picture: where it is centred, how many of its pixels to the metre, how far it reaches, and the state of the world it shows. */
  private cached: { x: number; y: number; k: number; scale: number; reach: number } | null = null;
  private seen = '';
  private worldNew = false;
  private checked = 0;
  /** What the map last drew, to skip frames with nothing new (stale forces a draw), and when. */
  private drawn = { x: 0, y: 0, heading: 0, fov: 0, aspect: 0 };
  private stale = true;
  private drawnAt = 0;
  private headingUp = true;
  private collapsed = false;

  constructor(private readonly parent: HTMLElement, private readonly d: StreetMapDeps) {
    try {
      const s = JSON.parse(localStorage.getItem(STORE) ?? '{}') as { northUp?: boolean; collapsed?: boolean };
      this.headingUp = !s.northUp;
      this.collapsed = !!s.collapsed;
    } catch { /* (no storage: the defaults) */ }
    const b = this.box;
    b.className = 'sm-map hidden';
    b.innerHTML = `
      <div class="sm-north" aria-hidden="true">N</div>
      <div class="sm-tools">
        <button type="button" class="sm-turn" aria-label="Turn the map with you"><svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 3l7 17-7-4-7 4z"/></svg></button>
        <button type="button" class="sm-hide" title="Put the map away" aria-label="Put the map away"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg></button>
      </div>`;
    b.prepend(this.canvas);
    this.north = b.querySelector('.sm-north')!;
    this.turnBtn = b.querySelector('.sm-turn')!;
    this.opener.type = 'button';
    this.opener.className = 'sm-open hidden';
    this.opener.title = 'Show the map';
    this.opener.setAttribute('aria-label', 'Show the map');
    this.opener.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M9 4 3 6.5v14L9 18l6 2.5 6-2.5V4l-6 2.5zM9 4v14M15 6.5v14"/></svg>';
    parent.append(b, this.opener);

    this.turnBtn.addEventListener('click', () => { this.headingUp = !this.headingUp; this.save(); this.showTurn(); this.stale = true; });
    b.querySelector('.sm-hide')!.addEventListener('click', () => this.setCollapsed(true));
    this.opener.addEventListener('click', () => this.setCollapsed(false));
    this.canvas.addEventListener('click', (e) => {
      const f = this.frame(), r = this.canvas.getBoundingClientRect();
      if (f) this.d.goTo(mapToWorld(f, { x: e.clientX - r.left, y: e.clientY - r.top }));
    });
    // (nothing done on the map reaches the map tools underneath, which listen on the window)
    for (const el of [b, this.opener]) for (const t of ['pointerdown', 'pointermove', 'pointerup', 'wheel']) el.addEventListener(t, (e) => e.stopPropagation());
    new ResizeObserver(() => this.measure()).observe(this.canvas);
    window.addEventListener('resize', () => { if (this.on) this.layout(); });
    this.showTurn();
  }

  /** Street View came on. */
  show(): void {
    this.on = true;
    this.stale = true;
    this.layout();
  }

  /** Street View went off. */
  hide(): void {
    this.on = false;
    this.run(false);
    this.box.classList.add('hidden');
    this.setSplit(false);
    this.cached = null; // (the world goes on changing: a fresh picture next time)
  }

  private setCollapsed(c: boolean): void {
    this.collapsed = c;
    this.save();
    this.layout();
  }

  private save(): void {
    try { localStorage.setItem(STORE, JSON.stringify({ northUp: !this.headingUp, collapsed: this.collapsed })); } catch { /* (no storage: this visit only) */ }
  }

  private showTurn(): void {
    const label = this.headingUp ? 'The map turns with you: tap for north up' : 'North is up: tap to turn the map with you';
    this.turnBtn.title = label;
    this.turnBtn.setAttribute('aria-pressed', String(this.headingUp));
    this.north.classList.toggle('hidden', !this.headingUp);
  }

  /** Share the screen as the window's shape says: the view is told at once, so the picture never has the old shape. */
  private layout(): void {
    const l = mapLayout(innerWidth, innerHeight, this.collapsed);
    this.parent.classList.toggle('sm-split', l === 'split');
    this.parent.classList.toggle('sm-inset', l === 'inset');
    this.parent.classList.toggle('sm-closed', l === 'closed');
    this.box.classList.toggle('hidden', l === 'closed');
    this.opener.classList.toggle('hidden', l !== 'closed');
    this.setSplit(l === 'split');
    this.measure();
    this.run(l !== 'closed'); // (put away, it costs nothing)
  }

  private run(on: boolean): void {
    if (on && !this.raf) { this.stale = true; this.raf = requestAnimationFrame(this.tick); }
    else if (!on && this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; }
  }

  private setSplit(on: boolean): void {
    if (on === this.split) return;
    this.split = on;
    document.body.classList.toggle('street-split', on);
    this.d.view.resize();
  }

  private measure(): void {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
    if (w === this.w && h === this.h && dpr === this.dpr) return;
    this.w = w; this.h = h; this.dpr = dpr;
    if (!w || !h) return;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.cached = null;
    this.stale = true;
  }

  /** How the map lies right now, or null with nothing to show. */
  private frame(): MapFrame | null {
    const s = this.d.view.street;
    if (!s || !this.w || !this.h) return null;
    return { x: s.x, y: s.y, rot: mapRotation(this.headingUp, s.heading), scale: mapScale(this.w, this.h), w: this.w, h: this.h };
  }

  private tick = (now: number): void => {
    this.raf = requestAnimationFrame(this.tick);
    if (now - this.drawnAt < FRAME) return;
    const f = this.frame(), s = this.d.view.street;
    if (!f || !s) return;
    if (now - this.checked > CHECK) {
      this.checked = now;
      const w = this.d.world, state = `${w.version}:${w.net.version}:${w.net.segs.size}:${w.buildings.size}:${w.buildingsKey()}`;
      if (state !== this.seen || this.waterChanged()) { this.seen = state; this.worldNew = true; }
    }
    // (news from the world waits until you stop moving: drawing the base picture is the one costly thing here)
    const was = this.drawn, eye = this.d.view.eye;
    if (this.worldNew && was.x === f.x && was.y === f.y) { this.worldNew = false; this.cached = null; }
    const c = this.cached;
    if (!c || c.scale !== f.scale || Math.hypot(f.x - c.x, f.y - c.y) > MARGIN) { this.drawBase(f); this.stale = true; }
    if (!this.stale && was.x === f.x && was.y === f.y && was.heading === s.heading && was.fov === eye.fov && was.aspect === eye.aspect) return;
    this.stale = false;
    was.x = f.x; was.y = f.y; was.heading = s.heading; was.fov = eye.fov; was.aspect = eye.aspect;
    this.drawnAt = now;
    this.draw(f);
  };

  private water: unknown = null;
  private waterChanged(): boolean {
    const f = coarseWater().f, was = this.water;
    this.water = f;
    return was !== f;
  }

  /** The picture that each frame moves and turns: north up, centred on `f`, reaching past the map's corners. */
  private drawBase(f: MapFrame): void {
    const reach = baseReach(f.w, f.h, f.scale, MARGIN), want = 2 * reach * f.scale * Math.min(2, this.dpr);
    const size = Math.min(BASE_MAX, Math.ceil(want)), k = size / (2 * reach), B = this.base;
    if (B.width !== size) B.width = B.height = size;
    const g = B.getContext('2d')!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    // Land and water, from the coarse copy of the field (see Minimap).
    const N = 96, small = document.createElement('canvas');
    small.width = small.height = N;
    const sg = small.getContext('2d')!, img = sg.createImageData(N, N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const d = coarseDepth(f.x - reach + ((i + 0.5) / N) * 2 * reach, f.y + reach - ((j + 0.5) / N) * 2 * reach);
      const c = d > 9 ? [139, 197, 236] : d > 0 ? [168, 214, 240] : d > -7 ? [240, 232, 200] : [233, 235, 225];
      img.data.set([c[0], c[1], c[2], 255], (j * N + i) * 4);
    }
    sg.putImageData(img, 0, 0);
    g.fillStyle = LAND;
    g.fillRect(0, 0, size, size);
    g.imageSmoothingEnabled = true;
    g.drawImage(small, 0, 0, size, size);
    // From here on in metres on the ground, y north.
    g.setTransform(k, 0, 0, -k, size / 2 - f.x * k, size / 2 + f.y * k);
    this.drawBuildings(g, f, reach);
    this.drawRoads(g, f, reach);
    this.cached = { x: f.x, y: f.y, k, scale: f.scale, reach };
  }

  private drawBuildings(g: CanvasRenderingContext2D, f: MapFrame, reach: number): void {
    g.fillStyle = '#d6d3ca';
    g.beginPath();
    const quad = (q: V2[]) => { g.moveTo(q[0].x, q[0].y); for (let i = 1; i < q.length; i++) g.lineTo(q[i].x, q[i].y); g.closePath(); };
    const far = reach + 80;
    for (const b of this.d.world.buildings.values()) {
      if (Math.abs(b.ox - f.x) > far || Math.abs(b.oy - f.y) > far) continue;
      for (const r of b.blocks) if ((r.y0 ?? 0) === 0 && r.h >= 2.5) quad([localPoint(b, r.u - r.w / 2, r.v - r.d / 2), localPoint(b, r.u + r.w / 2, r.v - r.d / 2), localPoint(b, r.u + r.w / 2, r.v + r.d / 2), localPoint(b, r.u - r.w / 2, r.v + r.d / 2)]);
    }
    g.fill();
  }

  private drawRoads(g: CanvasRenderingContext2D, f: MapFrame, reach: number): void {
    const net = this.d.world.net;
    const segs = net.segsIn(f.x - reach, f.y - reach, f.x + reach, f.y + reach).sort((a, b) => (ROAD[a.type]?.rank ?? 0) - (ROAD[b.type]?.rank ?? 0));
    g.lineCap = 'round';
    g.lineJoin = 'round';
    const px = 1 / f.scale; // (a CSS pixel on the map, in metres)
    const stroke = (edge: boolean) => {
      for (const s of segs) {
        const st = ROAD[s.type] ?? ROAD.street, width = Math.max(net.halfWidth(s) * 2, st.min * px);
        const c = net.cubic(s);
        g.setLineDash(s.tunnel ? [8 * px, 6 * px] : []);
        g.globalAlpha = s.tunnel ? 0.55 : 1;
        g.strokeStyle = edge ? st.edge : st.fill;
        g.lineWidth = edge ? width + 2 * px : width;
        g.beginPath();
        g.moveTo(c.p0.x, c.p0.y);
        g.bezierCurveTo(c.p1.x, c.p1.y, c.p2.x, c.p2.y, c.p3.x, c.p3.y);
        g.stroke();
      }
      g.setLineDash([]);
      g.globalAlpha = 1;
    };
    stroke(true);
    stroke(false);
  }

  /** The base picture moved and turned, then the cone and the arrow over it. */
  private draw(f: MapFrame): void {
    const g = this.canvas.getContext('2d')!, c = this.cached!, s = this.d.view.street!, dpr = this.dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = LAND;
    g.fillRect(0, 0, f.w, f.h);
    g.save();
    g.translate(f.w / 2, f.h / 2);
    g.rotate(-f.rot);
    g.translate(f.scale * (c.x - f.x), -f.scale * (c.y - f.y));
    g.scale(f.scale / c.k, f.scale / c.k);
    g.drawImage(this.base, -this.base.width / 2, -this.base.height / 2);
    g.restore();
    if (this.headingUp) this.north.style.transform = `rotate(${(-f.rot * 180) / Math.PI}deg)`;

    // The way you look, clockwise from the top of the map.
    const a = s.heading - f.rot, cx = f.w / 2, cy = f.h / 2, eye = this.d.view.eye;
    const half = Math.min(1.3, coneWidth(eye.fov, eye.aspect) / 2), far = Math.min(f.w, f.h) * 0.46;
    const up = a - Math.PI / 2, fade = g.createRadialGradient(cx, cy, 4, cx, cy, far);
    fade.addColorStop(0, 'rgba(26, 115, 232, 0.5)');
    fade.addColorStop(1, 'rgba(26, 115, 232, 0.08)');
    g.fillStyle = fade;
    g.beginPath();
    g.moveTo(cx, cy);
    g.arc(cx, cy, far, up - half, up + half);
    g.closePath();
    g.fill();

    // You: a blue disc with a white edge and a white arrow on it.
    const r = Math.max(7, Math.min(10, Math.min(f.w, f.h) / 16));
    g.save();
    g.translate(cx, cy);
    g.shadowColor = 'rgba(0, 0, 0, 0.35)';
    g.shadowBlur = 4;
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(0, 0, r + 2, 0, Math.PI * 2);
    g.fill();
    g.shadowBlur = 0;
    g.fillStyle = '#1a73e8';
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.fill();
    g.rotate(a);
    g.fillStyle = '#fff';
    g.beginPath();
    g.moveTo(0, -r * 0.68);
    g.lineTo(r * 0.52, r * 0.5);
    g.lineTo(0, r * 0.22);
    g.lineTo(-r * 0.52, r * 0.5);
    g.closePath();
    g.fill();
    g.restore();
  }
}
