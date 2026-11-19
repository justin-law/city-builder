import { ACHIEVEMENTS } from './achievements';
import { challengeText, periodEnd, periodOf, pick, progress, REWARD, step, type Challenge, type Period } from './challenges';
import type { Town } from './stats';
import type { World } from './world';

export type { Town } from './stats';

/**
 * What a mayor is working towards in the shared region (docs/OBJECTIVES_PLAN.md).
 * Three layers, none of them a contest:
 *
 * - **Tiers**: a town moves up from Homestead to Metropolis as it grows and
 *   becomes a better place to live. Each step pays money and influence once,
 *   raises the influence the town earns per hour, and unlocks tools
 *   (unlocks.ts). A tier is never lost.
 * - **Objectives**: three standing targets, always on the card: grow
 *   (households), keep residents happy (average desirability of homes), and
 *   keep traffic moving (speed against the limit, once the town is big enough
 *   for that to be hard). Each is a ladder: meeting a rung pays once, and the
 *   next rung shows. They are checked once a game hour, like tiers.
 * - **Challenges**: one daily and one weekly, the same for the whole region
 *   (challenges.ts): a reason to come back tomorrow.
 * - **Requests**: one thing at a time that the residents or downtown ask for
 *   ("somewhere to shop", "a bus into town"). Meeting it pays a little, and
 *   the next request arrives within the hour. Nothing happens if you ignore it.
 */
export interface Tier { name: string; households: number; jobs: number; desire: number; cash: number; influence: number }
export const TIERS: Tier[] = [
  { name: 'Homestead', households: 0, jobs: 0, desire: 0, cash: 0, influence: 0 },
  { name: 'Hamlet', households: 25, jobs: 0, desire: 0, cash: 150_000, influence: 10 },
  { name: 'Village', households: 100, jobs: 20, desire: 0, cash: 300_000, influence: 20 },
  { name: 'Suburb', households: 300, jobs: 100, desire: 45, cash: 600_000, influence: 40 },
  { name: 'Town', households: 800, jobs: 400, desire: 50, cash: 1_200_000, influence: 80 },
  { name: 'City', households: 2000, jobs: 1200, desire: 55, cash: 2_500_000, influence: 150 },
  { name: 'Metropolis', households: 5000, jobs: 3000, desire: 58, cash: 5_000_000, influence: 300 },
];
/** Extra influence per game hour of play, per tier reached. */
export const TIER_INFLUENCE = 1;

export type ObjectiveKind = 'population' | 'happiness' | 'flow';
/** One rung of an objective: the figure to reach, the households the town needs for it to count, and the reward. */
export interface Rung { want: number; households: number; cash: number; influence: number }
export const OBJECTIVES: Record<ObjectiveKind, { label: string; unit: string; rungs: Rung[] }> = {
  population: { label: 'Grow', unit: 'households', rungs: [
    { want: 50, households: 0, cash: 100_000, influence: 5 },
    { want: 150, households: 0, cash: 200_000, influence: 10 },
    { want: 400, households: 0, cash: 400_000, influence: 20 },
    { want: 1000, households: 0, cash: 800_000, influence: 35 },
    { want: 2500, households: 0, cash: 1_500_000, influence: 60 },
    { want: 5000, households: 0, cash: 3_000_000, influence: 100 },
  ] },
  // (a handful of houses is not a town: happiness counts from 20 households, traffic from 100)
  happiness: { label: 'Keep residents happy', unit: 'desirability', rungs: [
    { want: 55, households: 20, cash: 100_000, influence: 8 },
    { want: 60, households: 80, cash: 200_000, influence: 12 },
    { want: 65, households: 200, cash: 350_000, influence: 18 },
    { want: 70, households: 500, cash: 600_000, influence: 30 },
    { want: 75, households: 1200, cash: 1_000_000, influence: 50 },
  ] },
  flow: { label: 'Keep traffic moving', unit: '% of the speed limit', rungs: [
    { want: 80, households: 100, cash: 150_000, influence: 10 },
    { want: 80, households: 300, cash: 300_000, influence: 15 },
    { want: 75, households: 800, cash: 600_000, influence: 25 },
    { want: 75, households: 2000, cash: 1_200_000, influence: 45 },
    { want: 70, households: 4000, cash: 2_500_000, influence: 80 },
  ] },
};
export const OBJECTIVE_ORDER: ObjectiveKind[] = ['population', 'happiness', 'flow'];

/** An objective's figure for a town (traffic flow is null until the simulation has measured it). */
const figure = (kind: ObjectiveKind, t: Town): number | null => (kind === 'population' ? t.households : kind === 'happiness' ? t.desire : t.flow);

