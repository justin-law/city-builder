/**
 * Accounts: a name and a password. The server keeps a salted scrypt hash of
 * the password, never the password; a browser that has signed in holds a
 * random session token, of which the server keeps only a hash.
 *
 * Guests are accounts too, made on the spot with no password at all (nothing
 * to hash, so making one is cheap): the browser's session token is the only
 * key. A guest nobody has used for GUEST_DAYS is forgotten; what it built stays
 * on the map under its id.
 *
 * There is no e-mail and so no password reset: whoever runs the server can
 * reset a password from City Hall, or delete an account's line from
 * accounts.json, which frees the name.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { badName } from '../src/online/moderation';

interface Account {
  id: string; name: string; salt: string; hash: string; created: number;
  /** A guest: no password (hash is empty), forgotten after GUEST_DAYS unused. */
  guest?: boolean;
  /** When it last connected (guests are forgotten from this). */
  seen?: number;
  /** Banned from the shared world: when, and why (City Hall). */
  banned?: { at: number; why: string };
}
interface Stored { accounts: Account[]; sessions: [tokenHash: string, id: string, expires: number][]; forgotten?: string[]; /** guest id -> the account it joined */ merged?: [string, string][] }

const SESSION_MS = 90 * 86400 * 1000;
/** A guest unused for this long is forgotten (its builds stay). */
export const GUEST_DAYS = 30;
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const scrypt = (password: string, salt: string) => crypto.scryptSync(password, salt, 32).toString('hex');
const same = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * The name guests are given (see guest()), and only they may have: an account still called this is a guest. Until the shared
 * world (2026-10-28) a guest was an ordinary account named "Guest 1234", with a random password nobody was ever shown, so nothing else marks those.
 */
const GUEST_NAME = /^guest \d{4}[a-z]?$/i;

export type Signed = { ok: true; token: string; id: string; name: string; guest?: boolean } | { ok: false; error: string };

