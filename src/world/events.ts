/**
 * Things that happen to a town, for whoever wants to hear about them (the
 * interface, the server's news, later sounds and achievements). Nothing in
 * the simulation depends on anyone listening.
 */
export interface GameEvents {
  /** A town moved up a tier (`tier` is the new one). */
  tier: { player: string; tier: number; name: string };
  /** An objective was met and paid for. */
  objective: { player: string; kind: string; want: number; cash: number; influence: number };
  /** The residents' request was met and paid for. */
  request: { player: string; kind: string; want: number; cash: number; influence: number };
  /** The advisor spotted a problem (ui/advisor.ts): `id` names it, so it is told once while it lasts. */
  advice: { id: string; topic: string; title: string; text: string; at?: { x: number; y: number } };
  /** The advisor's problem has gone away. */
  solved: { id: string; topic: string; title: string };
}

type Listener<T> = (e: T) => void;

export class EventBus<E extends object = GameEvents> {
  private listeners = new Map<keyof E, Set<Listener<never>>>();

  /** Listen for one kind of event; returns a function that stops listening. */
  on<K extends keyof E>(type: K, fn: Listener<E[K]>): () => void {
    const set = this.listeners.get(type) ?? this.listeners.set(type, new Set()).get(type)!;
    set.add(fn as Listener<never>);
    return () => { set.delete(fn as Listener<never>); };
  }

  emit<K extends keyof E>(type: K, e: E[K]): void {
    for (const fn of this.listeners.get(type) ?? []) (fn as Listener<E[K]>)(e);
  }
}
