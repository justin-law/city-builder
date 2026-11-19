import type { V2 } from '../net/geometry';
import { CAMERA_ICON } from './photoLayer';
import type { View } from '../render/view';
import type { World } from '../world/world';
import { alongRoad, dropAt, spotPose, towardsB, turnBetween, walk, type RoadSpot } from '../input/streetWalk';
import { StreetMap } from './streetMap';
import { wheelZoomFactor } from '../input/wheelZoom';

/**
 * Street View: drop the little person (the Pegman button) onto a road and see the city from the street, as a person
 * standing in it would. Drag to look round; walk along the road with the arrows (or W / S, the arrow keys); click or
 * tap the road ahead to go there; at a junction the walk carries on along the road nearest the way you face.
 * Leave with the back button or Escape: the map comes back where you stood, facing the way you looked.
 *
 * While it is on it has the screen to itself: it catches the pointer, the wheel and the keys before the map's
 * tools do (window listeners in the capture phase), and body.street hides the rest of the interface.
 */

export interface StreetDeps {
  world: World;
  view: View;
  message(text: string, bad?: boolean): void;
  /** Street View came on or went off. */
  onChange?(on: boolean): void;
  /** The camera button: take a photo of what the eye sees (photoLayer.ts). */
  photo?(): void;
}

/** Walking speed (metres a second; Shift runs). */
const WALK = 14, RUN = 40;
/** Turning with the keys (radians a second). */
const TURN = 1.8;
/** How far up and down the eye may look (radians). */
const LOOK_MAX = 1.2;
/** A click or tap on the road goes at most this far (metres): further than that, it walks there in a few hops. */
const HOP_MAX = 120;
/** A tap on the road in the picture finds a road this near it (metres beyond its edge); a tap on the little map, a blunter thing, this near. */
const TAP_REACH = 12, MAP_REACH = 45;

export class StreetView {
  private root = document.createElement('div');
  private at: RoadSpot | null = null;
  /** Walking: which way along the road (towards its node b), for the key or button held (1 forwards, -1 back), set when it is pressed. */
  private way = { toB: true, go: 0 };
  /** How far the road has turned under the walk that the eye has yet to turn with it (radians: it turns smoothly, not all at once at a corner). */
  private pending = 0;
  /** The pointer held down on the picture: dragging looks round, a tap goes to the spot tapped. */
  private drag: { id: number; x: number; y: number; moved: boolean } | null = null;
  private keys = new Set<string>();
  /** The arrow buttons held down (a phone): 1 forwards, -1 backwards. */
  private held = 0;
  /** Gliding to a tapped spot: from where, to where, and how far through (0 to 1). */
  private glide: { from: { x: number; y: number; h: number }; to: RoadSpot; heading: number; k: number } | null = null;
  private raf = 0;
  private last = 0;
  /** Waiting for a tap on the map to drop in (the Pegman button tapped, not dragged). */
  private picking = false;
  private compass: HTMLElement;
  /** The little map of the streets round you. */
  private map: StreetMap;

