import type { People } from './shardProtocol';

/**
 * What a world knows about players, from the front: who has signed up, and who is banned. Anyone else is a guest, whether their account is still
 * there or not: an id with no account behind it (forgotten, or from before accounts) can't be signed in to, so nobody is there to mind.
 */
export function peopleRules(people: People) {
  const signedIn = new Set(people.signedIn), banned = new Set(people.banned);
  return {
    isGuest: (id: string): boolean => !signedIn.has(id),
    isBanned: (id: string): boolean => banned.has(id),
    /** A guest has become an account, keeping its id. */
    upgraded(id: string): void { signedIn.add(id); },
    /** The front's news of someone. */
    person(id: string, guest?: boolean, ban?: boolean): void {
      if (guest !== undefined) { if (guest) signedIn.delete(id); else signedIn.add(id); }
      if (ban !== undefined) { if (ban) banned.add(id); else banned.delete(id); }
    },
  };
}
