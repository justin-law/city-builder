/**
 * The shared region without the network: what server/main.ts does every tick
 * (simulation step, ten-minute growth pulse, books, hourly round of growth,
 * tiers, objectives, challenges and requests), with players joining and
 * leaving by function call and a fake real-time clock, so a run can go as
 * fast as the machine allows and still pay money, idle cut-offs and daily
 * challenges as a real player would see them.
 *
 * Kept in step with server/main.ts by hand. Moving the server's loop into a
 * shared class both use is the obvious follow-up.
 */
import fs from 'node:fs';
import { GROWTH_PULSE, ONLINE_GROWTH, SIM_DT } from '../../src/config';
import { applyCommand, type Command, type Result } from '../../src/online/commands';
import { commandKey, lockReason } from '../../src/world/unlocks';
import { occupancies, segVolumes } from '../../src/sim/report';
import { TrafficSim } from '../../src/sim/traffic';
import { TIER_INFLUENCE } from '../../src/world/goals';
import { splitAtPlotBorders } from '../../src/world/plots';
import { addMissingServices, buildRegion, DOWNTOWN_DESIGN, rebuildDowntown } from '../../src/world/region';
import { fromSave, toSave, type SaveData } from '../../src/world/save';
import { Treasury } from '../../src/world/treasury';
import { World } from '../../src/world/world';

/** Real seconds per simulation step on the server (one step per TICK_MS). */
const REAL_PER_STEP = 0.1;
const PULSE = GROWTH_PULSE;

export interface HostEvent { kind: string; player?: string; text: string; clock: number; real: number }

export class Host {
  readonly world = new World();
  readonly sim = new TrafficSim();
  readonly treasury: Treasury;
  /** Real seconds since the run started (what the server's Date.now() would have moved). */
  real = 0;
  /** Real-world epoch the run pretends to start at (for daily/weekly challenge periods). */
  readonly epoch: number;
  readonly online = new Set<string>();
  readonly names = new Map<string, string>();
  /** Everything worth reporting: news, command failures, crashes. */
  readonly log: HostEvent[] = [];
  /** Per-player undo stacks, as the server keeps them. */
  readonly undos = new Map<string, { at: number; undo: () => string | null }[]>();
  /** Hook run after every game hour (metrics, invariants). */
  onHour: ((h: number) => void) | null = null;
  /** Hook for every command result. */
  onCommand: ((player: string, cmd: Command, r: Result | { ok: false; text: string; crash: string }) => void) | null = null;
  /**
   * Every change to each player's cash the host knows the reason for (commands, undo, rewards, deal
   * bonuses, the books). Compared hourly with the treasury itself: a difference is money from nowhere.
   */
  readonly explained = new Map<string, number>();
  /** What has been paid once and must never be paid again (tiers, objective rungs, challenge periods). */
  private paidOnce = new Set<string>();
  private changed = true;
  private ticks = 0;
  private lastPulse = -1;
  private booksAt = { clock: -1, real: 0 };

  constructor(opts: { save?: string; epoch?: number; startHour?: number } = {}) {
    const w = this.world;
    this.epoch = opts.epoch ?? Date.UTC(2026, 9, 12, 8); // a Monday morning
    if (opts.save) {
      const d = JSON.parse(fs.readFileSync(opts.save, 'utf8')) as { save: SaveData; players: [string, string][] };
      fromSave(d.save, w);
      for (const [id, name] of d.players ?? []) this.names.set(id, name);
      this.sim.gameTime = d.save.clock ?? 0;
      if (w.downtownDesign < DOWNTOWN_DESIGN) rebuildDowntown(w);
      addMissingServices(w);
      splitAtPlotBorders(w.net);
      w.plots!.clearUnheldZones(w.net);
    } else buildRegion(w);
    this.treasury = new Treasury(w);
    w.onChange = () => { this.changed = true; };
    w.growth.onBonus = (amount, deal) => { if (deal.for) { w.plots!.pay(deal.for, amount); this.explain(deal.for, amount); } };
    w.events.on('tier', (e) => this.once(`tier:${e.player}:${e.tier}`, e.player));
    w.events.on('objective', (e) => this.once(`objective:${e.player}:${e.kind}:${e.want}:${e.cash}`, e.player));
    w.events.on('challenge', (e) => this.once(`challenge:${e.player}:${e.period}:${this.challengePeriod(e.period)}`, e.player));
    w.events.on('achievement', (e) => this.once(`badge:${e.player}:${e.id}`, e.player));
    w.economy.onHour = (h) => this.hour(h);
    w.commit();
    if (opts.startHour !== undefined && !opts.save) this.sim.gameTime = opts.startHour * 3600;
  }

