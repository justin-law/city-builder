/**
 * Feedback from players (POST /api/feedback, from the Feedback tab on the right of the shared world: src/ui/feedback.ts):
 * a bug, an idea or anything else, with where they were, what they play on and, if they let it, a screenshot. Kept in
 * DATA_DIR/feedback.json and the screenshots in DATA_DIR/feedback/<id>.jpg; read in City Hall's Feedback section.
 *
 * So many a few minutes and a day from one player or one address; the newest so many are kept, the oldest go with their
 * screenshots.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const FEEDBACK = {
  /** The longest description, in characters. */
  textMax: 2000,
  /** A screenshot, at most (as a JPEG). */
  shotBytes: 700_000,
  /** From one player or one address: so many in ten minutes, so many a day. */
  perTenMin: 4,
  perDay: 20,
  /** Kept, newest first: the oldest go beyond this. */
  keep: 1000,
} as const;

export type FeedbackKind = 'bug' | 'idea' | 'other';
export const FEEDBACK_ID = /^[a-f0-9]{12}$/;

export interface FeedbackItem {
  id: string;
  at: number;
  kind: FeedbackKind;
  text: string;
  /** The account (a guest's too) and its name then. */
  by: string;
  name: string;
  guest: boolean;
  /** Which city, the address of the view (a /@... link into the game), and the spot itself. */
  city?: string;
  link?: string;
  where?: { x: number; y: number; zoom: number; street?: boolean };
  /** What they play on: the build, the browser, the screen, frame rate and graphics as it was. */
  build?: string;
  ua?: string;
  screen?: string;
  fps?: number;
  slowMs?: number;
  graphics?: string;
  /** Has a screenshot (DATA_DIR/feedback/<id>.jpg). */
  shot?: boolean;
  /** Looked at, in City Hall. */
  done?: { at: number; note?: string };
}

const str = (v: unknown, n: number): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const s = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, n);
  return s || undefined;
};
const num = (v: unknown, lo: number, hi: number): number | undefined => {
  const n = Number(v);
  return typeof v === 'number' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n * 100) / 100)) : undefined;
};

export class FeedbackBox {
  private readonly dir: string;
  private readonly file: string;
  /** Newest last. */
  private items: FeedbackItem[] = [];
  /** When each player and each address sent lately, for the limits. */
  private sent = new Map<string, number[]>();

  constructor(data: string) {
    this.dir = path.join(data, 'feedback');
    this.file = path.join(data, 'feedback.json');
    try { if (fs.existsSync(this.file)) this.items = JSON.parse(fs.readFileSync(this.file, 'utf8')) as FeedbackItem[]; } catch (e) { console.error(`Could not read ${this.file}: starting with no feedback.`, e); }
    for (const f of this.items) this.mark(f.by, f.at);
  }

  /** Newest first. */
  list(): FeedbackItem[] {
    return this.items.slice().reverse();
  }

  get open(): number {
    let n = 0;
    for (const f of this.items) if (!f.done) n++;
    return n;
  }

  /** The screenshot's file, if there is one. */
  picture(id: string): string | null {
    if (!FEEDBACK_ID.test(id)) return null;
    const f = path.join(this.dir, `${id}.jpg`);
    return fs.existsSync(f) ? f : null;
  }

  /** Why this one may not send now, or null. */
  limited(keys: string[], now = Date.now()): string | null {
    for (const k of keys) {
      const t = (this.sent.get(k) ?? []).filter((x) => now - x < 86400_000);
      this.sent.set(k, t);
      if (t.length >= FEEDBACK.perDay) return "That's a lot of feedback today: thank you! You can send more tomorrow.";
      if (t.filter((x) => now - x < 600_000).length >= FEEDBACK.perTenMin) return 'Thanks! Give it a few minutes before sending more.';
    }
    return null;
  }

