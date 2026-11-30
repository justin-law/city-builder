import './globe.css';
import type { LatLon } from '../world/geo';
import { loadCities, type CityList, type GlobeCity } from './cityIndex';
import type { Overviews } from '../lowres/farRoads';
import type { LowRes } from '../lowres/lowRes';
import { GlobeView, prefetchEarth } from './globeView';

/** How high above a city the flight ends and the picture hands over to the street, in Earth radii. */
const HOVER = 0.3;
/** The crossfade (also in globe.css). */
const FADE_MS = 400;
/** The street starts this much further out than it ends, and settles as the globe fades. */
const STREET_FROM = 1.25;
/** The crossfade when the two pictures match, with nothing to hide (also in globe.css). */
const SEAMLESS_MS = 180;
/** Zooming back in on the Earth hands over this far inside where zooming out did. */
const HANDBACK = 0.97;
/**
 * Zooming in below this many times the handover height, the place under the pointer is sent for (see `nearing`): low enough that
 * it is a place being zoomed into, not a look round. Higher, up to DOT_BELOW times, only a named place's dot being zoomed into is
 * (one within DOT_REACH of the screen's half height of the pointer): a city asleep takes seconds to wake, so the earlier the better.
 */
const NEAR_BELOW = 8;
const DOT_BELOW = 30;
const DOT_REACH = 0.1;
/** The place being zoomed into is sent for again only once it has moved this far (km), and no more often than this (ms). */
const NEAR_AGAIN_KM = 15;
const NEAR_EVERY_MS = 250;
const kmApart = (a: LatLon, b: LatLon) => {
  const r = Math.PI / 180, x = (b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r), y = (b.lat - a.lat) * r;
  return Math.hypot(x, y) * 6371;
};
/** How long a globe is kept, hidden, for the next time out (ms): a phone gives its memory back sooner. */
const PARK_MS = () => (matchMedia('(pointer: coarse)').matches ? 2 * 60_000 : 10 * 60_000);
/** How long the list of cities is good for, going out again (ms). */
const LIST_FRESH_MS = 60_000;

/** What the globe needs of the game. */
export interface GlobeHooks {
  /** Where the street view is looking now (null: on a made-up map, with no place on Earth), and which dot that is. */
  whereAmI(): { at: LatLon; id: string } | null;
  /** The camera's distance from the ground, for easing the street in (View.zoom). */
  street: { zoom: number; updateCamera(): void; invalidate(): void };
  /** Tapped another city while playing: leave for it (the page reloads, and arrives by arriveAtBoot). */
  goTo(city: GlobeCity): void;
  /**
   * On the plane there is nothing to leave: the world is all one, and this puts the street under any place on Earth and resolves
   * when there is something to see there. Then a place needn't be a dot: zooming all the way in on anywhere comes down there.
   */
  land?(at: LatLon, halfHeight: number, heading: number): Promise<void>;
  /**
   * A flight down to there has begun: put the street there now, under the globe, so its buildings are on their way while
   * the globe flies (`land` then finds it there).
   */
  aim?(at: LatLon, halfHeight: number, heading: number): void;
  /** The way the street faces (radians clockwise from north), and its half height on screen in metres. */
  facing?(): { heading: number; halfHeight: number };
  /** How far out the street goes (half height, metres): the Earth and the street change places about here. */
  handover?: number;
  /** The low-resolution world, for the sphere; and resolves when the street has drawn its share of it. */
  tiles?: { low: LowRes; post: Record<string, { value: unknown }>; overviews?: Overviews };
  drawn?(): Promise<void>;
  /** On the plane: a place was tapped, and the street is under it now. */
  picked?(city: GlobeCity): void;
  /** Where the server's /api is ('': this page's). */
  api: string;
}

const frame = () => new Promise<number>((r) => requestAnimationFrame(r));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The globe as a screen over the game, and the way between it and the street. Its canvas lies on top of the city's and
 * fades away by CSS: during the crossfade the globe draws nothing, so a phone pays for one picture, not two. While it
 * covers the city, main.ts stops drawing the city (`covering`); when it has gone, its loop and GPU memory have gone too.
 */
