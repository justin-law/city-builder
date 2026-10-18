import type { Town } from './stats';

/**
 * Daily and weekly challenges: one of each at a time, the same for every town
 * in the region (picked from the date), each measured from where the town
 * stood when it began ("add 20 households today"). They run on real days and
 * weeks (UTC, weeks from Monday), since the shared clock can't be sped up and
 * the point is a reason to come back. Checked once a game hour with the goals.
 */
export type Period = 'daily' | 'weekly';
export type ChallengeKind = 'homes' | 'shops' | 'jobs' | 'happy' | 'flowing' | 'zoning';

/** One challenge as a town holds it: which period it belongs to, its target and how far along it is. */
export interface Challenge {
  /** The day or week number it was set for. */
  period: number;
  kind: ChallengeKind;
  /** The town's figure when it began (for 'flowing': unused). */
  base: number;
  want: number;
  /** 'flowing': game hours in a row with traffic moving. */
  streak?: number;
  done?: boolean;
}

export const REWARD: Record<Period, { cash: number; influence: number }> = {
  // (a week's challenge used to pay more than becoming a Suburb, so money stopped mattering by day 2)
  daily: { cash: 120_000, influence: 8 },
  weekly: { cash: 400_000, influence: 25 },
};

const DAY = 86_400_000;
/** The day or week a moment falls in. Day 0 was a Thursday, so weeks are shifted to start on Mondays. */
export const periodOf = (p: Period, now: number) => (p === 'daily' ? Math.floor(now / DAY) : Math.floor((Math.floor(now / DAY) + 3) / 7));
/** When that day or week ends (ms). */
export const periodEnd = (p: Period, n: number) => (p === 'daily' ? (n + 1) * DAY : ((n + 1) * 7 - 3) * DAY);

/** A flowing hour: traffic at this share of the speed limit or better. */
const FLOWING = 80;

interface Template {
  /** Can a town like this take it on? */
  fits(t: Town): boolean;
  /** The town's figure now. */
  figure(t: Town): number;
  /** How much to add (or, for 'flowing', how many hours in a row). */
  want(t: Town, weekly: boolean): number;
  text(want: number, weekly: boolean): string;
}
const zoned = (t: Town) => t.zoned.r + t.zoned.c + t.zoned.o + t.zoned.i;
const when = (weekly: boolean) => (weekly ? 'this week' : 'today');

export const CHALLENGES: Record<ChallengeKind, Template> = {
  homes: { fits: (t) => t.plots > 0, figure: (t) => t.households, want: (t, w) => Math.max(w ? 60 : 15, Math.round(t.households * (w ? 0.5 : 0.15))), text: (n, w) => `Make room for ${n.toLocaleString()} more households ${when(w)}.` },
  shops: { fits: (t) => t.households >= 20, figure: (t) => t.shops, want: (t, w) => (w ? 3 : 1) + Math.floor(t.shops * (w ? 0.3 : 0.1)), text: (n, w) => `Open ${n} more ${n === 1 ? 'shop' : 'shops'} ${when(w)}.` },
  jobs: { fits: (t) => t.households >= 20, figure: (t) => t.jobs, want: (t, w) => Math.max(w ? 60 : 15, Math.round(t.jobs * (w ? 0.4 : 0.15))), text: (n, w) => `Bring ${n.toLocaleString()} more jobs to town ${when(w)}.` },
  happy: { fits: (t) => t.households >= 20 && t.desire <= (100 - 8), figure: (t) => t.desire, want: (_t, w) => (w ? 6 : 3), text: (n, w) => `Raise the average desirability of your homes by ${n} ${when(w)}.` },
  flowing: { fits: (t) => t.households >= 50, figure: () => 0, want: (_t, w) => (w ? 36 : 8), text: (n, w) => `No gridlock: keep traffic at ${FLOWING}% of the speed limit for ${n} game hours in a row ${when(w)}.` },
  zoning: { fits: (t) => t.plots > 0, figure: zoned, want: (_t, w) => (w ? 2000 : 400), text: (n, w) => `Zone ${n.toLocaleString()} more metres of road frontage ${when(w)}.` },
};
const ORDER: ChallengeKind[] = ['homes', 'flowing', 'shops', 'zoning', 'jobs', 'happy'];

/** The challenge for this period: the date picks where to start in the list, and the first that fits the town is taken. */
export function pick(p: Period, n: number, t: Town): Challenge | null {
  const start = ((n * (p === 'daily' ? 7 : 5)) % ORDER.length + ORDER.length) % ORDER.length;
  for (let k = 0; k < ORDER.length; k++) {
    const kind = ORDER[(start + k) % ORDER.length], c = CHALLENGES[kind];
    if (c.fits(t)) return { period: n, kind, base: c.figure(t), want: c.want(t, p === 'weekly') };
  }
  return null;
}

/** How far along a challenge is (what to compare with `want`). */
export const progress = (c: Challenge, t: Town) => (c.kind === 'flowing' ? c.streak ?? 0 : Math.max(0, CHALLENGES[c.kind].figure(t) - c.base));

/** One game hour of a challenge: count a flowing hour (or break the streak). Returns true when it has just been met. */
export function step(c: Challenge, t: Town): boolean {
  if (c.done) return false;
  if (c.kind === 'flowing') c.streak = t.households >= 50 && (t.flow ?? 0) >= FLOWING ? (c.streak ?? 0) + 1 : 0;
  if (progress(c, t) < c.want) return false;
  c.done = true;
  return true;
}

export const challengeText = (c: Challenge, p: Period) => CHALLENGES[c.kind].text(c.want, p === 'weekly');
