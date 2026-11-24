/**
 * Friend groups in the shared world: friends who build together. Everyone in a group may bulldoze, change and build on what
 * the others made, as on their own (online/shared.ts ownWork); what each makes still has their own name on it, so moderation
 * and rollback stay per account, and undo stays each player's own.
 *
 * A player is in one group at most. Whoever starts it owns it: they may remove members and make a new invite code. Anyone with
 * the code may join (a guest too: guests are accounts), up to GROUP_MAX. If the owner leaves, the group passes to whoever has been
 * in it longest; the last to leave ends it.
 *
 * The front keeps the groups (they hold in every city, as accounts do), in groups.json beside accounts.json, and tells each city
 * who is with whom (shardProtocol.ts People.groups, and the 'groups' message).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { badName } from '../src/online/moderation';

export interface Group {
  id: string;
  name: string;
  /** The invite code: GROUP_CODE letters and digits, none that look alike (no 0/O, 1/I). */
  code: string;
  /** Who started it, or was handed it. */
  owner: string;
  /** Longest in it first. */
  members: string[];
  created: number;
}

/** The most players in one group. */
export const GROUP_MAX = 12;
/** A group's name: up to this many letters. */
export const GROUP_NAME_MAX = 24;
/** An invite code's length, and what it is made of. */
export const GROUP_CODE = { length: 6, letters: 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' };
/** Tries at a code a player gets in a minute (a code is one in a billion: nobody guesses one this slowly). */
const JOIN_TRIES = 10;

export type GroupResult = { ok: true; text: string; group: Group | null; /** players whose group has changed (to be told) */ touched: string[] } | { ok: false; text: string };

/** A code typed by a player, as codes are written: upper case, without spaces or dashes. */
export const cleanCode = (s: unknown): string => (typeof s === 'string' ? s.toUpperCase().replace(/[\s-]/g, '').slice(0, 16) : '');

const NONE: ReadonlySet<string> = new Set();

export class Groups {
  private byId = new Map<string, Group>();
  /** player id -> the group they are in */
  private ofPlayer = new Map<string, Group>();
  private byCode = new Map<string, Group>();
  private mateSets = new Map<string, ReadonlySet<string>>();
  private tries = new Map<string, { n: number; since: number }>();
  private dirty: ReturnType<typeof setTimeout> | undefined;
  /** Called after every change (the front tells the cities). */
  onChange: () => void = () => {};

  /** `file`: where they are kept (none: in memory only, for tests). */
  constructor(private readonly file?: string) {
    if (!file || !fs.existsSync(file)) return;
    try {
      const d = JSON.parse(fs.readFileSync(file, 'utf8')) as { groups?: Group[] };
      for (const g of d.groups ?? []) if (g && typeof g.id === 'string' && Array.isArray(g.members) && g.members.length) this.add(g);
    } catch (e) {
      console.error(`Could not read ${file}: starting with no friend groups. The file has been left alone.`, e);
    }
  }

  private add(g: Group): void {
    this.byId.set(g.id, g);
    this.byCode.set(g.code, g);
    for (const m of g.members) this.ofPlayer.set(m, g);
    this.mates(g);
  }

  /** The member sets, worked out again for one group (or dropped, for a group gone). */
  private mates(g: Group, gone: string[] = []): void {
    for (const m of gone) this.mateSets.delete(m);
    if (!this.byId.has(g.id)) { for (const m of g.members) this.mateSets.delete(m); return; }
    const set: ReadonlySet<string> = new Set(g.members);
    for (const m of g.members) this.mateSets.set(m, set);
  }

  /** The group a player is in. */
  of(who: string): Group | undefined { return this.ofPlayer.get(who); }
  /** Everyone in a player's group, themselves too (empty if in none). */
  matesOf(who: string): ReadonlySet<string> { return this.mateSets.get(who) ?? NONE; }
  /** Every group's members, for the cities. */
  lists(): string[][] { return [...this.byId.values()].map((g) => [...g.members]); }
  get count(): number { return this.byId.size; }
  /** Every group, oldest first (City Hall). */
  all(): readonly Group[] { return [...this.byId.values()]; }

  private newCode(): string {
    for (;;) {
      const bytes = crypto.randomBytes(GROUP_CODE.length);
      const code = [...bytes].map((b) => GROUP_CODE.letters[b % GROUP_CODE.letters.length]).join('');
      if (!this.byCode.has(code)) return code;
    }
  }

  private changed(): void {
    this.onChange();
    if (!this.file || this.dirty) return;
    this.dirty = setTimeout(() => { this.dirty = undefined; this.save(); }, 500);
    this.dirty.unref?.();
  }

  private save(): void {
    if (!this.file) return;
    try {
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ groups: [...this.byId.values()] }));
      fs.renameSync(tmp, this.file);
    } catch (e) { console.error(`Could not write ${this.file}`, e); }
  }

  /** Write now, if anything is waiting (the server is stopping). */
  flush(): void {
    if (!this.dirty) return;
    clearTimeout(this.dirty);
    this.dirty = undefined;
    this.save();
  }

  /** Start a group called `name`, with `who` its owner and only member. */
  create(who: string, name: unknown, now = Date.now()): GroupResult {
    if (this.of(who)) return { ok: false, text: `You are in ${this.of(who)!.name} already: leave it first to start another group.` };
    const n = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '';
    if (!n) return { ok: false, text: 'Give your group a name.' };
    if ([...n].length > GROUP_NAME_MAX) return { ok: false, text: `Too long: a group's name has up to ${GROUP_NAME_MAX} letters.` };
    if (badName(n)) return { ok: false, text: 'Pick another name.' };
    const g: Group = { id: crypto.randomUUID(), name: n, code: this.newCode(), owner: who, members: [who], created: now };
    this.add(g);
    this.changed();
    return { ok: true, text: `${n} started. Share the invite code ${g.code} with your friends.`, group: g, touched: [who] };
  }

  /** Join the group with this invite code. */
  join(who: string, code: unknown, now = Date.now()): GroupResult {
    const t = this.tries.get(who);
    if (t && now - t.since < 60_000 && t.n >= JOIN_TRIES) return { ok: false, text: 'Too many tries: wait a minute, then check the code with your friend.' };
    const was = this.of(who);
    if (was) return { ok: false, text: `You are in ${was.name} already: leave it first to join another group.` };
    const c = cleanCode(code), g = this.byCode.get(c);
    if (!g) {
      if (!t || now - t.since >= 60_000) this.tries.set(who, { n: 1, since: now }); else t.n++;
      return { ok: false, text: c ? 'No group has that code. Check it with your friend (codes change when the owner makes a new one).' : 'Type the invite code your friend gave you.' };
    }
    if (g.members.length >= GROUP_MAX) return { ok: false, text: `${g.name} is full: a group holds ${GROUP_MAX} players.` };
    g.members.push(who);
    this.ofPlayer.set(who, g);
    this.mates(g);
    this.changed();
    return { ok: true, text: `You joined ${g.name}. You can now change what your friends build, and they what you do.`, group: g, touched: [...g.members] };
  }

  /** Leave the group (the owner too: it passes on). */
  leave(who: string): GroupResult {
    const g = this.of(who);
    if (!g) return { ok: false, text: 'You are not in a group.' };
    const before = [...g.members];
    this.drop(g, who);
    this.changed();
    return { ok: true, text: `You left ${g.name}.`, group: null, touched: before };
  }

  /** The owner removes a member. */
  kick(who: string, member: unknown): GroupResult {
    const g = this.of(who);
    if (!g) return { ok: false, text: 'You are not in a group.' };
    if (g.owner !== who) return { ok: false, text: 'Only the group\'s owner can remove someone.' };
    if (typeof member !== 'string' || member === who) return { ok: false, text: 'To leave the group yourself, tap Leave.' };
    if (!g.members.includes(member)) return { ok: false, text: 'They are not in your group.' };
    const before = [...g.members];
    this.drop(g, member);
    this.changed();
    return { ok: true, text: 'Removed from the group.', group: g, touched: before };
  }

  /** The owner makes a new invite code (the old one stops working). */
  recode(who: string): GroupResult {
    const g = this.of(who);
    if (!g) return { ok: false, text: 'You are not in a group.' };
    if (g.owner !== who) return { ok: false, text: 'Only the group\'s owner can make a new code.' };
    this.byCode.delete(g.code);
    g.code = this.newCode();
    this.byCode.set(g.code, g);
    this.changed();
    return { ok: true, text: `New invite code: ${g.code}. The old one no longer works.`, group: g, touched: [...g.members] };
  }

  /** A guest has joined an account (guest id -> account id): the account takes the guest's place, unless it is in a group of its own. */
  merged(from: string, to: string): string[] {
    const g = this.of(from);
    if (!g) return [];
    const before = [...g.members];
    if (this.of(to)) this.drop(g, from);
    else {
      g.members[g.members.indexOf(from)] = to;
      if (g.owner === from) g.owner = to;
      this.ofPlayer.delete(from);
      this.ofPlayer.set(to, g);
      this.mates(g, [from]);
    }
    this.changed();
    return [...new Set([...before, to])];
  }

  /** Take a member out; the owner's place passes to whoever has been in longest; an empty group goes. */
  private drop(g: Group, who: string): void {
    g.members = g.members.filter((m) => m !== who);
    this.ofPlayer.delete(who);
    if (!g.members.length) {
      this.byId.delete(g.id);
      this.byCode.delete(g.code);
      this.mates(g, [who]);
      return;
    }
    if (g.owner === who) g.owner = g.members[0];
    this.mates(g, [who]);
  }
}