  /**
   * Keep what a player sent. `keys`: the player and the address it came from, for the limits. `noShot`: the disk is nearly
   * full, so any screenshot is left out. Returns the item, or why not.
   */
  add(who: { id: string; name: string; guest: boolean }, m: Record<string, unknown>, keys: string[], noShot = false, now = Date.now()): FeedbackItem | string {
    const text = str(m.text, FEEDBACK.textMax);
    if (!text || text.length < 3) return 'Say a little about what happened.';
    const why = this.limited([who.id, ...keys], now);
    if (why) return why;
    let shot: Buffer | null = null;
    if (typeof m.shot === 'string' && m.shot && !noShot) {
      if (m.shot.length > FEEDBACK.shotBytes * 1.4) return 'That screenshot is too big.';
      const b = Buffer.from(m.shot, 'base64');
      // (a JPEG starts FF D8 FF and ends FF D9: anything else isn't one)
      if (b.length < 200 || b.length > FEEDBACK.shotBytes || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff || b[b.length - 2] !== 0xff || b[b.length - 1] !== 0xd9) return 'That screenshot could not be read.';
      shot = b;
    }
    const kind: FeedbackKind = m.kind === 'idea' || m.kind === 'other' ? m.kind : 'bug';
    const w = m.where as Record<string, unknown> | null | undefined;
    const x = num(w?.x, -1e8, 1e8), y = num(w?.y, -1e8, 1e8), zoom = num(w?.zoom, 0, 1e7);
    const link = str(m.link, 300);
    const f: FeedbackItem = {
      id: crypto.randomBytes(6).toString('hex'), at: now, kind, text, by: who.id, name: who.name, guest: who.guest,
      ...(str(m.city, 60) ? { city: str(m.city, 60) } : {}),
      ...(link && link.startsWith('/@') ? { link } : {}),
      ...(x !== undefined && y !== undefined ? { where: { x, y, zoom: zoom ?? 0, ...(w?.street ? { street: true } : {}) } } : {}),
      ...(str(m.build, 60) ? { build: str(m.build, 60) } : {}),
      ...(str(m.ua, 300) ? { ua: str(m.ua, 300) } : {}),
      ...(str(m.screen, 40) ? { screen: str(m.screen, 40) } : {}),
      ...(num(m.fps, 0, 1000) !== undefined ? { fps: num(m.fps, 0, 1000) } : {}),
      ...(num(m.slowMs, 0, 1e5) !== undefined ? { slowMs: num(m.slowMs, 0, 1e5) } : {}),
      ...(str(m.graphics, 20) ? { graphics: str(m.graphics, 20) } : {}),
      ...(shot ? { shot: true } : {}),
    };
    if (shot) {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.writeFileSync(path.join(this.dir, `${f.id}.jpg`), shot);
    }
    for (const k of [who.id, ...keys]) this.mark(k, now);
    this.items.push(f);
    for (const old of this.items.splice(0, Math.max(0, this.items.length - FEEDBACK.keep))) this.dropShot(old.id);
    this.save();
    return f;
  }

  /** City Hall: looked at (with what was done), or open again. */
  setDone(id: string, done: boolean, note?: string, now = Date.now()): FeedbackItem | null {
    const f = this.items.find((x) => x.id === id);
    if (!f) return null;
    if (done) f.done = { at: now, ...(note ? { note: note.slice(0, 300) } : {}) };
    else delete f.done;
    this.save();
    return f;
  }

  /** City Hall: gone, with its screenshot. */
  remove(id: string): boolean {
    const n = this.items.length;
    this.items = this.items.filter((x) => x.id !== id);
    if (this.items.length === n) return false;
    this.dropShot(id);
    this.save();
    return true;
  }

  private mark(key: string, at: number): void {
    (this.sent.get(key) ?? this.sent.set(key, []).get(key)!).push(at);
    // (the addresses are forgotten now and then, so the map can't grow without end)
    if (this.sent.size > 5000) this.sent.clear();
  }

  private dropShot(id: string): void {
    try { fs.rmSync(path.join(this.dir, `${id}.jpg`), { force: true }); } catch { /* already gone */ }
  }

  private save(): void {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.items));
    fs.renameSync(tmp, this.file);
  }
}
