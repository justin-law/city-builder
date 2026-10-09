import type { Building } from './buildings';

/**
 * "Master Builder" scenario: a career measured in game days. Political
 * capital is the second currency: condemning homes spends it, ribbon cuttings
 * and happy commuters earn it, and mass displacement brings protesters who
 * freeze construction until someone with clout intervenes.
 */
export const CAREER = {
  days: 20,
  startCapital: 80,
  maxCapital: 250,
  /** Capital per household displaced. */
  perHousehold: 1.2,
  /** Capital per km of new highway (both carriageways count once). */
  ribbonPerKm: 18,
  /** Recent displacement (households, fading) that sparks a protest. */
  protestAt: 90,
  overrideCost: 35,
  /** Tolls per km driven on highways and ramps. */
  tollPerKm: 0.25,
  /** Buyouts are federally funded: the city pays this share. */
  buyoutShare: 0.3,
  /** Federal aid pays for most highway construction: the city pays this share. */
  highwayShare: 0.1,
  goalKm: 6,
  goalSpeed: 35,
};

export interface Verdict {
  title: string;
  text: string;
}

export class Career {
  capital = CAREER.startCapital;
  /** Game time the career started and ends. */
  start: number;
  end: number;
  displaced = 0;
  demolished = 0;
  highwayKm = 0;
  tolls = 0;
  protestUntil = 0;
  ended = false;
  /** Recent displacement, fading by the hour. */
  private recent = 0;
  private lastHwMetres = -1;

  constructor(now: number) {
    this.start = now;
    this.end = now + CAREER.days * 86400;
  }

  save() {
    return { capital: this.capital, start: this.start, end: this.end, displaced: this.displaced, demolished: this.demolished, highwayKm: this.highwayKm, tolls: this.tolls, protestUntil: this.protestUntil, ended: this.ended, recent: this.recent };
  }

  load(o: ReturnType<Career['save']>): void {
    Object.assign(this, o);
  }

  day(now: number): number {
    return Math.min(CAREER.days, Math.floor((now - this.start) / 86400) + 1);
  }

  protesting(now: number): boolean {
    return now < this.protestUntil;
  }

  /** Can these buildings be condemned now? Returns an error, or null after paying the capital. */
  condemn(victims: Building[], now: number): string | null {
    const households = victims.reduce((m, b) => m + b.households, 0);
    if (!victims.length) return null;
    if (this.protesting(now)) return 'Protesters have chained themselves to the bulldozers. Call the governor, or wait them out.';
    const cost = households * CAREER.perHousehold;
    if (cost > this.capital) return `Condemning ${households} homes takes ${Math.ceil(cost)} political capital; you have ${Math.floor(this.capital)}. Cut some ribbons first.`;
    this.capital -= cost;
    this.displaced += households;
    this.recent += households;
    this.demolished += victims.length;
    return null;
  }

  /** New highway opened: the press loves a ribbon cutting. */
  ribbon(km: number): number {
    const gain = km * CAREER.ribbonPerKm;
    this.highwayKm += km;
    this.capital = Math.min(CAREER.maxCapital, this.capital + gain);
    return gain;
  }

  overrideProtest(now: number): string | null {
    if (!this.protesting(now)) return null;
    if (this.capital < CAREER.overrideCost) return `The governor won't take your call: you need ${CAREER.overrideCost} capital.`;
    this.capital -= CAREER.overrideCost;
    this.protestUntil = 0;
    this.recent *= 0.5;
    return null;
  }

  /** Tolls collected since last time (the toll authority's money is the city's money). */
  collectTolls(hwMetres: number): number {
    if (this.lastHwMetres < 0 || hwMetres < this.lastHwMetres) { this.lastHwMetres = hwMetres; return 0; }
    const t = ((hwMetres - this.lastHwMetres) / 1000) * CAREER.tollPerKm;
    this.lastHwMetres = hwMetres;
    this.tolls += t;
    return t;
  }

  /** Hourly: capital trickles in (faster when commuters are happy); protests flare and fade. */
  hour(now: number, commuters: number): string[] {
    const news: string[] = [];
    this.capital = Math.min(CAREER.maxCapital, this.capital + 0.4 + Math.max(0, commuters - 50) / 60);
    this.recent *= 0.96;
    if (!this.protesting(now) && this.recent > CAREER.protestAt) {
      this.protestUntil = now + 86400;
      this.recent *= 0.6;
      news.push(`Protest at City Hall: ${Math.round(this.displaced).toLocaleString()} households displaced so far. Construction that condemns homes is frozen for a day.`);
    }
    if (!this.ended && now >= this.end) {
      this.ended = true;
      news.push('Your career is over. The historians have reached a verdict.');
    }
    return news;
  }

  verdict(avgSpeedKmh: number, approval: number): Verdict {
    const km = this.highwayKm, d = this.displaced;
    if (km >= CAREER.goalKm * 1.3 && d >= 400) return { title: 'The Power Broker', text: `${km.toFixed(1)} km of expressway, ${d.toLocaleString()} households displaced. You never held elected office and never needed to. Traffic is ${avgSpeedKmh >= CAREER.goalSpeed ? 'flowing, for now' : 'already worse than when you started'}.` };
    if (km >= CAREER.goalKm && avgSpeedKmh >= CAREER.goalSpeed) return { title: 'Master Builder', text: `${km.toFixed(1)} km of highway and traffic moving at ${Math.round(avgSpeedKmh)} km/h. They'll name a parkway after you. The ${d.toLocaleString()} displaced households will name it something else.` };
    if (km >= CAREER.goalKm) return { title: 'One More Lane', text: `You built ${km.toFixed(1)} km of highway and traffic still crawls at ${Math.round(avgSpeedKmh)} km/h. The consultants recommend widening it.` };
    if (approval >= 70) return { title: 'Consensus Planner', text: `Only ${km.toFixed(1)} km of highway, but approval is ${Math.round(approval)}%. The neighbourhoods are still there. The suburbs are furious.` };
    return { title: 'Forgotten Bureaucrat', text: `${km.toFixed(1)} km of highway in ${CAREER.days} days. Your portrait hangs in a hallway nobody uses.` };
  }
}
