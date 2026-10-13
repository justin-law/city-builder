import { isHome, type BuildingKind } from './buildings';
import type { World } from './world';

/**
 * What a mayor is working towards in the shared region (docs/OBJECTIVES_PLAN.md).
 * Two layers, neither of them a contest:
 *
 * - **Tiers**: a town moves up from Homestead to City as it grows and becomes
 *   a better place to live. Each step pays money and influence once, and
 *   raises the influence the town earns per hour. A tier is never lost.
 * - **Requests**: one thing at a time that the residents or downtown ask for
 *   ("somewhere to shop", "a bus into town"). Meeting it pays a little, and
 *   the next request arrives within the hour. Nothing happens if you ignore it.
 */
export interface Tier { name: string; households: number; jobs: number; desire: number; cash: number; influence: number }
export const TIERS: Tier[] = [
  { name: 'Homestead', households: 0, jobs: 0, desire: 0, cash: 0, influence: 0 },
  { name: 'Hamlet', households: 25, jobs: 0, desire: 0, cash: 150_000, influence: 10 },
  { name: 'Village', households: 100, jobs: 20, desire: 0, cash: 300_000, influence: 20 },
  { name: 'Suburb', households: 300, jobs: 100, desire: 50, cash: 600_000, influence: 40 },
  { name: 'Town', households: 800, jobs: 400, desire: 55, cash: 1_200_000, influence: 80 },
  { name: 'City', households: 2000, jobs: 1200, desire: 60, cash: 2_500_000, influence: 150 },
];
/** Extra influence per game hour of play, per tier reached. */
export const TIER_INFLUENCE = 1;

/** A player's town in figures. */
export interface Town { plots: number; households: number; jobs: number; shops: number; desire: number; high: number; routes: number }

export type RequestKind = 'homes' | 'shops' | 'jobs' | 'desire' | 'bus' | 'wealth';
export interface Request { kind: RequestKind; want: number; cash: number; influence: number; text: string }
interface State { tier: number; request: Request | null; done: number; last?: RequestKind }

/** What the interface shows: where the town stands, what the next tier needs, and the open request. */
export interface GoalsView {
  tier: number;
  name: string;
  town: Town;
  next: { name: string; cash: number; influence: number; needs: { label: string; have: number; want: number }[] } | null;
  request: (Request & { have: number }) | null;
  done: number;
}

const SHOPS = new Set<BuildingKind>(['megamart', 'strip', 'shops', 'storefront', 'burger', 'gas']);
const STEPS = [10, 25, 50, 100, 150, 200, 300, 400, 600, 800, 1000, 1300, 1600, 2000, 2500, 3000, 4000, 5000];
const nextStep = (v: number) => STEPS.find((s) => s > v) ?? Math.ceil((v + 1) / 1000) * 1000;

export class Goals {
  private states = new Map<string, State>();

  constructor(private readonly world: World) {}

  save(): [string, State][] {
    return [...this.states];
  }

  load(o: [string, State][] | undefined): void {
    this.states = new Map(o ?? []);
  }

  private state(player: string): State {
    return this.states.get(player) ?? this.states.set(player, { tier: 0, request: null, done: 0 }).get(player)!;
  }

  tierOf(player: string): number {
    return this.states.get(player)?.tier ?? 0;
  }

  town(player: string): Town {
    const w = this.world, plots = w.plots;
    const t: Town = { plots: 0, households: 0, jobs: 0, shops: 0, desire: 0, high: 0, routes: 0 };
    if (!plots) return t;
    for (const who of plots.owner.values()) if (who === player) t.plots++;
    let homes = 0, sum = 0;
    for (const b of w.buildings.values()) {
      if (plots.ownerAt({ x: b.ox + b.vx * b.d / 2, y: b.oy + b.vy * b.d / 2 }) !== player) continue;
      t.households += b.households; t.jobs += b.jobs;
      if (SHOPS.has(b.kind)) t.shops++;
      if (isHome(b.kind)) { homes++; sum += b.desire ?? 60; if (b.wealth === 2) t.high += b.households; }
    }
    t.desire = homes ? Math.round(sum / homes) : 0;
    t.routes = w.routes.filter((r) => (r.owner ?? 'local') === player).length;
    return t;
  }

  private have(kind: RequestKind, t: Town): number {
    return kind === 'homes' ? t.households : kind === 'shops' ? t.shops : kind === 'jobs' ? t.jobs : kind === 'desire' ? t.desire : kind === 'bus' ? t.routes : t.high;
  }

