/**
 * Accounts: a name and a password. The server keeps a salted scrypt hash of
 * the password, never the password; a browser that has signed in holds a
 * random session token, of which the server keeps only a hash.
 *
 * There is no e-mail and so no password reset: whoever runs the server can
 * delete an account's line from accounts.json, which frees the name (the
 * player's land stays under the old id until somebody adopts it).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';

interface Account { id: string; name: string; salt: string; hash: string; created: number }
interface Stored { accounts: Account[]; sessions: [tokenHash: string, id: string, expires: number][] }

const SESSION_MS = 90 * 86400 * 1000;
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const scrypt = (password: string, salt: string) => crypto.scryptSync(password, salt, 32).toString('hex');
const same = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

export type Signed = { ok: true; token: string; id: string; name: string } | { ok: false; error: string };

export class Accounts {
  private byName = new Map<string, Account>();
  private byId = new Map<string, Account>();
  private sessions = new Map<string, { id: string; expires: number }>();
  /** Recent tries per address, to slow down password guessing. */
  private tries = new Map<string, { n: number; since: number }>();

  constructor(private readonly file: string) {
    if (!fs.existsSync(file)) return;
    const d = JSON.parse(fs.readFileSync(file, 'utf8')) as Stored;
    for (const a of d.accounts) { this.byName.set(a.name.toLowerCase(), a); this.byId.set(a.id, a); }
    for (const [h, id, expires] of d.sessions) if (expires > Date.now()) this.sessions.set(h, { id, expires });
  }

  get count(): number {
    return this.byId.size;
  }

  has(id: string): boolean {
    return this.byId.has(id);
  }

  private save(): void {
    const d: Stored = { accounts: [...this.byId.values()], sessions: [...this.sessions].map(([h, s]) => [h, s.id, s.expires]) };
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(d));
    fs.renameSync(this.file + '.tmp', this.file);
  }

  /** Too many tries from this address lately? (Ten a minute.) */
  private throttled(from: string): boolean {
    const now = Date.now(), t = this.tries.get(from);
    if (!t || now - t.since > 60_000) { this.tries.set(from, { n: 1, since: now }); return false; }
    return ++t.n > 10;
  }

  private session(a: Account): Signed {
    const token = crypto.randomBytes(32).toString('hex');
    this.sessions.set(sha(token), { id: a.id, expires: Date.now() + SESSION_MS });
    this.save();
    return { ok: true, token, id: a.id, name: a.name };
  }

  /**
   * Create an account. `adopt` is the id of a player from before there were
   * accounts (kept in their browser): if `canAdopt` agrees, the account takes
   * that id over, and with it the land and influence.
   */
  signUp(nameIn: unknown, password: unknown, from: string, adopt?: unknown, canAdopt?: (id: string) => boolean): Signed {
    if (this.throttled(from)) return { ok: false, error: 'Too many tries. Wait a minute.' };
    const name = String(nameIn ?? '').trim().replace(/\s+/g, ' ');
    if (!/^[\p{L}\p{N} _.'-]{3,20}$/u.test(name)) return { ok: false, error: 'Names are 3 to 20 letters, digits or spaces.' };
    if (typeof password !== 'string' || password.length < 8 || password.length > 200) return { ok: false, error: 'The password needs at least 8 characters.' };
    if (this.byName.has(name.toLowerCase())) return { ok: false, error: 'That name is taken.' };
    const id = typeof adopt === 'string' && !this.byId.has(adopt) && canAdopt?.(adopt) ? adopt : crypto.randomUUID();
    const salt = crypto.randomBytes(16).toString('hex');
    const a: Account = { id, name, salt, hash: scrypt(password, salt), created: Date.now() };
    this.byName.set(name.toLowerCase(), a);
    this.byId.set(id, a);
    return this.session(a);
  }

  signIn(nameIn: unknown, password: unknown, from: string): Signed {
    if (this.throttled(from)) return { ok: false, error: 'Too many tries. Wait a minute.' };
    const a = this.byName.get(String(nameIn ?? '').trim().replace(/\s+/g, ' ').toLowerCase());
    // (hash something either way, so a wrong name takes as long as a wrong password)
    const hash = scrypt(typeof password === 'string' ? password.slice(0, 200) : '', a?.salt ?? '00');
    if (!a || !same(hash, a.hash)) return { ok: false, error: 'Wrong name or password.' };
    return this.session(a);
  }

  /** Who a session token belongs to, or null. */
  check(token: unknown): { id: string; name: string } | null {
    if (typeof token !== 'string' || token.length !== 64) return null;
    const s = this.sessions.get(sha(token));
    if (!s || s.expires < Date.now()) return null;
    const a = this.byId.get(s.id);
    return a ? { id: a.id, name: a.name } : null;
  }

  /** Every account, without its secrets (for the admin page). */
  list(): { id: string; name: string; created: number; sessions: number }[] {
    const n = new Map<string, number>();
    for (const s of this.sessions.values()) n.set(s.id, (n.get(s.id) ?? 0) + 1);
    return [...this.byId.values()].map((a) => ({ id: a.id, name: a.name, created: a.created, sessions: n.get(a.id) ?? 0 }));
  }

  /** Give an account a new random password and sign it out everywhere. Returns the password, to pass on to its owner. */
  resetPassword(id: string): string | null {
    const a = this.byId.get(id);
    if (!a) return null;
    const password = crypto.randomBytes(9).toString('base64url');
    a.salt = crypto.randomBytes(16).toString('hex');
    a.hash = scrypt(password, a.salt);
    for (const [h, s] of this.sessions) if (s.id === id) this.sessions.delete(h);
    this.save();
    return password;
  }

  /** Delete an account (its land stays under its id until somebody is given it). */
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
}
