import type { Town } from './stats';

/**
 * Badges for different ways of playing a town well: once earned, kept. They
 * pay nothing (tiers and objectives do that); they are something to show the
 * neighbours. Checked once a game hour with the goals.
 */
export interface Facts {
  town: Town;
  tier: number;
  /** The top tier's number. */
  top: number;
  /** The town's treasury. */
  cash: number;
  /** Objective rungs climbed, all objectives together. */
  rungs: number;
}
export interface Achievement { id: string; name: string; blurb: string; earned: (f: Facts) => boolean }

export const ACHIEVEMENTS: Achievement[] = [
  { id: 'founder', name: 'Founder', blurb: 'Claim your first plot.', earned: (f) => f.town.plots > 0 },
  { id: 'engineer', name: 'Traffic engineer', blurb: 'Keep traffic at 85% of the speed limit in a town of 1,000 households.', earned: (f) => f.town.households >= 1000 && (f.town.flow ?? 0) >= 85 },
  { id: 'eco', name: 'Clean living', blurb: 'Reach 500 households with no industry, and desirability of 70.', earned: (f) => f.town.households >= 500 && f.town.built.i === 0 && f.town.desire >= 70 },
  { id: 'tycoon', name: 'Tycoon', blurb: 'Have $10M in the treasury.', earned: (f) => f.cash >= 10_000_000 },
  { id: 'transit', name: 'Transit champion', blurb: 'Run three bus routes.', earned: (f) => f.town.routes >= 3 },
  { id: 'shops', name: 'High street', blurb: 'Have ten shops in town.', earned: (f) => f.town.shops >= 10 },
  { id: 'jobs', name: 'Work close to home', blurb: 'As many jobs as households, with at least 300 households.', earned: (f) => f.town.households >= 300 && f.town.jobs >= f.town.households },
  { id: 'climber', name: 'Overachiever', blurb: 'Meet ten objectives.', earned: (f) => f.rungs >= 10 },
  { id: 'top', name: 'As big as it gets', blurb: 'Reach the top tier.', earned: (f) => f.tier >= f.top },
];