  /** The next thing to ask this town for, or null if there is nothing sensible yet. */
  private ask(s: State, t: Town): Request | null {
    if (!t.plots) return null;
    const c: Request[] = [];
    const homes = nextStep(t.households);
    c.push({ kind: 'homes', want: homes, cash: 60_000 + homes * 400, influence: 6, text: `Families are asking about your town. Make room for ${homes} households.` });
    if (t.households >= 20 && t.shops < Math.ceil(t.households / 150)) c.push({ kind: 'shops', want: t.shops + 1, cash: 120_000, influence: 8, text: t.shops ? 'The shops are crowded. Residents want another one: zone commercial frontage, or bring a business in.' : 'There is nowhere to buy milk. Residents want a shop: zone commercial frontage, or bring a business in.' });
    if (t.households >= 40 && t.jobs < t.households * 0.5) { const jobs = nextStep(t.jobs); c.push({ kind: 'jobs', want: jobs, cash: 100_000 + jobs * 300, influence: 8, text: `Everybody here drives downtown to work. Get ${jobs} jobs onto your own land: offices, shops or industry.` }); }
    if (t.households >= 30 && t.desire < 75) { const d = Math.floor(t.desire / 5) * 5 + 5; c.push({ kind: 'desire', want: d, cash: 150_000, influence: 12, text: `Residents think the town could be nicer. Raise the average desirability of your homes to ${d}: less traffic past the door, cleaner air, shorter trips.` }); }
    if (t.households >= 150 && !t.routes) c.push({ kind: 'bus', want: 1, cash: 400_000, influence: 15, text: 'Downtown is asking for fewer cars. Open a bus route from your town.' });
    if (t.households >= 100) { const h = nextStep(t.high); c.push({ kind: 'wealth', want: h, cash: 150_000 + h * 1000, influence: 12, text: `The council would like a better class of taxpayer. Attract ${h} high-income households: they come where homes are most desirable.` }); }
    const fresh = c.filter((r) => r.kind !== s.last);
    const pool = fresh.length ? fresh : c;
    return pool[s.done % pool.length] ?? null;
  }

  /**
   * Once a game hour: promote the towns that have earned it, pay for the
   * requests that have been met and hand out new ones. `pay` gives the rewards.
   * Returns what to tell people: `all` is news for the whole region.
   */
  hour(players: Iterable<string>, pay: (player: string, cash: number, influence: number) => void, nameOf: (player: string) => string = () => 'Your town'): { player: string; text: string; all?: string }[] {
    const out: { player: string; text: string; all?: string }[] = [];
    for (const p of players) {
      const s = this.state(p), t = this.town(p);
      while (s.tier + 1 < TIERS.length) {
        const n = TIERS[s.tier + 1];
        if (t.households < n.households || t.jobs < n.jobs || t.desire < n.desire) break;
        s.tier++;
        pay(p, n.cash, n.influence);
        out.push({ player: p, text: `Your town is now a ${n.name}! The region sends $${Math.round(n.cash / 1000)}k and ${n.influence} influence.`, all: `${nameOf(p)}'s town is now a ${n.name}.` });
      }
      const r = s.request;
      if (r && this.have(r.kind, t) >= r.want) {
        pay(p, r.cash, r.influence);
        s.done++; s.last = r.kind; s.request = null;
        out.push({ player: p, text: `Request met: $${Math.round(r.cash / 1000)}k and ${r.influence} influence. The residents already have another idea.` });
      }
      if (!s.request) {
        s.request = this.ask(s, t);
        if (s.request && this.have(s.request.kind, t) >= s.request.want) s.request = null; // (already true: ask again next hour)
      }
    }
    return out;
  }

  /** Pass on the current request: another comes with the next hour. */
  skip(player: string): void {
    const s = this.state(player);
    if (!s.request) return;
    s.last = s.request.kind;
    s.done++;
    s.request = null;
  }

  view(player: string): GoalsView {
    const s = this.state(player), t = this.town(player), n = TIERS[s.tier + 1];
    return {
      tier: s.tier, name: TIERS[s.tier].name, town: t, done: s.done,
      next: n ? {
        name: n.name, cash: n.cash, influence: n.influence,
        needs: [{ label: 'Households', have: t.households, want: n.households }, { label: 'Jobs', have: t.jobs, want: n.jobs }, { label: 'Desirability', have: t.desire, want: n.desire }].filter((x) => x.want > 0),
      } : null,
      request: s.request ? { ...s.request, have: this.have(s.request.kind, t) } : null,
    };
  }
}
