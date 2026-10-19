import { bez } from '../net/geometry';
import { ROAD_TYPES } from '../net/roadTypes';
import { centreOf, isHome, KINDS, ROADLESS } from '../world/buildings';
import type { Mood } from '../world/economy';
import { nearOf, perksAt, UTILITIES, type Utility } from '../world/living';
import type { GameEvents } from '../world/events';
import type { World } from '../world/world';
import { biggestDrag, townHomes } from './insight';

/**
 * The advisor: looks the town over every so often and says what is going wrong, one problem at a time,
 * with where it is. Each kind of problem has an id (the worst junction is just "a junction", wherever it
 * is, so jams moving about don't count as new problems), so it is told once while it lasts (on the event bus, as
 * `advice`), and again only if it comes back after a while; when it goes away, `solved` says so.
 */
export type Advice = GameEvents['advice'];

/** What the advisor looks at besides the world: the latest traffic and junction figures from the simulation. */
export interface Readings {
  /** Speed as a share of the limit, and cars, per road direction (in `edges` order). */
  edgeRatio: Float32Array | null;
  edgeVol: Float32Array | null;
  edges: { seg: number; dir: number }[];
  /** Junctions: node ids, average wait per car (s) and cars waiting now. */
  jNodes: Int32Array | null;
  jDelay: Float32Array | null;
  jQueue: Float32Array | null;
  mood: Mood;
  /** The treasury and what it gained or lost lately (online: per real hour; alone: yesterday). */
  cash: number;
  rate: number | null;
}

const share = (n: number, of: number) => `${Math.round((n / Math.max(1, of)) * 100)}%`;

