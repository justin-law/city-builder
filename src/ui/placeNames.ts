import type { V2 } from '../net/geometry';
import type { FromServer } from '../online/protocol';
import type { View } from '../render/view';
import { greatCircle, type LatLon } from '../world/geo';
import { merc, planeToWindow, type PlanePoint, type PlaneWindow } from '../world/plane';
import { biggestFirst, findPins, mapLabelBudget, pickLabels, type Pin } from '../world/settlements';

/** Closer than this (half height on screen, metres) the map is about the streets, and names would only be in the way. */
const LABELS_FROM = 450;
/** A neighbourhood's name shows closer than this (half height on screen, metres). */
const HOODS_FROM = 2500;
/** How often the names are chosen again while the camera moves: moving those shown is every frame, and cheap. */
const PICK_MS = 200;
const MOST = 24;

/**
 * The named places, as this browser knows them, and their names on the map. Each name is a page element that goes through to the
 * map when touched. At most 12 on a phone: while the camera moves each is moved by a transform, and when it stops nothing here costs anything.
 */
export class PlaceNames {
  private pins = new Map<string, Pin>();
  private sorted: (Pin & { q: PlanePoint })[] = [];
  private layer = document.createElement('div');
  private shown: { el: HTMLElement; q: PlanePoint | null; name: string; id: string }[] = [];
  private cam = { x: NaN, y: NaN, zoom: NaN, yaw: NaN, pitch: NaN };
  private pickDue = true;
  private pickedAt = 0;
  private raf = 0;
  /** A pin has come or gone: what is showing in the search bar may want doing again. */
  changed: (m: Extract<FromServer, { type: 'pins' }>) => void = () => {};

  constructor(parent: HTMLElement, private readonly view: View, private readonly plane: { readonly window: PlaneWindow }) {
    this.layer.className = 'sw-names';
    parent.appendChild(this.layer);
    const loop = () => { this.frame(); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }

  update(m: Extract<FromServer, { type: 'pins' }>): void {
    if (m.all) this.pins = new Map(m.all.map((p) => [p.id, p]));
    for (const p of m.add ?? []) this.pins.set(p.id, p);
    for (const id of m.remove ?? []) this.pins.delete(id);
    this.sorted = [...this.pins.values()].sort(biggestFirst).map((p) => ({ ...p, q: merc(p) }));
    this.pickDue = true;
    this.changed(m);
  }

  get(id: string): Pin | null { return this.pins.get(id) ?? null; }
  /** Those whose names hold this text. */
  find(q: string): Pin[] { return findPins(this.pins.values(), q); }
  /** Is there another place of this name? */
  shared(p: Pin): boolean {
    const low = p.name.toLowerCase();
    for (const o of this.pins.values()) if (o.id !== p.id && o.name.toLowerCase() === low) return true;
    return false;
  }
  /** The biggest few. */
  top(n: number): Pin[] { return this.sorted.slice(0, n); }
  /** The nearest within this many metres. */
  near(at: LatLon, within: number): Pin | null {
    let best: Pin | null = null, d = within;
    for (const p of this.pins.values()) { const e = greatCircle(p, at); if (e <= d) { d = e; best = p; } }
    return best;
  }

  /**
   * The place whose name is under this spot on screen (the names let touches through to the map, so that a drag from one still moves
   * it: a tap on one is worked out here, and only when there is a tap). `slack`: pixels to spare, for a finger.
   */
  at(x: number, y: number, slack = 0): string | null {
    for (const s of this.shown) {
      if (!s.q) continue;
      const r = s.el.getBoundingClientRect();
      if (x >= r.left - slack && x <= r.right + slack && y >= r.top - slack && y <= r.bottom + slack) return s.id;
    }
    return null;
  }

  private frame(): void {
    const v = this.view, c = this.cam, moved = c.x !== v.target.x || c.y !== v.target.y || c.zoom !== v.zoom || c.yaw !== v.yaw || c.pitch !== v.pitch;
    if (moved) { c.x = v.target.x; c.y = v.target.y; c.zoom = v.zoom; c.yaw = v.yaw; c.pitch = v.pitch; this.pickDue = true; }
    const now = performance.now();
    if (this.pickDue && now - this.pickedAt >= PICK_MS) { this.pick(); this.pickedAt = now; this.pickDue = false; return; }
    if (!moved) return;
    for (const s of this.shown) if (s.q) this.place(s.el, v.toScreen(this.spot(s.q), 0));
  }

  private spot(q: PlanePoint): V2 { return planeToWindow(this.plane.window, q); }
  private place(el: HTMLElement, s: { x: number; y: number }): void { el.style.transform = `translate3d(${s.x.toFixed(1)}px,${s.y.toFixed(1)}px,0)`; }

  private pick(): void {
    const v = this.view, off = !!v.street || v.zoom < LABELS_FROM, b = off ? null : v.groundBounds(), w = window.innerWidth, h = window.innerHeight;
    const chosen = !b ? [] : pickLabels(this.sorted, (p) => {
      // (a neighbourhood's name is for when you are close)
      if (p.of && v.zoom > HOODS_FROM) return null;
      // (off the ground in view: it might be behind the camera, where a screen position means nothing)
      const g = this.spot(p.q);
      if (g.x < b.x0 || g.x > b.x1 || g.y < b.y0 || g.y > b.y1) return null;
      const s = v.toScreen(g, 0);
      return s.x < -20 || s.y < -20 || s.x > w || s.y > h + 20 ? null : s;
    }, Math.min(MOST, mapLabelBudget(v.zoom, matchMedia('(pointer: coarse)').matches)));
    while (this.shown.length < chosen.length) {
      const el = document.createElement('span');
      this.layer.appendChild(el);
      this.shown.push({ el, q: null, name: '', id: '' });
    }
    this.shown.forEach((s, k) => {
      const c = chosen[k];
      if (!c) { if (s.q) { s.q = null; s.el.style.visibility = 'hidden'; } return; }
      if (!s.q) s.el.style.visibility = '';
      s.q = c.item.q;
      s.id = c.item.id;
      if (s.name !== c.item.name) { s.name = c.item.name; s.el.textContent = s.name; }
      // (the biggest few stand out, and a neighbourhood doesn't)
      s.el.className = c.item.of ? 'hood' : k < 3 ? 'big' : '';
      this.place(s.el, c);
    });
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.layer.remove();
  }
}