  constructor(private readonly d: StreetDeps) {
    const r = this.root;
    r.id = 'street';
    r.className = 'hidden';
    r.innerHTML = `
      <button type="button" class="st-back" title="Back to the map (Esc)"><svg viewBox="0 0 24 24" class="line"><path d="M15 5l-7 7 7 7"/></svg><span>Back to map</span></button>
      <div class="st-compass" title="The way you face"><svg viewBox="0 0 24 24"><path d="M12 3 15.5 12h-7z" fill="#d9483b"/><path d="M12 21 8.5 12h7z" fill="#9aa3b1"/></svg></div>
      <button type="button" class="st-cam" title="Take a photo of this view, to pin on the map or keep" aria-label="Take a photo">${CAMERA_ICON}</button>
      <div class="st-walk">
        <button type="button" class="st-go" data-go="1" title="Walk forwards (W or Up)" aria-label="Forwards"><svg viewBox="0 0 24 24" class="line"><path d="M6 15l6-6 6 6"/></svg></button>
        <button type="button" class="st-go" data-go="-1" title="Walk backwards (S or Down)" aria-label="Backwards"><svg viewBox="0 0 24 24" class="line"><path d="M6 9l6 6 6-6"/></svg></button>
      </div>
      <p class="st-hint"><span class="nocoarse">Drag to look round · W / S or the arrow keys to walk · click the road to go there · Esc to leave</span><span class="coarse">Drag to look round · tap the road to go there</span></p>`;
    document.body.appendChild(r);
    this.map = new StreetMap(r, { world: d.world, view: d.view, goTo: (p) => { if (!this.goTo(p, MAP_REACH)) d.message('No road near there.', true); } });
    this.compass = r.querySelector('.st-compass svg')!;
    r.querySelector('.st-back')!.addEventListener('click', () => this.exit());
    r.querySelector('.st-cam')!.addEventListener('click', () => this.d.photo?.());
    r.querySelectorAll<HTMLElement>('.st-go').forEach((b) => {
      const go = Number(b.dataset.go);
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch { /* (a pointer already gone) */ } this.held = go; this.wake(); });
      const stop = () => { if (this.held === go) this.held = 0; };
      b.addEventListener('pointerup', stop);
      b.addEventListener('pointercancel', stop);
      b.addEventListener('lostpointercapture', stop);
    });

    // (capture phase on the window: these run before the map's tools hear anything, and keep it from them)
    const canvas = d.view.renderer.domElement;
    window.addEventListener('pointerdown', (e) => {
      if (e.target !== canvas) return;
      if (this.picking) { e.stopImmediatePropagation(); e.preventDefault(); this.picking = false; document.body.classList.remove('street-pick'); this.dropAtScreen(e.clientX, e.clientY); return; }
      if (!this.on) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      if (this.drag) return; // (a second finger: one look at a time)
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
      try { canvas.setPointerCapture(e.pointerId); } catch { /* (a pointer already gone) */ }
    }, true);
    window.addEventListener('pointermove', (e) => {
      if (!this.on) return;
      if (e.target === canvas || this.drag) e.stopImmediatePropagation();
      const g = this.drag;
      if (!g || g.id !== e.pointerId) return;
      const dx = e.clientX - g.x, dy = e.clientY - g.y;
      if (!g.moved && Math.hypot(dx, dy) < 6) return;
      g.moved = true;
      g.x = e.clientX; g.y = e.clientY;
      // (the picture follows the hand: dragging right brings what was on the left into view)
      const k = ((d.view.eye.fov * Math.PI) / 180) / Math.max(1, canvas.clientHeight);
      const s = d.view.street!;
      this.glide = null;
      d.view.setStreet({ heading: s.heading - dx * k, look: Math.max(-LOOK_MAX, Math.min(LOOK_MAX, s.look + dy * k)) });
      d.view.invalidate();
      this.showCompass();
    }, true);
    const up = (e: PointerEvent) => {
      if (!this.on) return;
      const g = this.drag;
      if (e.target === canvas || g) e.stopImmediatePropagation();
      if (!g || g.id !== e.pointerId) return;
      this.drag = null;
      if (!g.moved && e.type === 'pointerup') this.goToScreen(e.clientX, e.clientY);
    };
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    window.addEventListener('wheel', (e) => {
      if (!this.on || e.target !== canvas) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      // The wheel zooms the eye in and out (a narrower or wider view).
      d.view.streetFov = Math.max(25, Math.min(85, d.view.streetFov * wheelZoomFactor(e, 1.1, window.innerHeight)));
      d.view.updateCamera();
      d.view.invalidate();
    }, { capture: true, passive: false });
    window.addEventListener('keydown', (e) => {
      if (this.picking && e.key === 'Escape') { this.cancelPick(); e.stopImmediatePropagation(); return; }
      if (!this.on) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      e.stopImmediatePropagation();
      if (e.key === 'Escape') { this.exit(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      this.keys.add(e.key.toLowerCase());
      if (e.key === 'Shift') this.keys.add('shift');
      if (e.key.startsWith('Arrow') || e.key === ' ') e.preventDefault();
      this.wake();
    }, true);
    window.addEventListener('keyup', (e) => { this.keys.delete(e.key.toLowerCase()); if (e.key === 'Shift') this.keys.delete('shift'); }, true);
    window.addEventListener('blur', () => { this.keys.clear(); this.held = 0; });
  }

  get on(): boolean {
    return !!this.d.view.street;
  }

  /** The Pegman button was tapped (not dragged): the next tap on the map drops in there. */
  pick(): void {
    if (this.on) return;
    this.picking = true;
    document.body.classList.add('street-pick');
    this.d.message('Street View: tap a road to see it from the street.');
  }

  cancelPick(): void {
    this.picking = false;
    document.body.classList.remove('street-pick');
  }

  /** Drop in at a point on the screen (where the Pegman was let go, or the tap after picking it). */
  dropAtScreen(sx: number, sy: number): boolean {
    const p = this.d.view.pick(sx, sy);
    return p ? this.enter(p) : false;
  }

  /** Drop in on the road nearest p, facing along it the way the map faces. Says so and returns false off the roads. */
  enter(p: V2, heading = -this.d.view.yaw): boolean {
    const net = this.d.world.net, at = dropAt(net, p);
    const pose = at && spotPose(net, at);
    if (!at || !pose) { this.d.message('Street View needs a road: drop the little person onto one.', true); return false; }
    this.at = at;
    this.glide = null;
    this.pending = 0;
    this.way.go = 0;
    this.d.view.streetFov = 70;
    this.d.view.enterStreet({ x: pose.p.x, y: pose.p.y, h: pose.h, heading: alongRoad(net, at, heading), look: -0.05 });
    document.body.classList.add('street');
    this.root.classList.remove('hidden');
    this.map.show();
    this.showCompass();
    this.d.view.invalidate();
    this.d.onChange?.(true);
    this.wake();
    return true;
  }

  exit(): void {
    if (!this.on) return;
    this.d.view.exitStreet();
    this.at = null;
    this.drag = null;
    this.glide = null;
    this.held = 0;
    this.keys.clear();
    document.body.classList.remove('street');
    this.root.classList.add('hidden');
    this.map.hide();
    this.d.view.invalidate();
    this.d.onChange?.(false);
  }

  /** A tap on the picture: go to the spot on the road there (or the road nearest it), facing on the way. */
  private goToScreen(sx: number, sy: number): void {
    const v = this.d.view, s = v.street!;
    const p = v.pick(sx, sy, Math.max(0, s.h - 2.5)); // (the road's own height: on a bridge, the deck)
    if (!p) return;
    const dx = p.x - s.x, dy = p.y - s.y, far = Math.hypot(dx, dy);
    if (far < 1) return;
    const k = Math.min(1, HOP_MAX / far);
    this.goTo({ x: s.x + dx * k, y: s.y + dy * k }, TAP_REACH);
  }

  /** Glide to the road nearest q (within `reach` of its edge), facing on the way; false with no road that near. */
  private goTo(q: V2, reach: number): boolean {
    const s = this.d.view.street;
    if (!s) return false;
    const net = this.d.world.net, to = dropAt(net, q, reach);
    if (!to) return false;
    // (keep looking the way you look, unless the spot is behind or beside you: then turn to face along the road, going there)
    const toward = Math.atan2(q.x - s.x, q.y - s.y);
    const heading = Math.abs(turnBetween(s.heading, toward)) < Math.PI / 3 ? s.heading : alongRoad(net, to, toward);
    this.glide = { from: { x: s.x, y: s.y, h: s.h }, to, heading, k: 0 };
    this.wake();
    return true;
  }

  private showCompass(): void {
    const s = this.d.view.street;
    if (s) this.compass.style.transform = `rotate(${(-s.heading * 180) / Math.PI}deg)`;
  }

  /** Run the frame loop while something moves (keys or buttons held, a glide), and stop it when nothing does. */
  private wake(): void {
    if (this.raf) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  private tick = (now: number): void => {
    this.raf = 0;
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (this.on && this.step(dt)) { this.d.view.invalidate(); this.showCompass(); this.raf = requestAnimationFrame(this.tick); }
  };

  /** One frame of walking, turning or gliding; returns whether anything is still moving. */
  private step(dt: number): boolean {
    const v = this.d.view, s = v.street!, net = this.d.world.net, k = this.keys;
    // A road edited away from under the eye: stand on the nearest road instead (or stay where it is).
    if (this.at && !net.segs.has(this.at.seg)) this.at = dropAt(net, s, 40);
    if (this.glide) {
      const g = this.glide, pose = spotPose(net, g.to);
      if (!pose) { this.glide = null; return false; }
      g.k = Math.min(1, g.k + dt / 0.45);
      const e = g.k * g.k * (3 - 2 * g.k);
      v.setStreet({
        x: g.from.x + (pose.p.x - g.from.x) * e, y: g.from.y + (pose.p.y - g.from.y) * e, h: g.from.h + (pose.h - g.from.h) * e,
        heading: s.heading + turnBetween(s.heading, g.heading) * Math.min(1, dt * 8),
      });
      if (g.k >= 1) { this.at = g.to; v.setStreet({ heading: g.heading }); this.glide = null; }
      return true;
    }
    let moving = false;
    const turn = (k.has('a') || k.has('arrowleft') ? -1 : 0) + (k.has('d') || k.has('arrowright') ? 1 : 0);
    if (turn) { v.setStreet({ heading: s.heading + turn * TURN * dt }); moving = true; }
    const look = (k.has('q') || k.has('pageup') ? 1 : 0) - (k.has('e') || k.has('pagedown') ? 1 : 0);
    if (look) { v.setStreet({ look: Math.max(-LOOK_MAX, Math.min(LOOK_MAX, s.look + look * TURN * 0.6 * dt)) }); moving = true; }
    const go = this.held || ((k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0));
    if (go !== this.way.go) {
      // (a fresh press: walk the way along the road nearer the way you face, or face away from, going backwards)
      if (go && this.at) this.way.toB = towardsB(net, this.at, go > 0 ? s.heading : s.heading + Math.PI);
      this.way.go = go;
    }
    if (go && this.at) {
      const r = walk(net, this.at, this.way.toB, (k.has('shift') ? RUN : WALK) * dt, go > 0 ? s.heading : s.heading + Math.PI);
      const pose = spotPose(net, r.at);
      if (pose) {
        this.at = r.at;
        this.way.toB = r.toB;
        this.pending += r.turn;
        v.setStreet({ x: pose.p.x, y: pose.p.y, h: pose.h });
      }
      moving = true;
    }
    // The eye turns with the road: a bend at once, a corner over a moment.
    if (Math.abs(this.pending) > 1e-4) {
      const d = Math.sign(this.pending) * Math.min(Math.abs(this.pending), Math.max(0.15, Math.abs(this.pending) * 6) * dt + (Math.abs(this.pending) < 0.05 ? Math.abs(this.pending) : 0));
      this.pending -= d;
      v.setStreet({ heading: v.street!.heading + d });
      moving = true;
    }
    return moving;
  }
}
