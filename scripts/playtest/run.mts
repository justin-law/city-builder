/**
 * Play the shared region with bot mayors and write what happened.
 *
 *   npm run playtest -- --mode solo --persona casual --days 7
 *   npm run playtest -- --mode shared --days 7 --stagger
 *
 * solo: one bot alone in a fresh region (nobody else's traffic or land).
 * shared: the whole cast in one region; with --stagger they join on different days.
 * Output goes to playtest-out/<name>/: metrics.csv (one row per bot per game
 * hour), events.log, summary.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { centreOf } from '../../src/world/buildings';
import { TIERS } from '../../src/world/goals';
import { fromSave, toSave } from '../../src/world/save';
import { World } from '../../src/world/world';
import { Bot, personas, type BotSpec } from './bots';
import { Host } from './host';

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1] ?? 'true'; };
const mode = arg('mode', 'solo')!, days = Number(arg('days', '7')), seed = Number(arg('seed', '1'));
const only = arg('persona'), stagger = process.argv.includes('--stagger');
const STAGGER: Record<string, number> = { Casual: 0, Commuter: 0, Planner: 1, Weekender: 2, Builder: 1, Sprawler: 3, Optimiser: 0, Idler: 2, Chaos: 0 };
let cast: BotSpec[] = personas(stagger ? (p) => STAGGER[p] ?? 0 : () => 0, days);
if (only) cast = cast.filter((b) => b.id === only);
const name = arg('name', mode === 'solo' ? `solo-${only ?? 'all'}-s${seed}` : `shared${stagger ? '-stagger' : ''}-s${seed}`)!;
const out = path.resolve('playtest-out', name);
fs.mkdirSync(out, { recursive: true });

const host = new Host({ startHour: 8, save: arg('save') });
const bots = cast.map((spec, i) => new Bot(spec, host, seed * 1000 + i + 1));
const t0 = Date.now();

// ------------------------------------------------------------------ what we record
const rows: string[] = ['real_h,game_h,bot,online,tier,households,jobs,desire,flow,cash,influence,plots,played_min,step_ms,region_hh,cars'];
const tierAt = new Map<string, { tier: string; realH: number; playedMin: number }[]>();
const played = new Map<string, number>(); // real minutes online
const bugs: { kind: string; text: string; realH: number; bot?: string }[] = [];
const bug = (kind: string, text: string, bot?: string) => { if (bugs.filter((b) => b.kind === kind && b.text === text).length < 3) bugs.push({ kind, text, realH: +(host.real / 3600).toFixed(2), bot }); };
const tierWas = new Map<string, number>();
/** Each player's cash and the host's explained total at the last check. */
const books = new Map<string, { cash: number; explained: number }>();
const startIds = new Set(host.world.buildings.keys());
let hours = 0;

host.onHour = () => {
  hours++;
  const w = host.world, p = host.plots, realH = host.real / 3600;
  const region = [...w.buildings.values()].reduce((a, b) => a + b.households, 0);
  for (const b of bots) {
    const t = w.stats.town(b.id), tier = w.goals.tierOf(b.id), cash = p.cashOf(b.id), inf = p.influenceOf(b.id);
    rows.push([realH.toFixed(3), (host.clock / 3600).toFixed(1), b.id, host.online.has(b.id) ? 1 : 0, tier, t.households, t.jobs, t.desire, t.flow ?? '', Math.round(cash), Math.round(inf), t.plots, Math.round(played.get(b.id) ?? 0), host.sim.lastStepMs?.toFixed?.(2) ?? '', region, host.sim.nCars].join(','));
    // Invariants
    if (!Number.isFinite(cash) || !Number.isFinite(inf)) bug('invariant', `non-finite treasury: cash ${cash}, influence ${inf}`, b.id);
    if (t.desire < 0 || t.desire > 100 || !Number.isFinite(t.desire)) bug('invariant', `desirability out of range: ${t.desire}`, b.id);
    if (t.households < 0 || t.jobs < 0) bug('invariant', `negative households or jobs: ${t.households}/${t.jobs}`, b.id);
    if (cash < -500_000) bug('balance', `treasury below -$500k (${Math.round(cash)})`, b.id);
    // Money adds up: every change to the treasury since last hour has a reason the host saw.
    const ex = host.explained.get(b.id) ?? 0, last = books.get(b.id) ?? { cash: 2_000_000, explained: 0 };
    const gap = (cash - last.cash) - (ex - last.explained);
    if (Math.abs(gap) > 1) bug('money', `cash moved by $${Math.round(gap)} more than commands, rewards and the books account for (game hour ${Math.floor(host.clock / 3600)})`, b.id);
    books.set(b.id, { cash, explained: ex });
    const was = tierWas.get(b.id) ?? 0;
    if (tier < was) bug('invariant', `tier went down from ${was} to ${tier}`, b.id);
    if (tier > was) for (let k = was + 1; k <= tier; k++) (tierAt.get(b.id) ?? tierAt.set(b.id, []).get(b.id)!).push({ tier: TIERS[k].name, realH: +realH.toFixed(2), playedMin: Math.round(played.get(b.id) ?? 0) });
    tierWas.set(b.id, tier);
  }
  // Buildings that went up this hour must stand on land somebody holds, or downtown. (A plot given
  // up keeps what stands on it, so only new ones count.)
  for (const b of w.buildings.values()) {
    if (startIds.has(b.id)) continue;
    startIds.add(b.id);
    const k = p.at(centreOf(b));
    if (!p.owner.has(k) && p.classOf(k) !== 'core') bug('invariant', `${b.kind} ${b.id} built on land nobody holds (plot ${k})`);
  }
  // Cars somewhere real.
  const P = new Float32Array(host.sim.n * 4);
  host.sim.writePositions(P);
  for (let i = 0; i < P.length; i++) if (!Number.isFinite(P[i])) { bug('invariant', `vehicle ${Math.floor(i / 4)} has a non-finite position`); break; }
  // A save made now loads back to the same save (every game day).
  if (hours % 24 === 0) {
    try {
      const a = toSave(w, 'region', host.clock), again = new World();
      delete (a as { savedAt?: number }).savedAt;
      fromSave(JSON.parse(JSON.stringify(a)), again);
      const b = toSave(again, 'region', host.clock);
      delete (b as { savedAt?: number }).savedAt;
      const ja = JSON.stringify(a), jb = JSON.stringify(b);
      if (ja !== jb) {
        let i = 0; while (i < ja.length && ja[i] === jb[i]) i++;
        bug('save', `save -> load -> save differs at char ${i}: …${ja.slice(Math.max(0, i - 80), i + 60)}… vs …${jb.slice(Math.max(0, i - 80), i + 60)}…`);
      }
    } catch (e) { bug('save', `save round trip threw: ${e instanceof Error ? e.message : e}`); }
  }
  if (hours % 360 === 0) writeUp(false);
  if (hours % 240 === 0) console.log(`[${name}] real day ${(realH / 24).toFixed(1)}, ${((Date.now() - t0) / 60000).toFixed(1)} min, ${host.sim.nCars} cars, ${bots.map((b) => `${b.id}:${TIERS[w.goals.tierOf(b.id)].name}/${w.stats.town(b.id).households}`).join(' ')}`);
};

