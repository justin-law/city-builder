import { tapWords } from './touchWords';
import type { Store } from './windowPos';

/**
 * The first-time tour: short cards (welcome, roads, zones, buildings) shown once, the first time a
 * browser opens the shared world (and, separately, the first time it plays alone in /advanced). In the shared
 * world each step watches for itself being done (FirstSteps.sense), says so, and moves on; the first homes get a
 * moment of their own, and the end hands over to the starter goals (starterGoals.ts). Each card
 * rings the real button to press, the first of its `spots` that is on screen, so it follows the player into
 * the Build menu and out again. It never takes the map: the card is small, and the map stays live under it.
 * Next, Back, Skip and Done; finishing or skipping is remembered in this browser (localStorage), and the You
 * menu (shared) or How to play (alone) brings it back.
 *
 * (It replaced the step-by-step tutorial in a town of its own, now gone.)
 */

export type TourWhere = 'shared' | 'solo';
export const TOUR_KEY = 'oml-tour';

export interface TourStep {
  title: string;
  /** What to do, in a sentence or two (HTML), for a mouse. On a touchscreen "click" becomes "tap" (tapWords). */
  text: string;
  /** The same for a finger, where it differs beyond click and tap. */
  touch?: string;
  /** Buttons to ring: the first of these selectors that is on screen. */
  spots?: string[];
  /** Done? `now` is what the shell sees now, `was` as it was when the step began (shared tour only: the solo one waits for Next). */
  done?: (now: TourSense, was: TourSense) => boolean;
  /** What the card says once it is done, for a moment before the next step. */
  doneText?: string;
  /** A button that does the step for you (FirstSteps.actions runs it). */
  action?: { id: string; label: string };
  /** Shown at least this long before it can be done (ms): the first homes are in the world before their scaffolding comes down. */
  minMs?: number;
}

const local = (): Store | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };

/** Has this browser not finished (or skipped) the tour for this way of playing yet? */
export function tourDue(where: TourWhere, store: Store | null = local()): boolean {
  try { return !store?.getItem(`${TOUR_KEY}:${where}`); } catch { return false; } // (storage that throws: don't nag every visit)
}

/** Remember that the tour was finished or skipped, so it isn't shown again. */
export function tourSeen(where: TourWhere, how: 'done' | 'skipped', store: Store | null = local()): void {
  try { store?.setItem(`${TOUR_KEY}:${where}`, how); } catch { /* (private browsing: it shows again next visit) */ }
}

/** The shared world's Build menu (sharedShell.ts): a Build button, category circles, then each one's list. */
const sheet = '#sw .sw-sheet:not(.hidden)';
const build = '#sw:not(.tool-on) .sw-build';

/**
 * What the shared tour watches to see a step done (the shell fills it in: sharedShell.ts tourSense): where the camera
 * is, and what this player has made so far.
 */
export interface TourSense {
  x: number; y: number; zoom: number;
  /** Road pieces this player built. */
  roads: number;
  /** Has this player zoned any homes? */
  homesZoned: boolean;
  /** Households in buildings credited to this player (playerStats.ts creditOf). */
  homes: number;
  /** Parks this player placed. */
  parks: number;
}

export const SHARED_TOUR: TourStep[] = [
  { title: 'Welcome',
    text: 'This map is the whole Earth, and everyone shares it. You\'ve landed on a quiet patch of empty land of your own, far from other players. Drag the map to look around and scroll to zoom.',
    touch: 'This map is the whole Earth, and everyone shares it. You\'ve landed on a quiet patch of empty land of your own, far from other players. Drag the map to look around and pinch to zoom.',
    done: (n, w) => Math.hypot(n.x - w.x, n.y - w.y) > Math.max(15, w.zoom * 0.12) || Math.abs(n.zoom / w.zoom - 1) > 0.12,
    doneText: 'Nice. Now let\'s build something.' },
  { title: 'Draw a street',
    text: 'Press <b>Build</b>, open <b>Roads</b> and pick <b>Street</b>. Then press on the map, drag a few hundred metres, and let go. <b>Done</b> puts the tool down.',
    touch: 'Tap <b>Build</b>, open <b>Roads</b> and pick <b>Street</b>. Then tap where the street starts and drag from the blue dot. <b>Done</b> puts the tool down.',
    spots: [`${sheet} [data-t="road:street"]`, `${sheet} [data-cat="roads"]`, build, `${sheet} [data-back]`],
    action: { id: 'street', label: 'Draw one for me' },
    done: (n, w) => n.roads > w.roads,
    doneText: 'Your first street. Next, give people somewhere to live.' },
  { title: 'Zone homes beside it',
    text: 'You don\'t place every house: zone the land along a street and people build there. In <b>Build</b>, pick <b>Houses</b> and drag along your street.',
    spots: [`${sheet} [data-t="zone:res-low"]`, `${sheet} [data-t^="zone:res"]`, `${sheet} [data-cat="zones"]`, build, `${sheet} [data-back]`],
    done: (n) => n.homesZoned,
    doneText: 'Zoned. Builders are on their way.' },
  { title: 'Watch people move in',
    text: 'Houses go up in a minute or two. People come faster when there are jobs nearby, so try zoning some <b>Corner shops</b> or <b>Offices</b> along the street too.',
    spots: [`${sheet} [data-t="zone:com-low"]`, `${sheet} [data-t="zone:office"]`],
    done: (n) => n.homes > 0,
    minMs: 8000,
    doneText: '<b>Your first homes!</b> People have moved in to the town you started.' },
  { title: 'Add a park',
    text: 'Parks make the homes round them nicer to live in. In <b>Build</b>, open <b>Leisure</b>, pick <b>Park</b>, and click beside your street. <b>Bulldoze</b> (at the foot of Build) takes back anything you made.',
    spots: [`${sheet} .sw-items [data-pic="park"]`, `${sheet} [data-t="park"]`, `${sheet} [data-cat="leisure"]`, build, `${sheet} [data-back]`],
    done: (n, w) => n.parks > w.parks,
    doneText: 'That\'s a town. Your starter goals show what to try next.' },
];

