import { tapWords } from './touchWords';
import type { Store } from './windowPos';

/**
 * The first-time tour: four short cards (welcome, roads, zones, buildings) shown once, the first time a
 * browser opens the shared world (and, separately, the first time it plays alone in /advanced). Each card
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
export const SHARED_TOUR: TourStep[] = [
  { title: 'Welcome to the shared city',
    text: 'Everyone builds this one city together. Drag the map to look around and scroll to zoom. Three things get you going: <b>roads</b>, <b>zones</b> and <b>buildings</b>.',
    touch: 'Everyone builds this one city together. Drag the map to look around and pinch to zoom. Three things get you going: <b>roads</b>, <b>zones</b> and <b>buildings</b>.' },
  { title: 'Draw a road',
    text: 'Press <b>Build</b>, open <b>Roads</b> and pick <b>Street</b>. Then press on the map, drag, and let go. End on another road to join it. <b>Done</b> puts the tool down.',
    touch: 'Tap <b>Build</b>, open <b>Roads</b> and pick <b>Street</b>. Then tap where the road starts and drag from the blue dot; drag the dot again to carry on. <b>Done</b> puts the tool down.',
    spots: [`${sheet} [data-t="road:street"]`, `${sheet} [data-cat="roads"]`, build, `${sheet} [data-back]`] },
  { title: 'Zone beside it',
    text: 'You don\'t place every house: zone the land along a road and the city builds there. In <b>Build</b>, open <b>Zones</b>, pick homes, shops or offices, and drag along your street.',
    spots: [`${sheet} [data-t^="zone:res"]`, `${sheet} [data-cat="zones"]`, build, `${sheet} [data-back]`] },
  { title: 'Place a building',
    text: 'For one building of your own, open a category such as <b>Leisure</b>, pick a park, and click beside a street. <b>Bulldoze</b> (at the foot of Build) takes back anything you made.',
    spots: [`${sheet} .sw-items [data-pic="park"]`, `${sheet} [data-cat="leisure"]`, build, `${sheet} [data-back]`] },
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
    text: 'You don\'t place every house: zone the land along a road and people build there. Open <b>Zones</b>, pick <b>Low density</b>, and drag along your street.',
    spots: [`${tray('zones')} [data-zone="res-low"]`, '#dock [data-cat="zones"]'] },
  { title: 'Place a building',
    text: 'Parks, schools, power and the rest you place yourself: open <b>Build</b>, pick one, and click beside a street. <b>Bulldoze</b> takes things away again.',
    spots: [`${tray('place')} #placeTools button`, '#dock [data-cat="place"]'] },
];

const touchScreen = () => matchMedia('(pointer: coarse)').matches;

/** The tour on screen (one at a time). */
export class FirstSteps {
  private static current: FirstSteps | null = null;
  private el = document.createElement('div');
  private at = 0;
  private ringed: Element | null = null;
  private timer = 0;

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
    // (clicks stay in the card: the shared shell closes its Build menu on a click anywhere else, and Next shouldn't)
    this.el.addEventListener('click', (e) => {
      e.stopPropagation();
      const b = (e.target as HTMLElement).closest<HTMLElement>('button');
      if (!b) return;
      if (b.dataset.go === 'next') this.go(1);
      else if (b.dataset.go === 'back') this.go(-1);
      else if (b.dataset.go === 'skip') this.end('skipped');
      else if (b.dataset.go === 'done') this.end('done');
    });
    document.body.appendChild(this.el);
    document.body.classList.add('touring');
    this.draw();
    this.timer = window.setInterval(() => this.ring(), 300);
  }

  private go(by: number): void {
    this.at = Math.max(0, Math.min(this.steps.length - 1, this.at + by));
    this.draw();
  }

  private draw(): void {
    const s = this.steps[this.at], n = this.steps.length, last = this.at === n - 1;
    const text = touchScreen() ? s.touch ?? tapWords(s.text) : s.text;
    this.el.innerHTML = `<div class="tour-head"><span class="tour-n">${this.at + 1} of ${n}</span><button type="button" class="tour-skip" data-go="skip"${last ? ' hidden' : ''}>Skip</button></div>
      <h3>${s.title}</h3><p>${text}</p>
      <div class="tour-acts"><span class="tour-dots">${this.steps.map((_, i) => `<i${i === this.at ? ' class="on"' : ''}></i>`).join('')}</span>
        <button type="button" data-go="back"${this.at ? '' : ' hidden'}>Back</button>
        <button type="button" class="go" data-go="${last ? 'done' : 'next'}">${last ? 'Done' : 'Next'}</button></div>`;
    this.ring();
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
    this.el.remove();
    document.body.classList.remove('touring');
    if (FirstSteps.current === this) FirstSteps.current = null;
    if (how) tourSeen(this.where, how);
  }
}