export class Accounts {
  private byName = new Map<string, Account>();
  private byId = new Map<string, Account>();
  private sessions = new Map<string, { id: string; expires: number }>();
  /** The ids of guests forgotten: what they built stays on the map, and is still a guest's. */
  private forgotten = new Set<string>();
  /** Guests who signed in to an account and brought their work along (takeGuest): guest id -> that account's id. */
  private mergedInto = new Map<string, string>();
  /** Recent tries per address, to slow down password guessing. */
  private tries = new Map<string, { n: number; since: number }>();
  private dirty: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly file: string) {
    if (!fs.existsSync(file)) return;
    const d = JSON.parse(fs.readFileSync(file, 'utf8')) as Stored;
    for (const a of d.accounts) {
      // (no password to sign in with, or still a guest's name: a guest, whether or not it was marked as one when it was made)
      if (!a.hash || GUEST_NAME.test(a.name)) a.guest = true;
      this.byName.set(a.name.toLowerCase(), a);
      this.byId.set(a.id, a);
    }
    for (const [h, id, expires] of d.sessions) if (expires > Date.now()) this.sessions.set(h, { id, expires });
    this.forgotten = new Set(d.forgotten);
    this.mergedInto = new Map(d.merged);
    this.forgetGuests();
  }

  get count(): number {
    return this.byId.size;
  }

  has(id: string): boolean {
    return this.byId.has(id);
  }

  private save(): void {
    clearTimeout(this.dirty);
    this.dirty = undefined;
    const d: Stored = { accounts: [...this.byId.values()], sessions: [...this.sessions].map(([h, s]) => [h, s.id, s.expires]), forgotten: [...this.forgotten], merged: [...this.mergedInto] };
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(d));
    fs.renameSync(this.file + '.tmp', this.file);
  }

  /** Save within a few seconds (guests arriving in a rush write the file once, not once each). */
  private saveSoon(ms = 3000): void {
    this.dirty ??= setTimeout(() => {
      // (on a timer there is nothing to catch a write that fails, the disk full say, and it would end the server: the
      // accounts are all still in memory, so it is tried again in a while)
      try { this.save(); } catch (e) {
        console.error(`Could not save the accounts (${this.file}): trying again in a minute.`, e);
        this.dirty = undefined;
        this.saveSoon(60_000);
      }
    }, ms);
  }

  /** Too many tries from this address lately? (Ten a minute.) */
  private throttled(from: string): boolean {
    const now = Date.now(), t = this.tries.get(from);
    if (!t || now - t.since > 60_000) {
      // (addresses not heard from in the last minute are forgotten, or every address that ever signed in stays)
      if (this.tries.size >= 1000) for (const [k, o] of this.tries) if (now - o.since > 60_000) this.tries.delete(k);
      this.tries.set(from, { n: 1, since: now });
      return false;
    }
    return ++t.n > 10;
  }

  private session(a: Account, soon = false): Signed {
    const token = crypto.randomBytes(32).toString('hex');
    this.sessions.set(sha(token), { id: a.id, expires: Date.now() + SESSION_MS });
    if (soon) this.saveSoon(); else this.save();
    return { ok: true, token, id: a.id, name: a.name, ...(a.guest ? { guest: true } : {}) };
  }

  /** Why a name can't be used, or null. */
  nameError(nameIn: unknown): string | null {
    const name = String(nameIn ?? '').trim().replace(/\s+/g, ' ');
    if (!/^[\p{L}\p{N} _.'-]{3,20}$/u.test(name)) return 'Names are 3 to 20 letters, digits or spaces.';
    if (badName(name) || GUEST_NAME.test(name)) return 'Pick another name.';
    if (this.byName.has(name.toLowerCase())) return 'That name is taken.';
    return null;
  }

  /**
   * Create an account. `adopt` is the id of a player from before there were
   * accounts (kept in their browser): if `canAdopt` agrees, the account takes
   * that id over, and with it what they built.
   */
  signUp(nameIn: unknown, password: unknown, from: string, adopt?: unknown, canAdopt?: (id: string) => boolean): Signed {
    if (this.throttled(from)) return { ok: false, error: 'Too many tries. Wait a minute.' };
    const name = String(nameIn ?? '').trim().replace(/\s+/g, ' ');
    const bad = this.nameError(name);
    if (bad) return { ok: false, error: bad };
    if (typeof password !== 'string' || password.length < 8 || password.length > 200) return { ok: false, error: 'The password needs at least 8 characters.' };
    // (never a guest's id, forgotten or merged: its work is not a browser player's to take over)
    const id = typeof adopt === 'string' && !this.byId.has(adopt) && !this.forgotten.has(adopt) && !this.mergedInto.has(adopt) && canAdopt?.(adopt) ? adopt : crypto.randomUUID();
    const salt = crypto.randomBytes(16).toString('hex');
    const a: Account = { id, name, salt, hash: scrypt(password, salt), created: Date.now() };
    this.byName.set(name.toLowerCase(), a);
    this.byId.set(id, a);
    return this.session(a);
  }

  /** A guest: a name like "Guest 4821", no password, nothing slow to work out. */
  guest(from: string): Signed {
    if (this.throttled(from)) return { ok: false, error: 'Too many tries. Wait a minute.' };
    for (let k = 0; k < 20; k++) {
      const name = `Guest ${1000 + Math.floor(Math.random() * 9000)}${k > 10 ? String.fromCharCode(97 + k) : ''}`;
      if (this.byName.has(name.toLowerCase())) continue;
      const a: Account = { id: crypto.randomUUID(), name, salt: '', hash: '', created: Date.now(), guest: true, seen: Date.now() };
      this.byName.set(name.toLowerCase(), a);
      this.byId.set(a.id, a);
      return this.session(a, true);
    }
    return { ok: false, error: 'Could not make a guest just now. Try again.' };
  }

  /** A guest picks a name and a password and becomes an account, keeping its id (and so all it built) and its session. */
  upgrade(token: unknown, nameIn: unknown, password: unknown, from: string): Signed {
    if (this.throttled(from)) return { ok: false, error: 'Too many tries. Wait a minute.' };
    const s = typeof token === 'string' ? this.sessions.get(sha(token)) : undefined;
    const a = s && s.expires > Date.now() ? this.byId.get(s.id) : undefined;
    if (!a || !a.guest) return { ok: false, error: 'Only a guest can do that.' };
    const name = String(nameIn ?? '').trim().replace(/\s+/g, ' ');
    const bad = this.nameError(name);
    if (bad) return { ok: false, error: bad };
    if (typeof password !== 'string' || password.length < 8 || password.length > 200) return { ok: false, error: 'The password needs at least 8 characters.' };
    this.byName.delete(a.name.toLowerCase());
    a.name = name;
    a.salt = crypto.randomBytes(16).toString('hex');
    a.hash = scrypt(password, a.salt);
    delete a.guest;
    this.byName.set(name.toLowerCase(), a);
    this.save();
    return { ok: true, token: token as string, id: a.id, name };
  }

  signIn(nameIn: unknown, password: unknown, from: string): Signed {
    if (this.throttled(from)) return { ok: false, error: 'Too many tries. Wait a minute.' };
    const a = this.byName.get(String(nameIn ?? '').trim().replace(/\s+/g, ' ').toLowerCase());
    // (hash something either way, so a wrong name takes as long as a wrong password)
    const hash = scrypt(typeof password === 'string' ? password.slice(0, 200) : '', a?.salt || '00');
    if (!a || a.guest || !same(hash, a.hash)) return { ok: false, error: 'Wrong name or password.' };
    return this.session(a);
  }

  /** Who a session token belongs to, or null. */
  check(token: unknown): { id: string; name: string; guest: boolean; banned?: { at: number; why: string } } | null {
    if (typeof token !== 'string' || token.length !== 64) return null;
    const s = this.sessions.get(sha(token));
    if (!s || s.expires < Date.now()) return null;
    const a = this.byId.get(s.id);
    if (!a) return null;
    a.seen = Date.now();
    // (a session in use goes on: it used to run out 90 days after it was made however often it was used, and the browser then made
    // a new guest, with a new id, who could no longer bulldoze or change anything the player had built: docs/permissions-audit.md 3)
    if (s.expires - a.seen < SESSION_MS / 2) s.expires = a.seen + SESSION_MS;
    this.saveSoon();
    return { id: a.id, name: a.name, guest: !!a.guest, banned: a.banned };
  }

  /** An account's id, given its id or its name (any case). */
  idOf(idOrName: string): string | undefined {
    const s = idOrName.trim();
    return this.byId.has(s) ? s : this.byName.get(s.replace(/\s+/g, ' ').toLowerCase())?.id;
  }

  nameOf(id: string): string | undefined {
    return this.byId.get(id)?.name;
  }

  /** Is this id a guest's? With no account behind it, it is: forgotten, or from before accounts, it can't be signed in to, so what it built can be cleared. */
  isGuest(id: string): boolean {
    const a = this.byId.get(id);
    return a ? !!a.guest : true;
  }

  /**
   * A guest, by its session token, joins the account `into` (just signed in to, or made): the guest and its sessions are deleted and
   * it is written down that its work is the account's now (see merged). Null, and nothing done, unless the token is a live guest's,
   * not banned, and `into` is another account, signed up and not banned.
   */
  takeGuest(token: unknown, into: string): { id: string; name: string } | null {
    if (typeof token !== 'string' || token.length !== 64) return null;
    const s = this.sessions.get(sha(token)), g = s && s.expires > Date.now() ? this.byId.get(s.id) : undefined, a = this.byId.get(into);
    if (!g || !g.guest || g.banned || !a || a.guest || a.banned || g.id === a.id) return null;
    return this.join(g.id, g.name, a.id);
  }

  /**
   * City Hall gives a guest's work to an account, with no token: for a guest whose browser is gone (an incognito window closed, say),
   * whose towns its player can't otherwise get back. As takeGuest, by id: a live guest, or one forgotten after GUEST_DAYS (its work
   * is still on the map under its id). The guest and why not as a string, or the guest merged.
   */
  giveGuest(from: string, into: string): { id: string; name: string } | string {
    const g = this.byId.get(from), a = this.byId.get(into);
    if (from === into) return 'That is the same player.';
    if (this.mergedInto.has(from)) return 'That guest has already joined an account.';
    if (g ? !g.guest : !this.forgotten.has(from)) return g ? `${g.name} is an account, not a guest.` : 'No such guest.';
    if (g?.banned) return `${g.name} is banned.`;
    if (!a) return 'No such account.';
    if (a.guest) return `${a.name} is a guest: give it to an account.`;
    if (a.banned) return `${a.name} is banned.`;
    return this.join(from, g?.name ?? `A forgotten guest (${from.slice(0, 8)})`, a.id);
  }

  /** The guest `id` is gone, and its work is `into`'s (see merged). */
  private join(id: string, name: string, into: string): { id: string; name: string } {
    const g = this.byId.get(id);
    if (g) { this.byId.delete(id); this.byName.delete(g.name.toLowerCase()); }
    for (const [h, t] of this.sessions) if (t.id === id) this.sessions.delete(h);
    this.forgotten.delete(id);
    this.mergedInto.set(id, into);
    this.save();
    return { id, name };
  }

  /** Every guest that has joined an account: guest id -> account id (the worlds move the guests' work over as they wake). */
  merged(): [string, string][] {
    return [...this.mergedInto];
  }

  /** Forget guests nobody has used for GUEST_DAYS (and their sessions). Returns how many. */
  forgetGuests(now = Date.now()): number {
    let n = 0;
    for (const a of [...this.byId.values()]) {
      if (!a.guest || a.banned || now - (a.seen ?? a.created) < GUEST_DAYS * 86400_000) continue;
      this.byId.delete(a.id); this.byName.delete(a.name.toLowerCase()); this.forgotten.add(a.id); n++;
    }
    if (n) {
      for (const [h, s] of this.sessions) if (!this.byId.has(s.id)) this.sessions.delete(h);
      this.save();
    }
    return n;
  }

  /** Every account, without its secrets (for the admin page). */
  list(): { id: string; name: string; created: number; seen: number; sessions: number; guest: boolean; banned?: { at: number; why: string } }[] {
    const n = new Map<string, number>();
    for (const s of this.sessions.values()) n.set(s.id, (n.get(s.id) ?? 0) + 1);
    return [...this.byId.values()].map((a) => ({ id: a.id, name: a.name, created: a.created, seen: a.seen ?? 0, sessions: n.get(a.id) ?? 0, guest: !!a.guest, banned: a.banned }));
  }

  /** Ban an account (or lift the ban, with why = null). */
  ban(id: string, why: string | null): boolean {
    const a = this.byId.get(id);
    if (!a) return false;
    if (why === null) delete a.banned; else a.banned = { at: Date.now(), why };
    this.save();
    return true;
  }

  /** Give an account a new random password and sign it out everywhere. Returns the password, to pass on to its owner. */
  resetPassword(id: string): string | null {
    const a = this.byId.get(id);
    if (!a) return null;
    const password = crypto.randomBytes(9).toString('base64url');
    a.salt = crypto.randomBytes(16).toString('hex');
    a.hash = scrypt(password, a.salt);
    delete a.guest; // (a guest given a password becomes an account its player can sign in to)
    for (const [h, s] of this.sessions) if (s.id === id) this.sessions.delete(h);
    this.save();
    return password;
  }

  /** Delete an account (what it built stays under its id). */
  remove(id: string): boolean {
    const a = this.byId.get(id);
    if (!a) return false;
    this.byId.delete(id);
    this.byName.delete(a.name.toLowerCase());
    for (const [h, s] of this.sessions) if (s.id === id) this.sessions.delete(h);
    this.save();
    return true;
  }

  signOut(token: unknown): void {
    if (typeof token === 'string' && this.sessions.delete(sha(token))) this.save();
  }

  /** Write anything waiting (on exit). */
  flush(): void {
    if (this.dirty) this.save();
  }
}