// ------------------------------------------------------------------ write it up
// (also every real day of the run, so a run cut short still leaves its results)
let scanned = 0;
function writeUp(final: boolean) {
  for (const e of host.log.slice(scanned)) {
    if (e.kind === 'crash') bug('crash', e.text, e.player);
    if (e.kind === 'bug') bug('bug', e.text, e.player);
  }
  fs.writeFileSync(path.join(out, 'metrics.csv'), rows.join('\n'));
  fs.writeFileSync(path.join(out, 'events.log'), host.log.map((e) => `${(e.real / 3600).toFixed(2)}h ${e.kind}${e.player ? ` [${e.player}]` : ''} ${e.text}`).join('\n'));
  const w = host.world;
  const summary = {
    name, mode, days, seed, stagger, minutes: +((Date.now() - t0) / 60000).toFixed(1),
    bots: bots.map((b) => {
      const t = w.stats.town(b.id), fl = host.treasury.flowOf(b.id);
      return {
        id: b.id, persona: b.spec.persona, blurb: b.spec.blurb, joinedH: b.spec.sessions[0]?.at ?? null, playedMin: Math.round(played.get(b.id) ?? 0),
        tier: TIERS[w.goals.tierOf(b.id)].name, tiers: tierAt.get(b.id) ?? [],
        town: { households: t.households, jobs: t.jobs, desire: t.desire, flow: t.flow, plots: t.plots, shops: t.shops, routes: t.routes, built: t.built },
        cash: Math.round(host.plots.cashOf(b.id)), influence: Math.round(host.plots.influenceOf(b.id)),
        flowPerGameDay: fl, spent: Math.round(b.stats.spent), commands: b.stats.commands, ok: b.stats.ok,
        refused: [...b.stats.refused].sort((x, y) => y[1] - x[1]).slice(0, 12),
        goals: host.log.filter((e) => e.player === b.id && e.kind === 'goal').length,
        view: (() => { const v = w.goals.view(b.id, host.now()); return { request: v.request?.text, objectives: v.objectives.map((o) => `${o.label}: ${o.have}/${o.want}`), badges: v.badges.filter((x) => x.earned).map((x) => x.name) }; })(),
      };
    }),
    bugs,
    region: { buildings: w.buildings.size, cars: host.sim.nCars, utilities: w.living.utilities, demand: w.growth.demand, approval: Math.round(w.economy.approval) },
  };
  fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify(summary, null, 1));
  // The region as it stands, loadable with --save (for looking into what went wrong).
  fs.writeFileSync(path.join(out, 'region.json'), JSON.stringify({ save: host.save(), players: [...host.names] }));
  scanned = host.log.length;
  if (!final) fs.writeFileSync(path.join(out, 'PARTIAL'), `${(host.real / 86400).toFixed(1)} real days of ${days}`); else fs.rmSync(path.join(out, 'PARTIAL'), { force: true });
  return summary;
}

// ------------------------------------------------------------------ the run
const WINDOW = 600; // game seconds = 40 real seconds
const end = days * 24 * 3600; // real seconds
while (host.real < end) {
  const realH = host.real / 3600;
  for (const b of bots) {
    const on = b.spec.sessions.some((s) => realH >= s.at && realH < s.at + s.minutes / 60);
    if (on && !host.online.has(b.id)) host.join(b.id, b.spec.persona);
    if (!on && host.online.has(b.id)) host.leave(b.id);
    if (on) { played.set(b.id, (played.get(b.id) ?? 0) + WINDOW / 15 / 60); b.act(); }
  }
  host.advance(WINDOW);
}
const summary = writeUp(true);

console.log(`[${name}] done in ${summary.minutes} min: ${bugs.length} issues`);
for (const b of summary.bots) console.log(`  ${b.persona.padEnd(10)} ${b.tier.padEnd(10)} hh ${b.town.households} jobs ${b.town.jobs} desire ${b.town.desire} cash ${b.cash} played ${b.playedMin} min  tiers ${b.tiers.map((t) => `${t.tier}@${t.realH}h/${t.playedMin}m`).join(' ')}`);