/** Every problem the advisor can see right now, worst first. */
export function advise(world: World, r: Readings): Advice[] {
  const out: (Advice & { worse: number })[] = [], w = world;
  const town = townHomes(w), households = town.reduce((n, b) => n + b.households, 0);

  // A junction where cars wait a long time.
  if (r.jNodes && r.jDelay && r.jQueue) {
    let worst = -1;
    for (let i = 0; i < r.jNodes.length; i++) if (r.jDelay[i] > 45 && r.jQueue[i] >= 6 && (worst < 0 || r.jDelay[i] * r.jQueue[i] > r.jDelay[worst] * r.jQueue[worst])) worst = i;
    const n = worst >= 0 ? w.net.nodes.get(r.jNodes[worst]) : undefined;
    if (n) out.push({ id: 'junction', topic: 'traffic', title: 'A junction is backed up', worse: 3 + r.jQueue[worst] / 20,
      text: `${Math.round(r.jQueue[worst])} cars are queueing at a junction, waiting ${Math.round(r.jDelay[worst])} seconds each. Try lights or a roundabout there, or give the busiest approach another lane.`, at: { x: n.x, y: n.y } });
  }

  // A busy road where traffic crawls.
  if (r.edgeRatio && r.edgeVol) {
    let worst = -1;
    r.edges.forEach((_, i) => { if (r.edgeRatio![i] < 0.3 && r.edgeVol![i] >= 8 && (worst < 0 || r.edgeVol![i] > r.edgeVol![worst])) worst = i; });
    const s = worst >= 0 ? w.net.segs.get(r.edges[worst].seg) : undefined;
    if (s) out.push({ id: 'road', topic: 'traffic', title: 'Traffic crawls on a busy road', worse: 2 + r.edgeVol[worst] / 30,
      text: `${Math.round(r.edgeVol[worst])} cars are crawling along ${/^[aeiou]/i.test(ROAD_TYPES[s.type].name) ? 'an' : 'a'} ${ROAD_TYPES[s.type].name.toLowerCase()} at ${Math.round(r.edgeRatio[worst] * 100)}% of the limit. Another lane, a second way round, or a bus would help.`, at: bez(w.net.cubic(s), 0.5) });
  }

  // Power, water or waste running short (the shared region only: elsewhere they are taken care of).
  if (w.plots) for (const u of Object.keys(UTILITIES) as Utility[]) {
    // (in your own town: a plant you build serves your town first)
    const c = w.living.coverage(u, w.plots.me);
    if (c < 0.95) out.push({ id: `utility:${u}`, topic: 'utilities', title: `${UTILITIES[u].name} is running short`, worse: 4 + (1 - c) * 10,
      text: `${UTILITIES[u].name} covers only ${Math.round(c * 100)}% of your town's demand, and every home is less desirable for it. Build another ${KINDS[UTILITIES[u].kind].name.toLowerCase()} (Build, Services): it serves your town first.` });
  }

  if (households >= 40) {
    // Homes in bad air.
    const smoggy = town.filter((b) => w.living.pollutionAt(centreOf(b)) > 0.45);
    const n = smoggy.reduce((k, b) => k + b.households, 0);
    if (n / households > 0.1) out.push({ id: 'pollution', topic: 'pollution', title: 'Homes in bad air', worse: 2 + (n / households) * 5,
      text: `${share(n, households)} of households live in polluted air, downwind (east) of industry, a power plant, a landfill or a highway. Views, Pollution shows where.`, at: centreOf(smoggy[0]) });

    // Homes out of reach of police, fire and health.
    const near = nearOf(w.buildings.values());
    const bare = town.filter((b) => perksAt(centreOf(b), near).services === 0);
    const m = bare.reduce((k, b) => k + b.households, 0);
    if (m / households > 0.3) out.push({ id: 'services', topic: 'services', title: 'Homes without police, fire or a hospital', worse: 1.5 + (m / households) * 3,
      text: `${share(m, households)} of households have no police, fire station or hospital within reach. Views, Services shows the gaps.`, at: centreOf(bare[Math.floor(bare.length / 2)]) });
  }

  // What costs the town's homes the most desirability, and by how much.
  const mine = w.living.towns.get(w.plots ? w.plots.me : '');
  if (mine && mine.households >= 40) {
    const d = biggestDrag(mine.parts), n = Math.round(d.lost);
    if (n >= 8) out.push({ id: 'desire', topic: 'desirability', title: 'What holds homes back', worse: 1 + n / 10,
      text: `The biggest drag on ${w.plots ? 'your town' : 'the city'}'s desirability is ${d.drag}: it costs the average home ${n} points (the town averages ${Math.round(mine.desire)}). ${d.fix.replace(/<\/?b>/g, '')}` });
  }

  // Buildings nobody can drive to.
  // (wind farms, solar farms and parks may stand away from any road under the 'open' rules: buildings/ROADLESS)
  const cut = [...w.buildings.values()].filter((b) => !b.access && (isHome(b.kind) || b.jobs > 0) && !(w.zoningRules === 'open' && ROADLESS.includes(b.kind)) && (!w.plots || w.plots.ownerAt(centreOf(b)) === w.plots.me));
  if (cut.length) out.push({ id: 'access', topic: 'roads', title: 'Buildings cut off from the roads', worse: 2.5,
    text: `${cut.length} ${cut.length === 1 ? 'building has' : 'buildings have'} no road access, so nobody can drive there. Reconnect the road in front.`, at: centreOf(cut[0]) });

  // Shoppers who can't park, or shops with nobody in them.
  const m = r.mood;
  if (m.shops >= 4 && m.shopsFull / m.shops > 0.4) out.push({ id: 'parking', topic: 'business', title: 'Shoppers can\'t park', worse: 1.5,
    text: `${m.shopsFull} of ${m.shops} businesses have full car parks. Zone more commercial land to spread the customers out, or run a bus past the busy shops.` });
  else if (m.shops >= 4 && m.shopsEmpty / m.shops > 0.4) out.push({ id: 'customers', topic: 'business', title: 'Shops without customers', worse: 1.5,
    text: `${m.shopsEmpty} of ${m.shops} businesses have nobody in them. Zone homes within a short drive, and make sure the roads connect.` });

  // Money.
  if (!w.economy.unlimited && r.cash < 0) out.push({ id: 'broke', topic: 'money', title: 'The treasury is empty', worse: 5,
    text: 'You are in the red, and nothing can be built until the books recover. Taxes come from homes and businesses: zone for what is in demand, and stop building new lanes for a while (every lane costs upkeep).' });
  else if (!w.economy.unlimited && r.rate !== null && r.rate < 0 && r.cash < -r.rate * 5) out.push({ id: 'deficit', topic: 'money', title: 'Running a deficit', worse: 3,
    text: `The treasury is losing $${Math.round(-r.rate).toLocaleString()} ${w.plots ? 'an hour' : 'a day'}, and at this rate will be empty soon. Upkeep grows with every lane; taxes grow with every household.` });

  // Unhappy residents.
  if (m.approval < 35) out.push({ id: 'approval', topic: 'approval', title: 'Approval is low', worse: 3,
    text: `Approval is ${Math.round(m.approval)}%, so the city grows slowly${w.plots ? '' : ' and the council may block highways'}. Click approval in the top bar to see what drags it down.` });

  return out.sort((a, b) => b.worse - a.worse).map(({ worse: _w, ...a }) => a);
}

/**
 * Tells each problem once: new ones go out as `advice`, ones that went away as `solved`. A problem that
 * comes back within `quiet` milliseconds of being solved is not told again (traffic comes and goes).
 */
export class Advisor {
  /** The problems standing now, worst first. */
  current: Advice[] = [];
  private solvedAt = new Map<string, number>();
  /** The problems told so far that still stand (one held back by `quiet` is never "solved" either). */
  private told = new Set<string>();

  constructor(private readonly emit: <K extends 'advice' | 'solved'>(type: K, e: GameEvents[K]) => void, private readonly quiet = 5 * 60_000) {}

  update(now: Advice[], t: number): void {
    const before = new Map(this.current.map((a) => [a.id, a])), ids = new Set(now.map((a) => a.id));
    for (const a of now) if (!before.has(a.id) && t - (this.solvedAt.get(a.id) ?? -Infinity) > this.quiet) { this.told.add(a.id); this.emit('advice', a); }
    for (const [id, a] of before) if (!ids.has(id)) {
      this.solvedAt.set(id, t);
      if (this.told.delete(id)) this.emit('solved', { id, topic: a.topic, title: a.title });
    }
    this.current = now;
  }
}
