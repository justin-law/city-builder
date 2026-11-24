import type { People } from './shardProtocol';

/**
 * What a world knows about players, from the front: who has signed up, and who is banned. Anyone else is a guest, whether their account is still
 * there or not: an id with no account behind it (forgotten, or from before accounts) can't be signed in to, so nobody is there to mind.
 */
const NONE: ReadonlySet<string> = new Set();

/** Each player in a friend group -> everyone in it. */
export function groupMap(groups: string[][] = []): Map<string, ReadonlySet<string>> {
  const out = new Map<string, ReadonlySet<string>>();
  for (const g of groups) { const set: ReadonlySet<string> = new Set(g); for (const m of g) out.set(m, set); }
  return out;
}

export function peopleRules(people: People) {
  const signedIn = new Set(people.signedIn), banned = new Set(people.banned);
  let mates = groupMap(people.groups);
  return {
    isGuest: (id: string): boolean => !signedIn.has(id),
    isBanned: (id: string): boolean => banned.has(id),
    /** Everyone in this player's friend group, themselves too (empty if in none). */
    mates: (id: string): ReadonlySet<string> => mates.get(id) ?? NONE,
    /** The front's friend groups, all of them. */
    groups(groups: string[][]): void { mates = groupMap(groups); },
    /** A guest has become an account, keeping its id. */
    upgraded(id: string): void { signedIn.add(id); },
    /** The front's news of someone. */
    person(id: string, guest?: boolean, ban?: boolean): void {
      if (guest !== undefined) { if (guest) signedIn.delete(id); else signedIn.add(id); }
      if (ban !== undefined) { if (ban) banned.add(id); else banned.delete(id); }
    },
  };
}