/** Playing alone (/advanced): the dock along the bottom and the tray of tools above it (index.html). */
const tray = (sec: string) => `#tray .sec.on[data-sec="${sec}"]`;
export const SOLO_TOUR: TourStep[] = [
  { title: 'Your own city',
    text: 'This map is yours alone. Drag to look around, scroll to zoom, and <b>Q</b> / <b>E</b> turn the view. Three things get a town going: <b>roads</b>, <b>zones</b> and <b>buildings</b>.',
    touch: 'This map is yours alone. Drag to look around and pinch to zoom. Three things get a town going: <b>roads</b>, <b>zones</b> and <b>buildings</b>.' },
  { title: 'Draw a road',
    text: 'Open <b>Roads</b> and pick <b>Street</b>. Press on the map, drag, and let go; end on another road to join it. A right-click or Esc puts the tool down.',
    touch: 'Open <b>Roads</b> and pick <b>Street</b>. Put a finger on the map, drag, and lift it. <b>Cancel</b> puts the tool down.',
    spots: [`${tray('roads')} [data-road="street"]`, '#dock [data-cat="roads"]'] },
  { title: 'Zone beside it',
    text: 'You don\'t place every house: zone the land along a road and people build there. Open <b>Zones</b>, pick <b>Houses</b>, and drag along your street.',
    spots: [`${tray('zones')} [data-zone="res-low"]`, '#dock [data-cat="zones"]'] },
  { title: 'Place a building',
    text: 'Parks, schools, power and the rest you place yourself: open <b>Build</b>, pick one, and click beside a street. <b>Bulldoze</b> takes things away again.',
    spots: [`${tray('place')} #placeTools button`, '#dock [data-cat="place"]'] },
];

const touchScreen = () => matchMedia('(pointer: coarse)').matches;

/** The tour on screen (one at a time). */
export class FirstSteps {
  private static current: FirstSteps | null = null;
  /** What the shared tour watches (set by the shell): null, and every step waits for Next. */
  static sense: (() => TourSense | null) | null = null;
  /** The steps' "do it for me" buttons, by id (set by the shell). */
  static actions: Record<string, () => void> = {};
  /** Told when a tour is put away (finished or skipped), so the shell can bring out the starter goals. */
  static onEnd: ((where: TourWhere, how: 'done' | 'skipped') => void) | null = null;
  /** Is a tour on screen now? */
  static get showing(): boolean { return !!FirstSteps.current; }
  private el = document.createElement('div');
  private at = 0;
  private ringed: Element | null = null;
  /** Keeps --tour-bottom (where the card ends) up to date, so a phone's Build menu can stop short of it (shared.css). */
  private sizes: ResizeObserver | null = null;
  private timer = 0;
  /** What was seen as the step began. */
  private was: TourSense | null = null;
  /** The step is done: its doneText shows until this time, then the next step. */
  private doneUntil = 0;
  /** When the step on screen began. */
  private since = performance.now();

  /** Show it if this browser hasn't seen it yet (`anyway`: even if it has). */
  static once(where: TourWhere, delay = 900, anyway = false): void {
    if (anyway || tourDue(where)) setTimeout(() => { if (!FirstSteps.current) new FirstSteps(where); }, delay);
  }

