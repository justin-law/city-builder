import './globe.css';
import type { LatLon } from '../world/geo';
import { loadCities, type GlobeCity } from './cityIndex';
import { GlobeView } from './globeView';

/** How high above a city the flight ends and the picture hands over to the street, in Earth radii. */
const HOVER = 0.3;
/** The crossfade (also in globe.css). */
const FADE_MS = 400;
/** The street starts this much further out than it ends, and settles as the globe fades. */
const STREET_FROM = 1.25;

/** What the globe needs of the game. */
export interface GlobeHooks {
  /** Where the street view is looking now (null: on a made-up map, with no place on Earth), and which dot that is. */
  whereAmI(): { at: LatLon; id: string } | null;
  /** The camera's distance from the ground, for easing the street in (View.zoom). */
  street: { zoom: number; updateCamera(): void; invalidate(): void };
  /** Tapped a city while playing: go there (no city's own server yet: says so). */
  goTo(city: GlobeCity): void;
}

const frame = () => new Promise<number>((r) => requestAnimationFrame(r));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The globe as a screen over the game, and the way between it and the street. Its canvas lies on top of the city's and
 * fades away by CSS: during the crossfade the globe draws nothing, so a phone pays for one picture, not two. While it
 * covers the city, main.ts stops drawing the city (`covering`); when it has gone, its loop and GPU memory have gone too.
 */
export class GlobeScreen {
  /** The globe is over the street: the city need not be drawn, or sent to this browser. */
  covering = false;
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

  constructor(private hooks: GlobeHooks) {}

  private async build(center: LatLon, alt: number | undefined, current: string | undefined): Promise<GlobeView> {
    const host = document.createElement('div');
    host.id = 'globe';
    document.body.appendChild(host);
    this.host = host;
    const cities = await loadCities();
    this.view = new GlobeView(host, { cities, current, center, alt, onPick: (c) => this.pick?.(c) });
    window.addEventListener('keydown', this.keys, true);
    return this.view;
  }

  /**
   * ?globe: the page opens on the Earth, over the loading screen. Resolves with the city chosen, once the camera is
   * hovering over it and the loading screen (Joining, or the sign-in form) has come up over the globe. Null: no
   * WebGL for a second context, so no globe.
   */
  async chooseAtBoot(): Promise<GlobeCity | null> {
    let view: GlobeView;
    try {
      view = await this.build({ lat: 30, lon: -40 }, undefined, undefined);
      await view.ready;
    } catch (err) {
      console.warn('No globe:', err);
      this.destroy();
      return null;
    }
    this.covering = true;
    this.host!.classList.add('hint');
    const city = await new Promise<GlobeCity>((r) => { this.pick = r; });
    this.pick = null;
    this.host!.classList.remove('hint');
    view.locked = true;
    await view.flyTo(city.origin, HOVER);
    this.host!.classList.add('under-boot');
    document.getElementById('boot')?.classList.add('over-globe');
    return city;
  }

  /** The city is ready under the globe: hand over to it. (The street has to have drawn before the globe starts to go.) */
  async land(): Promise<void> {
    this.covering = false;
    this.hooks.street.invalidate();
    await frame(); await frame();
    await this.crossfade();
  }

  /** The Globe button: from the street out to the Earth. */
  async open(): Promise<void> {
    if (this.busy || this.host) return;
    this.busy = true;
    const was = this.hooks.whereAmI(), center = was?.at ?? { lat: 30, lon: -40 };
    let view: GlobeView;
    try {
      view = await this.build(center, HOVER, was?.id);
      await view.ready;
    } catch (err) {
      console.warn('No globe:', err);
      this.destroy();
      this.busy = false;
      return;
    }
    view.locked = true;
    const host = this.host!;
    host.classList.add('entering');
    // (a frame at the starting pose before it shows)
    view.kick();
    await frame(); await frame();
    this.covering = true;
    host.classList.remove('entering');
    await wait(FADE_MS);
    await view.flyTo(center, view.overview);
    view.locked = false;

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'gl-back';
    close.textContent = '‹ Back to the city';
    host.appendChild(close);
    host.classList.add('hint');
    this.busy = false;

    const leave = async (to: LatLon) => {
      if (this.busy) return;
      this.busy = true;
      view.locked = true;
      close.remove();
      host.classList.remove('hint');
      await view.flyTo(to, HOVER);
    };
    const backHome = async () => {
      await leave(center);
      await this.land();
    };
    this.back = () => void backHome();
    close.addEventListener('click', this.back);
    this.pick = (city) => {
      if (city.id === was?.id && !city.url) { this.back?.(); return; }
      void leave(city.origin).then(async () => {
        this.hooks.goTo(city);
        await this.land();
      });
    };
  }

  /** The globe fades and grows away; the street settles under it. Then everything of the globe goes. */
  private async crossfade(): Promise<void> {
    const host = this.host;
    if (!host) return;
    const s = this.hooks.street, end = s.zoom, t0 = performance.now();
    s.zoom = end * STREET_FROM;
    s.updateCamera();
    host.classList.remove('under-boot');
    host.classList.add('leaving');
    for (;;) {
      const t = Math.min(1, (await frame() - t0) / FADE_MS), e = 1 - (1 - t) * (1 - t);
      s.zoom = end * (STREET_FROM + (1 - STREET_FROM) * e);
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
    this.view?.dispose();
    this.view = null;
    this.host?.remove();
    this.host = null;
    this.pick = this.back = null;
    this.covering = false;
    document.getElementById('boot')?.classList.remove('over-globe');
  }
}