  get plots() { return this.world.plots!; }
  get clock() { return this.sim.gameTime; }
  now() { return this.epoch + this.real * 1000; }

  join(id: string, name = id): void {
    this.names.set(id, name);
    this.online.add(id);
    const earned = this.treasury.returned(id);
    this.note('join', id, `${name} joined${Math.abs(earned) >= 1 ? ` (earned $${Math.round(earned)} while away)` : ''}`);
  }

  leave(id: string): void {
    this.online.delete(id);
    this.note('leave', id, `${this.names.get(id)} left`);
  }

  private explain(player: string, amount: number) { this.explained.set(player, (this.explained.get(player) ?? 0) + amount); }
  private once(key: string, player: string) { if (this.paidOnce.has(key)) this.note('bug', player, `paid twice: ${key}`); this.paidOnce.add(key); }
  private challengePeriod(p: 'daily' | 'weekly') { const day = Math.floor(this.now() / 86_400_000); return p === 'daily' ? day : Math.floor((day + 3) / 7); }

  /** A player's command, exactly as the server applies it. */
  command(player: string, cmd: Command): Result {
    const w = this.world;
    this.plots.as(player);
    const cash = this.plots.cashOf(player);
    let key: string | null = null;
    try { key = commandKey(cmd); } catch { /* (malformed: applyCommand will say) */ }
    const locked = !w.goals.isVeteran(player) && !w.economy.unlimited ? lockReason(key, w.goals.tierOf(player), w.unlocks) : null;
    let r: Result;
    try { r = applyCommand(w, cmd); } catch (e) {
      const crash = e instanceof Error ? `${e.message}\n${e.stack?.split('\n').slice(1, 4).join('\n')}` : String(e);
      this.note('crash', player, `${JSON.stringify(cmd)} threw: ${crash}`);
      const out = { ok: false as const, text: 'That did not work.', crash };
      this.onCommand?.(player, cmd, out);
      return out;
    }
    this.explain(player, this.plots.cashOf(player) - cash);
    if (r.ok && locked) this.note('bug', player, `a locked command went through (${key}, tier ${w.goals.tierOf(player)}): ${JSON.stringify(cmd).slice(0, 200)}`);
    if (r.ok && !r.terrain) {
      w.commit();
      if (r.undo) {
        const mine = this.undos.get(player) ?? this.undos.set(player, []).get(player)!;
        mine.push({ at: this.real, undo: r.undo });
        if (mine.length > 20) mine.shift();
      }
    }
    this.onCommand?.(player, cmd, r);
    return r;
  }

  undo(player: string): string | null {
    const last = this.undos.get(player)?.pop();
    if (!last || this.real - last.at > 600) return 'Nothing to undo.';
    this.plots.as(player);
    const cash = this.plots.cashOf(player);
    let err: string | null;
    try { err = last.undo(); } catch (e) { err = 'That could not be undone.'; this.note('crash', player, `undo threw: ${e instanceof Error ? e.message : e}`); }
    this.explain(player, this.plots.cashOf(player) - cash);
    if (!err) this.world.commit();
    return err;
  }