  constructor(private readonly where: TourWhere, private readonly steps = where === 'shared' ? SHARED_TOUR : SOLO_TOUR) {
    FirstSteps.current?.end(null);
    FirstSteps.current = this;
    this.el.id = 'tour';
    this.el.className = `tour ${where}`;
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', 'Quick tour');
    this.el.setAttribute('aria-live', 'polite');
    // (clicks stay in the card: the shared shell closes its Build menu on a click anywhere else, and Next shouldn't)
    this.el.addEventListener('click', (e) => {
      e.stopPropagation();
      const b = (e.target as HTMLElement).closest<HTMLElement>('button');
      if (!b) return;
      if (b.dataset.go === 'next') this.go(1);
      else if (b.dataset.go === 'back') this.go(-1);
      else if (b.dataset.go === 'skip') this.end('skipped');
      else if (b.dataset.go === 'done') this.end('done');
      else if (b.dataset.act) FirstSteps.actions[b.dataset.act]?.();
    });
    document.body.appendChild(this.el);
    document.body.classList.add('touring');
    if (typeof ResizeObserver !== 'undefined') { this.sizes = new ResizeObserver(() => this.markBottom()); this.sizes.observe(this.el); }
    this.was = this.sensed();
    this.draw();
    this.timer = window.setInterval(() => this.tick(), 300);
  }

  private sensed(): TourSense | null {
    if (this.where !== 'shared') return null;
    try { return FirstSteps.sense?.() ?? null; } catch { return null; }
  }

  private go(by: number): void {
    this.at = Math.max(0, Math.min(this.steps.length - 1, this.at + by));
    this.doneUntil = 0;
    this.since = performance.now();
    this.was = this.sensed();
    this.draw();
  }

  /** Watch for the step being done (shared), and keep the ring on its button. */
  private tick(): void {
    const s = this.steps[this.at];
    if (this.doneUntil) {
      if (performance.now() < this.doneUntil) return;
      this.doneUntil = 0;
      if (this.at === this.steps.length - 1) { this.end('done'); return; }
      this.go(1);
      return;
    }
    const now = s.done && performance.now() - this.since >= (s.minMs ?? 0) ? this.sensed() : null;
    if (now && this.was && s.done!(now, this.was)) {
      // (a moment to say so, longer for the first homes: that is the thing to see)
      this.doneUntil = performance.now() + (s.doneText?.includes('<b>') ? 4500 : 2200);
      this.draw(true);
      return;
    }
    this.ring();
  }

  private draw(done = false): void {
    const s = this.steps[this.at], n = this.steps.length, last = this.at === n - 1, watching = !!s.done && !!this.sensed();
    const text = done && s.doneText ? s.doneText : touchScreen() ? s.touch ?? tapWords(s.text) : s.text;
    if (done) { this.ringed?.classList.remove('tut-ring'); this.ringed = null; }
    // (a step the tour can see being done moves on by itself: Next is only for passing it by)
    const next = last ? '<button type="button" class="go" data-go="done">Done</button>' : `<button type="button"${watching ? '' : ' class="go"'} data-go="next">${watching ? 'Skip step' : 'Next'}</button>`;
    this.el.classList.toggle('tour-done', done);
    this.el.innerHTML = `<div class="tour-head"><span class="tour-n">${done ? '✓ Done' : `${this.at + 1} of ${n}`}</span><button type="button" class="tour-skip" data-go="skip"${last || done ? ' hidden' : ''}>Skip tour</button></div>
      <h3>${s.title}</h3><p>${text}</p>
      ${done ? '' : `<div class="tour-acts"><span class="tour-dots">${this.steps.map((_, i) => `<i${i === this.at ? ' class="on"' : i < this.at ? ' class="past"' : ''}></i>`).join('')}</span>
        <button type="button" data-go="back"${this.at ? '' : ' hidden'}>Back</button>
        ${s.action && FirstSteps.actions[s.action.id] ? `<button type="button" data-act="${s.action.id}">${s.action.label}</button>` : ''}
        ${next}</div>`}`;
    if (!done) this.ring();
  }

  private markBottom(): void {
    const r = this.el.getBoundingClientRect();
    document.body.style.setProperty('--tour-bottom', `${Math.round(r.height ? r.bottom : 0)}px`);
  }

  /** Ring the first of the step's buttons that can be seen. */
  private ring(): void {
    const spot = (this.steps[this.at].spots ?? []).map((q) => document.querySelector(q)).find((e) => e && (e as HTMLElement).getClientRects().length) ?? null;
    if (spot === this.ringed) return;
    this.ringed?.classList.remove('tut-ring');
    spot?.classList.add('tut-ring');
    this.ringed = spot;
    // (a list or a row of tiles may scroll: bring the one meant into view)
    if (spot?.closest('.sw-sbody, #tray, #dock')) spot.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }

  /** Close it; remembered as done or skipped (null: replaced by another, nothing to remember). */
  private end(how: 'done' | 'skipped' | null): void {
    clearInterval(this.timer);
    this.ringed?.classList.remove('tut-ring');
    this.sizes?.disconnect();
    document.body.style.removeProperty('--tour-bottom');
    this.el.remove();
    document.body.classList.remove('touring');
    if (FirstSteps.current === this) FirstSteps.current = null;
    if (how) { tourSeen(this.where, how); FirstSteps.onEnd?.(this.where, how); }
  }
}