export class GlobeScreen {
  /** The globe is over the street: the city need not be drawn, or sent to this browser. (The search bar stays above it: shared.css.) */
  get covering(): boolean { return this.over; }
  set covering(on: boolean) { this.over = on; document.body.classList.toggle('globe-open', on); }
  private over = false;
  /** Flying down to a place the street has already been put under (see GlobeHooks.aim): the city there is wanted, though covered. */
  aiming = false;
  /** Fly down to a place, at this half height on the street (a search picked on the globe). Null until the globe has settled. */
  descend: ((at: LatLon, halfHeight: number, then?: () => void) => void) | null = null;
  private host: HTMLElement | null = null;
  view: GlobeView | null = null;
  private busy = false;
  private pick: ((c: GlobeCity) => void) | null = null;
  private keys = (e: KeyboardEvent) => {
    if (!this.covering || this.host?.classList.contains('under-boot')) return;
    e.stopImmediatePropagation(); // (the game's keys don't reach the hidden city)
    if (e.key === 'Escape') this.back?.();
  };
  private back: (() => void) | null = null;
  private zoomedIn: ((at: LatLon) => void) | null = null;
  /** Zooming in, low over a place (GlobeView's onNear): its city is sent for on the way down. */
  private nearing: ((at: LatLon, alt: number) => void) | null = null;

  /**
   * The globe from the last time out, hidden but kept (its drawing context, compiled shaders and pictures), so the next time
   * out is quick: making a globe afresh costs a phone a second or more. Given back after a while unused (PARK_MS).
   */
  private parked: { view: GlobeView; host: HTMLElement; timer: ReturnType<typeof setTimeout> } | null = null;
  /** Whether this view goes back to `parked` when it has gone (one from open(): the boot's globes have no tiles, so are no use later). */
  private parkable = false;
  /** The last list of cities, and when it came. */
  private list: { at: number; list: CityList } | null = null;

  constructor(private hooks: GlobeHooks) {}

  private build(list: CityList, center: LatLon, alt: number | undefined, current: string | undefined, more: Partial<ConstructorParameters<typeof GlobeView>[1]> = {}, parkable = false): GlobeView {
    const o = { cities: list.cities, current, center, alt, onPick: (c: GlobeCity) => this.pick?.(c), ...more };
    const p = this.parked;
    if (parkable && p) {
      this.parked = null;
      clearTimeout(p.timer);
      p.host.className = '';
      this.host = p.host;
      this.view = p.view;
      p.view.reuse(o);
    } else {
      const host = document.createElement('div');
      host.id = 'globe';
      document.body.appendChild(host);
      this.host = host;
      this.view = new GlobeView(host, o);
    }
    this.parkable = parkable;
    window.addEventListener('keydown', this.keys, true);
    return this.view;
  }

  /** Ahead of the first time out, while the street is idle: the Earth's picture and the list of cities, so it needn't wait on the network. */
  warmUp(): void {
    prefetchEarth();
    void this.cities();
  }

  /** The cities: those had a moment ago if there are any, so that a quick look out at the Earth doesn't wait on the server. */
  private async cities(): Promise<CityList> {
    const now = performance.now(), had = this.list;
    if (had && !had.list.problem && now - had.at < LIST_FRESH_MS) return had.list;
    const list = await loadCities(this.hooks.api);
    this.list = { at: performance.now(), list };
    return list;
  }

  /** Why there is nothing to pick, if there isn't. */
  private prompt(list: CityList): void {
    if (!list.problem) return;
    const note = document.createElement('div');
    note.className = 'gl-note';
    note.textContent = list.problem;
    this.host!.appendChild(note);
  }

  /**
   * ?globe: the page opens on the Earth, over the loading screen. Resolves with the city chosen, once the camera is
   * hovering over it and the loading screen (Joining, or the sign-in form) has come up over the globe. Null: no
   * WebGL for a second context, so no globe; or no cities to pick, and the player went on in.
   */
  async chooseAtBoot(): Promise<GlobeCity | null> {
    let view: GlobeView;
    const list = await loadCities(this.hooks.api);
    try {
      view = this.build(list, { lat: 30, lon: -40 }, undefined, undefined);
      await view.ready;
    } catch (err) {
      console.warn('No globe:', err);
      this.destroy();
      return null;
    }
    this.covering = true;
    this.prompt(list);
    const city = await new Promise<GlobeCity | null>((r) => {
      this.pick = r;
      if (!list.problem) return;
      // (nothing to tap: the server's first city is still there to go to)
      const on = document.createElement('button');
      on.type = 'button';
      on.className = 'gl-back';
      on.textContent = 'Go to the city ›';
      on.addEventListener('click', () => r(null));
      this.host!.appendChild(on);
    });
    if (!city) { this.destroy(); return null; }
    this.pick = null;
    view.locked = true;
    await view.flyTo(city.at, HOVER);
    this.underBoot();
    return city;
  }