  /** Run the region for `gameSeconds`. */
  advance(gameSeconds: number): void {
    const until = this.sim.gameTime + gameSeconds;
    while (this.sim.gameTime < until) this.tick();
  }

  private tick(): void {
    const w = this.world, sim = this.sim;
    if (this.changed) { this.changed = false; sim.setWorld(w.simData()); }
    sim.step(SIM_DT);
    this.real += REAL_PER_STEP;
    if (this.ticks++ % 10) return;
    const stats = sim.stats();
    this.pulse();
    w.economy.update(stats, sim.visits, Int32Array.from(sim.buildings, (b) => b.id), occupancies(sim), w.net, w.buildings, w.version);
    if (this.booksAt.clock >= 0 && sim.gameTime > this.booksAt.clock) {
      const lineIds = sim.lineIds(), plots = this.plots, before = new Map([...new Set(plots.owner.values())].map((p) => [p, plots.cashOf(p)]));
      this.treasury.step(sim.gameTime - this.booksAt.clock, this.real - this.booksAt.real, this.online,
        sim.buildings.map((b, k) => [b.id, sim.visits[k]] as [number, number]), lineIds.map((id, k) => [id, sim.lineRides[k]] as [number, number]));
      for (const [p, c] of before) this.explain(p, plots.cashOf(p) - c);
    }
    this.booksAt = { clock: sim.gameTime, real: this.real };
  }

  private pulse(): void {
    const w = this.world, sim = this.sim;
    const k = Math.floor(sim.gameTime / PULSE);
    if (k === this.lastPulse) return;
    const first = this.lastPulse < 0;
    this.lastPulse = k;
    if (first) { w.growth.refreshDemand(sim.stats().drivers); return; }
    const s = sim.stats(), before = w.buildings.size;
    const news = w.growth.pulse({ drivers: s.drivers, employed: s.employed, approval: w.economy.approval, segVolume: segVolumes(sim) }, (ONLINE_GROWTH * PULSE) / 3600);
    if (w.buildings.size !== before) w.commit();
    for (const text of news) { const at = w.growth.newsAt.get(text), who = at ? this.plots.ownerAt(at) : undefined; if (!at || who !== undefined) this.note('news', who, text); }
  }

  private hour(h: number): void {
    const w = this.world, sim = this.sim, plots = this.plots;
    const segVolume = segVolumes(sim), s = sim.stats();
    w.living.hour({ segVolume, avgTrip: s.avgTrip, homeTrips: sim.homeTrips() });
    w.stats.measureFlow(sim.g.edges.map((e, i) => ({ seg: e.seg, ratio: sim.edgeSpeed[i] / e.speed, cars: sim.edgeVol[i] })));
    const before = w.buildings.size, nv = w.net.version;
    const news = w.growth.hour(h, { drivers: s.drivers, employed: s.employed, approval: w.economy.approval, segVolume });
    w.growth.deals = w.growth.deals.filter((d) => d.for);
    if (w.buildings.size !== before || w.net.version !== nv) w.commit();
    for (const text of news) { const at = w.growth.newsAt.get(text), who = at ? this.plots.ownerAt(at) : undefined; if (!at || who !== undefined) this.note('news', who, text); }
    plots.hour(this.online);
    for (const p of this.online) plots.grant(p, w.goals.tierOf(p) * TIER_INFLUENCE);
    const out = w.goals.hour(this.online, (p, cash, influence) => { plots.pay(p, cash); this.explain(p, cash); plots.grant(p, influence); }, (p) => this.names.get(p) ?? p, (p) => plots.cashOf(p), this.now());
    for (const n of out) this.note('goal', n.player, n.text);
    this.onHour?.(h);
  }

  save(): SaveData { return toSave(this.world, 'region', this.sim.gameTime); }

  note(kind: string, player: string | undefined, text: string): void {
    this.log.push({ kind, player, text, clock: this.sim.gameTime, real: this.real });
  }
}
