/**
 * Moderation for the shared world: the action log, the report queue and bans (see docs/SHARED_WORLD.md).
 *
 * - **Action log**: every edit a player makes, one line each (who, what, where, when), appended to
 *   DATA_DIR/actions.log and the last few days kept in memory. Place cards and reports read it.
 * - **Reports**: from the Report button on a place card, and from the automatic checks. Each one lists who
 *   built near the spot lately, so City Hall can undo an account or roll the area back in one tap.
 * - **Bans**: an account, and the addresses and devices it has played from, so a fresh guest from the same
 *   browser or network can't carry on.
 *
 * Kept in DATA_DIR/moderation.json.
 */
import fs from 'node:fs';
import path from 'node:path';

export interface Action { at: number; who: string; t: string; x: number; y: number }
export interface Suspect { who: string; name: string; actions: number; first: number; last: number }
export interface Report {
  id: number; at: number; x: number; y: number; note: string;
  /** A photo reported (photos.ts), not what is built at the spot. */
  photo?: string;
  /** Who reported it ('' for the automatic checks). */
  by: string; byName: string;
  /** Who built within REPORT_REACH of the spot in the REPORT_HOURS before it was reported, most active first. */
  suspects: Suspect[];
  auto?: boolean;
  /** Dealt with: what was done. */
  done?: { at: number; what: string };
}

/** How far round a reported spot, and how long before the report, to look for who built there. */
export const REPORT_REACH = 200, REPORT_HOURS = 48;
const KEEP_MS = 7 * 86400_000;

interface Stored { reports: Report[]; nextId: number; ips: string[]; devices: string[]; seen: [string, { ips: string[]; devices: string[] }][] }

export class Moderation {
  reports: Report[] = [];
  private nextId = 1;
  /** Banned addresses and devices. */
  private ips = new Set<string>();
  private devices = new Set<string>();
  /** The addresses and devices each account has played from (the last few). */
  private seen = new Map<string, { ips: string[]; devices: string[] }>();
  /** The last few days of edits, oldest first. */
  actions: Action[] = [];
  /** Reports each player has made lately (for a limit). */
  private reported = new Map<string, number[]>();
  private readonly file: string;
  private readonly logFile: string;

  constructor(dir: string) {
    this.file = path.join(dir, 'moderation.json');
    this.logFile = path.join(dir, 'actions.log');
    if (fs.existsSync(this.file)) {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Stored;
      this.reports = d.reports ?? [];
      this.nextId = d.nextId ?? this.reports.length + 1;
      this.ips = new Set(d.ips ?? []);
      this.devices = new Set(d.devices ?? []);
      this.seen = new Map(d.seen ?? []);
    }
    // The last week of the log back into memory (the file keeps everything).
    if (fs.existsSync(this.logFile)) {
      const since = Date.now() - KEEP_MS;
      for (const line of fs.readFileSync(this.logFile, 'utf8').split('\n')) {
        if (!line) continue;
        try { const a = JSON.parse(line) as Action; if (a.at >= since) this.actions.push(a); } catch { /* a half-written last line */ }
      }
    }
  }

  save(): void {
    const d: Stored = { reports: this.reports, nextId: this.nextId, ips: [...this.ips], devices: [...this.devices], seen: [...this.seen] };
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(d));
    fs.renameSync(this.file + '.tmp', this.file);
  }

  /** Note an edit. */
  log(a: Action): void {
    this.actions.push(a);
    if (this.actions.length > 200_000 || (this.actions.length % 1000 === 0 && this.actions[0].at < a.at - KEEP_MS)) {
      const since = a.at - KEEP_MS;
      this.actions = this.actions.filter((x) => x.at >= since).slice(-150_000);
    }
    fs.appendFile(this.logFile, JSON.stringify(a) + '\n', () => {});
  }

  /** Who has built near p since `since`, most active first. */
  near(p: { x: number; y: number }, since: number, names: (id: string) => string, reach = REPORT_REACH): Suspect[] {
    const by = new Map<string, Suspect>();
    for (let i = this.actions.length - 1; i >= 0; i--) {
      const a = this.actions[i];
      if (a.at < since) break;
      if (Math.hypot(a.x - p.x, a.y - p.y) > reach) continue;
      const s = by.get(a.who) ?? by.set(a.who, { who: a.who, name: names(a.who), actions: 0, first: a.at, last: a.at }).get(a.who)!;
      s.actions++; s.first = Math.min(s.first, a.at); s.last = Math.max(s.last, a.at);
    }
    return [...by.values()].sort((a, b) => b.actions - a.actions);
  }

  /** File a report. Returns why not (a player reporting too often), or the report. */
  report(r: Omit<Report, 'id' | 'at' | 'suspects'>, names: (id: string) => string, now = Date.now()): Report | string {
    if (r.by) {
      const mine = (this.reported.get(r.by) ?? []).filter((t) => now - t < 10 * 60_000);
      if (mine.length >= 5) return 'You have sent a lot of reports just now. City Hall will get to them; try again in a few minutes.';
      mine.push(now);
      this.reported.set(r.by, mine);
    }
    const full: Report = { ...r, id: this.nextId++, at: now, note: r.note.slice(0, 300), suspects: this.near(r, now - REPORT_HOURS * 3600_000, names).slice(0, 8) };
    this.reports.push(full);
    if (this.reports.length > 2000) this.reports = this.reports.filter((x) => !x.done || now - x.done.at < 30 * 86400_000);
    this.save();
    return full;
  }

  /** Is there an open automatic report for this player near p already? (One is enough.) */
  alreadyFlagged(who: string, p: { x: number; y: number }): boolean {
    return this.reports.some((r) => r.auto && !r.done && r.suspects[0]?.who === who && Math.hypot(r.x - p.x, r.y - p.y) < 500);
  }

  resolve(id: number, what: string): boolean {
    const r = this.reports.find((x) => x.id === id);
    if (!r) return false;
    r.done = { at: Date.now(), what };
    this.save();
    return true;
  }

  /** Remember where an account plays from (for bans). */
  saw(who: string, ip: string, device: string): void {
    const s = this.seen.get(who) ?? { ips: [], devices: [] };
    if (ip && !s.ips.includes(ip)) s.ips = [...s.ips, ip].slice(-5);
    if (device && !s.devices.includes(device)) s.devices = [...s.devices, device].slice(-5);
    this.seen.set(who, s);
  }

  /** Ban (or unban) the addresses and devices an account has played from. */
  banPlaces(who: string, on: boolean): void {
    const s = this.seen.get(who);
    if (!s) return;
    for (const ip of s.ips) if (on) this.ips.add(ip); else this.ips.delete(ip);
    for (const d of s.devices) if (on) this.devices.add(d); else this.devices.delete(d);
    this.save();
  }

  bannedFrom(ip: string, device = ''): boolean {
    return (!!ip && this.ips.has(ip)) || (!!device && this.devices.has(device));
  }

  get bans(): { ips: number; devices: number } {
    return { ips: this.ips.size, devices: this.devices.size };
  }

  /** The last edits near p (for a place card's history). */
  history(p: { x: number; y: number }, reach: number, n: number): Action[] {
    const out: Action[] = [];
    for (let i = this.actions.length - 1; i >= 0 && out.length < n; i--) {
      const a = this.actions[i];
      if (Math.hypot(a.x - p.x, a.y - p.y) <= reach) out.push(a);
    }
    return out;
  }
}