  /**
   * ?shard=<id>&globe=land: this page was opened by tapping that city on the globe, on the page before. Goes on from
   * there: hovering over the city, with the loading screen over it. Null: no such place to hover over, so no globe.
   */
  async arriveAtBoot(id: string): Promise<GlobeCity | null> {
    const list = await loadCities(this.hooks.api), city = list.cities.find((c) => c.id === id);
    if (!city) return null;
    try {
      const view = this.build(list, city.at, HOVER, id);
      view.locked = true;
      await view.ready;
    } catch (err) {
      console.warn('No globe:', err);
      this.destroy();
      return null;
    }
    this.covering = true;
    this.underBoot();
    return city;
  }

  private underBoot(): void {
    this.host!.classList.add('under-boot');
    document.getElementById('boot')?.classList.add('over-globe');
  }

  /** The city is ready under the globe: hand over to it. (The street has to have drawn before the globe starts to go.) */
  async land(): Promise<void> {
    this.covering = false;
    this.aiming = false;
    this.hooks.street.invalidate();
    await frame(); await frame();
    await this.hooks.drawn?.();
    await this.crossfade();
  }

  /** From the street to the Earth at the same scale, and with `out` (the Globe button) on out to the whole of it. */
  async open(out = true): Promise<void> {
    if (this.busy || this.host) return;
    this.busy = true;
    const was = this.hooks.whereAmI(), center = was?.at ?? { lat: 30, lon: -40 };
    let view: GlobeView, start = HOVER;
    const list = await this.cities();
    try {
      // (on the plane it starts where the street is, at the same scale and heading, and any place can be zoomed into)
      const face = this.hooks.facing?.();
      const handover = this.hooks.handover ?? 30000, landAt = GlobeView.altFor(handover * HANDBACK);
      start = face ? Math.max(landAt, GlobeView.altFor(face.halfHeight)) : HOVER;
      // (flat, as the map is, as far up as the map goes: the handover changes nothing on screen)
      view = this.build(list, center, start, was?.id, this.hooks.land && face ? { heading: face.heading, landAt, flatBelow: GlobeView.altFor(handover), onLand: (at) => this.zoomedIn?.(at), nearBelow: landAt * DOT_BELOW, onNear: (at, alt) => this.nearing?.(at, alt), tiles: this.hooks.tiles } : {}, true);
      await view.ready;
      await view.tilesIn(600);
    } catch (err) {
      console.warn('No globe:', err);
      this.parkable = false; // (nothing worth keeping)
      this.destroy();
      this.busy = false;
      return;
    }
    view.locked = true;
    const host = this.host!;
    if (this.hooks.tiles) host.classList.add('seamless');
    host.classList.add('entering');
    // (a frame at the starting pose before it shows)
    view.kick();
    await frame(); await frame();
    this.covering = true;
    host.classList.remove('entering');
    await wait(host.classList.contains('seamless') ? SEAMLESS_MS : FADE_MS);
    if (out || !this.hooks.land) await view.flyTo(center, view.overview);
    view.locked = false;

    // (on the plane the way back is to zoom in, or search; a world of one city has only this)
    const close = this.hooks.land ? null : document.createElement('button');
    if (close) {
      close.type = 'button';
      close.className = 'gl-back';
      close.textContent = '‹ Back to the city';
      host.appendChild(close);
    }
    // (on the plane nothing need be picked: anywhere can be zoomed into)
    if (!this.hooks.land) this.prompt(list);
    this.busy = false;

    const leave = async (to: LatLon) => {
      if (this.busy) return;
      this.busy = true;
      view.locked = true;
      close?.remove();
      host.querySelector('.gl-note')?.remove();
      await view.flyTo(to, HOVER);
    };
    void start;
    const leftAt = this.hooks.facing?.().halfHeight ?? 1200, leftFacing = this.hooks.facing?.().heading;
    const backHome = async () => {
      if (this.hooks.land && this.hooks.facing) { await comeDown(center, leftAt, leftFacing); return; }
      await leave(center);
      await this.land();
    };
    // (the same flight back, to the same scale it left from)
    const comeDown = async (to: LatLon, halfHeight: number, heading?: number) => {
      if (this.busy) return;
      this.busy = true;
      view.locked = true;
      close?.remove();
      host.querySelector('.gl-note')?.remove();
      const alt = Math.max(view.lowest, GlobeView.altFor(halfHeight));
      if (this.hooks.aim) { this.hooks.aim(to, halfHeight, heading ?? view.facing); this.aiming = true; }
      if (Math.abs(alt / view.height - 1) > 0.02) await view.flyTo(to, alt);
      await this.hooks.land!(to, halfHeight, heading ?? view.facing);
      await this.land();
    };
    // (down at the same scale, in the same place: only the picture changes)
    this.zoomedIn = (at) => void comeDown(at, (this.hooks.handover ?? 30000) * HANDBACK);
    // Zooming in, low over a place: the street goes under it now, so that its city (woken, if it was asleep, and sent) is on its
    // way while the globe is still coming down, and not only asked for when the map takes over. (It used to be: the land showed
    // bare for seconds before the roads and buildings came.) Again only if the place being zoomed into moves on.
    let aimed: { at: LatLon; t: number } | null = null;
    const handHalf = (this.hooks.handover ?? 30000) * HANDBACK, handAlt = GlobeView.altFor(handHalf);
    this.nearing = (focus, alt) => {
      if (this.busy || !this.hooks.aim) return;
      let at: LatLon | null = focus;
      if (alt > handAlt * NEAR_BELOW) {
        // (higher up, only a named place being zoomed into: the nearest dot to the pointer, if it is near enough)
        const reach = ((handHalf * alt) / handAlt / 1000) * DOT_REACH;
        let best = reach;
        at = null;
        for (const c of list.cities) { const d = kmApart(focus, c.at); if (d < best) { best = d; at = c.at; } }
      }
      const now = performance.now();
      if (!at || (aimed && (now - aimed.t < NEAR_EVERY_MS || kmApart(aimed.at, at) < NEAR_AGAIN_KM))) return;
      aimed = { at, t: now };
      this.hooks.aim(at, handHalf, view.facing);
      this.aiming = true;
    };
    this.back = () => void backHome();
    close?.addEventListener('click', this.back);
    if (this.hooks.land) this.descend = (to, halfHeight, then) => void comeDown(to, halfHeight).then(then);
    this.pick = (city) => {
      if (this.hooks.land) { void comeDown(city.at, 1200).then(() => this.hooks.picked?.(city)); return; } // (no reload: it is all one world)
      if (city.id === was?.id) { this.back?.(); return; } // (already here: no reload)
      void leave(city.at).then(() => this.hooks.goTo(city));
    };
  }

