/**
 * One bad object must never freeze the view (Easthollow, 23 November: a police station with no walls threw in buildSigns, the frame loop
 * stopped, and the map stood still until the page was reloaded). Each object's mesh is made inside `guarded`, which logs a throw once for
 * that object and carries on without it; the frame loop and its steps are guarded too (main.ts).
 */
const warned = new Set<string>();
/** How many different failures are logged before the rest go unsaid (one broken thing per frame would otherwise fill the console). */
const MAX_WARNINGS = 50;

/** Log a failure once per `key` (an object and what was being done to it). */
export function warnOnce(key: string, what: string, e: unknown): void {
  if (warned.has(key) || warned.size >= MAX_WARNINGS) return;
  warned.add(key);
  console.warn(`Skipped ${what}:`, e);
}

/** f(), or `fallback` if it throws (logged once per `key`). */
export function guarded<T>(key: string, what: string, f: () => T, fallback: T): T {
  try { return f(); } catch (e) { warnOnce(key, what, e); return fallback; }
}

/** A building, as the warnings name it. */
export const nameOf = (b: { id: number; kind: string; ox: number; oy: number }): string => `${b.kind} ${b.id} at ${Math.round(b.ox)}, ${Math.round(b.oy)}`;

/** For tests: forget what has been logged. */
export function resetWarnings(): void { warned.clear(); }
