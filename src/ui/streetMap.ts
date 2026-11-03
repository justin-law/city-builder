import type { V2 } from '../net/geometry';
import type { View } from '../render/view';
import { localPoint } from '../world/buildings';
import { coarseDepth, coarseWater } from '../world/water';
import type { World } from '../world/world';
import { baseReach, clampInset, clampSplit, coneWidth, dragInset, dragSplit, easePan, firstScale, isDrag, isTap, mapDpr, mapLayout, mapRotation, mapToWorld, panBy, worldToMap, type MapFrame } from './streetMapMath';
import './streetMap.css';

/**
 * Street View's little map: the streets round you with a blue arrow where you stand and a cone the way you look, as
 * on a phone in Google Maps. Under the picture on a phone held upright (the picture gets the rest of the screen), in
 * a bottom corner otherwise. It turns with you (or keeps north up), a tap on it goes to the road there, a drag moves it
 * to look elsewhere (until you move, or tap the button that brings it back), its handle sizes it, and it can be put
 * away. Land, buildings and roads are drawn once to a picture bigger than the map, which each frame only moves and
 * turns; that picture is drawn again when the world changes or you get near its edge.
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
/** A screen that is small to the hand: the corner map starts smaller (see insetFirst). */
const SMALL = matchMedia('(pointer: coarse), (max-height: 500px)');
/** You moved this far (metres) from where the map was last dragged: it comes back to you. */
const FOLLOW = 3;
/** The largest base picture (pixels across). */
const BASE_MAX = 2048;
/** While the map sweeps past, draw the base picture at most this often (ms): land shows at its edge meanwhile. */
const BASE_SWEEP = 400;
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
  private readonly backBtn: HTMLElement;
  private on = false;
  private split = false;
  private raf = 0;
  /** The map's size on the page (CSS pixels) and its backing pixels to each. */
  private w = 0;
  private h = 0;
  private dpr = 1;
  /** Pixels to the metre, for this layout on this screen. */
  private scale = 1;
  /** The size chosen with the handle (null: the first size): the corner map's in CSS pixels, the strip's as a share of the screen's height. Kept as chosen: only what is shown is held to the screen. */
  private inset: number | null = null;
  private strip: number | null = null;
  /** The pointer held on the map or on its handle. The events only note where it is: the frame loop acts on it, once a frame. */
  private hold: { kind: 'pan' | 'size'; id: number; x0: number; y0: number; t0: number; x: number; y: number; lastX: number; lastY: number; far: number; start: number } | null = null;
  /** How far the map's middle is from you (metres), where you stood when it was last dragged, and whether it is on its way back. */
  private readonly pan = { x: 0, y: 0 };
  private readonly anchor = { x: 0, y: 0 };
  private coming = false;
  private tickAt = 0;
  private readonly lies: MapFrame = { x: 0, y: 0, rot: 0, scale: 1, w: 0, h: 0 };
  /** The base picture: where it is centred, how many of its pixels to the metre, how far it reaches, and the state of the world it shows. */
  private cached: { x: number; y: number; k: number; scale: number; reach: number } | null = null;
  private baseAt = 0;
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
      const s = JSON.parse(localStorage.getItem(STORE) ?? '{}') as { northUp?: boolean; collapsed?: boolean; inset?: unknown; strip?: unknown };
      this.headingUp = !s.northUp;
      this.collapsed = !!s.collapsed;
      if (typeof s.inset === 'number') this.inset = s.inset;
      if (typeof s.strip === 'number') this.strip = s.strip;
    } catch { /* (no storage: the defaults) */ }
    const b = this.box;
    b.className = 'sm-map hidden';
    b.innerHTML = `
      <div class="sm-north" aria-hidden="true">N</div>
      <div class="sm-grip" title="Drag to size the map"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 3l9 9M9 3l4 4"/></svg></div>
      <button type="button" class="sm-back hidden" title="Back to where you are" aria-label="Back to where you are"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg></button>
      <div class="sm-tools">
        <button type="button" class="sm-turn" aria-label="Turn the map with you"><svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 3l7 17-7-4-7 4z"/></svg></button>
        <button type="button" class="sm-hide" title="Put the map away" aria-label="Put the map away"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg></button>
      </div>`;
    b.prepend(this.canvas);
    this.north = b.querySelector('.sm-north')!;
    this.turnBtn = b.querySelector('.sm-turn')!;
    this.backBtn = b.querySelector('.sm-back')!;
    this.opener.type = 'button';
    this.opener.className = 'sm-open hidden';
    this.opener.title = 'Show the map';
    this.opener.setAttribute('aria-label', 'Show the map');
    this.opener.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M9 4 3 6.5v14L9 18l6 2.5 6-2.5V4l-6 2.5zM9 4v14M15 6.5v14"/></svg>';
    parent.append(b, this.opener);

    this.turnBtn.addEventListener('click', () => { this.headingUp = !this.headingUp; this.save(); this.showTurn(); this.stale = true; });
    b.querySelector('.sm-hide')!.addEventListener('click', () => this.setCollapsed(true));
    this.opener.addEventListener('click', () => this.setCollapsed(false));
    this.backBtn.addEventListener('click', () => { this.coming = true; this.backBtn.classList.add('hidden'); });
    const held = (el: HTMLElement, kind: 'pan' | 'size') => {
      el.addEventListener('pointerdown', (e) => this.press(el, kind, e));
      el.addEventListener('pointermove', (e) => this.moved(e));
      el.addEventListener('pointerup', (e) => this.letGo(e, true));
      el.addEventListener('pointercancel', (e) => this.letGo(e, false));
      el.addEventListener('lostpointercapture', (e) => this.letGo(e, false));
    };
    held(this.canvas, 'pan');
    held(b.querySelector<HTMLElement>('.sm-grip')!, 'size');
    // (nothing done on the map reaches the map tools underneath, which listen on the window)
    for (const el of [b, this.opener]) for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'wheel']) el.addEventListener(t, (e) => e.stopPropagation());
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
    this.hold = null;
    document.body.classList.remove('sm-sizing');
    this.pan.x = this.pan.y = 0;
    this.coming = false;
    this.backBtn.classList.add('hidden');
  }

  private press(el: HTMLElement, kind: 'pan' | 'size', e: PointerEvent): void {
    if (this.hold || e.button !== 0) return; // (a second finger: one drag at a time)
    e.preventDefault();
    try { el.setPointerCapture(e.pointerId); } catch { /* (a pointer already gone) */ }
    document.body.classList.toggle('sm-sizing', kind === 'size');
    const start = kind === 'pan' ? 0 : this.split ? clampSplit(this.strip ?? NaN, innerHeight) : clampInset(this.inset ?? NaN, innerWidth, innerHeight, SMALL.matches);
    this.hold = { kind, id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: e.timeStamp, x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY, far: 0, start };
  }

  private moved(e: PointerEvent): void {
    const h = this.hold;
    if (!h || h.id !== e.pointerId) return;
    h.x = e.clientX;
    h.y = e.clientY;
    h.far = Math.max(h.far, Math.hypot(h.x - h.x0, h.y - h.y0));
  }

  private letGo(e: PointerEvent, up: boolean): void {
    const h = this.hold;
    if (!h || h.id !== e.pointerId) return;
    if (h.kind === 'size') {
      if (h.far > 0) this.applySize(h);
      this.hold = null;
      document.body.classList.remove('sm-sizing');
      if (h.far > 0) this.settle();
      return;
    }
    if (isDrag(h.far)) this.applyPan(h);
    this.hold = null;
    if (up && isTap(h.far, e.timeStamp - h.t0)) {
      const f = this.frame(), r = this.canvas.getBoundingClientRect();
      if (f) this.d.goTo(mapToWorld(f, { x: e.clientX - r.left, y: e.clientY - r.top }));
    }
  }

  /** The handle followed the pointer to here: size the map, and only the map (see settle). */
  private applySize(h: NonNullable<StreetMap['hold']>): void {
    if (h.x === h.lastX && h.y === h.lastY) return;
    h.lastX = h.x;
    h.lastY = h.y;
    if (this.split) this.strip = dragSplit(h.start, h.y - h.y0, innerHeight);
    else this.inset = dragInset(h.start, h.x - h.x0, h.y - h.y0, innerWidth, innerHeight, SMALL.matches);
    this.setSizes();
    this.measure();
  }

  /** The handle was let go: only now the picture takes up its new shape (that reallocates the whole view: it follows #game by itself) and the base picture is drawn for the new size. */
  private settle(): void {
    this.setSizes();
    this.save();
    this.cached = null;
    this.stale = true;
    this.drawnAt = 0; // (at once: the map's canvas was cleared if it changed size, and a phone's frame limit shouldn't show that)
  }

  /** The map followed the pointer to here. */
  private applyPan(h: NonNullable<StreetMap['hold']>): void {
    const s = this.d.view.street;
    if (!s || (h.x === h.lastX && h.y === h.lastY)) return;
    panBy(this.pan, h.x - h.lastX, h.y - h.lastY, mapRotation(this.headingUp, s.heading), this.scale);
    h.lastX = h.x;
    h.lastY = h.y;
    this.anchor.x = s.x;
    this.anchor.y = s.y;
    this.coming = false;
    this.stale = true;
    this.backBtn.classList.toggle('hidden', !this.pan.x && !this.pan.y);
  }

  /** Dragged away from you, the map stays while you stand, even as you look round; once you move it comes back. */
  private follow(sx: number, sy: number, dt: number): void {
    const p = this.pan;
    if (!p.x && !p.y) return;
    if (this.hold?.kind === 'pan') return;
    if (!this.coming && Math.hypot(sx - this.anchor.x, sy - this.anchor.y) > FOLLOW) { this.coming = true; this.backBtn.classList.add('hidden'); }
    if (this.coming && !easePan(p, dt)) this.coming = false;
    if (this.coming) this.stale = true;
  }

  /** The chosen sizes, held to this screen, for the page. The picture's share moves only when no handle is held (see settle). */
  private setSizes(): void {
    const inset = clampInset(this.inset ?? NaN, innerWidth, innerHeight, SMALL.matches), share = `${(clampSplit(this.strip ?? NaN, innerHeight) * 100).toFixed(2)}%`, body = document.body.style;
    this.parent.style.setProperty('--sm-size', `${inset}px`);
    body.setProperty('--sm-split', share);
    if (this.hold?.kind !== 'size') body.setProperty('--sm-game', share);
  }

  private setCollapsed(c: boolean): void {
    this.collapsed = c;
    this.save();
    this.layout();
  }

  private save(): void {
    try { localStorage.setItem(STORE, JSON.stringify({ northUp: !this.headingUp, collapsed: this.collapsed, inset: this.inset, strip: this.strip })); } catch { /* (no storage: this visit only) */ }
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
    this.scale = firstScale(l, innerWidth, innerHeight, SMALL.matches);
    this.setSizes();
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
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight, dpr = mapDpr(w, h, devicePixelRatio, TOUCH);
    if (w === this.w && h === this.h && dpr === this.dpr) return;
    this.w = w; this.h = h; this.dpr = dpr;
    if (!w || !h) return;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    if (this.hold?.kind !== 'size') this.cached = null; // (while being sized it makes do with the picture it has: see settle)
    this.stale = true;
  }

  /** How the map lies right now, or null with nothing to show. (The one object, filled in afresh: this runs every frame.) */
  private frame(): MapFrame | null {
    const s = this.d.view.street, f = this.lies;
    if (!s || !this.w || !this.h) return null;
    f.x = s.x + this.pan.x; f.y = s.y + this.pan.y;
    f.rot = mapRotation(this.headingUp, s.heading);
    f.scale = this.scale; f.w = this.w; f.h = this.h;
    return f;
  }

  private tick = (now: number): void => {
    this.raf = requestAnimationFrame(this.tick);
    if (now - this.drawnAt < FRAME) return;
    const s = this.d.view.street;
    if (!s) return;
    const dt = Math.min(0.1, (now - this.tickAt) / 1000), h = this.hold;
    this.tickAt = now;
    if (h?.kind === 'size') this.applySize(h);
    else if (h && isDrag(h.far)) this.applyPan(h);
    this.follow(s.x, s.y, dt);
    const f = this.frame();
    if (!f) return;
    if (now - this.checked > CHECK) {
      this.checked = now;
      const w = this.d.world, state = `${w.version}:${w.net.version}:${w.net.segs.size}:${w.buildings.size}:${w.buildingsKey()}`;
      if (state !== this.seen || this.waterChanged()) { this.seen = state; this.worldNew = true; }
    }
    // (news from the world waits until you stop moving: drawing the base picture is the one costly thing here)
    const was = this.drawn, eye = this.d.view.eye;
    if (this.worldNew && was.x === f.x && was.y === f.y) { this.worldNew = false; this.cached = null; }
    const c = this.cached;
    if (!c || c.scale !== f.scale || (Math.hypot(f.x - c.x, f.y - c.y) > MARGIN && (now - this.baseAt > BASE_SWEEP || !(this.coming || h?.kind === 'pan')))) { this.drawBase(f); this.baseAt = now; this.stale = true; }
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

    // You, in the middle unless the map has been dragged.
    let cx = f.w / 2, cy = f.h / 2;
    if (this.pan.x || this.pan.y) { const m = worldToMap(f, s); cx = m.x; cy = m.y; }
    // The way you look, clockwise from the top of the map.
    const a = s.heading - f.rot, eye = this.d.view.eye;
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
