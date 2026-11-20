import type { Store } from './windowPos';

/**
 * Starter goals: after the first-time tour (firstSteps.ts), a small card of a few things to try next in the shared
 * world, each ticked off as the player does it, so a newcomer always has a next step. The shell says what the player
 * has made (GoalSense, sharedShell.ts goalSense). Put away with its ×, or once every goal is done; remembered in this
 * browser. The You menu's "Show the quick tour" brings the tour back, and the goals after it.
 */

export const GOALS_KEY = 'oml-goals';

/** What this player has made, as far as the goals care. */
export interface GoalSense {
  /** Households in buildings credited to them (playerStats.ts creditOf). */
  homes: number;
  shopsZoned: boolean;
  jobsZoned: boolean;
  schools: number;
  lines: number;
}

export interface Goal { id: string; label: string; hint: string; done: (s: GoalSense) => boolean }

export const HOMES_GOAL = 50;

export const STARTER_GOALS: Goal[] = [
  { id: 'homes', label: `Grow to ${HOMES_GOAL} households`, hint: 'Zone more Houses along your streets. Jobs and shops nearby bring people faster.', done: (s) => s.homes >= HOMES_GOAL },
  { id: 'shops', label: 'Zone some shops', hint: 'Build, then Corner shops: drag along a street near your homes.', done: (s) => s.shopsZoned },
  { id: 'jobs', label: 'Zone some jobs', hint: 'Build, then Offices or Industry. Keep industry away from homes: it is noisy.', done: (s) => s.jobsZoned },
  { id: 'school', label: 'Build a school', hint: 'Build, then Services, then an Elementary School beside a street.', done: (s) => s.schools > 0 },
  { id: 'bus', label: 'Start a bus route', hint: 'Build, then Transit, then Bus route: tap a few stops, then the first one again.', done: (s) => s.lines > 0 },
];

const local = (): Store | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };

/** Has this browser put the goals away? */
export function goalsPutAway(store: Store | null = local()): boolean {
  try { return !!store?.getItem(GOALS_KEY); } catch { return true; }
}
export function putGoalsAway(how: 'dismissed' | 'done', store: Store | null = local()): void {
  try { store?.setItem(GOALS_KEY, how); } catch { /* (private browsing) */ }
}
/** Bring them back (the tour shown again from the You menu). */
export function resetGoals(store: (Store & { removeItem?(k: string): void }) | null = local()): void {
  try { store?.removeItem?.(GOALS_KEY); } catch { /* (private browsing) */ }
}

/** How many of the goals are done. */
export const goalsDone = (s: GoalSense): number => STARTER_GOALS.filter((g) => g.done(s)).length;

/** The card on screen. */
export class StarterGoals {
  private static current: StarterGoals | null = null;
  private el = document.createElement('div');
  private timer = 0;
  private open = true;
  private last = '';

  /** Show the goals, unless this browser put them away. */
  static show(sense: () => GoalSense | null, anyway = false): void {
    if (StarterGoals.current || (!anyway && goalsPutAway())) return;
    StarterGoals.current = new StarterGoals(sense);
  }

  private constructor(private readonly sense: () => GoalSense | null) {
    this.el.className = 'sw-goals';
    this.el.setAttribute('role', 'region');
    this.el.setAttribute('aria-label', 'Starter goals');
    this.el.addEventListener('click', (e) => {
      e.stopPropagation();
      const b = (e.target as HTMLElement).closest<HTMLElement>('button');
      if (!b) return;
      if (b.dataset.g === 'close') { putGoalsAway('dismissed'); this.close(); return; }
      if (b.dataset.g === 'fold') { this.open = !this.open; this.last = ''; this.draw(); }
    });
    document.body.appendChild(this.el);
    this.draw();
    this.timer = window.setInterval(() => this.draw(), 1000);
  }

  private draw(): void {
    let s: GoalSense | null = null;
    try { s = this.sense(); } catch { s = null; }
    if (!s) return;
    const n = goalsDone(s), all = STARTER_GOALS.length;
    const next = STARTER_GOALS.find((g) => !g.done(s!));
    const html = `<div class="sw-ghead"><button type="button" data-g="fold" aria-expanded="${this.open}"><b>Starter goals</b><span>${n} of ${all}</span></button><button type="button" class="sw-gx" data-g="close" title="Put the goals away" aria-label="Put the goals away">×</button></div>
      ${this.open ? `<ul>${STARTER_GOALS.map((g) => `<li class="${g.done(s!) ? 'ok' : g === next ? 'next' : ''}"><i aria-hidden="true">${g.done(s!) ? '✓' : ''}</i><span>${g.label}${g === next ? `<small>${g.hint}</small>` : ''}</span></li>`).join('')}</ul>` : ''}
      ${n === all ? '<p class="sw-gall">All done. You know your way round now: the rest of Build is yours to try.</p>' : ''}`;
    if (html === this.last) return;
    this.last = html;
    this.el.innerHTML = html;
    if (n === all) { putGoalsAway('done'); window.setTimeout(() => this.close(), 12000); }
  }

  private close(): void {
    clearInterval(this.timer);
    this.el.remove();
    if (StarterGoals.current === this) StarterGoals.current = null;
  }
}
