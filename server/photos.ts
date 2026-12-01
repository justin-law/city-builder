/**
 * The shared world's photos (src/online/photos.ts): the pictures in DATA_DIR/photos/<id>.jpg and what is known
 * about each in DATA_DIR/photos.json. A player may post a few a day and keeps their newest few dozen; the oldest
 * go when there are too many. City Hall can take any photo down, and a player their own.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { badName } from '../src/online/moderation';
import { cleanCamera, PHOTO_ID, PHOTOS, type PhotoMeta } from '../src/online/photos';

export class Photos {
  private readonly dir: string;
  private readonly file: string;
  private list: PhotoMeta[] = [];
  /** When each player posted lately, for the daily limit. */
  private posted = new Map<string, number[]>();

  constructor(data: string) {
    this.dir = path.join(data, 'photos');
    this.file = path.join(data, 'photos.json');
    try { if (fs.existsSync(this.file)) this.list = JSON.parse(fs.readFileSync(this.file, 'utf8')) as PhotoMeta[]; } catch (e) { console.error(`Could not read ${this.file}: starting with no photos.`, e); }
    for (const p of this.list) (this.posted.get(p.by) ?? this.posted.set(p.by, []).get(p.by)!).push(p.at);
  }

  all(): PhotoMeta[] {
    return this.list;
  }

  get(id: string): PhotoMeta | undefined {
    return this.list.find((p) => p.id === id);
  }

  /** The picture's file, if there is one. */
  picture(id: string): string | null {
    if (!PHOTO_ID.test(id)) return null;
    const f = path.join(this.dir, `${id}.jpg`);
    return fs.existsSync(f) ? f : null;
  }

  /**
   * Keep a photo: `jpg` is the picture as base64. Returns the photo, and any taken away to make room, or why not.
   */
  add(who: { id: string; name: string; guest: boolean }, m: { jpg?: unknown; cam?: unknown; caption?: unknown; w?: unknown; h?: unknown }, now = Date.now()): { photo: PhotoMeta; dropped: string[] } | string {
    const cam = cleanCamera(m.cam);
    if (!cam) return 'That photo has no place on the map.';
    if (typeof m.jpg !== 'string' || m.jpg.length > PHOTOS.maxBytes * 1.4) return 'That photo is too big.';
    const bytes = Buffer.from(m.jpg, 'base64');
    // (a JPEG starts FF D8 FF and ends FF D9: anything else isn't one)
    if (bytes.length < 200 || bytes.length > PHOTOS.maxBytes || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return 'That is not a picture the map can take.';
    const caption = typeof m.caption === 'string' ? m.caption.replace(/\s+/g, ' ').trim().slice(0, PHOTOS.captionMax) : '';
    if (caption && badName(caption)) return 'That caption is not allowed.';
    const lately = (this.posted.get(who.id) ?? []).filter((t) => now - t < 86400_000), most = who.guest ? PHOTOS.perDayGuest : PHOTOS.perDay;
    if (lately.length >= most) return `That's ${most} photos today: you can post more tomorrow.${who.guest ? ' (An account can post more.)' : ''}`;
    const w = Math.round(Number(m.w)), h = Math.round(Number(m.h));
    const photo: PhotoMeta = {
      id: crypto.randomBytes(6).toString('hex'), by: who.id, name: who.name, at: now,
      x: cam.street?.x ?? cam.x, y: cam.street?.y ?? cam.y, cam,
      ...(caption ? { caption } : {}),
      w: Number.isFinite(w) && w > 0 ? Math.min(w, 4096) : 0, h: Number.isFinite(h) && h > 0 ? Math.min(h, 4096) : 0,
    };
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(path.join(this.dir, `${photo.id}.jpg`), bytes);
    lately.push(now);
    this.posted.set(who.id, lately);
    this.list.push(photo);
    // (room: the player's oldest beyond their share, then everyone's oldest)
    const dropped: string[] = [];
    const theirs = this.list.filter((p) => p.by === who.id);
    for (const p of theirs.slice(0, Math.max(0, theirs.length - PHOTOS.keepPerPlayer))) dropped.push(p.id);
    const left = this.list.length - dropped.length;
    if (left > PHOTOS.keepAll) for (const p of this.list.filter((q) => !dropped.includes(q.id)).slice(0, left - PHOTOS.keepAll)) dropped.push(p.id);
    for (const id of dropped) this.drop(id);
    this.save();
    return { photo, dropped };
  }

  /** Take a photo down. `who`: only if it is theirs (City Hall passes none). */
  remove(id: string, who?: string): boolean {
    const p = this.get(id);
    if (!p || (who !== undefined && p.by !== who)) return false;
    this.drop(id);
    this.save();
    return true;
  }

  /** Everything one player posted (City Hall's Undo all by X takes their photos too). */
  removeBy(who: string): string[] {
    const ids = this.list.filter((p) => p.by === who).map((p) => p.id);
    for (const id of ids) this.drop(id);
    if (ids.length) this.save();
    return ids;
  }

  /**
   * Guests who joined accounts (guest id -> account id): their photos are the accounts' now, so they can still take them down (and
   * the browser shows them as theirs). Returns how many moved.
   */
  moveOwners(to: ReadonlyMap<string, string>, names: ReadonlyMap<string, string> = new Map()): number {
    let n = 0;
    for (const p of this.list) {
      const into = to.get(p.by);
      if (!into) continue;
      p.by = into;
      const name = names.get(into);
      if (name) p.name = name;
      n++;
    }
    for (const [from, into] of to) {
      const was = this.posted.get(from);
      if (!was) continue;
      this.posted.delete(from);
      this.posted.set(into, [...(this.posted.get(into) ?? []), ...was]);
    }
    if (n) this.save();
    return n;
  }

  private drop(id: string): void {
    this.list = this.list.filter((p) => p.id !== id);
    try { fs.rmSync(path.join(this.dir, `${id}.jpg`), { force: true }); } catch { /* already gone */ }
  }

  private save(): void {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.list));
    fs.renameSync(tmp, this.file);
  }
}