  /** The globe fades and grows away; the street settles under it. Then everything of the globe goes. */
  private async crossfade(): Promise<void> {
    const host = this.host;
    if (!host) return;
    const seamless = host.classList.contains('seamless'), from = seamless ? 1 : STREET_FROM, ms = seamless ? SEAMLESS_MS : FADE_MS;
    const s = this.hooks.street, end = s.zoom, t0 = performance.now();
    s.zoom = end * from;
    s.updateCamera();
    host.classList.remove('under-boot');
    host.classList.add('leaving');
    for (;;) {
      const t = Math.min(1, (await frame() - t0) / ms), e = 1 - (1 - t) * (1 - t);
      s.zoom = end * (from + (1 - from) * e);
      s.updateCamera();
      s.invalidate();
      if (t >= 1) break;
    }
    s.zoom = end;
    s.updateCamera();
    this.destroy();
    this.busy = false;
  }

  private destroy(): void {
    window.removeEventListener('keydown', this.keys, true);
    if (this.parkable && this.view && this.host && !this.parked) {
      // (kept for next time, hidden: globe.css)
      const view = this.view, host = this.host;
      view.park();
      host.className = 'parked';
      host.querySelectorAll('.gl-back, .gl-note').forEach((el) => el.remove());
      this.parked = { view, host, timer: setTimeout(() => this.release(), PARK_MS()) };
    } else {
      this.view?.dispose();
      this.host?.remove();
    }
    this.parkable = false;
    this.view = null;
    this.host = null;
    this.pick = this.back = this.zoomedIn = this.descend = this.nearing = null;
    this.aiming = false;
    this.covering = false;
    document.getElementById('boot')?.classList.remove('over-globe');
  }

  /** Give back the kept globe: its drawing context and all its GPU memory. */
  private release(): void {
    const p = this.parked;
    if (!p) return;
    this.parked = null;
    clearTimeout(p.timer);
    p.view.dispose();
    p.host.remove();
  }
}