export type RequestKind = 'homes' | 'shops' | 'jobs' | 'desire' | 'bus' | 'wealth';
export interface Request { kind: RequestKind; want: number; cash: number; influence: number; text: string }
/**
 * `obj`: how many rungs of each objective the town has climbed; `badges`: the achievements it has earned
 * (both absent in saves from before they existed: none).
 */
interface State {
  tier: number; request: Request | null; done: number; last?: RequestKind; obj?: Partial<Record<ObjectiveKind, number>>; badges?: string[];
  /** The current daily and weekly challenge. */
  ch?: Partial<Record<Period, Challenge>>;
  /** A town founded before tools were locked by tier: it keeps every tool (see World.loadState). */
  veteran?: true;
  /** The highest tier whose reward has been paid (absent: the current tier). Set by an admin's jump, so tiers skipped over never pay out. */
  paid?: number;
}

/** An objective as the card shows it. `have` is null while traffic has not been measured. */
export interface ObjectiveView {
  kind: ObjectiveKind; label: string; unit: string; text: string;
  have: number | null; want: number;
  /** Households the town needs before this rung counts (0: none). */
  households: number;
  cash: number; influence: number;
  /** The rung (from 0) and how many there are. */
  rung: number; rungs: number;
}

/** What the interface shows: where the town stands, what the next tier needs, the objectives and the open request. */
export interface GoalsView {
  tier: number;
  name: string;
  town: Town;
  /** `opens`: the unlock keys (unlocks.ts) the next tier opens. */
  /** `needs`: each requirement, with how to meet it (`hint`) while it is unmet. */
  next: { name: string; cash: number; influence: number; needs: { label: string; have: number; want: number; hint?: string }[]; opens: string[] } | null;
  request: (Request & { have: number }) | null;
  done: number;
  /** The open rung of each objective (one climbed to the top is left out). */
  objectives: ObjectiveView[];
  /** Founded before tools were locked by tier: every tool is open. */
  veteran: boolean;
  /** Every achievement, and whether this town has it. */
  badges: { id: string; name: string; blurb: string; earned: boolean }[];
  /** This day's and this week's challenge (once the hour has set them). `ends`: when it runs out (ms since 1970). */
  challenges: { period: Period; text: string; have: number; want: number; done: boolean; cash: number; influence: number; ends: number }[];
}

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

  /** A guest's town joins an account: the account keeps its own progress, if it has any, else takes the guest's. */
  merge(from: string, to: string): void {
    const s = this.states.get(from);
    if (s && !this.states.has(to)) this.states.set(to, s);
    this.states.delete(from);
  }

  private state(player: string): State {
    return this.states.get(player) ?? this.states.set(player, { tier: 0, request: null, done: 0 }).get(player)!;
  }

  tierOf(player: string): number {
    return this.states.get(player)?.tier ?? 0;
  }

  /** Let a town keep every tool whatever its tier (it was founded before tools were locked by tier). */
  grandfather(player: string): void {
    this.state(player).veteran = true;
  }

  isVeteran(player: string): boolean {
    return !!this.states.get(player)?.veteran;
  }

  /**
   * An admin's lever: put a town at any tier, up or down, at once (its tools follow). No reward is paid
   * for the jump, and the tiers up to it count as paid, so they never pay out later; above the highest
   * tier ever paid, climbing pays as usual. Nothing built is touched: tiers only lock new building.
   */
  setTier(player: string, tier: number): void {
    const s = this.state(player);
    const t = Math.max(0, Math.min(TIERS.length - 1, Math.floor(tier)));
    s.paid = Math.max(s.paid ?? s.tier, s.tier, t);
    s.tier = t;
  }

  town(player: string): Town {
    return this.world.stats.town(player);
  }

  /** The rung of an objective this town is on, or null when it has climbed them all. */
  private rung(s: State, kind: ObjectiveKind): Rung | null {
    return OBJECTIVES[kind].rungs[s.obj?.[kind] ?? 0] ?? null;
  }

  private meets(kind: ObjectiveKind, r: Rung, t: Town): boolean {
    const v = figure(kind, t);
    return v !== null && t.households >= r.households && v >= r.want;
  }

  private objectiveText(kind: ObjectiveKind, r: Rung): string {
    const by = r.households ? ` with at least ${r.households.toLocaleString()} households` : '';
    return kind === 'population' ? `Make room for ${r.want.toLocaleString()} households.`
      : kind === 'happiness' ? `Raise the average desirability of your homes to ${r.want}${by}.`
      : `Keep cars on your roads moving at ${r.want}% of the speed limit${by}.`;
  }

  /** How a town adds jobs with the rules and tools it has ('classic' rules keep industry to avenues). */
  private jobsHint(player: string): string {
    if (this.world.zoningRules === 'open') return 'zone shops or industry along your streets, or build a school or police station';
    const avenues = !this.world.lockedFor(player, 'road:avenue');
    return avenues ? 'zone shops, or industry along an avenue; a school or police station brings jobs too' : 'zone shops along your streets, or build a school or police station';
  }

  private have(kind: RequestKind, t: Town): number {
    return kind === 'homes' ? t.households : kind === 'shops' ? t.shops : kind === 'jobs' ? t.jobs : kind === 'desire' ? t.desire : kind === 'bus' ? t.routes : t.high;
  }

  /** The next thing to ask this town for, or null if there is nothing sensible yet. */
  private ask(p: string, s: State, t: Town): Request | null {
    if (!t.plots) return null;
    const c: Request[] = [];
    const homes = nextStep(t.households);
    c.push({ kind: 'homes', want: homes, cash: 60_000 + homes * 400, influence: 6, text: `Families are asking about your town. Make room for ${homes} households.` });
    if (t.households >= 20 && t.shops < Math.ceil(t.households / 150)) c.push({ kind: 'shops', want: t.shops + 1, cash: 120_000, influence: 8, text: t.shops ? 'The shops are crowded. Residents want another one: zone commercial frontage, or bring a business in.' : 'There is nowhere to buy milk. Residents want a shop: zone commercial frontage, or bring a business in.' });
    if (t.households >= 40 && t.jobs < t.households * 0.5) { const jobs = nextStep(t.jobs); c.push({ kind: 'jobs', want: jobs, cash: 100_000 + jobs * 300, influence: 8, text: `Everybody here drives downtown to work. Get ${jobs} jobs onto your own land: ${this.jobsHint(p)}.` }); }
    if (t.households >= 30 && t.desire < 75) { const d = Math.floor(t.desire / 5) * 5 + 5; c.push({ kind: 'desire', want: d, cash: 150_000, influence: 12, text: `Residents think the town could be nicer. Raise the average desirability of your homes to ${d}: less traffic past the door, cleaner air, shorter trips.` }); }
    if (t.households >= 150 && !t.routes) c.push({ kind: 'bus', want: 1, cash: 400_000, influence: 15, text: 'Downtown is asking for fewer cars. Open a bus route from your town.' });
    if (t.households >= 100) { const h = nextStep(t.high); c.push({ kind: 'wealth', want: h, cash: 150_000 + h * 1000, influence: 12, text: `The council would like a better class of taxpayer. Attract ${h} high-income households: they come where homes are most desirable and have police, fire, a hospital, a school and a park close by.` }); }
    const fresh = c.filter((r) => r.kind !== s.last);
    const pool = fresh.length ? fresh : c;
    return pool[s.done % pool.length] ?? null;
  }

  /**
   * Once a game hour: promote the towns that have earned it, pay for the
   * objectives and requests that have been met and hand out new requests.
   * `pay` gives the rewards; `cashOf` is each town's treasury (for the
   * achievements); `now` is the real time, for the challenges. Returns what to tell people: `all` is news for the whole
   * region. Each step is also announced on `world.events`.
   */
  hour(players: Iterable<string>, pay: (player: string, cash: number, influence: number) => void, nameOf: (player: string) => string = () => 'Your town', cashOf: (player: string) => number = () => 0, now = Date.now()): { player: string; text: string; all?: string }[] {
    const out: { player: string; text: string; all?: string }[] = [];
    const ev = this.world.events;
    for (const p of players) {
      const s = this.state(p), t = this.town(p);
      const paidTo = s.paid ?? s.tier;
      while (s.tier + 1 < TIERS.length) {
        const n = TIERS[s.tier + 1];
        if (t.households < n.households || t.jobs < n.jobs || t.desire < n.desire) break;
        s.tier++;
        ev.emit('tier', { player: p, tier: s.tier, name: n.name });
        // (a tier paid for once, before an admin set the town lower, is not paid for again)
        if (s.tier > paidTo) {
          pay(p, n.cash, n.influence);
          out.push({ player: p, text: `Your town is now a ${n.name}! The region sends $${Math.round(n.cash / 1000)}k and ${n.influence} influence.`, all: `${nameOf(p)}'s town is now a ${n.name}.` });
        } else out.push({ player: p, text: `Your town is a ${n.name} again.` });
      }
      s.paid = Math.max(paidTo, s.tier);
      for (const kind of OBJECTIVE_ORDER) {
        for (let o = this.rung(s, kind); o && t.plots && this.meets(kind, o, t); o = this.rung(s, kind)) {
          (s.obj ??= {})[kind] = (s.obj[kind] ?? 0) + 1;
          pay(p, o.cash, o.influence);
          ev.emit('objective', { player: p, kind, want: o.want, cash: o.cash, influence: o.influence });
          out.push({ player: p, text: `Objective met (${OBJECTIVES[kind].label.toLowerCase()}): $${Math.round(o.cash / 1000)}k and ${o.influence} influence.` });
        }
      }
      const facts = { town: t, tier: s.tier, top: TIERS.length - 1, cash: cashOf(p), rungs: Object.values(s.obj ?? {}).reduce((a, b) => a + b, 0) };
      for (const a of ACHIEVEMENTS) {
        if (s.badges?.includes(a.id) || !a.earned(facts)) continue;
        (s.badges ??= []).push(a.id);
        ev.emit('achievement', { player: p, id: a.id, name: a.name });
        out.push({ player: p, text: `Achievement: ${a.name}. ${a.blurb}`, all: `${nameOf(p)} earned ${a.name}.` });
      }
      for (const period of ['daily', 'weekly'] as Period[]) {
        const n = periodOf(period, now), ch = (s.ch ??= {});
        const c = ch[period];
        if (!c || c.period !== n) { const fresh = t.plots ? pick(period, n, t) : null; if (fresh) ch[period] = fresh; else delete ch[period]; continue; }
        if (!step(c, t)) continue;
        const { cash, influence } = REWARD[period];
        pay(p, cash, influence);
        ev.emit('challenge', { player: p, period, kind: c.kind, cash, influence });
        out.push({ player: p, text: `${period === 'daily' ? 'Daily' : 'Weekly'} challenge done: $${Math.round(cash / 1000)}k and ${influence} influence.` });
      }
      const r = s.request;
      if (r && this.have(r.kind, t) >= r.want) {
        pay(p, r.cash, r.influence);
        ev.emit('request', { player: p, kind: r.kind, want: r.want, cash: r.cash, influence: r.influence });
        s.done++; s.last = r.kind; s.request = null;
        out.push({ player: p, text: `Request met: $${Math.round(r.cash / 1000)}k and ${r.influence} influence. The residents already have another idea.` });
      }
      if (!s.request) {
        s.request = this.ask(p, s, t);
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

  view(player: string, now = Date.now()): GoalsView {
    const s = this.state(player), t = this.town(player), n = TIERS[s.tier + 1];
    return {
      tier: s.tier, name: TIERS[s.tier].name, town: t, done: s.done, veteran: !!s.veteran,
      next: n ? {
        name: n.name, cash: n.cash, influence: n.influence,
        needs: [
          { label: 'Households', have: t.households, want: n.households, hint: 'zone your streets for homes, or line a street with houses (Build, Subdivision)' },
          { label: 'Jobs', have: t.jobs, want: n.jobs, hint: this.jobsHint(player) },
          { label: 'Desirability', have: t.desire, want: n.desire, hint: 'shorter commutes (more lanes or a second way out to the avenue), less traffic past the door, cleaner air, and shops, schools and parks nearby (Views, Desirability shows where)' },
        ].filter((x) => x.want > 0).map((x) => (x.have >= x.want ? { label: x.label, have: x.have, want: x.want } : x)),
        opens: Object.keys(this.world.unlocks).filter((k) => this.world.unlocks[k].tier === s.tier + 1),
      } : null,
      request: s.request ? { ...s.request, have: this.have(s.request.kind, t) } : null,
      objectives: OBJECTIVE_ORDER.flatMap((kind) => {
        const r = this.rung(s, kind), o = OBJECTIVES[kind];
        return r ? [{ kind, label: o.label, unit: o.unit, text: this.objectiveText(kind, r), have: figure(kind, t), want: r.want, households: r.households, cash: r.cash, influence: r.influence, rung: s.obj?.[kind] ?? 0, rungs: o.rungs.length }] : [];
      }),
      badges: ACHIEVEMENTS.map((a) => ({ id: a.id, name: a.name, blurb: a.blurb, earned: !!s.badges?.includes(a.id) })),
      challenges: (['daily', 'weekly'] as Period[]).flatMap((period) => {
        const c = s.ch?.[period];
        if (!c || c.period !== periodOf(period, now)) return [];
        return [{ period, text: challengeText(c, period), have: Math.min(c.want, progress(c, t)), want: c.want, done: !!c.done, ...REWARD[period], ends: periodEnd(period, c.period) }];
      }),
    };
  }
}
