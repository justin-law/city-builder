/**
 * The news log: everything the town has been told (city news, goals met, the advisor, money, other
 * mayors), newest first, sorted into kinds the log can be filtered by. Toasts go by in a few seconds;
 * this is where to look again. Kept for the session only.
 */
export type NoticeKind = 'progress' | 'advisor' | 'city' | 'money' | 'people';
export const NOTICE_KINDS: { id: NoticeKind; name: string; color: string }[] = [
  { id: 'progress', name: 'Goals', color: '#2f9e5b' },
  { id: 'advisor', name: 'Advisor', color: '#d9822b' },
  { id: 'city', name: 'City', color: '#3d82c4' },
  { id: 'money', name: 'Money', color: '#b8962e' },
  { id: 'people', name: 'Mayors', color: '#8a63c4' },
];

/** `key`: the advisor's name for the problem a notice is about. */
export interface Notice { id: number; kind: NoticeKind; text: string; clock: number | null; at?: { x: number; y: number }; key?: string; solved?: boolean }

/** How many the log keeps. */
const KEEP = 150;

/** A best guess at the kind of a line of news from somewhere that doesn't say (the server's news, the growth report). */
export function kindOf(text: string): NoticeKind {
  if (/ is now a |request met|objective|tier/i.test(text)) return 'progress';
  if (/ is here\.$/.test(text)) return 'people';
  if (/surplus|deficit|budget|treasury|tolls|upkeep|offer for you|deal/i.test(text)) return 'money';
  return 'city';
}

export class Notices {
  readonly list: Notice[] = [];
  private next = 1;
  /** Bumped on every change (the log card redraws). */
  version = 0;
  /** Seen up to this id (the badge counts the rest). */
  seen = 0;

  add(kind: NoticeKind, text: string, clock: number | null, at?: { x: number; y: number }, key?: string): Notice {
    const n: Notice = { id: this.next++, kind, text, clock, at, key };
    this.list.unshift(n);
    if (this.list.length > KEEP) this.list.length = KEEP;
    this.version++;
    return n;
  }

  /** Mark the advisor's notice of a problem as sorted out (it stays in the log, struck through). */
  solve(key: string): void {
    const n = this.list.find((x) => x.key === key && !x.solved);
    if (n) { n.solved = true; this.version++; }
  }

  unseen(): number {
    return this.list.filter((n) => n.id > this.seen).length;
  }

  markSeen(): void {
    if (this.list.length && this.seen !== this.list[0].id) { this.seen = this.list[0].id; this.version++; }
  }
}
